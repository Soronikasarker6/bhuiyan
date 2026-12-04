<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\BackupDriveConnection;
use App\Models\BackupRun;
use App\Models\User;
use App\Services\Backup\BackupEncryptor;
use App\Services\Backup\GoogleDriveClient;
use App\Services\Backup\OffsiteBackupService;
use App\Support\AuditAction;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * The off-site backup pipeline against an in-memory fake of the Google
 * Drive REST API (no network). The fake stores uploaded bytes and reports
 * their real MD5, so the "Drive checksum must match ours" rule is exercised
 * for real; individual tests then break one thing at a time.
 */
class OffsiteBackupTest extends TestCase
{
    use RefreshDatabase;

    private string $dir;

    /** @var array<string, array{name: string, body: string, md5: string}> */
    private array $driveFiles = [];

    private int $tokenRequests = 0;

    private int $quotaFree = 10_000_000_000;

    private bool $corruptMd5 = false;

    private bool $failFirstAbout401 = false;

    private bool $revoked = false;

    private bool $failChunkOnce = false;

    /** @var array<string, bool> folder id => trashed */
    private array $folders = [];

    /** A refresh token Google "rotates" to on the next refresh, if set. */
    private ?string $rotateTo = null;

    /** Scopes the fake consent screen grants on code exchange. */
    private string $grantedScope = 'https://www.googleapis.com/auth/drive.file';

