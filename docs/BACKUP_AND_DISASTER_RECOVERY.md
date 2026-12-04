# Backup & Disaster Recovery — Bhuiyan Industry

Every night at **02:00 Asia/Dhaka** the application backs up its whole database and all uploaded
files, verifies them, **encrypts them**, and uploads them to a **private folder in the company's own
Google Drive**. It does not use, and does not need, Hostinger's paid Daily Backup add-on.

| What | Where |
| --- | --- |
| Admin screen | **Backup console** at `/backup` (standalone page, not in the main app menu), Admin role only (`BACKUP_MANAGE`) |
| Configuration | `backend/config/backup.php`, `.env` keys below |
| Code | `backend/app/Services/Backup/`, `backend/app/Console/Commands/Backup*.php` |
| Commands | `backup:run`, `backup:restore`, `backup:decrypt`, `backup:generate-key` |
| Standalone decryptor | `docs/tools/decrypt-backup.php` (needs only PHP; no Laravel, no database) |

> ⚠️ **The encryption key is the one thing you must never lose.** It is deliberately *not* inside
> any backup. Without it, the copies in Google Drive cannot be read by anyone, including you.
> See section 3.

---

## 1. How a backup works

1. **Database dump.** Pure PHP, so no `exec`/`mysqldump` is needed. The dump is read inside one
   consistent snapshot, gzip-compressed, and verified: the full gzip stream is inflated with its CRC
   checked, header and footer markers must be present, and per-table row counts must match.
2. **Files archive.** Everything under `storage/app/public` and `storage/app/private`, excluding the
   backups folder, zipped with a `manifest.json` of per-file SHA-256 hashes. Every zip entry's CRC
   is re-checked.
3. **Encryption.** Each archive is encrypted with **XChaCha20-Poly1305** (libsodium
   `secretstream`, authenticated, in 1 MiB chunks). The encrypted file is then **decrypted again
   and compared** with the verified archive's SHA-256 before the plaintext is deleted. Only
   `….sql.gz.enc` and `….zip.enc` files are ever kept on disk or uploaded. Backup files and folders
   are created owner-only (`0600`/`0700`).
4. **Google Drive.** The app checks free space and does a resumable, retrying upload. It then
   re-reads each file's metadata from Drive and requires Drive's MD5 and size to equal its own. A
   mismatch deletes the bad copy and fails the run. Only then is the run marked **uploaded**, which
   is the sole definition of "latest verified backup".
5. **Retention** runs only after step 4 succeeds. It keeps the newest `BACKUP_RETENTION_DAYS`
   (default 30) on Drive and never removes the newest verified backup. The server keeps its newest
   `BACKUP_LOCAL_KEEP` (default 3). A server copy that never reached Drive is kept until a newer
   backup has.

Names carry date, time and run number (`bhuiyan-db-YYYYMMDD-HHMMSS-r<run>.sql.gz.enc`), and the
code refuses to overwrite an existing file.

**Left out on purpose:** the rows of `sessions`, `cache`, `cache_locks`, `jobs`, `failed_jobs`,
`personal_access_tokens` and `backup_drive_connections` (the Google credential). Their table
structure is still included. After a restore, everyone signs in again.

---

## 2. Security model

| Concern | How it is handled |
| --- | --- |
| Data at rest in Google Drive | Encrypted with a key Google never sees. A leaked Drive account or shared link exposes only ciphertext. |
| Tampering or corruption | Authenticated encryption: any changed, reordered, truncated or appended byte makes decryption fail. Nothing partial is ever written. |
| Encryption key | `BACKUP_ENCRYPTION_KEY` in `.env`, or a file named by `BACKUP_ENCRYPTION_KEY_FILE`. Both live outside the web root, never in the database, a backup, a log or an API response. The UI shows only a non-secret fingerprint (key id). |
| Google access | OAuth scope **`drive.file` only**: the app can see only files it created, nothing else in the Drive. The callback rejects a connection where that permission was unticked. |
| Google credentials | Client secret in `.env`. The refresh token is stored encrypted with `APP_KEY` and excluded from dumps. Access tokens are kept only in the server cache. None is ever sent to the browser. |
| Who can download | Only roles holding `BACKUP_MANAGE`, which is seeded to Admin only, and checked on every route server-side. |
| How downloads travel | Streamed by the server over the authenticated API: fetched (from local disk or Drive), checksum-checked, decrypted, then checked against the SHA-256 recorded at backup time. No Drive link is ever created or returned. |
| Audit | Every download is written to the immutable audit trail: who, when, IP, which backup, size, SHA-256, and source. |
| OAuth callback | Bound to the Admin who started it by a single-use, 10-minute `state` value. It is rate-limited. |

