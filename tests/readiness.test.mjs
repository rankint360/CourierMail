import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../platform/store.mjs';
import { deliveryDns } from '../platform/dns-readiness.mjs';
import { createReconciler } from '../platform/reconcile.mjs';
import { createNotifications } from '../platform/notifications.mjs';

test('existing databases migrate once and queued changes survive a restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zavrill-migration-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'legacy.sqlite');
  const legacy = new DatabaseSync(path);
  legacy.exec(await readFile(new URL('../platform/schema.sql', import.meta.url), 'utf8'));
  legacy.prepare('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)').run('o', 'Legacy', '2026-01-01');
  legacy.prepare('INSERT INTO domains(id,org_id,name,token,created_at) VALUES(?,?,?,?,?)').run('d', 'o', 'example.test', 'token', '2026-01-01');
  legacy.prepare('INSERT INTO mailboxes(id,org_id,domain_id,email,display_name,quota_bytes,provider_id,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run('m', 'o', 'd', 'hello@example.test', 'Hello', 1000, 'provider', 'suspended', '2026-01-01');
  legacy.close();
  let store = createStore(path);
  assert.equal(store.one('SELECT count(*) AS n FROM schema_migrations').n, 2);
  assert.equal(store.one('SELECT manual_suspended FROM mailboxes').manual_suspended, 1);
  const first = createReconciler(store, { async updateMailbox() { throw Error('unavailable'); } });
  const box = store.one('SELECT * FROM mailboxes');
  first.queue(box, first.current(box));
  assert.equal(await first.apply('m'), false); store.close();
  store = createStore(path);
  try {
    assert.equal(store.one('SELECT name FROM organizations').name, 'Legacy');
    assert.equal(store.one('SELECT count(*) AS n FROM schema_migrations').n, 2);
    const calls = [];
    const next = createReconciler(store, { async updateMailbox(id, changes) { calls.push([id, changes]); } });
    assert.equal(await next.apply('m'), true);
    assert.equal(calls[0][1].permissions.disabledPermissions.authenticate, true);
    assert.equal(store.one('SELECT desired_json FROM mailboxes').desired_json, null);
    assert.equal(store.one('PRAGMA integrity_check').integrity_check, 'ok');
  } finally { store.close(); }
});

test('DNS readiness checks published DKIM, supported SPF authorization and forward-confirmed PTR', async () => {
  const env = { MAIL_HOSTNAME: 'mail.example.test', MAIL_PUBLIC_IPV4: '192.0.2.20' };
  const domain = { name: 'example.test', dns_json: JSON.stringify({ providerZone: 'key1._domainkey IN TXT "v=DKIM1; p=test"' }) };
  const dns = { async resolve4() { return ['192.0.2.20']; }, async reverse() { return ['mail.example.test.']; }, async resolveMx() { return [{ exchange: 'mail.example.test.' }]; }, async resolveTxt(name) { return [[name.startsWith('key1.') ? 'v=DKIM1; p=test' : 'v=spf1 mx -all']]; } };
  const ready = await deliveryDns(domain, env, dns);
  assert.equal(ready.ptr, true); assert.equal(ready.spfAuthorization, 'verified'); assert.equal(ready.dkim, true);
  const missing = await deliveryDns(domain, env, { ...dns, async resolveTxt(name) { return [[name.startsWith('key1.') ? 'v=DKIM1; p=' : 'v=spf1 include:external.test -all']]; }, async reverse() { return ['other.example.test']; } });
  assert.equal(missing.ptr, false); assert.equal(missing.spfAuthorization, 'unverified'); assert.equal(missing.dkim, false);
  const staleKey = await deliveryDns(domain, env, { ...dns, async resolveTxt(name) { return [[name.startsWith('key1.') ? 'v=DKIM1; p=outdated' : 'v=spf1 mx -all']]; } });
  assert.equal(staleKey.dkim, false);
});

test('notification SMTP refuses plaintext ports and does not imply configured delivery', () => {
  const env = { SMTP_HOST: 'mail.example.test', SMTP_USER: 'system@example.test', SMTP_PASSWORD: 'secret', NOTIFICATION_FROM: 'system@example.test' };
  assert.equal(createNotifications({}).configured, false);
  assert.throws(() => createNotifications({ ...env, SMTP_PORT: '25' }), /TLS submission/);
  assert.equal(createNotifications({ ...env, SMTP_PORT: '465' }).configured, true);
});
