<?php

/*
 * Daily off-site backup to the client's own Google Drive.
 *
 * See docs/BACKUP_AND_DISASTER_RECOVERY.md at the repository root for the
 * Google Cloud / OAuth setup, the Hostinger cron line and the restore steps.
 * Nothing in here depends on a hosting provider's paid backup add-on: the
 * archives are produced by this app (pure PHP — no mysqldump/exec needed) and
 * shipped to Google Drive over its REST API.
 */

return [

    /*
     * When the scheduler runs the backup. `schedule:run` must be called every
     * minute by the host's cron for this to fire — see the docs.
     */
    'schedule_time' => env('BACKUP_SCHEDULE_TIME', '02:00'),
    'schedule_timezone' => env('BACKUP_SCHEDULE_TIMEZONE', 'Asia/Dhaka'),

    /* Short prefix on every archive name, e.g. bhuiyan-db-20261201-020000-r12.sql.gz */
    'filename_prefix' => env('BACKUP_FILENAME_PREFIX', 'bhuiyan'),

    /* Where archives are written on the server before/after upload. Never web-served. */
    'local_path' => env('BACKUP_LOCAL_PATH', storage_path('app/private/backups')),

    'retention' => [
        /* Verified backups kept on Google Drive. Never fewer than 1. */
        'drive_keep' => max(1, (int) env('BACKUP_RETENTION_DAYS', 30)),

        /*
         * Copies also kept on the server's own disk (fast re-download, and a
         * second copy if Drive is unreachable). Hosting disk is small, so this
         * is deliberately low. A copy that has not yet reached Drive is never
         * removed while it is the newest verified one.
         */
        'local_keep' => max(1, (int) env('BACKUP_LOCAL_KEEP', 3)),
    ],

    /* Base directory the file sources below are relative to. */
    'files_base' => env('BACKUP_FILES_BASE', storage_path('app')),

    /*
     * Uploaded business files to include, relative to files_base. The
     * backups directory itself is always excluded.
     */
    'file_sources' => array_values(array_filter(array_map('trim', explode(',', env(
        'BACKUP_FILE_SOURCES',
        'public,private',
    ))))),

    /*
     * Tables whose *rows* are left out of the dump (their structure is still
     * included, so a restore produces a working schema). These hold only
     * throwaway state — or, for backup_drive_connections, the Google refresh
     * token, which must never travel inside an archive that may be handed to
     * the client.
     */
    'exclude_table_data' => [
        'cache',
        'cache_locks',
        'sessions',
        'jobs',
        'job_batches',
        'failed_jobs',
        'personal_access_tokens',
        'backup_drive_connections',
    ],

    /*
     * Archives are encrypted (XChaCha20-Poly1305, App\Services\Backup\
     * BackupEncryptor) before they are uploaded or kept on disk, and a backup
     * refuses to run without a key. The key is NOT inside any backup: lose it
     * and the off-site copies cannot be read. Store a copy offline — see
     * docs/BACKUP_AND_DISASTER_RECOVERY.md.
     *
     *   key           base64:… (php artisan backup:generate-key)
     *   key_file      alternatively, path to a file holding that value, kept
     *                 outside the web root (e.g. /home/<user>/.bhuiyan-backup-key)
     *   previous_keys comma-separated old keys, so backups made before a key
     *                 rotation can still be decrypted
     */
    'encryption' => [
        'key' => env('BACKUP_ENCRYPTION_KEY'),
        'key_file' => env('BACKUP_ENCRYPTION_KEY_FILE'),
        'previous_keys' => env('BACKUP_PREVIOUS_ENCRYPTION_KEYS'),
    ],

    /* A run still "running" after this many minutes is treated as crashed. */
    'stale_after_minutes' => (int) env('BACKUP_STALE_AFTER_MINUTES', 180),

    /* Optional: email address told when a scheduled backup fails. */
    'notify_email' => env('BACKUP_NOTIFY_EMAIL'),

    'google' => [
        'client_id' => env('GOOGLE_DRIVE_CLIENT_ID'),
        'client_secret' => env('GOOGLE_DRIVE_CLIENT_SECRET'),

        /*
         * Must exactly match an "Authorized redirect URI" on the OAuth client.
         * Defaults to this backend's own callback route.
         */
        'redirect_uri' => env('GOOGLE_DRIVE_REDIRECT_URI', rtrim((string) env('APP_URL', 'http://localhost'), '/').'/backup/google/callback'),

        /*
         * Optional alternative to connecting through the Admin screen: a
         * refresh token obtained once by hand. When set it takes precedence
         * over the connection stored in the database.
         */
        'refresh_token' => env('GOOGLE_DRIVE_REFRESH_TOKEN'),

        /*
         * drive.file: the app can only see and touch files it created itself.
         * It cannot read anything else in the client's Drive, and it is a
         * non-sensitive scope, so no Google security review is required.
         */
        'scopes' => ['https://www.googleapis.com/auth/drive.file'],

        /* Top-level folder the app creates in the connected Drive. */
        'folder_name' => env('GOOGLE_DRIVE_FOLDER_NAME', 'Bhuiyan Industry Backups'),

        /* Resumable-upload chunk size — must be a multiple of 256 KiB. */
        'chunk_bytes' => 8 * 1024 * 1024,

        'max_attempts' => (int) env('GOOGLE_DRIVE_MAX_ATTEMPTS', 5),

        /* Headroom required beyond the archive size before uploading. */
        'free_space_margin' => 1.10,

        /* Where the browser lands after the Google consent screen. */
        'admin_return_url' => env('BACKUP_ADMIN_URL')
            ?: rtrim(trim(explode(',', (string) env('FRONTEND_URL', 'http://localhost:5173'))[0]), '/').'/backup',
    ],
];