---

## 3. The encryption key: create, store, rotate, recover

**Create** (once, on the server):

```bash
php artisan backup:generate-key
# prints: BACKUP_ENCRYPTION_KEY=base64:…
```

**Store it in three places:**

1. The server's `backend/.env` (`BACKUP_ENCRYPTION_KEY=…`). Alternatively, put the value alone in a
   file outside `public_html`, e.g. `/home/<user>/.bhuiyan-backup-key` with `chmod 600`, and set
   `BACKUP_ENCRYPTION_KEY_FILE` to that path.
2. **A password manager** entry, e.g. "Bhuiyan Industry — backup encryption key", together with
   its key id (fingerprint) from the Backup console (`/backup`).
3. **A printed copy**, sealed and kept by the business owner (or in a safe). This is what makes the
   backups restorable if the server **and** the developer's accounts are both unavailable.

Do **not** store the key in Google Drive next to the backups. That would defeat the encryption.

**Check it:** the Backup console (`/backup`) shows the key fingerprint. Every history entry records which key id
encrypted it. When restoring, a wrong key is reported along with the key id the file needs.

**Rotate** (e.g. if someone who knew the key leaves):

1. `php artisan backup:generate-key`, and store the new key as above.
2. In `.env`, set the new `BACKUP_ENCRYPTION_KEY` and move the old one into
   `BACKUP_PREVIOUS_ENCRYPTION_KEYS` (comma-separated), so older backups remain downloadable.
3. Keep the old key's offline copy until all backups made with it have aged out of retention
   (30 days by default).

**Lost the key?** Backups made with it cannot be recovered. Generate a new key at once and run a
backup immediately, so a readable off-site copy exists again.

---

## 4. One-time setup

### 4.1 Google Cloud project and OAuth client (free, no billing account)

At <https://console.cloud.google.com>, signed in with the company Google account (the one whose Drive
will hold the backups):

1. **Create a project**, e.g. `bhuiyan-backups`. Billing is not needed.
2. **APIs & Services → Library → Google Drive API → Enable.**
3. **Google Auth Platform (OAuth consent screen):**
   - *Branding:* app name `Bhuiyan Industry Backup`, plus a support email.
   - *Audience:* **External** for Gmail, or **Internal** for a Google Workspace domain.
   - *Data access:* add only `https://www.googleapis.com/auth/drive.file`. It is non-sensitive,
     so no Google verification is needed.
   - **Publishing status → Publish app → "In production".** ⚠️ In *Testing*, Google expires
     refresh tokens after **7 days**. (Internal/Workspace apps have no Testing mode.)
4. **Clients → Create client → Web application.**
   *Authorized redirect URI:* `https://<backend-domain>/backup/google/callback`, which must
   equal `APP_URL` + `/backup/google/callback` exactly. Copy the **Client ID** and **Client secret**.

### 4.2 Environment variables (`backend/.env`)

```dotenv
APP_URL=https://<backend-domain>
APP_TIMEZONE=Asia/Dhaka
CACHE_STORE=database

BACKUP_ENCRYPTION_KEY=base64:…              # REQUIRED (or BACKUP_ENCRYPTION_KEY_FILE=…)
GOOGLE_DRIVE_CLIENT_ID=xxxx.apps.googleusercontent.com
GOOGLE_DRIVE_CLIENT_SECRET=xxxx

# Optional (defaults shown)
# BACKUP_PREVIOUS_ENCRYPTION_KEYS=
# GOOGLE_DRIVE_REDIRECT_URI=${APP_URL}/backup/google/callback
# GOOGLE_DRIVE_FOLDER_NAME="Bhuiyan Industry Backups"
# BACKUP_ADMIN_URL=https://<frontend>/backup
BACKUP_SCHEDULE_TIME=02:00
BACKUP_SCHEDULE_TIMEZONE=Asia/Dhaka
BACKUP_RETENTION_DAYS=30
BACKUP_LOCAL_KEEP=3
# BACKUP_NOTIFY_EMAIL=owner@example.com     # needs MAIL_* configured
```

Then: `php artisan migrate --force && php artisan config:cache`.

### 4.3 Connect Google Drive

