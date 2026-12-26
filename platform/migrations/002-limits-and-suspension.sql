ALTER TABLE mailboxes ADD COLUMN manual_suspended INTEGER NOT NULL DEFAULT 0;
UPDATE mailboxes SET manual_suspended=1 WHERE status='suspended' AND team_blocked=0;
ALTER TABLE organizations ADD COLUMN mailbox_limit INTEGER NOT NULL DEFAULT 25;
ALTER TABLE organizations ADD COLUMN domain_limit INTEGER NOT NULL DEFAULT 10;
ALTER TABLE organizations ADD COLUMN storage_limit_bytes INTEGER NOT NULL DEFAULT 268435456000;
