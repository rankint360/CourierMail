import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const entries = (await readFile('.env', 'utf8')).split(/\r?\n/).filter(s => s.trim() && !s.trim().startsWith('#')).map(s => { const i = s.indexOf('='); return [s.slice(0,i).trim(), s.slice(i+1).trim()]; });
const env = Object.fromEntries(entries);
for (const key of ['STALWART_IMAGE', 'CADDY_IMAGE', 'NODE_IMAGE']) {
  if (!/@sha256:[a-f0-9]{64}$/.test(env[key] || '')) throw new Error(`Pin ${key} to an immutable digest with lock-images.mjs before production.`);
}
if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(env.MAIL_PUBLIC_IPV4 || '') || env.MAIL_PUBLIC_IPV4.split('.').some(x => Number(x) > 255)) throw new Error('Set MAIL_PUBLIC_IPV4 to the Netcup address.');
if (env.MAIL_ROUTE === 'mail_ready' && env.ALLOW_REGISTRATION !== 'false') throw new Error('Close public registration before production mail activation.');
if (env.MAIL_ROUTE === 'mail_ready' && (!env.SMTP_HOST || !env.SMTP_USER || !env.NOTIFICATION_FROM || (await readFile('secrets/smtp_password', 'utf8')).trim() === 'UNCONFIGURED')) throw new Error('Configure account notification SMTP before opening production mail.');
if (env.MAIL_ROUTE === 'mail_ready') {
  const age = Date.now() / 1000 - Number(await readFile('backups/.last-offsite-success', 'utf8'));
  if (!Number.isFinite(age) || age < 0 || age > 108000) throw new Error('Complete a successful encrypted offsite backup before opening production mail.');
  const certificate = new X509Certificate(await readFile('tls/mail.crt'));
  if (!certificate.checkHost(env.MAIL_HOSTNAME) || Date.parse(certificate.validTo) - Date.now() < 604800000) throw new Error('A valid mail certificate with more than 7 days remaining is required.');
}
for (const key of ['APP_HOSTNAME', 'MAIL_HOSTNAME']) {
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(env[key] || '') || /(^|\.)example\.(com|org|net)$/.test(env[key])) throw new Error(`Set a real ${key} in .env.`);
}
if (env.APP_HOSTNAME === env.MAIL_HOSTNAME) throw new Error('App and mail hostnames must differ.');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.ACME_EMAIL || '') || env.ACME_EMAIL.endsWith('@example.com')) throw new Error('Set a real ACME_EMAIL.');
if (!['mail_offline', 'mail_ready'].includes(env.MAIL_ROUTE)) throw new Error('Invalid MAIL_ROUTE.');
if (!['true', 'false'].includes(env.ALLOW_REGISTRATION)) throw new Error('Invalid ALLOW_REGISTRATION.');
if ((await readFile('secrets/app_secret', 'utf8')).trim().length < 32) throw new Error('APP_SECRET must contain at least 32 characters.');
const token = (await readFile('secrets/mail_admin_token', 'utf8')).trim();
if (!token || (env.MAIL_ROUTE === 'mail_ready' && token === 'UNCONFIGURED')) throw new Error('Configure the Stalwart management token before opening mail.');
const result = spawnSync('docker', ['compose', 'config', '--quiet'], { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status) process.exit(result.status);
console.log('Configuration checks passed. DNS, mail ports, certificates, relay restrictions, and external delivery still need live verification.');
