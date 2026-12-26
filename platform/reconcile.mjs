export const suspension = { '@type': 'Merge', enabledPermissions: {}, disabledPermissions: { authenticate: true, emailReceive: true, emailSend: true } };

export function createReconciler(store, host) {
  async function apply(id) {
    const claimed = store.one('INSERT INTO leases(resource,expires) VALUES(?,?) ON CONFLICT(resource) DO UPDATE SET expires=excluded.expires WHERE expires<? RETURNING resource', 'mailbox:' + id, Date.now() + 120000, Date.now());
    if (!claimed) return false;
    try {
      const box = store.one('SELECT * FROM mailboxes WHERE id=?', id);
      if (!box?.desired_json || !box.provider_id) return true;
      const desired = JSON.parse(box.desired_json);
      const blocked = Boolean(box.team_blocked || desired.suspended);
      await host.updateMailbox(box.provider_id, { ...desired.changes, permissions: blocked ? suspension : { '@type': 'Inherit' } });
      // A newer intent must survive a slow provider request.
      store.run('UPDATE mailboxes SET aliases_json=?,quota_bytes=?,manual_suspended=?,status=?,desired_json=NULL,sync_attempts=0,retry_at=0,error=NULL WHERE id=? AND desired_json=? AND team_blocked=?',
        JSON.stringify(desired.aliases), desired.quotaBytes, desired.suspended ? 1 : 0, blocked ? 'suspended' : 'active', id, box.desired_json, box.team_blocked);
      return true;
    } catch {
      const box = store.one('SELECT sync_attempts FROM mailboxes WHERE id=?', id);
      store.run('UPDATE mailboxes SET sync_attempts=sync_attempts+1,retry_at=?,error=? WHERE id=?', Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(box?.sync_attempts || 0, 7)), 'Mail server synchronization failed. Changes remain queued; check server access and retry.', id);
      return false;
    } finally { store.run('DELETE FROM leases WHERE resource=?', 'mailbox:' + id); }
  }
  function queue(box, desired) {
    store.run('UPDATE mailboxes SET desired_json=?,status=?,error=NULL,retry_at=0 WHERE id=?', JSON.stringify(desired), 'sync-pending', box.id);
    store.run('UPDATE sessions SET mail_auth=NULL,mailbox_id=NULL WHERE mailbox_id=?', box.id);
  }
  function current(box) {
    if (box.desired_json) return JSON.parse(box.desired_json);
    return { aliases: JSON.parse(box.aliases_json), quotaBytes: box.quota_bytes, suspended: Boolean(box.manual_suspended), changes: {} };
  }
  async function run(orgId) {
    const boxes = store.all('SELECT id FROM mailboxes WHERE desired_json IS NOT NULL AND provider_id IS NOT NULL AND retry_at<=?' + (orgId ? ' AND org_id=?' : '') + ' LIMIT 25', Date.now(), ...(orgId ? [orgId] : []));
    for (const box of boxes) await apply(box.id);
    return boxes.length;
  }
  return { apply, queue, current, run };
}
