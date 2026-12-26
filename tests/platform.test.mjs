import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../platform/store.mjs';
import { createPlatform } from '../platform/api.mjs';
import { seal, unseal } from '../platform/security.mjs';
import { createMailHost } from '../platform/stalwart.mjs';
import { authenticator } from '../platform/mfa.mjs';

const origin = 'https://courier.test';
const secret = 'a-long-test-only-secret-that-is-more-than-32-characters';
function setup(options = {}) {
  const store = createStore(':memory:');
  let domainRecord;
  const hostCalls = [];
  const host = { configured: true,
    async ensureDomain(d) { hostCalls.push(['domain', d.name]); return 'provider-domain'; },
    async domainInfo() { return { dnsZoneFile: 'selector._domainkey IN TXT "v=DKIM1; p=public"' }; },
    async ensureMailbox(m, d, password) { hostCalls.push(['mailbox', m.email, d]); assert.ok(password.length >= 12); return 'provider-mailbox'; },
    async updateMailbox(id, changes) { hostCalls.push(['update', id, changes]); },
    async verifyMailbox(email) { return `Basic ${Buffer.from(email + ':password').toString('base64')}`; },
    async mailboxInfo() { return { usedDiskQuota: 123456 }; },
    ...options.host,
  };
  const env = { APP_SECRET: secret, ALLOW_REGISTRATION: 'true', MAIL_SERVER_URL: 'https://mail.example.com', MAIL_HOSTNAME: 'mail.example.com' };
  const dns = { async resolveTxt(name) { if (name.startsWith('_courier.')) return [[`courier-verification=${domainRecord?.token || 'wrong'}`]]; if (name.startsWith('_dmarc.')) return [['v=DMARC1; p=none']]; return [['v=spf1 mx -all']]; }, async resolveMx() { return [{ exchange: 'mail.example.com', priority: 10 }]; } };
  const mail = [];
  const notifications = { configured: true, async send(...args) { mail.push(args); } };
  const app = createPlatform(store, { ...env, ...options.env }, { host, dns, notifications });
  async function request(path, body, cookie, customOrigin = origin) {
    return app.handle(new Request(origin + '/api/platform/' + path, { ...(body !== undefined ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { Origin: customOrigin, 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) } }));
  }
  async function register(email = 'owner@example.com') {
    const response = await request('register', { email, password: 'a-strong-password-123', name: 'Test Owner', business: 'Example Studio' });
    assert.equal(response.status, 200); return response.headers.get('Set-Cookie').split(';')[0];
  }
  async function addDomain(cookie, name = 'example.com') { const response = await request('domains', { name }, cookie); assert.equal(response.status, 201); domainRecord = await response.json(); return domainRecord; }
  async function mailbox(cookie, userId) {
    const domain = await addDomain(cookie);
    await request('verify-domain', { id: domain.id }, cookie); await request('activate-domain', { id: domain.id }, cookie);
    const response = await request('mailboxes', { domainId: domain.id, local: 'hello', userId, password: 'mailbox-password-123' }, cookie);
    assert.equal(response.status, 201); return response.json();
  }
  return { store, app, request, register, addDomain, hostCalls, mail, mailbox };
}
test('business registration stores a scrypt hash and sets a protected session cookie', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register();
  const user = s.store.one('SELECT * FROM users'); assert.ok(user.password_hash.startsWith('scrypt:')); assert.equal(user.role, 'owner');
  assert.ok(s.app.authenticate(new Request(origin, { headers: { cookie } })));
  assert.equal((await s.request('session', undefined, cookie)).status, 200);
});
test('unauthenticated and cross-origin changes are rejected', async t => {
  const s = setup(); t.after(() => s.store.close());
  assert.equal((await s.request('domains', { name: 'example.com' })).status, 401);
  const cookie = await s.register();
  assert.equal((await s.request('domains', { name: 'example.com' }, cookie, 'https://evil.example')).status, 403);
});
test('tenant cannot read or mutate another tenant domain', async t => {
  const s = setup(); t.after(() => s.store.close()); const a = await s.register(); const domain = await s.addDomain(a);
  const b = await s.register('second@example.com');
  assert.equal((await s.request('verify-domain', { id: domain.id }, b)).status, 404);
  assert.equal((await (await s.request('overview', undefined, b)).json()).domains.length, 0);
});
test('domain ownership verification gates mail hosting activation', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register(); const domain = await s.addDomain(cookie);
  assert.equal((await s.request('activate-domain', { id: domain.id }, cookie)).status, 409);
  const checks = await (await s.request('verify-domain', { id: domain.id }, cookie)).json(); assert.equal(checks.ownership, true);
  assert.equal((await s.request('activate-domain', { id: domain.id }, cookie)).status, 200);
  assert.equal(s.store.one('SELECT status FROM domains').status, 'active');
});
test('mailbox creation and mailbox sessions stay scoped to assigned members', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register(); const domain = await s.addDomain(cookie);
  await s.request('verify-domain', { id: domain.id }, cookie); await s.request('activate-domain', { id: domain.id }, cookie);
  const box = await (await s.request('mailboxes', { domainId: domain.id, local: 'hello', name: 'Hello', password: 'mailbox-password-123' }, cookie)).json();
  assert.equal(box.status, 'active'); assert.equal(box.email, 'hello@example.com');
  assert.equal((await s.request('mail-login', { mailboxId: box.id, password: 'mailbox-password-123' }, cookie)).status, 200);
  const context = await s.app.mailEnvironment(new Request(origin, { headers: { cookie } }));
  assert.ok(context.MAIL_AUTHORIZATION.startsWith('Basic '));
  assert.ok(!s.store.one('SELECT mail_auth FROM sessions').mail_auth.includes('Basic'));
  await s.request('update-mailbox', { id: box.id, suspended: true }, cookie);
  assert.equal(await s.app.mailEnvironment(new Request(origin, { headers: { cookie } })), null);
});
test('invitation is accepted once and members cannot administer domains', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register();
  const invite = await (await s.request('invite', { email: 'member@example.com', role: 'member' }, cookie)).json();
  const body = { token: new URL(invite.inviteUrl).searchParams.get('invite'), name: 'Member', password: 'member-password-123' };
  const accepted = await s.request('accept-invite', body); assert.equal(accepted.status, 200);
  const memberCookie = accepted.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await s.request('domains', { name: 'other.example' }, memberCookie)).status, 403);
  assert.equal((await s.request('accept-invite', body)).status, 409);
});
test('password change revokes other sessions and logout revokes the current one', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register();
  const login = await s.request('login', { email: 'owner@example.com', password: 'a-strong-password-123' });
  const other = login.headers.get('Set-Cookie').split(';')[0];
  const changed = await s.request('password', { currentPassword: 'a-strong-password-123', password: 'new-password-45678' }, cookie); assert.equal(changed.status, 200);
  assert.equal(s.app.authenticate(new Request(origin, { headers: { cookie: other } })), undefined);
  const fresh = changed.headers.get('Set-Cookie').split(';')[0]; await s.request('logout', {}, fresh);
  assert.equal(s.app.authenticate(new Request(origin, { headers: { cookie: fresh } })), undefined);
});
test('encrypted credentials reject tampering and require the correct server secret', () => {
  const encrypted = seal('Basic hidden-value', secret); assert.equal(unseal(encrypted, secret), 'Basic hidden-value');
  assert.throws(() => unseal(encrypted, secret + 'other'));
});
test('mail hosting adapter uses Stalwart v1 methods and recovers existing objects', async () => {
  const calls = [];
  const host = createMailHost({ MAIL_SERVER_URL: 'https://mail.example.com', MAIL_ADMIN_TOKEN: 'test-token' }, async (url, options) => {
    assert.equal(url.origin, 'https://mail.example.com'); const body = JSON.parse(options.body); const [method, args] = body.methodCalls[0]; calls.push([method, args]);
    return Response.json({ methodResponses: [[method, method === 'x:Domain/query' ? { ids: ['existing'] } : { list: [{ id: 'existing', name: 'example.com' }] }, 'request']] });
  });
  assert.equal(await host.ensureDomain({ name: 'example.com' }), 'existing'); assert.equal(calls.length, 2);
});
test('mail hosting account credentials and aliases use Stalwart object encoding', async () => {
  let created;
  const host = createMailHost({ MAIL_SERVER_URL: 'https://mail.example.com', MAIL_ADMIN_TOKEN: 'test-token' }, async (url, options) => {
    const [method, args] = JSON.parse(options.body).methodCalls[0];
    if (method === 'x:Account/set') created = args.create.account;
    return Response.json({ methodResponses: [[method, method === 'x:Account/query' ? { ids: [] } : { created: { account: { id: 'mailbox' } } }, 'request']] });
  });
  await host.ensureMailbox({ email: 'hello@example.com', display_name: 'Hello', quota_bytes: 1024 }, 'domain', 'password-12345');
  assert.equal(Array.isArray(created.credentials), false); assert.equal(created.credentials['0']['@type'], 'Password'); assert.deepEqual(created.aliases, {});
});

