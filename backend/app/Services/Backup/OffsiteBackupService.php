<?php

namespace App\Services\Backup;

use App\Models\BackupDriveConnection;
use App\Models\BackupRun;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use RuntimeException;
use Throwable;
use ZipArchive;

/**
 * The daily off-site backup, end to end:
 *
 *   1. dump the database   → <prefix>-db-YYYYMMDD-HHMMSS-r<id>.sql.gz
 *   2. zip uploaded files  → <prefix>-files-YYYYMMDD-HHMMSS-r<id>.zip
 *   3. verify both archives locally          (status: verified)
 *   4. check Drive free space, upload both, compare Drive's MD5 with ours
 *                                            (status: uploaded)
 *   5. only then apply retention — the newest verified backup is never
 *      removed before a newer one has been uploaded and verified.
 *
 * Names carry the run id as well as the timestamp, and creation refuses to
 * replace an existing file, so no backup can ever overwrite another.
 */
class OffsiteBackupService
{
    private const LOCK = 'backup:run';

    public function __construct(
        private DatabaseDumper $dumper,
        private FilesArchiver $archiver,
        private BackupVerifier $verifier,
        private GoogleDriveClient $drive,
        private BackupEncryptor $encryptor,
    ) {}

    // =================================================================== run

    public function run(string $trigger, ?int $userId = null): BackupRun
    {
        $lock = Cache::lock(self::LOCK, 4 * 3600);
        if (! $lock->get()) {
            throw new BackupInProgressException('A backup is already running.');
        }

        try {
            $this->markStaleRuns();

            $run = BackupRun::create([
                'trigger' => $trigger,
                'triggered_by_user_id' => $userId,
                'status' => BackupRun::STATUS_RUNNING,
                'started_at' => now(),
                'upload_status' => 'pending',
            ]);

            // Every archive, temp file and directory this run creates is
            // readable by the application's own user only (shared hosting).
            $umask = umask(0077);
            try {
                return $this->execute($run);
            } finally {
                umask($umask);
            }
        } finally {
            $lock->release();
        }
    }

    public function isRunning(): bool
    {
        return BackupRun::where('status', BackupRun::STATUS_RUNNING)
            ->where('started_at', '>', now()->subMinutes((int) config('backup.stale_after_minutes', 180)))
            ->exists();
    }

