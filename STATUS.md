# Current deployment readiness — 2026-12-25

Zavrill now includes recovery/email verification, authenticator MFA with replay protection and single-use recovery codes, mailbox password rotation, durable mailbox reconciliation and team suspension, independent manual suspension state, measured provider storage, organization entitlements and webmail sending limits. Business Admin exposes the new controls using the existing design. Webmail polls for updates and shows provider recipient delivery status when available.

Netcup preparation now includes immutable image locking enforced by production preflight, configured resource bounds and proxy headers/body limits, versioned transactional database migrations, SMTP notifications through the self-hosted mail server, staged TLS replacement/rollback, root systemd timers, disk/queue/TLS/DNS/backup monitoring and failure webhook support, encrypted offsite restic backup, and a fresh-host restore command that refuses existing installations. Read docs/OPERATIONS.md and the updated docs/NETCUP.md before deployment.

Validation: 35 automated tests pass locally, including production HTTP, migration of a legacy database, reconciliation across a restart, DNS boundaries, suspension failure/retry, manual suspension preservation, credential isolation, MFA/recovery and quota/rate limits. Build, JavaScript syntax, shell syntax and git diff checks pass. Linux GitHub Actions run 51885168438 passed all 35 tests, Compose/shell validation, both Caddy routes, production-container startup with file-mounted secrets, and cold backup/restore into isolated empty volumes. Docker is unavailable on this workstation. The initial browser request timed out, then browser access recovered: sign-in, the Security view, authenticator setup form, and Operations retry action were verified with a disposable local test account; no browser console errors were observed.

A separate manually invoked real-Stalwart staging acceptance workflow now covers management lookup/provisioning, JMAP, SMTP/IMAP login, password rotation, aliases, quota persistence, local SMTP delivery, suspension/restoration and relay rejection. It has NOT run: no Netcup/staging host or credentials have been supplied. Final domain registration/DNS/PTR, certificate issuance, internet delivery and authentication-header evidence, actual quota enforcement, held-session revocation, real offsite restore and incident-alert delivery remain launch gates. Automatic billing and native store apps are not implemented; entitlements are operator-managed and device apps remain PWAs.

The existing private Sites preview could not be updated: source credential creation returned `project_not_found` for the retained project identity. No replacement Site or audience change was made. GitHub publication and CI evidence are recorded below. Production mailbox settings now direct unconnected users to Zavrill Business Admin; Fastmail remains optional standalone compatibility. PWA shell cache version is v7.

---

# Zavrill Status

Updated November 25, 2026, America/Los_Angeles.

Version 2 expands the webmail app into a deployable business email platform. The application and API tests pass locally. Live email hosting still requires a mail-capable host, a selected domain, DNS, TLS, and mail-server credentials.

## Readiness

| Area | State | Evidence or dependency |
| --- | --- | --- |
| Business platform | Implemented and tested locally | Persistent organizations, accounts, roles, invitations, branding, domains, mailboxes, audit history, sessions, and password management. |
| Tenant boundaries | Tested | Cross-organization mutations and member administration rejected. Mailbox sessions are limited to assigned active users. |
| Domain onboarding | Implemented | DNS ownership verification gates provisioning. Includes MX/SPF/DMARC checks and generated DKIM zone display. |
| Mailbox administration | Implemented | Reservation, activation, assignment, aliases, quotas, suspension, encrypted sign-in, and provisioning recovery. |
| Webmail | Implemented | Inbox, folders, search, bulk actions, compose, replies, forwarding, Cc/Bcc, attachments, templates, and recovery drafts. |
| Desktop/mobile access | Installable PWA implemented | Manifest, icons, service worker shell cache, and installation controls. Mail APIs are excluded from caching. |
| Stalwart adapter | Mocked tests passed | Targets v1 management API and standard JMAP mail. Real server acceptance testing remains pending. |
| Test suite | Passed | 20 tests, including the production Node HTTP entrypoint with an isolated database. |
| Build and syntax | Passed | Worker build and modified JavaScript entrypoints checked. |
| Admin browser QA | Passed for checked flows | Registration, domain reservation, DNS instructions, branding, Apps screen, and branded webmail. Mobile document width matches viewport. |
| Docker and mail-stack QA | Application container deployed | Render built and started the app container. Stalwart startup, real mail, and mail-volume restoration remain pending. |
| Render account | Connected | User confirmed the Rankint360 workspace for deployment preparation. |
| Render application | Live and verified | https://courier-mail-sa4z.onrender.com. User approved the reviewed plan. Deployment dep-dc3gpkuq1p3s738qlft0 is live, with database health and public routes verified. |
| SMTP/IMAP host | Pending | A separate mail-capable host is required. Render public web services expose HTTP. |
| Domain and DNS | Pending | User will select the domain after the build. |
| Live mail | Pending | Mail host, credentials, DNS, TLS, and external send/receive verification required. |
| GitHub expansion update | Published and verified | All 41 files matched the local source at commit eae80374369b4da7e29543e411ddb41f232cf902. Follow-up records capture deployment planning. |

