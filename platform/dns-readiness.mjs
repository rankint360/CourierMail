import * as resolver from 'node:dns/promises';
const clean = value => value.toLowerCase().replace(/\.$/, '');
export async function deliveryDns(domain, env, dns = resolver) {
  const hostname = clean(env.MAIL_HOSTNAME || '');
  const ip = env.MAIL_PUBLIC_IPV4;
  const result = { address: false, ptr: false, spfAuthorization: 'unverified', dkim: false, dkimSelectors: [], transport: 'Requires external send/receive and authentication-header checks.' };
  // Explicit selectors avoid treating a generated DKIM key as a published key.
  const zone = JSON.parse(domain.dns_json || '{}').providerZone || '';
  const selectors = [...new Set([...zone.matchAll(/([a-zA-Z0-9_-]+)\._domainkey\b/g)].map(x => x[1]))];
  const publicKey = value => value.match(/(?:^|;)\s*p\s*=\s*([^;\s]+)/i)?.[1];
  const expectedKeys = new Map(selectors.map(selector => {
    const line = zone.split(/\r?\n/).find(line => line.includes(selector + '._domainkey')) || '';
    return [selector, publicKey([...line.matchAll(/"([^"]*)"/g)].map(x => x[1]).join(''))];
  }));
  const safe = async fn => { try { return await fn(); } catch { return []; } };
  const [addresses, ptr, txt, mx, ...dkim] = await Promise.all([
    safe(() => dns.resolve4(hostname)), ip ? safe(() => dns.reverse(ip)) : [], safe(() => dns.resolveTxt(domain.name)), safe(() => dns.resolveMx(domain.name)),
    ...selectors.map(selector => safe(() => dns.resolveTxt(`${selector}._domainkey.${domain.name}`))),
  ]);
  result.address = Boolean(ip && addresses.includes(ip));
  result.ptr = Boolean(ip && ptr.some(name => clean(name) === hostname) && result.address);
  const spf = txt.map(x => x.join('')).filter(x => /^v=spf1(?:\s|$)/i.test(x));
  if (spf.length === 1) {
    const terms = spf[0].trim().split(/\s+/).slice(1);
    // Deliberately limited to the deployment's two supported templates, not an SPF evaluator.
    if (ip && terms.length === 2 && terms[0] === `ip4:${ip}` && terms[1] === '-all') result.spfAuthorization = 'verified';
    if (ip && terms.length === 2 && terms[0] === 'mx' && terms[1] === '-all' && result.address && mx.some(x => clean(x.exchange) === hostname)) result.spfAuthorization = 'verified';
  }
  result.dkimSelectors = selectors.filter((selector, i) => expectedKeys.get(selector) && dkim[i].some(parts => /^v=DKIM1;/i.test(parts.join('')) && publicKey(parts.join('')) === expectedKeys.get(selector)));
  result.dkim = selectors.length > 0 && result.dkimSelectors.length === selectors.length;
  return result;
}