    private function execute(BackupRun $run): BackupRun
    {
        @set_time_limit(0);
        @ignore_user_abort(true);

        $stamp = $run->started_at->copy()->timezone(config('app.timezone'))->format('Ymd-His');
        $prefix = config('backup.filename_prefix', 'bhuiyan');
        // Only the encrypted form is ever kept or uploaded.
        $dbName = "{$prefix}-db-{$stamp}-r{$run->id}.sql.gz.enc";
        $filesName = "{$prefix}-files-{$stamp}-r{$run->id}.zip.enc";
        $dbPath = $this->localPath(BackupRun::KIND_DATABASE, $dbName);
        $filesPath = $this->localPath(BackupRun::KIND_FILES, $filesName);
        $dbPlain = $this->tmpPath(substr($dbName, 0, -4));
        $filesPlain = $this->tmpPath(substr($filesName, 0, -4));
        $stage = 'encryption';

        try {
            // Refuse to start rather than produce something that cannot leave the server.
            $this->encryptor->assertConfigured();
            foreach ([$dbPath, $filesPath] as $path) {
                if (file_exists($path)) {
                    throw new RuntimeException('Refusing to overwrite existing backup '.basename($path));
                }
            }

            // ---- 1. database
            $stage = 'database';
            $run->appendLog('Dumping database');
            $dump = $this->dumper->dump($dbPlain, config('backup.exclude_table_data', []));
            $this->verifier->verifyDatabaseDump($dbPlain, $dump['per_table']);
            $run->fill([
                'db_tables' => $dump['tables'],
                'db_rows' => $dump['rows'],
                'db_plain_sha256' => hash_file('sha256', $dbPlain),
                'db_plain_size' => filesize($dbPlain),
            ]);
            $run->appendLog("Database dump verified: {$dump['tables']} tables, {$dump['rows']} rows");

            // ---- 2. files
            $stage = 'files';
            $run->appendLog('Archiving uploaded files');
            $archive = $this->archiver->archive($filesPlain, config('backup.files_base', storage_path('app')), config('backup.file_sources', []), $this->root());
            $this->verifier->verifyFilesArchive($filesPlain, $archive['files'] + 1);
            $run->fill([
                'files_count' => $archive['files'],
                'files_plain_sha256' => hash_file('sha256', $filesPlain),
                'files_plain_size' => filesize($filesPlain),
            ]);
            $run->appendLog("Files archive verified: {$archive['files']} files");

            // ---- 3. encrypt, and prove the ciphertext decrypts back to the verified archives
            $stage = 'encryption';
            foreach ([[$dbPlain, $dbPath, 'db'], [$filesPlain, $filesPath, 'files']] as [$plain, $enc, $col]) {
                $keyId = $this->encryptor->encrypt($plain, $enc);
                if ($this->encryptor->decrypt($enc) !== $run->{"{$col}_plain_sha256"}) {
                    throw new RuntimeException("Encrypted {$col} archive did not decrypt back to the original.");
                }
                $run->fill([
                    "{$col}_filename" => basename($enc),
                    "{$col}_size" => filesize($enc),
                    "{$col}_sha256" => hash_file('sha256', $enc),
                    "{$col}_md5" => md5_file($enc),
                    'encryption_key_id' => $keyId,
                ]);
                @unlink($plain);
            }
            $run->fill(['status' => BackupRun::STATUS_VERIFIED, 'verified_at' => now()]);
            $run->appendLog('Archives encrypted (XChaCha20-Poly1305, key '.$run->encryption_key_id.') and decryption verified');
            $run->save();
        } catch (Throwable $e) {
            @unlink($dbPlain);
            @unlink($filesPlain);
            if ($run->status !== BackupRun::STATUS_VERIFIED) {
                // An unverified archive is worthless — never leave it looking like a backup.
                @unlink($dbPath);
                @unlink($filesPath);
            }

            return $this->fail($run, $stage, $e);
        }

        // ---- 4. off-site upload (encrypted files only)
        if (! $this->drive->isConnected()) {
            $run->fill([
                'upload_status' => 'not_configured',
                'failed_stage' => 'upload',
                'error' => 'Google Drive is not connected — this backup exists on the server only and is NOT off-site.',
                'finished_at' => now(),
            ]);
            $run->appendLog('Upload skipped: Google Drive not connected');
            $run->save();
            $this->applyLocalRetention();
            $this->notifyFailure($run);

            return $run;
        }

        try {
            $this->upload($run, $dbPath, $filesPath);
        } catch (Throwable $e) {
            $run->upload_status = 'failed';

            return $this->fail($run, 'upload', $e, keepStatus: true);
        }

        // ---- 5. retention, strictly after a verified upload
        try {
            $this->applyDriveRetention();
        } catch (Throwable $e) {
            // Retention is housekeeping; the backup itself succeeded.
            $run->appendLog('Retention warning: '.$e->getMessage());
            Log::warning('Backup retention failed', ['error' => $e->getMessage()]);
        }
        $this->applyLocalRetention();

        $run->finished_at = now();
        $run->save();
        Log::info('Backup uploaded and verified', ['run' => $run->id, 'size' => $run->totalSize()]);

        return $run;
    }

    private function upload(BackupRun $run, string $dbPath, string $filesPath): void
    {
        $stageAttempts = 2;

        for ($attempt = 1; ; $attempt++) {
            $run->upload_attempts = $attempt;
            $run->appendLog("Uploading to Google Drive (attempt {$attempt})");
            $run->save();

            try {
                $folders = $this->folders();
                $this->ensureSpace($run->totalSize(), $run);

                if (! $run->drive_db_file_id) {
                    $run->drive_db_file_id = $this->uploadOne($run, BackupRun::KIND_DATABASE, $dbPath, $folders['db'], 'application/octet-stream');
                    $run->save();
                }
                if (! $run->drive_files_file_id) {
                    $run->drive_files_file_id = $this->uploadOne($run, BackupRun::KIND_FILES, $filesPath, $folders['files'], 'application/octet-stream');
                    $run->save();
                }

                $run->fill([
                    'status' => BackupRun::STATUS_UPLOADED,
                    'upload_status' => 'uploaded',
                    'uploaded_at' => now(),
                    'failed_stage' => null,
                    'error' => null,
                ]);
                $run->appendLog('Both archives uploaded; Drive checksums match');
                $run->save();

                return;
            } catch (DriveAuthException $e) {
                throw $e; // retrying cannot fix revoked credentials
            } catch (InsufficientDriveSpaceException $e) {
                throw $e;
            } catch (Throwable $e) {
                $run->appendLog('Upload attempt failed: '.$e->getMessage());
                $run->save();
                // A folder deleted by hand in Drive would fail every attempt; look it up again.
                $this->forgetFolders();
                if ($attempt >= $stageAttempts) {
                    throw $e;
                }
            }
        }
    }