    private string $key;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);

        $this->dir = sys_get_temp_dir().'/bhuiyan-backup-test-'.bin2hex(random_bytes(4));
        File::ensureDirectoryExists($this->dir.'/files/public/company');
        file_put_contents($this->dir.'/files/public/company/logo.png', random_bytes(2048));

        $this->key = BackupEncryptor::generateKey();
        config([
            'backup.encryption.key' => $this->key,
            'backup.encryption.key_file' => null,
            'backup.encryption.previous_keys' => null,
            'backup.local_path' => $this->dir.'/backups',
            'backup.files_base' => $this->dir.'/files',
            'backup.file_sources' => ['public'],
            'backup.google.client_id' => 'test-client',
            'backup.google.client_secret' => 'test-secret',
            'backup.google.refresh_token' => null,
            'backup.retention.drive_keep' => 30,
            'backup.retention.local_keep' => 3,
        ]);
        GoogleDriveClient::$backoff = [0];

        BackupDriveConnection::create(['refresh_token' => 'refresh-xyz', 'connected_at' => now(), 'account_email' => 'owner@example.com']);
        $this->fakeDrive();
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->dir);
        parent::tearDown();
    }

    private function fakeDrive(): void
    {
        Http::fake(function (Request $request) {
            $url = $request->url();
            $method = $request->method();

            if (str_starts_with($url, 'https://oauth2.googleapis.com/token')) {
                $this->tokenRequests++;
                if ($request['grant_type'] === 'authorization_code') {
                    return Http::response(['access_token' => 'access-new', 'expires_in' => 3600, 'refresh_token' => 'refresh-from-consent', 'scope' => $this->grantedScope]);
                }
                if ($this->rotateTo && ! $this->revoked) {
                    return Http::response(['access_token' => 'access-'.$this->tokenRequests, 'expires_in' => 3600, 'refresh_token' => $this->rotateTo]);
                }

                return $this->revoked
                    ? Http::response(['error' => 'invalid_grant', 'error_description' => 'Token has been expired or revoked.'], 400)
                    : Http::response(['access_token' => 'access-'.$this->tokenRequests, 'expires_in' => 3600]);
            }

            if (str_contains($url, '/drive/v3/about')) {
                if ($this->failFirstAbout401) {
                    $this->failFirstAbout401 = false;

                    return Http::response(['error' => ['message' => 'Invalid Credentials']], 401);
                }
                $usage = array_sum(array_map(fn ($f) => strlen($f['body']), $this->driveFiles));

                return Http::response(['user' => ['emailAddress' => 'owner@example.com'], 'storageQuota' => ['limit' => (string) ($usage + $this->quotaFree), 'usage' => (string) $usage]]);
            }

            if (str_starts_with($url, 'https://www.googleapis.com/upload/drive/v3/files') && $method === 'POST') {
                $id = 'file-'.(count($this->driveFiles) + 1).'-'.bin2hex(random_bytes(3));
                $this->driveFiles[$id] = ['name' => $request['name'], 'body' => '', 'md5' => ''];

                return Http::response('', 200, ['Location' => 'https://upload.test/session/'.$id]);
            }

            if (str_starts_with($url, 'https://upload.test/session/')) {
                $id = substr($url, strlen('https://upload.test/session/'));
                $range = $request->header('Content-Range')[0] ?? '';
                $received = strlen($this->driveFiles[$id]['body']);

                // Status query ("bytes */total"): report what has arrived so far.
                if (preg_match('#^bytes \*/(\d+)$#', $range, $m) && (int) $m[1] > 0) {
                    return Http::response('', 308, $received ? ['Range' => 'bytes=0-'.($received - 1)] : []);
                }
                if ($this->failChunkOnce && $received > 0) {
                    $this->failChunkOnce = false;

                    return Http::response(['error' => ['message' => 'Backend Error']], 503);
                }
                if (preg_match('#^bytes (\d+)-(\d+)/(\d+)$#', $range, $m)) {
                    $this->driveFiles[$id]['body'] = substr($this->driveFiles[$id]['body'], 0, (int) $m[1]).$request->body();
                    if ((int) $m[2] + 1 < (int) $m[3]) {
                        return Http::response('', 308, ['Range' => 'bytes=0-'.$m[2]]);
                    }
                }
                $body = $this->driveFiles[$id]['body'];
                $this->driveFiles[$id]['md5'] = $this->corruptMd5 ? md5('tampered') : md5($body);

                return Http::response(['id' => $id, 'size' => (string) strlen($body), 'md5Checksum' => $this->driveFiles[$id]['md5']]);
            }

            if (preg_match('#/drive/v3/files/([^/?]+)#', $url, $m)) {
                $id = urldecode($m[1]);
                if (isset($this->folders[$id])) {
                    return Http::response(['id' => $id, 'name' => 'folder', 'trashed' => $this->folders[$id]]);
                }
                if ($method === 'DELETE') {
                    unset($this->driveFiles[$id]);

                    return Http::response('', 204);
                }
                if (! isset($this->driveFiles[$id])) {
                    return Http::response(['error' => ['message' => 'File not found']], 404);
                }
                if (str_contains($url, 'alt=media')) {
                    return Http::response($this->driveFiles[$id]['body']);
                }

                return Http::response(['id' => $id, 'name' => $this->driveFiles[$id]['name'], 'size' => (string) strlen($this->driveFiles[$id]['body']), 'md5Checksum' => $this->driveFiles[$id]['md5'], 'trashed' => false]);
            }

            if (str_contains($url, '/drive/v3/files') && $method === 'GET') {
                return Http::response(['files' => []]); // folder search: none yet
            }
            if (str_contains($url, '/drive/v3/files') && $method === 'POST') {
                $id = 'folder-'.bin2hex(random_bytes(3));
                $this->folders[$id] = false;

                return Http::response(['id' => $id]);
            }

            return Http::response(['error' => 'unexpected '.$method.' '.$url], 500);
        });
    }

    private function admin(): User
    {
        $user = User::factory()->create(['name' => 'Admin A']);
        $user->assignRole('Admin');

        return $user;
    }

    private function runBackup(): BackupRun
    {
        return app(OffsiteBackupService::class)->run('cli');
    }

    public function test_full_backup_is_uploaded_and_verified_against_drive_checksums(): void
    {
        $run = $this->runBackup();

        $this->assertSame(BackupRun::STATUS_UPLOADED, $run->status, (string) $run->error);
        $this->assertSame('uploaded', $run->upload_status);
        $this->assertMatchesRegularExpression('/^bhuiyan-db-\d{8}-\d{6}-r\d+\.sql\.gz\.enc$/', $run->db_filename);
        $this->assertMatchesRegularExpression('/^bhuiyan-files-\d{8}-\d{6}-r\d+\.zip\.enc$/', $run->files_filename);
        $this->assertSame(1, $run->files_count);
        $this->assertGreaterThan(0, $run->db_tables);
        $this->assertSame($run->db_md5, $this->driveFiles[$run->drive_db_file_id]['md5']);
        $this->assertSame($run->files_md5, $this->driveFiles[$run->drive_files_file_id]['md5']);
        $this->assertTrue($run->is(BackupRun::latestDeliverable()));
    }

    public function test_the_drive_refresh_token_never_goes_into_the_dump(): void
    {
        $run = $this->runBackup();
        $plain = $this->dir.'/plain.sql.gz';
        app(BackupEncryptor::class)->decrypt(app(OffsiteBackupService::class)->localPath('database', $run->db_filename), $plain);
        $sql = gzdecode(file_get_contents($plain));

        $this->assertStringContainsString('-- Data: backup_drive_connections rows=0 (excluded)', $sql);
        $this->assertStringNotContainsString('refresh-xyz', $sql);
        $this->assertStringNotContainsString(BackupDriveConnection::first()->getRawOriginal('refresh_token'), $sql);
    }

    public function test_a_checksum_mismatch_on_drive_fails_the_upload_and_keeps_the_previous_latest(): void
    {
        $good = $this->runBackup();
        $this->corruptMd5 = true;

        $bad = $this->runBackup();

        $this->assertSame(BackupRun::STATUS_VERIFIED, $bad->status);
        $this->assertSame('failed', $bad->upload_status);
        $this->assertStringContainsString('Verification failed', $bad->error);
        $this->assertNull($bad->uploaded_at);
        $this->assertTrue($good->is(BackupRun::latestDeliverable()), 'latest verified must be the last good upload');
        // The unverifiable Drive copies were removed; the good ones were not.
        $this->assertArrayHasKey($good->drive_db_file_id, $this->driveFiles);
        $this->assertCount(2, $this->driveFiles);
    }

    public function test_retention_removes_only_backups_beyond_the_limit_after_a_verified_upload(): void
    {
        config(['backup.retention.drive_keep' => 2]);

        $runs = collect(range(1, 3))->map(function () {
            $this->travel(1)->days();

            return $this->runBackup();
        });

        $runs = $runs->map->fresh();
        $this->assertNotNull($runs[0]->drive_purged_at);
        $this->assertNull($runs[1]->drive_purged_at);
        $this->assertNull($runs[2]->drive_purged_at);
        $this->assertArrayNotHasKey($runs[0]->drive_db_file_id, $this->driveFiles);
        $this->assertCount(4, $this->driveFiles);
        $this->assertTrue($runs[2]->is(BackupRun::latestDeliverable()));
    }

    public function test_a_failed_upload_never_triggers_retention(): void
    {
        config(['backup.retention.drive_keep' => 1]);
        $good = $this->runBackup();
        $this->corruptMd5 = true;
        $this->travel(1)->days();

        $this->runBackup();

        $this->assertNull($good->fresh()->drive_purged_at);
        $this->assertTrue($good->is(BackupRun::latestDeliverable()));
    }

    public function test_insufficient_drive_space_is_reported_and_nothing_is_uploaded(): void
    {
        $this->quotaFree = 100;

        $run = $this->runBackup();

        $this->assertSame('failed', $run->upload_status);
        $this->assertStringContainsString('Not enough Google Drive storage', $run->error);
        $this->assertCount(0, $this->driveFiles);
    }

    public function test_an_expired_access_token_is_refreshed_and_the_call_retried(): void
    {
        $this->failFirstAbout401 = true;

        $run = $this->runBackup();

        $this->assertSame(BackupRun::STATUS_UPLOADED, $run->status, (string) $run->error);
        $this->assertGreaterThanOrEqual(2, $this->tokenRequests);
    }

    public function test_large_archives_upload_in_chunks_and_resume_after_a_server_error(): void
    {
        config(['backup.google.chunk_bytes' => 256 * 1024]);
        file_put_contents($this->dir.'/files/public/company/scan.pdf', random_bytes(700 * 1024)); // ≈3 chunks
        $this->failChunkOnce = true;

        $run = $this->runBackup();

        $this->assertSame(BackupRun::STATUS_UPLOADED, $run->status, (string) $run->error);
        $this->assertFalse($this->failChunkOnce, 'the injected 503 must have happened');
        $this->assertSame($run->files_md5, md5($this->driveFiles[$run->drive_files_file_id]['body']));
        $this->assertSame($run->files_size, strlen($this->driveFiles[$run->drive_files_file_id]['body']));
    }

    public function test_a_revoked_refresh_token_fails_with_a_reconnect_message(): void
    {
        $this->revoked = true;

        $run = $this->runBackup();

        $this->assertSame('failed', $run->upload_status);
        $this->assertStringContainsString('Reconnect Google Drive', $run->error);
        $this->assertStringContainsString('Reconnect Google Drive', BackupDriveConnection::current()->last_error);
    }

    public function test_without_drive_the_backup_is_kept_locally_and_flagged_not_off_site(): void
    {
        BackupDriveConnection::query()->delete();

        $run = $this->runBackup();

        $this->assertSame(BackupRun::STATUS_VERIFIED, $run->status);
        $this->assertSame('not_configured', $run->upload_status);
        $this->assertStringContainsString('NOT off-site', $run->error);
        $this->assertNull(BackupRun::latestDeliverable());
    }

    public function test_admin_downloads_latest_verified_backup_and_it_is_audited(): void
    {
        $run = $this->runBackup();
        Sanctum::actingAs($admin = $this->admin(), [], 'sanctum');

        $response = $this->get('/api/backups/latest/download?kind=database');

        $response->assertOk();
        // Delivered decrypted, and identical to the archive verified at backup time.
        $this->assertSame($run->db_plain_sha256, $response->headers->get('X-Backup-Sha256'));
        $this->assertSame($run->db_plain_sha256, hash('sha256', $response->streamedContent()));
        $this->assertStringStartsWith("\x1f\x8b", $response->streamedContent()); // gzip, not ciphertext
        $this->assertStringContainsString('.sql.gz"', (string) $response->headers->get('Content-Disposition').'"');

        $log = AuditLog::where('action', AuditAction::BACKUP_DOWNLOAD)->sole();
        $this->assertSame($admin->id, $log->performed_by_user_id);
        $this->assertSame($run->id, $log->metadata['run_id']);
        $this->assertSame('server', $log->metadata['source']);
    }

    public function test_download_falls_back_to_drive_and_verifies_it_when_the_server_copy_is_gone(): void
    {
        $run = $this->runBackup();
        unlink(app(OffsiteBackupService::class)->localPath('database', $run->db_filename));
        Sanctum::actingAs($this->admin(), [], 'sanctum');

        $response = $this->get("/api/backups/runs/{$run->id}/download?kind=database");

        $response->assertOk();
        $this->assertSame($run->db_plain_sha256, hash('sha256', $response->streamedContent()));
        $this->assertSame('google_drive', AuditLog::where('action', AuditAction::BACKUP_DOWNLOAD)->sole()->metadata['source']);
    }

    public function test_bundle_download_contains_both_archives_and_checksums(): void
    {
        $run = $this->runBackup();
        Sanctum::actingAs($this->admin(), [], 'sanctum');

        $response = $this->get('/api/backups/latest/download');
        $response->assertOk();
        $path = $this->dir.'/bundle.zip';
        file_put_contents($path, $response->streamedContent());

        $zip = new \ZipArchive;
        $this->assertTrue($zip->open($path));
        $this->assertNotFalse($zip->locateName($run->plainFilenameFor('database')));
        $this->assertNotFalse($zip->locateName($run->plainFilenameFor('files')));
        $this->assertStringContainsString($run->db_plain_sha256, $zip->getFromName('SHA256SUMS.txt'));
        $this->assertNotFalse($zip->locateName('README-RESTORE.txt'));
        $zip->close();
    }

    public function test_non_admins_are_refused_every_backup_route(): void
    {
        $this->runBackup();
        $manager = User::factory()->create();
        $manager->assignRole('Manager');
        Sanctum::actingAs($manager, [], 'sanctum');

        foreach (['/api/backups/status', '/api/backups/runs', '/api/backups/latest/download', '/api/backups/downloads'] as $url) {
            $this->getJson($url)->assertForbidden();
        }
        $this->postJson('/api/backups/run')->assertForbidden();
        $this->postJson('/api/backups/drive/connect')->assertForbidden();
        $this->deleteJson('/api/backups/drive')->assertForbidden();
    }

    public function test_status_never_exposes_credentials(): void
    {
        $this->runBackup();
        Sanctum::actingAs($this->admin(), [], 'sanctum');

        $body = $this->getJson('/api/backups/status')->assertOk()->getContent();

        $this->assertStringNotContainsString('refresh-xyz', $body);
        $this->assertStringNotContainsString('test-secret', $body);
        $this->assertStringNotContainsString('access-', $body);
        $this->assertStringContainsString('owner@example.com', $body);
    }

    public function test_oauth_callback_rejects_an_unknown_state(): void
    {
        $response = $this->get('/backup/google/callback?state=forged&code=abc');

        $response->assertRedirect();
        $this->assertStringContainsString('drive=error', $response->headers->get('Location'));
        $this->assertSame('refresh-xyz', BackupDriveConnection::current()->refresh_token);
    }

    public function test_corrupted_dump_fails_verification(): void
    {
        $run = $this->runBackup();
        $path = app(OffsiteBackupService::class)->localPath('database', $run->db_filename);
        $bytes = file_get_contents($path);
        file_put_contents($path, substr($bytes, 0, (int) (strlen($bytes) / 2)));

        $this->expectException(\RuntimeException::class);
        app(BackupEncryptor::class)->decrypt($path);
    }

    // ------------------------------------------------------------ encryption

    public function test_only_ciphertext_is_uploaded_to_drive(): void
    {
        $run = $this->runBackup();

        foreach ([$run->drive_db_file_id, $run->drive_files_file_id] as $id) {
            $body = $this->driveFiles[$id]['body'];
            $this->assertStringStartsWith(BackupEncryptor::MAGIC, $body);
            $this->assertStringNotContainsString("\x1f\x8b", substr($body, 0, 64)); // no gzip header up front
            $this->assertStringNotContainsString('CREATE TABLE', $body);
            $this->assertStringNotContainsString('manifest.json', $body);
            $this->assertStringNotContainsString('PK', substr($body, 0, 4));
        }
        $this->assertSame(app(BackupEncryptor::class)->keyId(), $run->encryption_key_id);
        // The plaintext temp files are gone; only .enc files remain on the server.
        $this->assertSame([], glob($this->dir.'/backups/tmp/*'));
        $this->assertSame([], array_filter(glob($this->dir.'/backups/*/*'), fn ($f) => ! str_ends_with($f, '.enc')));
    }

    public function test_without_an_encryption_key_nothing_is_produced_or_uploaded(): void
    {
        config(['backup.encryption.key' => null]);

        $run = $this->runBackup();

        $this->assertSame(BackupRun::STATUS_FAILED, $run->status);
        $this->assertSame('encryption', $run->failed_stage);
        $this->assertStringContainsString('backup:generate-key', $run->error);
        $this->assertCount(0, $this->driveFiles);
        $this->assertSame([], glob($this->dir.'/backups/*/*'));
    }

    public function test_a_malformed_key_is_refused(): void
    {
        config(['backup.encryption.key' => 'base64:'.base64_encode('too-short')]);

        $run = $this->runBackup();

        $this->assertSame('encryption', $run->failed_stage);
        $this->assertStringContainsString('malformed', $run->error);
    }

    public function test_the_encryption_key_never_appears_in_the_dump_api_or_drive(): void
    {
        $run = $this->runBackup();
        Sanctum::actingAs($this->admin(), [], 'sanctum');
        $raw = BackupEncryptor::decodeKey($this->key);

        $status = $this->getJson('/api/backups/status')->assertOk();
        $runs = $this->getJson('/api/backups/runs')->getContent();
        $plain = $this->dir.'/k.sql.gz';
        app(BackupEncryptor::class)->decrypt(app(OffsiteBackupService::class)->localPath('database', $run->db_filename), $plain);

        foreach ([$status->getContent(), $runs, gzdecode(file_get_contents($plain)), ...array_column($this->driveFiles, 'body')] as $haystack) {
            $this->assertStringNotContainsString($this->key, $haystack);
            $this->assertStringNotContainsString(substr($this->key, 7), $haystack);
            $this->assertStringNotContainsString($raw, $haystack);
        }
        $this->assertTrue($status->json('encryption.configured'));
        $this->assertSame($run->encryption_key_id, $status->json('encryption.key_id'));
    }

    public function test_backups_survive_key_rotation_via_previous_keys(): void
    {
        $run = $this->runBackup();
        config(['backup.encryption.key' => BackupEncryptor::generateKey(), 'backup.encryption.previous_keys' => $this->key]);
        Sanctum::actingAs($this->admin(), [], 'sanctum');

        $response = $this->get("/api/backups/runs/{$run->id}/download?kind=database");

        $response->assertOk();
        $this->assertSame($run->db_plain_sha256, hash('sha256', $response->streamedContent()));
    }

    public function test_a_tampered_drive_copy_is_never_delivered(): void
    {
        $run = $this->runBackup();
        unlink(app(OffsiteBackupService::class)->localPath('database', $run->db_filename));
        $body = &$this->driveFiles[$run->drive_db_file_id]['body'];
        $body[200] = $body[200] === 'A' ? 'B' : 'A';
        Sanctum::actingAs($this->admin(), [], 'sanctum');

        $this->getJson("/api/backups/runs/{$run->id}/download?kind=database")->assertStatus(422);
        $this->assertSame(0, AuditLog::where('action', AuditAction::BACKUP_DOWNLOAD)->count());
    }

    // ---------------------------------------------------- OAuth / Drive access

    public function test_authorization_url_requests_only_drive_file_with_offline_access(): void
    {
        parse_str((string) parse_url(app(GoogleDriveClient::class)->authorizationUrl('st'), PHP_URL_QUERY), $q);

        $this->assertSame('https://www.googleapis.com/auth/drive.file', $q['scope']);
        $this->assertSame('offline', $q['access_type']);
        $this->assertSame('consent', $q['prompt']);
        $this->assertArrayNotHasKey('include_granted_scopes', $q);
    }

    public function test_connecting_stores_the_refresh_token_encrypted(): void
    {
        $admin = $this->admin();
        Cache::put('backup:oauth-state:good', $admin->id, 600);

        $response = $this->get('/backup/google/callback?state=good&code=abc');

        $this->assertStringContainsString('drive=connected', $response->headers->get('Location'));
        $this->assertStringContainsString('/backup?', $response->headers->get('Location'), 'returns to the standalone Backup console');
        $conn = BackupDriveConnection::current();
        $this->assertSame('refresh-from-consent', $conn->refresh_token);
        $this->assertNotSame('refresh-from-consent', $conn->getRawOriginal('refresh_token'));
        $this->assertSame('owner@example.com', $conn->account_email);
        $this->assertNotNull($conn->root_folder_id);
        $this->assertNull(Cache::get('backup:oauth-state:good'), 'state is single-use');
    }

    public function test_connecting_without_granting_the_drive_scope_is_rejected(): void
    {
        $this->grantedScope = 'openid email';
        Cache::put('backup:oauth-state:good', $this->admin()->id, 600);

        $response = $this->get('/backup/google/callback?state=good&code=abc');

        $this->assertStringContainsString('drive=error', $response->headers->get('Location'));
        $this->assertSame('refresh-xyz', BackupDriveConnection::current()->refresh_token, 'previous connection kept');
    }

    public function test_a_rotated_refresh_token_is_persisted(): void
    {
        $this->rotateTo = 'refresh-rotated';

        $run = $this->runBackup();

        $this->assertSame(BackupRun::STATUS_UPLOADED, $run->status, (string) $run->error);
        $this->assertSame('refresh-rotated', BackupDriveConnection::current()->refresh_token);
    }

    public function test_a_trashed_backup_folder_is_replaced_before_uploading(): void
    {
        $this->runBackup();
        $old = BackupDriveConnection::current()->root_folder_id;
        $this->folders[$old] = true; // the owner moved it to the bin

        $run = $this->runBackup();

        $this->assertSame(BackupRun::STATUS_UPLOADED, $run->status, (string) $run->error);
        $this->assertNotSame($old, BackupDriveConnection::current()->root_folder_id);
    }

    public function test_connection_test_writes_reads_and_deletes_a_probe_file(): void
    {
        Sanctum::actingAs($this->admin(), [], 'sanctum');

        $this->postJson('/api/backups/drive/test')->assertOk()->assertJson(['ok' => true, 'account_email' => 'owner@example.com']);

        $this->assertCount(0, $this->driveFiles, 'probe file removed again');
        $this->assertNotNull(BackupDriveConnection::current()->last_checked_at);
    }
}
