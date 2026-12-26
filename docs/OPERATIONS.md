# Zavrill operations and release gates

This runbook accompanies [the Netcup installation guide](NETCUP.md). A passing application health check confirms the app and database, not internet mail delivery. Keep registration closed after initial owner creation. Keep the old Render service running until a verified cutover.

## Accounts and provisioning

Business Admin → Security supports contact-email verification, password changes, authenticator MFA and one-use recovery codes. Configure a contact address accessible independently of this mail server. Recovery links expire after 30 minutes, are stored only as hashes, and do not bypass MFA. Existing accounts must verify their contact email before email recovery works. MFA setup expires after ten minutes. Save recovery codes offline.

Create a dedicated notification mailbox on your Stalwart server. Configure `SMTP_HOST=mail`, `SMTP_PORT=465`, `SMTP_USER`, `NOTIFICATION_FROM`, and `secrets/smtp_password` in the combined deployment. TLS checks the public `MAIL_HOSTNAME`, even though Docker connects directly to the mail service. Recreate app after changes. SMTP 587 with required STARTTLS is also supported. Test verification, invitation and recovery delivery before onboarding customers. Submitted notification mail is not a guarantee of final delivery; inspect bounces and the queue. No external mail provider is required.

Mailbox passwords and business-account passwords are separate. Assigned users can rotate their mailbox password; administrators can reset organization mailbox passwords after confirming their own account password and MFA. Zavrill clears saved mailbox connections after rotation. Reauthenticate clients with the new password. Password changes do not promise revocation of separately issued mail app passwords or already established protocol sessions; verify and terminate those through Stalwart during a compromise response.

Team suspension revokes app sessions immediately and queues suspension of each assigned provider account. Pending changes block webmail locally, survive restarts, and retry every 30 seconds with exponential backoff up to one hour. Operations → Retry pending changes performs an immediate attempt. Until the provider acknowledges the change, external SMTP/IMAP access may remain possible; a pending suspension is an incident requiring attention. A separate mailbox suspension survives team restoration. Restoring access never restores old app sessions.

Aliases, quotas and mailbox suspension use durable desired state. Provisioning without a provider ID can be retried with Activate; re-enter the password because it is never persisted for retries. An existing matching provider mailbox has its intended password and quota reapplied. Do not use the provisioning API to import unrelated pre-existing accounts without reviewing ownership. Reconciliation leases prevent duplicate simultaneous provider updates. Mailbox usage is fetched from Stalwart's `usedDiskQuota`; an unknown value is displayed as unknown.

## Limits and abuse

Organization entitlements default to 25 mailboxes, 10 domains and 250 GiB allocated storage. The aggregate includes reserved mailboxes and pending changes. Deployment-wide mailbox/domain ceilings also apply. Operators can set manually managed plans using the app container:

```sh
docker compose exec -T -u node app node scripts/set-entitlements.mjs owner@customer.tld team 25 10 250
```

There is no payment processor, tax calculation, invoicing or automatic paid subscription activation. Do not sell an automatic billing workflow as implemented. The operator command records an audit event and refuses limits below existing allocations.

Webmail submission defaults to 100 attempts per user per hour and 1,000 per organization per day. Attempts are counted conservatively, including failed sends and retries. These app limits do not govern independent SMTP/JMAP clients. Apply and stage-test the Stalwart SMTP recipient throttle:

```sh
docker compose exec -T -u node app node scripts/configure-mail-policy.mjs
```