    /** Uploads one archive and proves Drive holds exactly the bytes we hold. */
    private function uploadOne(BackupRun $run, string $kind, string $path, string $folderId, string $mime): string
    {
        $sha = $run->sha256For($kind);
        $result = $this->drive->upload(
            $path,
            basename($path),
            $folderId,
            $mime,
            "Bhuiyan Industry {$kind} backup, run #{$run->id}, ".$run->started_at->toIso8601String()
                .($run->isEncrypted() ? " — encrypted (key id {$run->encryption_key_id})" : '')." — SHA-256 {$sha}",
            ['bhuiyan_backup_run' => (string) $run->id, 'bhuiyan_backup_kind' => $kind, 'sha256' => $sha],
        );

        // Re-read the metadata rather than trusting the upload response alone.
        $remote = $this->drive->getFile($result['id']);
        $expectedMd5 = $run->md5For($kind);
        $expectedSize = filesize($path);

        if (! $remote || $remote['trashed'] || $remote['md5Checksum'] !== $expectedMd5 || $remote['size'] !== $expectedSize) {
            $this->drive->delete($result['id']);
            throw new DriveException(sprintf(
                'Verification failed for the uploaded %s archive (Drive md5 %s / %d bytes, expected %s / %d bytes).',
                $kind, $remote['md5Checksum'] ?? 'none', $remote['size'] ?? 0, $expectedMd5, $expectedSize,
            ));
        }

        $run->appendLog("Uploaded {$kind} archive to Drive and verified MD5");

        return $result['id'];
    }

    private function ensureSpace(int $bytes, BackupRun $run): void
    {
        $needed = (int) ceil($bytes * (float) config('backup.google.free_space_margin', 1.1));
        $about = $this->drive->about();

        if ($about['free'] === null || $about['free'] >= $needed) {
            return;
        }

        // Make room only from backups that retention would remove anyway once
        // this run succeeds — never the newest verified one.
        $keepAfter = max(1, (int) config('backup.retention.drive_keep') - 1);
        $candidates = BackupRun::deliverable()->orderByDesc('uploaded_at')->orderByDesc('id')->get()->slice($keepAfter)->reverse();
        foreach ($candidates as $old) {
            $this->purgeFromDrive($old, 'to free space for a newer backup');
            $about = $this->drive->about();
            if ($about['free'] >= $needed) {
                $run->appendLog('Freed Drive space by removing backups beyond retention');

                return;
            }
        }

        throw new InsufficientDriveSpaceException(sprintf(
            'Not enough Google Drive storage: %s free, %s needed. Free up space in Google Drive or lower BACKUP_RETENTION_DAYS.',
            self::humanBytes($about['free']), self::humanBytes($needed),
        ));
    }

    private function fail(BackupRun $run, string $stage, Throwable $e, bool $keepStatus = false): BackupRun
    {
        if (! $keepStatus) {
            $run->status = BackupRun::STATUS_FAILED;
        }
        $run->failed_stage = $stage;
        $run->error = mb_substr($e->getMessage(), 0, 2000);
        $run->finished_at = now();
        $run->appendLog("Failed at {$stage}: ".$e->getMessage());
        $run->save();

        if ($e instanceof DriveAuthException) {
            BackupDriveConnection::current()?->update(['last_error' => mb_substr($e->getMessage(), 0, 250)]);
        }

        Log::error('Backup failed', ['run' => $run->id, 'stage' => $stage, 'error' => $e->getMessage()]);
        $this->notifyFailure($run);

        return $run;
    }

    private function notifyFailure(BackupRun $run): void
    {
        $to = config('backup.notify_email');
        if (! $to) {
            return;
        }

        try {
            Mail::raw(
                "Bhuiyan Industry backup run #{$run->id} did not complete off-site.\n\n"
                ."Stage: {$run->failed_stage}\nReason: {$run->error}\n\n"
                .'Open the Backup console (/backup) for details.',
                fn ($m) => $m->to($to)->subject('[Bhuiyan Industry] Backup problem — run #'.$run->id),
            );
        } catch (Throwable $e) {
            Log::warning('Could not send backup failure email', ['error' => $e->getMessage()]);
        }
    }