test('team suspension closes local access immediately and retries remote suspension durably', async t => {
  let unavailable = true;
  const calls = [];
  const s = setup({ host: { async updateMailbox(id, changes) { if (unavailable) throw Error('offline'); calls.push(changes); } } });
  t.after(() => s.store.close()); const cookie = await s.register();
  const invite = await (await s.request('invite', { email: 'member@example.com' }, cookie)).json();
  const accepted = await s.request('accept-invite', { token: new URL(invite.inviteUrl).searchParams.get('invite'), name: 'Member', password: 'member-password-123' });
  const memberCookie = accepted.headers.get('Set-Cookie').split(';')[0];
  const member = s.store.one("SELECT * FROM users WHERE role='member'");
  const box = await s.mailbox(cookie, member.id);
  const response = await s.request('team-status', { id: member.id, active: false }, cookie);
  assert.equal(response.status, 202); assert.equal((await response.json()).pending, 1);
  assert.equal(s.app.authenticate(new Request(origin, { headers: { cookie: memberCookie } })), undefined);
  assert.equal(s.store.one('SELECT status FROM mailboxes WHERE id=?', box.id).status, 'sync-pending');
  assert.ok(!s.store.one('SELECT desired_json FROM mailboxes').desired_json.includes('password'));
  assert.equal((await s.request('update-mailbox', { id: box.id, suspended: false }, cookie)).status, 409);
  unavailable = false;
  assert.equal((await (await s.request('reconcile', {}, cookie)).json()).pending, 0);
  assert.equal(calls[0].permissions.disabledPermissions.authenticate, true);
  assert.equal(s.store.one('SELECT status FROM mailboxes').status, 'suspended');
  await s.request('team-status', { id: member.id, active: true }, cookie);
  assert.equal(s.store.one('SELECT status FROM mailboxes').status, 'active');
});

