# Masjid View — Runbook (restore, secrets, incidents)

> For the owner, step by step. Spec: `_specs/90-PRD-maintenance.md` §4 and §13. Backups: `.github/workflows/backup.yml`.
> There is **one** Supabase project, `masjidview-dev` (ref `fiensjdqyitikskblagy`), and it **is production**. Nothing in this runbook writes to it except where a step says so in bold.

---

## 1. Restore (drill every 3 months, about 45 minutes)

The drill proves a backup can really be opened and restored. It restores into a **temporary new Supabase project**, never into production, then deletes it.

### 1.1 One-time setup on your PC
1. `age` is already installed (Step 0 / B2). Check: `age --version` shows v1.3 or newer; the key is a post-quantum one (`age1pq1…`), which older versions cannot read.
2. Install the PostgreSQL tools: `winget install PostgreSQL.PostgreSQL.17`. When the installer asks, untick everything except **Command Line Tools**. Then add `C:\Program Files\PostgreSQL\17\bin` to PATH (Start → "Edit the system environment variables" → Environment Variables → Path → New), and open a new PowerShell. Check: `psql --version`.
3. The project already has `npm run restore-check` (run it from the `masjid-tv` folder).

### 1.2 Get the latest backup
1. dash.cloudflare.com → **R2** → bucket `masjidview-backups` → folder `db/daily/`.
2. Download the newest file, `masjidview-db-YYYY-MM-DD.tar.gz.age`, into a new folder, e.g. `Documents\restore-drill\`.

### 1.3 Decrypt and unpack
In PowerShell, in that folder:
1. Put the private key there **temporarily**: copy it from the USB stick (`masjidview-backup.key`), or paste the 3 lines from your password manager into a new file with Notepad.
2. `age -d -i masjidview-backup.key -o backup.tar.gz masjidview-db-YYYY-MM-DD.tar.gz.age`
3. **Delete the key file now:** `Remove-Item masjidview-backup.key`
4. `tar -xzf backup.tar.gz`. You now have `roles.sql`, `schema.sql`, `data.sql`, `full.dump`, `counts.json`.

### 1.4 Restore into a temporary project
1. supabase.com → **New project** → name `masjidview-restore-drill`, any strong password (you will delete it), region **Northeast Asia (Seoul)**. If Supabase refuses because of the free-project limit, pause one other project for the drill.
2. In the new project: **Connect** → **Session pooler** → copy the URI and put the password in.
3. Run (one command; replace `<URI>`):
   ```
   psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql --file schema.sql --command "SET session_replication_role = replica" --file data.sql --dbname "<URI>"
   ```
   It is the restore command from Supabase's backup guide. A few "role already exists" notices are normal. If it stops with an ERROR, copy the error and ask Claude Code.

### 1.5 Check it
1. In the `masjid-tv` folder: `npm run restore-check -- --db "<URI of the DRILL project>" --counts "<folder>\counts.json"`
2. It prints every table with the count saved in the backup and the count restored. It must end with **RESTORE CHECK PASSED**. Supabase's own bookkeeping tables (migration history, sign-in sessions) may show "differs … not checked"; that is expected in a new project.
3. The check refuses the production URL by design.

### 1.6 Clean up
1. Supabase → the drill project → **Settings → General → Delete project**.
2. Delete the drill folder (it holds personal data in plain text): `Remove-Item -Recurse Documents\restore-drill`.
3. Record the drill: owner panel → Kesihatan → Tugasan → **Latihan pemulihan** (once the owner panel exists; until then note the date in your password manager entry).

### 1.7 Restoring production for real (only after a disaster)
Do **not** do this alone the first time: ask Claude Code to prepare the exact steps for the situation. In short: take a fresh backup of the broken state first (Actions → Nightly backup → Run workflow), decide between restoring single rows/tables (copy them from a drill-style temporary project) and a full restore into a new project (then point Cloudflare Pages' `NEXT_PUBLIC_SUPABASE_URL`/key at it and re-pair nothing: TVs keep their secrets only if the `screens` table is restored too).

---

## 2. Secrets (names and places only — never values here)

Keep every value in your password manager under **Masjid View / Ops**.

| Name | Where it lives | Used by | How to rotate |
|---|---|---|---|
| `PROD_DATABASE_URL` | GitHub secret | backup.yml | Supabase → Settings → Database → reset password, then update the URI in GitHub |
| `BACKUP_AGE_PUBLIC_KEY` | GitHub secret | backup.yml (encrypts) | New pair with `age-keygen`; keep the **old private key** for the old backups (30/400 days) |
| age **private** key | **Offline**: password manager + USB stick | restore only | **kehilangan = tidak boleh dipulihkan** (losing it cannot be undone: every backup becomes unreadable). Never in GitHub, Supabase or the repo |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT` | GitHub secrets | backup.yml | Cloudflare → R2 → Manage API tokens → new token (Object Read & Write, bucket `masjidview-backups` only) → update both → delete the old token |
| `SUPABASE_S3_ENDPOINT`, `SUPABASE_S3_REGION`, `SUPABASE_S3_KEY_ID`, `SUPABASE_S3_SECRET` | GitHub secrets | backup.yml (media mirror) | Supabase → Storage → S3 Configuration → new access key → update → revoke the old one |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | GitHub secrets | takwim.yml | Supabase → Settings → API keys → new secret key → update → revoke the old |
| `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | GitHub secrets | android-tv.yml | Not rotated. The keystore file itself: **kehilangan = tidak boleh dipulihkan** (no app update can be installed over the old one). Two offline copies |
| `RESEND_API_KEY`, `NOTIFY_FROM`, `APP_URL`, `OWNER_EMAIL` | Supabase → Edge Functions → Secrets | notify, usage-digest | Resend → API Keys → new key → update → delete the old |
| `CRON_SECRET` | Supabase function secret **and** Vault `cron_secret` (same value) | usage-digest (and ops-watch later) | Quarterly: new value in both places at once |
| `project_url` | Supabase Vault | the cron jobs | Changes only if the project changes |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Cloudflare Pages → Settings → Variables | the website build | Public by design; after a change, retry the latest deployment |
| `BACKUP_PASSPHRASE` | GitHub secret | the **old** weekly backup (until Dec 2026) | Keep in the password manager until 90 days after the last old backup, then delete the secret |
| `OPS_INGEST_SECRET` | Supabase function secret **and** GitHub secret (same value) | ops-ingest (receives reports from backup.yml, prayer-data.yml) | Quarterly: new value (`node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`) in both places at once |
| `OPS_INGEST_URL` | GitHub secret | backup.yml, prayer-data.yml | Not secret: `https://fiensjdqyitikskblagy.supabase.co/functions/v1/ops-ingest` |
| `TELEGRAM_BOT_TOKEN` | Supabase function secret | ops-watch | Full BotFather token (`123:AA…`, no `bot` prefix). `/revoke` in BotFather if it leaks. The chat id is `ops_settings.telegram_chat_id` (your own id from `getUpdates`, not the bot's) |
| `NEXT_PUBLIC_SENTRY_DSN` | Cloudflare Pages build variable (Plaintext, Production + Preview) | web (src/lib/monitoring.ts) | Public by design. Unset = no error tracking. Retry the deployment after changing it |
| `SENTRY_AUTH_TOKEN` | Cloudflare Pages build variable (**Secret**, Production + Preview) | scripts/sentry-sourcemaps.ts | Sentry org token, source-map upload only. Unset = build works, stack traces stay minified. `.map` files are always deleted from `out/` |
| `SENTRY_ORG`, `SENTRY_PROJECT` | Cloudflare Pages build variables (Plaintext) | scripts/sentry-sourcemaps.ts | `afiq-syazwan-razizad`, `masjidview-web` |
| `SENTRY_API_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_API_BASE` | Supabase function secrets | ops-watch (hourly issue count) | Personal token, scopes `event:read` + `project:read` only. The org is in the EU region: `SENTRY_API_BASE` = `https://de.sentry.io` |
| Later (Step U): `HC_PING_*` | GitHub / Supabase secrets | ops | Added with that step |

Quarterly (spec §13): rotate `CRON_SECRET` and `OPS_INGEST_SECRET`; check the free-tier limits still hold.

---

## 3. Incidents (what to do, in order)

### 3.1 The website is down (masjidview.my does not open)
1. Check from your phone on mobile data (not the masjid Wi-Fi).
2. Open https://www.cloudflarestatus.com: if Cloudflare has an incident, wait; TVs keep running offline from their cache.
3. Cloudflare dashboard → Workers & Pages → `masjid-tv` → Deployments: is the latest deployment **Failed**? Then the previous one is still live; ask Claude Code to fix the build.
4. If the site shows an error after a deploy, do 3.5 (rollback).

### 3.2 Supabase is down (admin cannot sign in or save; TVs show "Memuatkan kandungan…" only on first boot)
1. https://status.supabase.com. If Supabase has an incident, wait; paired TVs keep showing the last bundle offline.
2. Supabase dashboard → the project: is it **Paused** (free projects pause after a week with no activity)? Click **Restore project**.
3. Otherwise ask Claude Code to check the logs (Supabase → Logs).

### 3.3 All TVs are offline at once
Almost always our side, not theirs:
1. Open https://masjidview.my/tv/?local=1&debug=1 on your laptop. Does it show prayer times? If not → 3.1.
2. Admin → Skrin: are the screens "luar talian" everywhere? Check 3.2.
3. If a deploy happened in the last hour → 3.5 (rollback), then tell Claude Code which deploy.

### 3.4 One masjid's TV is offline
1. Admin (platform) → find the masjid → Skrin: when was it last seen?
2. Ask the AJK, in this order: is the TV on? Is the Wi-Fi working (phone on the same Wi-Fi)? Unplug the TV box for 10 seconds and plug back in.
3. Still offline: ask them to open the setup guide's troubleshooting table (`/panduan`), or re-pair the screen (Admin → Skrin → Pasangkan semula).

### 3.5 A bad deploy (something broke right after a push)
1. Cloudflare dashboard → Workers & Pages → `masjid-tv` → **Deployments**.
2. Find the last deployment that worked (before the bad one) → **⋯** → **Rollback to this deployment**. It is live within a minute.
3. TVs pick it up at their next reload (or within the day). Then ask Claude Code to fix the code on a branch; the next merge replaces the rollback.

### 3.6 A bad migration (the database change broke something)
1. Stop: do not run more SQL.
2. Run a backup of the current state now: GitHub → Actions → **Nightly backup** → Run workflow.
3. Ask Claude Code for a **fix-forward migration** first (like `0014_fix_check_function_grants.sql`, which fixed 0013 in one statement). Most problems are fixed that way without a restore.
4. Only if data was lost: section 1.7, with Claude Code.