    private function markStaleRuns(): void
    {
        BackupRun::where('status', BackupRun::STATUS_RUNNING)
            ->where('started_at', '<', now()->subMinutes((int) config('backup.stale_after_minutes', 180)))
            ->update([
                'status' => BackupRun::STATUS_FAILED,
                'failed_stage' => 'interrupted',
                'error' => 'The backup process stopped before finishing (server restart or timeout).',
                'finished_at' => now(),
            ]);
    }

    // ============================================================ retention

    /** Keeps the newest `drive_keep` uploaded backups on Drive; removes older ones. */
    public function applyDriveRetention(): int
    {
        $keep = max(1, (int) config('backup.retention.drive_keep'));
        $old = BackupRun::deliverable()->orderByDesc('uploaded_at')->orderByDesc('id')->get()->slice($keep);

        foreach ($old as $run) {
            $this->purgeFromDrive($run, 'retention');
        }

        return $old->count();
    }

    private function purgeFromDrive(BackupRun $run, string $why): void
    {
        $latest = BackupRun::latestDeliverable();
        if ($latest && $latest->is($run)) {
            return; // never the newest verified backup
        }

        $this->drive->delete($run->drive_db_file_id);
        $this->drive->delete($run->drive_files_file_id);
        $run->drive_purged_at = now();
        $run->appendLog("Removed from Google Drive ({$why})");
        $run->save();
    }

    /**
     * Keeps the newest `local_keep` server-side copies. A run whose archives
     * are not on Drive is only removed if a newer run IS on Drive — the
     * server copy may be the only one.
     */
    public function applyLocalRetention(): void
    {
        $keep = max(1, (int) config('backup.retention.local_keep'));
        $withLocal = BackupRun::whereIn('status', [BackupRun::STATUS_VERIFIED, BackupRun::STATUS_UPLOADED])
            ->whereNull('local_purged_at')
            ->orderByDesc('started_at')->orderByDesc('id')
            ->get();
        $latestUploaded = BackupRun::latestDeliverable();

        foreach ($withLocal->slice($keep) as $run) {
            $safe = $run->status === BackupRun::STATUS_UPLOADED
                || ($latestUploaded && $latestUploaded->started_at->gt($run->started_at));
            if (! $safe) {
                continue;
            }

            @unlink($this->localPath(BackupRun::KIND_DATABASE, (string) $run->db_filename));
            @unlink($this->localPath(BackupRun::KIND_FILES, (string) $run->files_filename));
            $run->local_purged_at = now();
            $run->save();
        }
    }

    // ============================================================= download

    /**
     * Produces a verified local file for a backup, ready to stream to the
     * Admin's browser. Uses the server copy when it is present and its
     * SHA-256 still matches; otherwise fetches it from Drive server-side
     * (no Drive link is ever handed to the browser) and checks MD5 + SHA-256.
     *
     * @return array{path: string, filename: string, source: string, temporary: bool, sha256: string, size: int}
     */
    public function prepareDownload(BackupRun $run, string $kind): array
    {
        $umask = umask(0077); // decrypted temp copies: owner-only
        try {
            return $this->prepareDownloadUnmasked($run, $kind);
        } finally {
            umask($umask);
        }
    }

    private function prepareDownloadUnmasked(BackupRun $run, string $kind): array
    {
        if (! in_array($run->status, [BackupRun::STATUS_VERIFIED, BackupRun::STATUS_UPLOADED], true)) {
            throw new RuntimeException('This backup did not complete and cannot be downloaded.');
        }

        if ($kind === 'bundle') {
            return $this->bundle($run);
        }

        $stored = $this->fetchStored($run, $kind);
        if (! $run->isEncrypted()) {
            return $stored; // a run from before encryption was introduced
        }

        // Decrypt server-side; the browser receives the verified archive, never the key.
        $plainName = $run->plainFilenameFor($kind);
        $tmp = $this->tmpPath($plainName);
        try {
            if ($this->encryptor->decrypt($stored['path'], $tmp) !== $run->plainSha256For($kind)) {
                throw new RuntimeException('The decrypted backup does not match the archive that was verified at backup time.');
            }
        } catch (Throwable $e) {
            @unlink($tmp);
            throw $e;
        } finally {
            if ($stored['temporary']) {
                @unlink($stored['path']);
            }
        }

        return [
            'path' => $tmp,
            'filename' => $plainName,
            'source' => $stored['source'],
            'temporary' => true,
            'sha256' => $run->plainSha256For($kind),
            'size' => filesize($tmp),
        ];
    }

