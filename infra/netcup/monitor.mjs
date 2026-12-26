import { connect as connectTcp } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { readFile, statfs } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { deliveryDns } from '../../platform/dns-readiness.mjs';
import { X509Certificate } from 'node:crypto';
import { createMailHost } from '../../platform/stalwart.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const env = Object.fromEntries((await readFile('.env', 'utf8')).split(/\r?\n/).filter(x => x && !x.startsWith('#')).map(line => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1)]; }));
const results = [];
async function check(name, operation) {
  try { await operation(); results.push({ name, ok: true }); }
  catch { results.push({ name, ok: false }); }
}
function port(port, tls = false) {
  return new Promise((resolve, reject) => {
    const socket = tls ? connectTls({ host: env.MAIL_HOSTNAME, port, servername: env.MAIL_HOSTNAME, rejectUnauthorized: true }) : connectTcp({ host: env.MAIL_HOSTNAME, port });
    socket.setTimeout(8000, () => socket.destroy(new Error('timeout')));
    socket.once('error', reject);
    socket.once(tls ? 'secureConnect' : 'connect', () => { socket.end(); resolve(); });
  });
}
await Promise.all([
  check('application', async () => { const r = await fetch(`https://${env.APP_HOSTNAME}/healthz`, { redirect: 'error', signal: AbortSignal.timeout(10000) }); if (!r.ok || !(await r.json()).database) throw Error(); }),
  check('mail-discovery', async () => { const r = await fetch(`https://${env.MAIL_HOSTNAME}/.well-known/jmap`, { redirect: 'manual', signal: AbortSignal.timeout(10000) }); if (![200, 401].includes(r.status)) throw Error(); }),
  ...[25, 587].map(p => check(`tcp-${p}`, () => port(p))),
  ...[465, 993].map(p => check(`tls-${p}`, () => port(p, true))),
  check('disk-below-85-percent', async () => { const s = await statfs('.'); if (Number(s.bavail) / Number(s.blocks) < 0.15) throw Error(); }),
  check('mail-certificate-over-7-days', async () => { const certificate = new X509Certificate(await readFile('tls/mail.crt')); if (!certificate.checkHost(env.MAIL_HOSTNAME) || Date.parse(certificate.validTo) - Date.now() < 604800000) throw Error(); }),
  check('offsite-backup-within-30-hours', async () => { const age = Date.now() / 1000 - Number(await readFile('backups/.last-offsite-success', 'utf8')); if (!Number.isFinite(age) || age < 0 || age > 108000) throw Error(); }),
  check('forward-and-reverse-dns', async () => { const result = await deliveryDns({ name: env.MAIL_HOSTNAME, dns_json: '{}' }, env); if (!result.ptr) throw Error(); }),
  check('mail-queue-below-threshold', async () => {
    const token = (await readFile('secrets/mail_admin_token', 'utf8')).trim();
    const mail = createMailHost({ MAIL_SERVER_URL: `https://${env.MAIL_HOSTNAME}`, MAIL_ADMIN_TOKEN: token });
    const queue = await mail.queueSummary();
    if (queue.total > Number(env.MAX_QUEUED_MESSAGES || 100)) throw Error();
  }),
]);
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), checks: results }, null, 2));
if (results.some(x => !x.ok)) process.exitCode = 1;
