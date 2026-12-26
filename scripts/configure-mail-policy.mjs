import { loadSecrets } from '../platform/secrets.mjs';
const env = await loadSecrets();
const origin = new URL(env.MAIL_SERVER_URL);
if (origin.protocol !== 'https:' || !env.MAIL_ADMIN_TOKEN) throw new Error('Configure the management HTTPS origin and token.');
async function call(method, args) {
  const response = await fetch(new URL('/jmap/', origin), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000), headers: { Authorization: `Bearer ${env.MAIL_ADMIN_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ using: ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'], methodCalls: [[method, args, 'policy']] }) });
  if (!response.ok) throw new Error('Management request failed.');
  const data = await response.json(); const row = data.methodResponses?.find(x => x[2] === 'policy');
  if (row?.[0] !== method || Object.keys({ ...row[1].notCreated, ...row[1].notUpdated }).length) throw new Error('Server rejected sending policy. Check the pinned Stalwart version and permissions.');
  return row[1];
}
const query = await call('x:MtaInboundThrottle/query', { limit: 1000, calculateTotal: true });
if (query.total > 1000) throw new Error('Too many throttle rules to reconcile safely.');
const existing = query.ids.length ? (await call('x:MtaInboundThrottle/get', { ids: query.ids })).list : [];
const count = Number(env.SMTP_RECIPIENTS_PER_HOUR || 100);
if (!Number.isSafeInteger(count) || count < 1 || count > 1000000) throw new Error('Invalid SMTP_RECIPIENTS_PER_HOUR.');
const policy = { description: 'Zavrill authenticated submission per account', enable: true, key: { authenticatedAs: true }, match: { else: '!is_empty(authenticated_as)' }, rate: { count, period: '1h' } };
const matches = existing.filter(x => x.description === policy.description);
if (matches.length > 1) throw new Error('Duplicate Zavrill policy rules require operator review.');
if (matches.length) await call('x:MtaInboundThrottle/set', { update: { [matches[0].id]: policy } });
else await call('x:MtaInboundThrottle/set', { create: { zavrill: policy } });
console.log('Authenticated SMTP submission throttle reconciled. Retain unauthenticated connection throttles, deny anonymous relay, and verify limits on the staging host.');