test('manual mailbox suspension survives team suspension and restoration', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register(); const box = await s.mailbox(cookie);
  const owner = s.store.one('SELECT * FROM users');
  // A non-owner fixture shares the owner mailbox to exercise lifecycle state, not permissions.
  s.store.run("UPDATE users SET role='admin' WHERE id=?", owner.id);
  const controller = await s.register('controller@example.com');
  const controllerUser = s.store.one("SELECT * FROM users WHERE email='controller@example.com'");
  s.store.run('UPDATE users SET org_id=? WHERE id=?', owner.org_id, controllerUser.id);
  await s.request('update-mailbox', { id: box.id, suspended: true }, cookie);
  await s.request('team-status', { id: owner.id, active: false }, controller);
  await s.request('team-status', { id: owner.id, active: true }, controller);
  assert.equal(s.store.one('SELECT status FROM mailboxes').status, 'suspended');
});

test('mailbox password rotation revokes connections, validates account password and tenant access', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register(); const box = await s.mailbox(cookie);
  await s.request('mail-login', { mailboxId: box.id, password: 'mailbox-password-123' }, cookie);
  const body = { id: box.id, currentPassword: 'a-strong-password-123', password: 'new-mail-password-123' };
  assert.equal((await s.request('mailbox-password', { ...body, currentPassword: 'incorrect' }, cookie)).status, 401);
  assert.equal((await s.request('mailbox-password', body, cookie)).status, 200);
  assert.equal(s.store.one('SELECT mail_auth FROM sessions').mail_auth, null);
  assert.equal(s.hostCalls.at(-1)[2].credentials['0'].secret, body.password);
  const outsider = await s.register('outside@example.com');
  assert.equal((await s.request('mailbox-password', body, outsider)).status, 404);
});

test('verified recovery links are single-use, hashed, expire and revoke sessions', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register();
  await s.request('send-verification', {}, cookie);
  const verification = new URL(s.mail.at(-1)[2].split('\n')[0]).searchParams.get('verify');
  assert.equal((await s.request('verify-email', { token: verification })).status, 200);
  assert.equal((await s.request('verify-email', { token: verification })).status, 409);
  await s.request('forgot-password', { email: 'owner@example.com' });
  const value = new URL(s.mail.at(-1)[2].split('\n')[0]).searchParams.get('reset');
  assert.notEqual(s.store.one('SELECT hash FROM account_tokens').hash, value);
  const response = await s.request('reset-password', { token: value, password: 'new-recovered-password' });
  assert.equal(response.status, 200);
  assert.equal((await s.request('overview', undefined, cookie)).status, 401);
  assert.equal((await s.request('reset-password', { token: value, password: 'another-password' })).status, 409);
  await s.request('forgot-password', { email: 'owner@example.com' });
  const expired = new URL(s.mail.at(-1)[2].split('\n')[0]).searchParams.get('reset');
  s.store.run('UPDATE account_tokens SET expires=0');
  assert.equal((await s.request('reset-password', { token: expired, password: 'another-password' })).status, 409);
  const missing = await s.request('forgot-password', { email: 'missing@example.com' });
  assert.equal(missing.status, 200);
});