## Deliverables

- [Live business application](https://courier-mail-sa4z.onrender.com/admin)
- [Source repository](https://github.com/rankint360/CourierMail)
- [Private webmail preview](https://courier-webmail-jv.stonybrioche1.chatgpt.site)
- [Deployment guide](docs/DEPLOYMENT.md)
- [Render Blueprint](render.yaml)
- [Mail-host Compose stack](infra/compose.yaml)
- [Record Register](RECORD_REGISTER.md)

The private Sites preview serves the webmail/PWA and business portal deployment guidance. Persistent business APIs run on the Render/Node server with its own SQLite database. Standalone Fastmail compatibility remains available in the private preview.

## Live activation

1. Create the business owner account at the deployed application /admin screen.
2. Review the deployed business portal and install Zavrill on the desired devices.
3. Choose the domain and obtain a mail-capable host with a stable public IP and mail-port access.
4. Configure Stalwart, TLS, inbound/outbound rules, spam protection, and a management credential.
5. Set MAIL_SERVER_URL, MAIL_HOSTNAME, and MAIL_ADMIN_TOKEN on Render.
6. Verify domain ownership, activate hosting, publish MX/SPF/DKIM/DMARC and PTR, invite the team, and activate mailboxes.
7. Verify external mail, attachments, Sent placement, suspension, quotas, abuse limits, retries, backups, and restores.

## Current limits

Desktop/mobile delivery uses an installable web app. Signed native installers and app-store releases are not included. Automatic billing, account email verification, and MFA are not implemented. Mail engine initialization and backup restoration require the future live environment. This build has not been verified as a complete production email hosting service.

## Local commands

Requires Node.js 24+. Run npm start, npm test, and npm run build from the project root. Open /admin for business administration and / for webmail. Development state is stored in ignored .data/. Keep APP_SECRET stable in production.

Update this snapshot and the Record Register when deployment or verification advances.

## Deployment verification

Service srv-dc3gpkeq1p3s738qlehg runs in Ohio with a 1 GB persistent disk. Application commit eae80374369b4da7e29543e411ddb41f232cf902 is live. The public app, admin page, platform configuration/session routes, manifest, and icon returned HTTP 200. The health endpoint returned status ok with database true after one transient edge 520 response. The live admin sign-in screen was verified in the browser. Render log retrieval recovered after a temporary 503, and the error-log query returned no matching entries. Automatic Blueprint synchronization is disabled, while the service deploys code commits automatically. Documentation-only publication uses the skip-render marker.

## Combined Netcup preparation — 2026-11-26

Added infra/netcup with a single-host Docker Compose stack for Zavrill, Stalwart, and Caddy. It includes persistent application/mail storage, HTTPS routing, private bootstrap access, file-based secrets, setup and preflight tools, certificate synchronization, and cold backups. docs/NETCUP.md covers host preparation, DNS/PTR, mail TLS renewal, Stalwart setup, restore rehearsal, and preserving existing Render accounts during migration.

Local verification passed all 21 tests, the application build, shell syntax checks for the deployment scripts, and git diff checks. Docker is unavailable on this workstation. Added a Linux GitHub Actions workflow to validate Compose, both Caddy routes, and a built production container with mounted secrets. Its remote result is recorded separately when available.

Netcup deployment has not been applied. The server, final domain, DNS, certificate issuance, external mail delivery, and backup restoration still require live setup. Existing Render resources remain running. Registration defaults to disabled, and the public Stalwart route remains closed until initialization is complete.

## Netcup verification result

Published the combined deployment package in GitHub commit 56685d72b6699b8b6e29e1bed0f7a396319748d5. Linux Actions run 45814231972 completed successfully. All tests, Compose validation, shell syntax, both Caddy route modes, and the built production container with private mounted secrets passed. Certificate issuance, Stalwart initialization, external mail delivery, and full backup restoration require the actual host and domain.

## Zavrill brand selection — 2026-11-26

The user selected Zavrill as the platform brand. Updated webmail, administration, page metadata, PWA naming, hosted-provider display, new-organization branding defaults, package metadata, and current deployment guides. docs/BRAND.md records the display name, Business email descriptor, intended domain, and compatibility choices.

Existing database files, browser storage, sessions, Compose volumes, and DNS verification identifiers retain their established names. This preserves existing state during the rebrand. New shell caches use Zavrill naming and retire old shell caches on service-worker activation. Existing custom organization branding is preserved.

All 21 tests passed, the production build succeeded, JavaScript syntax checks passed, and git diff checks passed. Preview and GitHub publication verification are recorded below when complete. The selected domain has not been registered or connected by this work.

Zavrill preview publication succeeded. The existing owner-private preview URL is https://courier-webmail-jv.stonybrioche1.chatgpt.site. Deployment appgdep_6b08736d0400819188f0ed5cb3d9c3a9 serves source commit 9081b616f037298731e8c49c6c9a6c399930b869. Its display title is Zavrill. The repository and service URL identifiers retain their existing names.

## Zavrill live verification

GitHub application commit 53e9125aecfb8a454e6511e2fce945cb39a942e8 is live on Render deployment dep-dc4774i9lscs73dvoddg. Root webmail and /admin return HTTP 200 with Zavrill titles. The PWA manifest returns name Zavrill. /healthz returns HTTP 200, status ok, and database true. The live administration screen was visually verified in the browser.

Linux Actions run 45872319241 passed all tests, Compose and shell validation, both Caddy route modes, and production-container startup with file-mounted secrets. The owner-private Sites preview also published successfully. Domain registration, DNS connection, final Netcup activation, and live mail-delivery testing remain pending.


## Design system 1.0 — 2026-11-26

Created a Zavrill identity using ink navy #172B46, cobalt #3159D8, mint #C1EFDF, slate #52647B, and canvas #F5F7FB. The folded-Z logo references a letter crease and a direct communication route. Primary, inverse, and monochrome symbols plus outlined wordmarks are available as SVG. Browser and installable-app icons were regenerated.

The shared CSS tokens now power webmail, administration, and a visual reference at /design-system. The reference includes copyable swatches, logo downloads, typography, component states, forms, and usage guidance. docs/DESIGN_SYSTEM.md documents spacing, color roles, accessibility measurements, and asset use. Existing organization color choices remain intact.

All 21 tests passed, including HTTP coverage for every new public design asset. Build, JavaScript syntax, SVG XML, and git diff checks passed. Browser review covered desktop and 390 px mobile layouts, wordmarks, webmail, administration, and the copy-color interaction. Key default text contrast pairs measure 5.65:1 or higher. Publication results are recorded below when complete.


## Design system publication verification

GitHub application commit 09bd10254b3c95418b815e4688b6277749c57831 is live on Render deployment dep-dc47g8o473hc7398epc0. The public /design-system page, CSS tokens, SVG logo assets, PWA manifest, and database health endpoint returned HTTP 200 with the expected content. The published design-system page was visually verified in the browser.

Linux Actions run 45874964399 completed successfully. The private Sites preview also published successfully as deployment appgdep_6b087834b5508191a875a891c5ec5ee6 from Sites source 2c35b2aec79d03bd60fb5851d6231eae0e7fba95. No mail-provider, DNS, domain, or server-provisioning settings changed.


## Platform logo and favicon integration — 2026-11-26

Applied the outlined Zavrill SVG wordmark throughout default webmail and business administration. Dark sign-in panels use the inverse wordmark. Custom organization names retain their separate display. All HTML entrypoints now declare SVG, ICO, 32 px PNG, and 180 px Apple touch icons with cache versions. Updated the offline shell cache, asset serving, and icon exporter.

Browser inspection confirmed the wordmarks and favicon declarations. Added HTTP coverage for the new favicon routes and content types. Publication and final validation are recorded below when complete.


Platform branding is live from GitHub commit 04eeb146c82a601da5f5dfc42f7bc85d5042123c on Render deployment dep-dc47ostbedkc73d9ir80. Root and administration pages, ICO/PNG/Apple icons, and database health returned HTTP 200. Browser inspection confirmed the loaded SVG webmail wordmark and inverse sign-in logo at desktop and 390 px mobile widths. Linux Actions run 45877439183 succeeded. Private Sites deployment appgdep_6b087c869e488191819ff45ca54c043c also succeeded from Sites commit 408264a6e14073221f144740fc7644f1ed9fcbad. All 21 tests and the production build passed.


## Everyday inbox improvement — 2026-11-26

Reviewed the latest private Site, version 5, sourced from 408264a6e14073221f144740fc7644f1ed9fcbad. Selected unread triage as the most useful bounded improvement because the inbox already supports search, folders, composing, and bulk actions but lacks an unread-only view.

Added accessible All / Unread toggle buttons in the existing visual language. Filtering combines with folder, search, starred queries, and live pagination. Reading refreshes folder counts and removes newly read messages from unread results while retaining the open reader. Bulk selections are cleared on filter changes and pruned to visible results. Added clear unread-empty states and retained keyboard focus on the filter.

All 22 tests passed, including server-side unread query composition and pagination coverage. Browser checks covered filtering, combined search, opening and marking unread, bulk marking read, returning to All, and the 390 px mobile empty state. The selected design, logos, account behavior, and storage identifiers are preserved. Publication verification follows below when complete.


Unread triage is published as private Site version 6, deployment appgdep_6b0920d30e8c81918db0b79bcaa08ada, from Sites source e11b496afb55f80ee3de501eef7cab6c4b24115d. GitHub application commit bc048acf916bc8b9e40eb8f4d95630a9c4bad69b is live on Render deployment dep-dc4i1dg473hc739k6c90. Linux Actions run 45951011888 succeeded. Live application assets and database health returned HTTP 200. Browser verification confirmed the published Unread toggle filters the live app's demo inbox correctly. Connected-provider filter composition is covered by mocked JMAP tests; no external mailbox was connected for this review.


## Netcup readiness publication evidence — 2026-12-25

Application source is pushed to GitHub commit b88962fa13fd2bb746e7afca059e3ea9c092174b. Its complete source tree matches the local tree f68da6c2baa504ea53fc1f616dae7fd8d1a42d75. [Linux validation and restore rehearsal](https://github.com/rankint360/CourierMail/actions/runs/51885168438) succeeded. Follow-up commit 6b3c0f672a46ca468f401af9aa41d609ffa1c804 strengthens DKIM checks to require the server-generated public key, validates a single DMARC policy, and records browser QA. Its [Linux validation](https://github.com/rankint360/CourierMail/actions/runs/51885430274) also passed, including the restore rehearsal. The final provider-label/cache update passes all 35 local tests; its publication result is recorded below.

Final application commit **5519ca9523c81980bf14192ed87512fec96aff41** passed [Linux CI run 51885634822](https://github.com/rankint360/CourierMail/actions/runs/51885634822), including all 35 tests, Compose/shell/Caddy validation, production-container startup and isolated cold-backup restore. Its source tree 9f0d3419cbe4894a068c2bab5c25b7b223008f91 matches the complete local tree. Browser QA confirmed that an unconnected production mailbox directs users to Zavrill Business Admin and explicitly identifies Fastmail as optional. The disposable preview server and browser tab were closed after testing. No Netcup server was provisioned, DNS changed, real mail sent, or existing Render service removed. The real Stalwart acceptance suite and final-domain launch gates above remain pending.