    /**
     * The stored artifact exactly as uploaded (encrypted for current runs):
     * the server copy if its SHA-256 still matches, otherwise fetched from
     * Drive and checked against the recorded MD5 and SHA-256.
     *
     * @return array{path: string, filename: string, source: string, temporary: bool, sha256: string, size: int}
     */
    private function fetchStored(BackupRun $run, string $kind): array
    {
        $filename = $run->filenameFor($kind);
        $local = $this->localPath($kind, (string) $filename);
        $sha = $run->sha256For($kind);

        if (! $run->local_purged_at && is_file($local) && hash_file('sha256', $local) === $sha) {
            return ['path' => $local, 'filename' => $filename, 'source' => 'server', 'temporary' => false, 'sha256' => $sha, 'size' => filesize($local)];
        }

        $driveId = $run->driveIdFor($kind);
        if (! $driveId || $run->drive_purged_at) {
            throw new RuntimeException('No verified copy of this backup is available any more (removed by retention).');
        }

        $tmp = $this->tmpPath($filename);
        try {
            $this->drive->download($driveId, $tmp);
            if (md5_file($tmp) !== $run->md5For($kind) || hash_file('sha256', $tmp) !== $sha) {
                throw new RuntimeException('The copy downloaded from Google Drive failed checksum verification.');
            }
        } catch (Throwable $e) {
            @unlink($tmp);
            throw $e;
        }

        return ['path' => $tmp, 'filename' => $filename, 'source' => 'google_drive', 'temporary' => true, 'sha256' => $sha, 'size' => filesize($tmp)];
    }

    /** One zip holding both archives, their checksums and the restore steps — what the client receives. */
    private function bundle(BackupRun $run): array
    {
        $parts = [];
        $zipPath = null;

        try {
            foreach ([BackupRun::KIND_DATABASE, BackupRun::KIND_FILES] as $kind) {
                $parts[$kind] = $this->prepareDownload($run, $kind);
            }

            $stamp = $run->started_at->copy()->timezone(config('app.timezone'))->format('Ymd-His');
            $filename = config('backup.filename_prefix', 'bhuiyan')."-complete-backup-{$stamp}-r{$run->id}.zip";
            $zipPath = $this->tmpPath($filename);

            $zip = new ZipArchive;
            if ($zip->open($zipPath, ZipArchive::CREATE | ZipArchive::EXCL) !== true) {
                throw new RuntimeException('Could not create the download bundle.');
            }
            $sums = '';
            foreach ($parts as $part) {
                $zip->addFile($part['path'], $part['filename']);
                $zip->setCompressionName($part['filename'], ZipArchive::CM_STORE); // already compressed
                $sums .= "{$part['sha256']}  {$part['filename']}\n";
            }
            $zip->addFromString('SHA256SUMS.txt', $sums);
            $zip->addFromString('README-RESTORE.txt', $this->restoreReadme($run, $parts));
            if (! $zip->close()) {
                throw new RuntimeException('Could not finalise the download bundle.');
            }
        } finally {
            foreach ($parts as $part) {
                if ($part['temporary']) {
                    @unlink($part['path']);
                }
            }
        }

        return [
            'path' => $zipPath,
            'filename' => $filename,
            'source' => implode('+', array_unique(array_column($parts, 'source'))),
            'temporary' => true,
            'sha256' => hash_file('sha256', $zipPath),
            'size' => filesize($zipPath),
        ];
    }

    private function restoreReadme(BackupRun $run, array $parts): string
    {
        $db = $parts[BackupRun::KIND_DATABASE]['filename'];
        $files = $parts[BackupRun::KIND_FILES]['filename'];
        $local = $run->started_at->copy()->timezone(config('app.timezone'))->toDayDateTimeString();
        $iso = $run->started_at->toIso8601String();

        return <<<TXT
        Bhuiyan Industry — complete backup
        ==================================
        Backup run:   #{$run->id}
        Taken at:     {$local} ({$iso})
        Database:     {$db}  ({$run->db_tables} tables, {$run->db_rows} rows)
        Files:        {$files}  ({$run->files_count} files)

        Checksums are in SHA256SUMS.txt (verify with: shasum -a 256 -c SHA256SUMS.txt).

        Restore onto a fresh copy of the application (full guide: docs/BACKUP_AND_DISASTER_RECOVERY.md):

          php artisan backup:restore {$db} --files={$files}

        Or with standard tools only:

          gunzip -c {$db} | mysql -u USER -p DATABASE_NAME
          unzip {$files} -x manifest.json -d storage/app/

        TXT;
    }