test('MFA enrollment, login challenge, replay rejection and one-use recovery codes', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register();
  const credentials = { email: 'owner@example.com', password: 'a-strong-password-123' };
  const currentPassword = credentials.password;
  const setupResponse = await s.request('mfa-setup', { currentPassword }, cookie);
  const enrollment = await setupResponse.json(); assert.ok(enrollment.uri.startsWith('otpauth://totp/'));
  const code = authenticator(enrollment.secret).generate();
  const confirmed = await s.request('mfa-confirm', { currentPassword, code }, cookie);
  assert.equal(confirmed.status, 200); const recovery = await confirmed.json(); assert.equal(recovery.codes.length, 8);
  assert.ok(!s.store.one('SELECT mfa_secret FROM users').mfa_secret.includes(enrollment.secret));
  assert.equal((await (await s.request('login', credentials)).json()).mfaRequired, true);
  assert.equal((await s.request('login', { ...credentials, code })).status, 401);
  assert.equal((await s.request('login', { ...credentials, code: recovery.codes[0] })).status, 200);
  assert.equal((await s.request('login', { ...credentials, code: recovery.codes[0] })).status, 401);
  assert.equal((await s.request('mfa-disable', { currentPassword, code: recovery.codes[1] }, cookie)).status, 200);
  assert.equal((await s.request('login', credentials)).status, 200);
});

test('usage comes from the provider and is measured rather than estimated', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register(); const box = await s.mailbox(cookie);
  assert.equal((await s.request('refresh-usage', { id: box.id }, cookie)).status, 200);
  assert.equal(s.store.one('SELECT used_bytes FROM mailboxes').used_bytes, 123456);
});

test('organization limits include queued quota changes and cannot be raised through public APIs', async t => {
  const s = setup({ host: { async updateMailbox() { throw Error('offline'); } } });
  t.after(() => s.store.close()); const cookie = await s.register(); const box = await s.mailbox(cookie);
  s.store.run('UPDATE organizations SET storage_limit_bytes=?,domain_limit=1,mailbox_limit=1', 10 * 1073741824);
  assert.equal((await s.request('domains', { name: 'second.test' }, cookie)).status, 409);
  assert.equal((await s.request('update-mailbox', { id: box.id, quotaGB: 11 }, cookie)).status, 409);
  assert.equal((await s.request('update-mailbox', { id: box.id, quotaGB: 9 }, cookie)).status, 202);
  const domain = s.store.one('SELECT * FROM domains');
  assert.equal((await s.request('mailboxes', { domainId: domain.id, local: 'extra', quotaGB: 2, plan: 'unlimited' }, cookie)).status, 409);
});

test('MFA protects recovery without consuming a valid link after an invalid factor', async t => {
  const s = setup(); t.after(() => s.store.close()); const cookie = await s.register();
  const currentPassword = 'a-strong-password-123';
  const enrollment = await (await s.request('mfa-setup', { currentPassword }, cookie)).json();
  const recovery = await (await s.request('mfa-confirm', { currentPassword, code: authenticator(enrollment.secret).generate() }, cookie)).json();
  s.store.run('UPDATE users SET verified_at=?', new Date().toISOString());
  await s.request('forgot-password', { email: 'owner@example.com' });
  const token = new URL(s.mail.at(-1)[2].split('\n')[0]).searchParams.get('reset');
  const body = { token, password: 'recovered-password-456' };
  assert.equal((await s.request('reset-password', body)).status, 401);
  assert.equal(s.store.one('SELECT count(*) AS n FROM account_tokens').n, 1);
  assert.equal((await s.request('reset-password', { ...body, code: recovery.codes[0] })).status, 200);
  assert.equal(s.store.one('SELECT count(*) AS n FROM sessions').n, 0);
});

test('webmail sending limits are scoped to user and organization and fail with 429', async t => {
  const s = setup({ env: { MAX_SENDS_PER_HOUR: '2' } }); t.after(() => s.store.close());
  const cookie = await s.register();
  const request = new Request(origin + '/api/send', { method: 'POST', headers: { cookie } });
  s.app.authorizeMailAction(request); s.app.authorizeMailAction(request);
  assert.throws(() => s.app.authorizeMailAction(request), failure => failure.status === 429);
  assert.doesNotThrow(() => s.app.authorizeMailAction(new Request(origin + '/api/messages', { headers: { cookie } })));
});