This reconciles one named authenticated SMTP throttle, defaulting to 100 recipient requests per account per hour. It preserves unrelated rules. Retain Stalwart's connection/authentication limits, require TLS and authentication on submission, forbid anonymous external relay, and apply appropriate server-wide JMAP/account resource limits. Review the pinned server's [inbound throttle schema](https://www.stalw.art/docs/ref/object/mta-inbound-throttle/) and [account controls](https://www.stalw.art/docs/auth/accounts/manage/) before rollout. Marketing traffic from Leadivor should have a separate sending domain/IP, explicit limits, suppression/unsubscribe handling and consent records; do not combine its reputation with business mail by default.

Route abuse@ and postmaster@ to a monitored operator mailbox. Assign a named incident owner and support contact. On suspected compromise: suspend the user and mailbox, check that pending synchronization reaches zero, rotate credentials, revoke independent app passwords/OAuth grants, terminate existing sessions as supported by the deployed server, preserve audit/queue evidence, and review recipients before releasing queued traffic. Re-enable only after validation. Publish the organization's actual acceptable-use, privacy, retention, deletion/export and support policies before accepting paying customers; do not invent SLA or recovery guarantees.

## Monitoring and alerts

Run `sudo node infra/netcup/monitor.mjs` on the host. It returns nonzero on failed app/database health, JMAP discovery, SMTP/submission TCP checks, SMTP/IMAP certificate validation, certificate expiry, disk threshold, queue size, forward-confirmed PTR, or stale offsite backup. Default queue warning threshold is 100 and disk warning threshold is 85%. Discovery HTTP 401 is expected on an authenticated server; port checks do not prove successful delivery. Monitor pending provisioning through Business Admin too.

Configure a root-owned HTTPS incident webhook in `/etc/zavrill/alert-url` (0600). `run-job.sh` posts only service/job/failure status and writes a system journal error. Webhook failure is logged by curl and does not mask the failed job. Use an independent external uptime monitor: a dead VPS cannot send its own alert. Test alert delivery, not merely the existence of its URL file.

## Encrypted backup and restore

Install restic on the host. Create `/etc/zavrill/restic.env` owned by root, mode 0600, with `RESTIC_REPOSITORY` pointing to off-host SFTP or object storage, `RESTIC_PASSWORD_FILE` pointing to a separate protected password file, and any repository access credentials. Initialize the repository once with restic and save its password/access recovery material independently of the VPS.

```sh
sudo sh infra/netcup/offsite-backup.sh
sudo sh infra/netcup/install-timers.sh
systemctl list-timers 'zavrill-*'
```

Cold backups stop services briefly, snapshot SQLite and Stalwart stores consistently, and restart previously running services even after errors. The wrapper uploads through encrypted restic, runs `restic check`, then records a freshness marker. It retains local snapshots; operators must establish and monitor disk retention and restic retention appropriate to their policy. Offsite backups include messages, secrets and private keys. Store access must be tightly restricted.

Timers run monitoring every five minutes, TLS synchronization hourly, and backup daily at 02:30 in the host timezone. Inspect `journalctl -u zavrill-backup.service`, `zavrill-tls.service`, and `zavrill-monitor.service`; run each once after installation. Certificate synchronization stages and validates a matching pair before stopping mail and restores the previous pair on installation/start failure. A server that cannot restart still needs operator intervention.

On an isolated replacement host, obtain the snapshot with `restic restore SNAPSHOT --target /secure/restore`. Check out the matching source revision into a fresh directory and run:

```sh
sudo sh infra/netcup/restore.sh /secure/restore/path/to/backups/TIMESTAMP
```

The command verifies checksums, refuses existing runtime directories/containers or nonempty target volumes, restores into stopped containers and never deletes an existing volume. It restores the backed-up Compose/Caddy configuration; inspect it and the immutable images before starting. Preserve `APP_SECRET` exactly. Keep restored-host mail blocked from the internet until users, folders, messages, attachments, passwords, MFA, queue and TLS are verified. Measure recovery time and data loss in a real rehearsal; no RPO/RTO is asserted by these scripts. CI rehearses container/SQLite restore, not a full live Stalwart store recovery.

## Upgrade and rollback

The private `.env` contains immutable Node, Caddy and Stalwart image references after `node infra/netcup/lock-images.mjs`. Run it intentionally in staging, test the resulting versions, and preserve the previous lock and source revision in the backup/change record. Production preflight rejects floating image references. The bootstrap Compose defaults remain floating to discover supported releases; those defaults are not an approved production lock.

Back up before upgrading. App schema migrations run transactionally and are tracked in `schema_migrations`. Never edit an applied migration or assume that deploying old code reverses schema changes. Roll back with the matching pre-upgrade database/configuration snapshot and image lock on stopped services. Rehearse the rollback before a customer migration. Review dependency and image security updates on a regular schedule; digest locking requires deliberate updates.

## Mail acceptance and launch evidence

Configure a protected GitHub `mail-acceptance` environment with staging `MAIL_SERVER_URL` and `MAIL_ADMIN_TOKEN`, then manually run the Real Stalwart staging acceptance workflow. Alternatively run `RUN_MAIL_ACCEPTANCE=true node scripts/mail-acceptance.mjs` with those variables on a trusted test machine. It creates a unique `.test` domain and mailbox, verifies creation/lookup, JMAP, SMTP, IMAP, credential rotation, aliases, provider quota persistence, local delivery and suspension/restoration, probes unauthenticated relay without sending DATA, and deletes its test objects. Do not point it at an unreviewed server. It sends mail only between its controlled local test addresses.

This suite requires a configured real server with publicly trusted HTTPS/SMTP/IMAP certificates. It is separate from mocked adapter/unit tests and does not run silently when credentials are absent. It does not prove external deliverability or revocation of already established protocol sessions. Test those explicitly before launch.

Record these final-domain checks in a release ticket: immutable images and source commit; DNS ownership, MX, sending address, forward/PTR match, published DKIM selectors, SPF authorization, DMARC; verified inbound and outbound mail with independent providers; Authentication-Results showing SPF/DKIM/DMARC alignment; TLS chain/hostname on 465/587/993 and HTTPS; rejected anonymous relay; real quota enforcement; held-session suspension behavior; automatic backup/renewal and alert delivery; offsite recovery on a replacement host; customer support and abuse contacts. Zavrill's DNS screen validates the two supported SPF templates (`mx -all` or the exact sending IPv4 `ip4:... -all`); complex SPF remains unverified rather than guessed. DNS success never sets external delivery verified.

Native store apps, integrated calendar/contacts and automatic billing are separate product work. Desktop/mobile currently use the installable PWA. A Netcup host, domain, private credentials and final delivery evidence are still needed for production activation.
