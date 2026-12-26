import { createStore } from '../platform/store.mjs';
import { resolve } from 'node:path';
const [email, plan, boxes, domains, gigabytes] = process.argv.slice(2);
const limits = [boxes, domains, gigabytes].map(Number);
if (!email || !/^[a-z][a-z0-9-]{0,31}$/.test(plan || '') || limits.some(x => !Number.isSafeInteger(x) || x < 1) || !Number.isSafeInteger(limits[2] * 1073741824)) throw new Error('Usage: node scripts/set-entitlements.mjs owner@email plan mailboxLimit domainLimit storageGB');
const store = createStore(resolve(process.env.DATA_DIR || '.data', 'courier.sqlite'));
try {
  const user = store.one("SELECT * FROM users WHERE email=? AND role='owner'", email.toLowerCase());
  if (!user) throw new Error('Organization owner not found.');
  store.transaction(() => {
    const allocated = store.all('SELECT quota_bytes,desired_json FROM mailboxes WHERE org_id=?', user.org_id);
    const storage = allocated.reduce((sum, box) => sum + (box.desired_json ? JSON.parse(box.desired_json).quotaBytes : box.quota_bytes), 0);
    const domainCount = store.one('SELECT count(*) AS n FROM domains WHERE org_id=?', user.org_id).n;
    if (allocated.length > limits[0] || domainCount > limits[1] || storage > limits[2] * 1073741824) throw new Error('Limits cannot be lower than currently allocated resources.');
    store.run('UPDATE organizations SET plan=?,mailbox_limit=?,domain_limit=?,storage_limit_bytes=? WHERE id=?', plan, limits[0], limits[1], limits[2] * 1073741824, user.org_id);
    store.run('INSERT INTO audit VALUES(?,?,?,?,?,?)', crypto.randomUUID(), user.org_id, null, 'operator.entitlements-updated', plan, new Date().toISOString());
  });
  console.log('Organization entitlements updated. Deployment-wide limits still apply.');
} finally { store.close(); }