    // ================================================================ drive

    /** @return array{root: string, db: string, files: string} */
    public function folders(): array
    {
        $conn = BackupDriveConnection::current();
        $known = $conn && $conn->root_folder_id && $conn->db_folder_id && $conn->files_folder_id
            ? ['root' => $conn->root_folder_id, 'db' => $conn->db_folder_id, 'files' => $conn->files_folder_id]
            : (! $conn ? Cache::get('backup:drive-folders') : null);

        // A remembered folder may since have been trashed or deleted in Drive;
        // uploading into it would hide the backup in the bin. Check each time.
        if ($known && collect($known)->every(fn ($id) => ($f = $this->drive->getFile($id)) && ! $f['trashed'])) {
            return $known;
        }

        $root = $this->drive->ensureFolder(config('backup.google.folder_name'));
        $folders = [
            'root' => $root,
            'db' => $this->drive->ensureFolder('Database', $root),
            'files' => $this->drive->ensureFolder('Uploaded Files', $root),
        ];

        if ($conn) {
            $conn->update(['root_folder_id' => $folders['root'], 'db_folder_id' => $folders['db'], 'files_folder_id' => $folders['files']]);
        } else {
            Cache::forever('backup:drive-folders', $folders);
        }

        return $folders;
    }

    private function forgetFolders(): void
    {
        Cache::forget('backup:drive-folders');
        BackupDriveConnection::current()?->update(['root_folder_id' => null, 'db_folder_id' => null, 'files_folder_id' => null]);
    }

    /** @return array{email: ?string, free: ?int, limit: ?int, usage: int, folder: string} */
    public function testDrive(): array
    {
        $conn = BackupDriveConnection::current();
        try {
            $about = $this->drive->about();
            $folders = $this->folders();
            $this->probeWrite($folders['root']);
            $conn?->update(['last_checked_at' => now(), 'last_error' => null, 'account_email' => $about['email'] ?? $conn->account_email]);

            return $about + ['folder' => config('backup.google.folder_name')];
        } catch (Throwable $e) {
            $conn?->update(['last_checked_at' => now(), 'last_error' => mb_substr($e->getMessage(), 0, 250)]);
            throw $e;
        }
    }

    /**
     * Proves the drive.file grant actually works end to end: create a tiny
     * file in the app's folder, read its checksum back, delete it.
     */
    private function probeWrite(string $folderId): void
    {
        $path = $this->tmpPath('connection-test.txt');
        file_put_contents($path, 'Bhuiyan Industry backup connection test '.now()->toIso8601String());
        try {
            $file = $this->drive->upload($path, 'connection-test.txt', $folderId, 'text/plain');
            $remote = $this->drive->getFile($file['id']);
            $this->drive->delete($file['id']);
            if (! $remote || $remote['md5Checksum'] !== md5_file($path)) {
                throw new DriveException('Test file written to Google Drive did not read back correctly.');
            }
        } finally {
            @unlink($path);
        }
    }

    // ================================================================ paths

    public function root(): string
    {
        $root = rtrim(config('backup.local_path'), '/');
        foreach (['', '/database', '/files', '/tmp'] as $sub) {
            if (! is_dir($root.$sub)) {
                mkdir($root.$sub, 0700, true);
            }
        }

        return $root;
    }

    public function localPath(string $kind, string $filename): string
    {
        return $this->root().'/'.($kind === BackupRun::KIND_DATABASE ? 'database' : 'files').'/'.basename($filename);
    }

    private function tmpPath(string $filename): string
    {
        return $this->root().'/tmp/'.bin2hex(random_bytes(6)).'-'.basename($filename);
    }

    public static function humanBytes(?int $bytes): string
    {
        if ($bytes === null) {
            return 'unlimited';
        }
        $units = ['B', 'KB', 'MB', 'GB', 'TB'];
        $i = 0;
        $value = (float) $bytes;
        while ($value >= 1024 && $i < count($units) - 1) {
            $value /= 1024;
            $i++;
        }

        return round($value, $i ? 1 : 0).' '.$units[$i];
    }
}