1. Admin → open **`/backup`** → **Connect Google Drive**, choose the company account, and tick
   *"See, edit, create, and delete only the specific Google Drive files you use with this app"* →
   **Continue**.
2. The app creates `Bhuiyan Industry Backups/` with `Database/` and `Uploaded Files/` subfolders.
   They are private and not shared. Don't rename the files. If the folder is trashed or deleted,
   the app notices and creates a fresh one on the next run.
3. **Test connection.** This writes a small test file, reads its checksum back, deletes it, and
   reports the account and free space.
4. **Run backup now** and wait for **Uploaded & verified**.

Note: `drive.file` access is tied to *this OAuth client*. If you ever create a new client ID, the
app can no longer see the old folder, so it creates a new one. The old backups stay in the Drive,
readable with the key.

### 4.4 Hostinger cron

hPanel → **Advanced → Cron Jobs → Custom**, every minute (`* * * * *`):

```bash
cd /home/<user>/domains/<domain>/<path-to>/backend && /usr/bin/php artisan schedule:run >> /dev/null 2>&1
```

If `/usr/bin/php` is older than 8.2, use your plan's PHP 8.2+ binary (e.g. `/opt/alt/php83/usr/bin/php`).
For a single daily job instead: `0 20 * * *` (Hostinger runs on UTC, and 20:00 UTC = 02:00 Dhaka)
with `php artisan backup:run --trigger=scheduled`.

### 4.5 Cost

**No paid subscription.** The Google Cloud project, the Drive API and OAuth are free, and backups use
the account's free 15 GB of Drive storage (shared with Gmail and Photos). Today's full encrypted
backup is about 60 KB. Encryption uses PHP's bundled libsodium, so no service is involved.

---

## 5. Delivering the latest backup to the client

1. Admin → open **`/backup`** → **Download complete backup**.
2. The server takes the newest backup that **reached Drive and passed checksum verification**. It
   uses its local copy, or fetches the copy from Drive and checks MD5 and SHA-256, then **decrypts
   it server-side** and confirms it matches the archive verified at backup time.
3. You receive `bhuiyan-complete-backup-…-r<run>.zip`, containing the decrypted `.sql.gz` and
   `.zip`, `SHA256SUMS.txt`, and `README-RESTORE.txt`. The client can use these with standard
   tools and needs no key.
4. **This file is unencrypted business data.** Send it through a secure channel (in person,
   encrypted email, or a password-protected archive with the password sent separately), not a
   public link.
5. The download is recorded in the audit log and listed under **Recent backup downloads**.

---

## 6. Disaster recovery: restoring on a new server

### 6.1 Collect what you need

- The **encryption key** from its offline copy (section 3).
- The backup files:
  - If the app still runs: **Download complete backup**. These files are already decrypted, so skip 6.3.
  - Otherwise: at <https://drive.google.com>, open **Bhuiyan Industry Backups** and download the
    newest `….sql.gz.enc` from *Database*, plus the `….zip.enc` with the same date and run number
    from *Uploaded Files*.

### 6.2 Bring up the application

```bash
git clone <repo> && cd <repo>/backend
composer install --no-dev --optimize-autoloader
cp .env.example .env
#   DB_* → a new, EMPTY database
#   BACKUP_ENCRYPTION_KEY → the key from the offline copy
#   APP_KEY → the original if you have it, otherwise: php artisan key:generate
#   APP_URL, FRONTEND_URL, GOOGLE_DRIVE_* as in 4.2
```

### 6.3 Restore

```bash
php artisan backup:restore bhuiyan-db-….sql.gz.enc --files=bhuiyan-files-….zip.enc --force
php artisan migrate --force
php artisan storage:link
php artisan config:cache
```

`backup:restore` decrypts each file into a private temp file, authenticates it, verifies the dump
and every zip CRC, and checks each restored file against the manifest, all before touching the
database. It accepts already-decrypted `.sql.gz` / `.zip` files too.

**Without the application** (only PHP with sodium, plus the MySQL client):

```bash
BACKUP_ENCRYPTION_KEY='base64:…' php docs/tools/decrypt-backup.php bhuiyan-db-….sql.gz.enc
BACKUP_ENCRYPTION_KEY='base64:…' php docs/tools/decrypt-backup.php bhuiyan-files-….zip.enc
gunzip -c bhuiyan-db-….sql.gz | mysql -u USER -p NEW_DATABASE
unzip bhuiyan-files-….zip -x manifest.json -d storage/app/
```

