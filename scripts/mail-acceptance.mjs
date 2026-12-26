// Explicit opt-in acceptance against an operator-controlled Stalwart staging host.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { connect } from 'node:tls';
import { createConnection } from 'node:net';
import nodemailer from 'nodemailer';
import { createMailHost } from '../platform/stalwart.mjs';
import { loadSecrets } from '../platform/secrets.mjs';
import { suspension } from '../platform/reconcile.mjs';

const env = await loadSecrets();
if (env.RUN_MAIL_ACCEPTANCE !== 'true') throw new Error('Set RUN_MAIL_ACCEPTANCE=true only for an operator-controlled staging host.');
const origin = new URL(env.MAIL_SERVER_URL);
if (origin.protocol !== 'https:' || !env.MAIL_ADMIN_TOKEN) throw new Error('Configure the staging HTTPS origin and management token.');
const host = createMailHost(env);
const nonce = randomBytes(8).toString('hex');
const domain = `acceptance-${nonce}.test`;
const email = `test@${domain}`;
const password = randomBytes(24).toString('base64url');
const rotated = randomBytes(24).toString('base64url');
const logs = [];
async function passed(name, operation) { await operation(); logs.push({ name, passed: true }); console.log('PASS ' + name); }
async function management(method, args) {
  const r = await fetch(new URL('/jmap/', origin), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000), headers: { Authorization: `Bearer ${env.MAIL_ADMIN_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ using: ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'], methodCalls: [[method, args, 'a']] }) });
  assert.equal(r.ok, true); const data = await r.json(); const row = data.methodResponses?.find(x => x[2] === 'a');
  assert.equal(row?.[0], method); assert.equal(Object.keys(row[1].notDestroyed || {}).length, 0); return row[1];
}
function smtp(secret) { return nodemailer.createTransport({ host: origin.hostname, port: 465, secure: true, auth: { user: email, pass: secret }, connectionTimeout: 10000, socketTimeout: 15000, disableFileAccess: true, disableUrlAccess: true }); }
function imap(secret, expectSuccess) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: origin.hostname, port: 993, servername: origin.hostname, rejectUnauthorized: true });
    let buffer = '', sent = false;
    socket.setTimeout(12000, () => socket.destroy(new Error('IMAP timeout')));
    socket.once('error', reject);
    socket.on('data', chunk => {
      buffer += chunk.toString();
      if (!sent && /\* OK[^\r]*\r\n/i.test(buffer)) { sent = true; socket.write(`a LOGIN ${JSON.stringify(email)} ${JSON.stringify(secret)}\r\n`); }
      const match = buffer.match(/(?:^|\r\n)a (OK|NO|BAD)\b/i);
      if (match) { socket.end(); try { assert.equal(match[1].toUpperCase() === 'OK', expectSuccess); resolve(); } catch (error) { reject(error); } }
    });
    socket.once('close', () => { if (!/(?:^|\r\n)a (OK|NO|BAD)\b/i.test(buffer)) reject(new Error('IMAP closed without tagged login result')); });
  });
}
async function delivered(subject) {
  const authorization = await host.verifyMailbox(email, rotated);
  const sessionResponse = await fetch(new URL('/.well-known/jmap', origin), { headers: { Authorization: authorization }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  const session = await sessionResponse.json(); const api = new URL(session.apiUrl);
  assert.equal(api.origin, origin.origin);
  for (let attempt = 0; attempt < 20; attempt++) {
    const response = await fetch(api, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers: { Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify({ using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'], methodCalls: [['Email/query', { accountId: session.primaryAccounts['urn:ietf:params:jmap:mail'], filter: { subject }, limit: 1 }, 'q']] }) });
    const data = await response.json();
    if (data.methodResponses?.[0]?.[0] === 'Email/query' && data.methodResponses[0][1].ids.length) return;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error('Local alias delivery was not observed in JMAP.');
}
function rejectRelay() {
  // Only EHLO / MAIL / RCPT; never DATA. Reserved .invalid addresses cannot receive mail.
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: origin.hostname, port: 25 });
    const commands = ['EHLO acceptance.invalid\r\n', 'MAIL FROM:<sender@acceptance.invalid>\r\n', 'RCPT TO:<recipient@unrelated.invalid>\r\n'];
    let buffer = '', stage = 0, finished = false;
    socket.setTimeout(12000, () => socket.destroy(new Error('Relay check timeout')));
    socket.once('error', reject);
    socket.on('data', chunk => {
      buffer += chunk.toString();
      const lines = buffer.split('\r\n'); buffer = lines.pop();
      for (const line of lines) {
        if (!/^\d{3} /.test(line)) continue;
        if (stage < 3) { if (!/^[23]/.test(line)) { socket.destroy(); reject(new Error('SMTP rejected probe before relay policy could be checked')); return; } socket.write(commands[stage++]); }
        else { finished = true; socket.end('QUIT\r\n'); try { assert.match(line, /^5\d\d /); resolve(); } catch (error) { reject(error); } return; }
      }
    });
    socket.once('close', () => { if (!finished) reject(new Error('Relay probe closed early')); });
  });
}
let domainId, accountId;
try {
  await passed('management domain creation and lookup', async () => { domainId = await host.ensureDomain({ name: domain }); assert.equal(await host.ensureDomain({ name: domain }), domainId); });
  await passed('mailbox creation and JMAP authentication', async () => { accountId = await host.ensureMailbox({ email, display_name: 'Acceptance', quota_bytes: 1073741824 }, domainId, password); await host.verifyMailbox(email, password); });
  await passed('SMTP and IMAP authentication', async () => { await smtp(password).verify(); await imap(password, true); });
  await passed('existing mailbox reconciliation rotates credentials', async () => { assert.equal(await host.ensureMailbox({ email, display_name: 'Acceptance', quota_bytes: 1073741824 }, domainId, rotated), accountId); await assert.rejects(() => host.verifyMailbox(email, password)); await host.verifyMailbox(email, rotated); });
  await passed('aliases and quotas persist on the server', async () => { await host.updateMailbox(accountId, { aliases: { '0': { name: 'alias', domainId, enable: true } }, quotas: { maxDiskQuota: 2147483648 } }); const info = await host.mailboxInfo(accountId); assert.equal(info.quotas.maxDiskQuota, 2147483648); assert.ok(Object.values(info.aliases).some(x => x.name === 'alias')); });
  await passed('SMTP alias delivery is visible through JMAP', async () => { const subject = `Zavrill acceptance ${nonce}`; await smtp(rotated).sendMail({ from: email, to: `alias@${domain}`, subject, text: 'Controlled local acceptance message.' }); await delivered(subject); });
  await passed('suspension blocks new JMAP SMTP and IMAP authentication', async () => { await host.updateMailbox(accountId, { permissions: suspension }); await assert.rejects(() => host.verifyMailbox(email, rotated)); await assert.rejects(() => smtp(rotated).verify()); await imap(rotated, false); });
  await passed('restoration permits authentication again', async () => { await host.updateMailbox(accountId, { permissions: { '@type': 'Inherit' } }); await host.verifyMailbox(email, rotated); });
  await passed('unauthenticated external relay is rejected before DATA', rejectRelay);
} finally {
  if (accountId) await management('x:Account/set', { destroy: [accountId] });
  if (domainId) await management('x:Domain/set', { destroy: [domainId] });
  console.log(JSON.stringify({ checks: logs, externalDeliveryVerified: false, note: 'Requires separate final-domain DNS, outbound delivery, inbound delivery and Authentication-Results evidence.' }));
}