Keep `docs/tools/decrypt-backup.php` with the printed key, too. It is one short file.

### 6.4 Finish

Point the frontend's `VITE_API_URL` at the new backend if it moved. Sign in, **Connect Google
Drive**, **Run backup now**, and add the cron job.

### 6.5 Rehearse safely

```bash
php artisan backup:restore storage/app/private/backups/database/<file>.sql.gz.enc \
    --files=storage/app/private/backups/files/<file>.zip.enc --files-target=/tmp/restore-check \
    --database=bhuiyan_restore_test --compare
```

This compares every table's rows and contents with live. It skips `backup_runs`, which always
differs because a backup records its own in-progress run.

---

## 7. Production deployment checklist

**Server and code**
- [ ] Web root (document root) is `backend/public`, **not** `backend/`. Otherwise `.env`, and with
      it the backup key, would be downloadable. Test this: `https://<backend>/.env` must return 404.
- [ ] PHP ≥ 8.2 with `pdo_mysql`, `zip`, `zlib`, `sodium` (`php -m`), for both web and CLI.
- [ ] `APP_ENV=production`, `APP_DEBUG=false`, HTTPS enforced.
- [ ] `php artisan migrate --force`, which adds the backup tables and grants `BACKUP_MANAGE` to Admin.
- [ ] `php artisan config:cache` after every `.env` change.

**Encryption key**
- [ ] `php artisan backup:generate-key`, then set `BACKUP_ENCRYPTION_KEY` (or the key file, `chmod 600`, outside `public_html`).
- [ ] Key and fingerprint saved in a password manager **and** as a sealed printed copy with the owner.
- [ ] the Backup console (`/backup`) shows a key fingerprint and no red "Backups are blocked" banner.

**Google**
- [ ] Drive API enabled; consent screen scope `drive.file` only; **published "In production"**.
- [ ] Web OAuth client redirect URI = `https://<backend>/backup/google/callback`.
- [ ] `GOOGLE_DRIVE_CLIENT_ID` / `GOOGLE_DRIVE_CLIENT_SECRET` set.
- [ ] Connected through the Backup console (`/backup`) with the **company** Google account, and **Test connection** is green.

**Schedule and alerts**
- [ ] Hostinger cron `schedule:run` every minute (or the daily alternative).
- [ ] `php artisan schedule:list` shows `backup:run` at `0 2 * * *` Asia/Dhaka.
- [ ] Optional: `BACKUP_NOTIFY_EMAIL` with working `MAIL_*`.

**Go-live proof** (the feature is active only after all of these pass)
- [ ] **Run backup now** → history shows **Uploaded & verified** with the *Encrypted* and *Drive* badges.
- [ ] In drive.google.com, both `.enc` files are in the folder. Opening one shows unreadable data, as it should.
- [ ] **Download complete backup** works, and the download appears in *Recent backup downloads*.
- [ ] Restore rehearsal (6.5) on the server reports all tables identical.
- [ ] Next morning: a *scheduled* run from 02:00 is in the history as **Uploaded & verified**.
- [ ] One week later: still uploading. This confirms the refresh token survives, i.e. the app is not in Testing mode.

---

## 8. Troubleshooting

| Symptom on the Backup console (`/backup`) | Fix |
| --- | --- |
| Red *Backups are blocked: no encryption key* | Section 3: generate, set and store the key. |
| *Backup encryption key is malformed* | The value must be exactly what `backup:generate-key` printed, `base64:` prefix included. |
| *encrypted with a different key (key id …)* | Put that key in `BACKUP_ENCRYPTION_KEY` or `BACKUP_PREVIOUS_ENCRYPTION_KEYS`. |
| *Server only — Drive not connected* | Connect Google Drive (4.3). |
| *Drive permission was not granted* | Reconnect and tick the Drive checkbox on Google's consent screen. |
| *authorization has expired or was revoked* | Consent screen still in Testing, access removed in the Google account, or unused for 6 months. Publish the app, then **Reconnect**. |
| *Not enough Google Drive storage* | Free space in that account, or lower `BACKUP_RETENTION_DAYS`. |
| *redirect_uri_mismatch* | The OAuth client's redirect URI must equal `APP_URL/backup/google/callback` exactly. |
| No 02:00 backup | The cron isn't running. Check the cron output in hPanel, `php artisan schedule:list`, or run `php artisan backup:run`. |
