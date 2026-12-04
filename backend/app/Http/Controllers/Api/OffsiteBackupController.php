<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\BackupDriveConnection;
use App\Models\BackupRun;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\Backup\BackupEncryptor;
use App\Services\Backup\BackupInProgressException;
use App\Services\Backup\GoogleDriveClient;
use App\Services\Backup\OffsiteBackupService;
use App\Support\AuditAction;
use App\Support\AuditEntity;
use App\Support\Permissions;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * The Backup console (/backup). Every API route here is behind BACKUP_MANAGE (Admin
 * only — routes/api.php). The one unauthenticated route is the Google OAuth
 * callback, which is bound to the Admin who started it by a single-use,
 * ten-minute `state` token.
 *
 * Downloads are streamed through this server. The browser never receives a
 * Google Drive link or token — only the verified file bytes — and every
 * download is written to the immutable audit trail.
 */
class OffsiteBackupController extends Controller
{
    private const KINDS = ['bundle', BackupRun::KIND_DATABASE, BackupRun::KIND_FILES];

    public function __construct(
        private OffsiteBackupService $backups,
        private GoogleDriveClient $drive,
        private AuditLogger $audit,
        private BackupEncryptor $encryptor,
    ) {}

    public function status()
    {
        $conn = BackupDriveConnection::current();
        $latestRun = BackupRun::latest('started_at')->latest('id')->first();
        $latestVerified = BackupRun::whereIn('status', [BackupRun::STATUS_VERIFIED, BackupRun::STATUS_UPLOADED])
            ->latest('verified_at')->first();
        $latestUploaded = BackupRun::latestDeliverable();
        $lastProblem = BackupRun::whereNotNull('error')->latest('started_at')->latest('id')->first();

        return response()->json([
            'running' => $this->backups->isRunning(),
            'latest_run' => $latestRun ? $this->present($latestRun) : null,
            'latest_verified' => $latestVerified ? $this->present($latestVerified) : null,
            'latest_uploaded' => $latestUploaded ? $this->present($latestUploaded) : null,
            // Only shown as current if nothing has succeeded since.
            'last_problem' => $lastProblem && (! $latestUploaded || $lastProblem->started_at->gt($latestUploaded->started_at))
                ? $this->present($lastProblem) : null,
            'drive' => [
                'configured' => $this->drive->isConfigured(),
                'connected' => $this->drive->isConnected(),
                'source' => filled(config('backup.google.refresh_token')) ? 'environment' : ($conn ? 'admin' : null),
                'account_email' => $conn?->account_email,
                'connected_at' => $conn?->connected_at?->toIso8601String(),
                'last_checked_at' => $conn?->last_checked_at?->toIso8601String(),
                'last_error' => $conn?->last_error,
                'folder_name' => config('backup.google.folder_name'),
            ],
            // The key id is a non-secret fingerprint; the key itself never leaves the server.
            'encryption' => [
                'configured' => $this->encryptor->isConfigured(),
                'key_id' => $this->encryptor->keyId(),
                'algorithm' => 'XChaCha20-Poly1305 (libsodium secretstream)',
            ],
            'settings' => [
                'schedule' => config('backup.schedule_time').' '.config('backup.schedule_timezone'),
                'drive_retention' => (int) config('backup.retention.drive_keep'),
                'local_retention' => (int) config('backup.retention.local_keep'),
            ],
        ]);
    }

    public function runs(Request $request)
    {
        $page = BackupRun::with('triggeredBy:id,name')
            ->latest('started_at')->latest('id')
            ->paginate(min(100, max(5, (int) $request->query('per_page', 20))));

        return response()->json([
            'data' => $page->getCollection()->map(fn ($r) => $this->present($r))->values(),
            'meta' => ['total' => $page->total(), 'last_page' => $page->lastPage(), 'current_page' => $page->currentPage()],
        ]);
    }

    /** Recent backup downloads, from the audit trail. */
    public function downloads()
    {
        $rows = AuditLog::where('action', AuditAction::BACKUP_DOWNLOAD)
            ->latest('performed_at')->limit(25)->get();

        return response()->json(['data' => $rows->map(fn (AuditLog $l) => [
            'id' => $l->id,
            'performed_at' => $l->performed_at?->toIso8601String(),
            'performed_by' => $l->performed_by_user_name,
            'summary' => $l->summary,
            'metadata' => $l->metadata,
            'ip_address' => $l->ip_address,
        ])]);
    }

    /** Runs after the response is sent, so a slow upload never hits the web timeout. */
    public function run(Request $request)
    {
        if ($this->backups->isRunning()) {
            return response()->json(['message' => 'A backup is already running.'], 409);
        }

        $userId = $request->user()->id;
        $this->audit->record(AuditEntity::BACKUP, null, AuditAction::BACKUP_RUN, [
            'record' => 'Run backup now',
            'summary' => 'Started an off-site backup manually',
        ]);

        dispatch(function () use ($userId) {
            try {
                app(OffsiteBackupService::class)->run('manual', $userId);
            } catch (BackupInProgressException) {
                // Lost the race to another run — that run is the backup.
            } catch (Throwable $e) {
                Log::error('Manual backup crashed', ['error' => $e->getMessage()]);
            }
        })->afterResponse();

        return response()->json(['message' => 'Backup started.'], 202);
    }

    public function downloadLatest(Request $request)
    {
        $run = BackupRun::latestDeliverable();
        if (! $run) {
            return response()->json(['message' => 'There is no verified, uploaded backup yet.'], 404);
        }

        return $this->download($request, $run, latest: true);
    }

    public function download(Request $request, BackupRun $run, bool $latest = false)
    {
        $kind = $request->query('kind', 'bundle');
        if (! in_array($kind, self::KINDS, true)) {
            return response()->json(['message' => 'Unknown backup kind.'], 422);
        }

        try {
            $file = $this->backups->prepareDownload($run, $kind);
        } catch (Throwable $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }

        $this->audit->record(AuditEntity::BACKUP, $run->id, AuditAction::BACKUP_DOWNLOAD, [
            'record' => $file['filename'],
            'summary' => ($latest ? 'Downloaded the latest verified backup' : 'Downloaded backup #'.$run->id)
                ." ({$kind}, ".OffsiteBackupService::humanBytes($file['size']).')',
            'metadata' => [
                'run_id' => $run->id,
                'kind' => $kind,
                'filename' => $file['filename'],
                'size' => $file['size'],
                'sha256' => $file['sha256'],
                'source' => $file['source'],
                'decrypted_on_server' => $run->isEncrypted(),
                'backup_taken_at' => $run->started_at->toIso8601String(),
            ],
        ]);

        $response = response()->download($file['path'], $file['filename'], [
            'Content-Type' => 'application/octet-stream',
            'Cache-Control' => 'no-store, private',
            'X-Backup-Sha256' => $file['sha256'],
            'Access-Control-Expose-Headers' => 'Content-Disposition, X-Backup-Sha256',
        ]);

        return $file['temporary'] ? $response->deleteFileAfterSend() : $response;
    }

    public function testDrive()
    {
        try {
            $about = $this->backups->testDrive();
        } catch (Throwable $e) {
            return response()->json(['ok' => false, 'message' => $e->getMessage()], 422);
        }

        return response()->json([
            'ok' => true,
            'account_email' => $about['email'],
            'free' => $about['free'],
            'limit' => $about['limit'],
            'usage' => $about['usage'],
            'folder' => $about['folder'],
            'message' => 'Connected to Google Drive ('.($about['email'] ?? 'unknown account').'). Free space: '.OffsiteBackupService::humanBytes($about['free']).'.',
        ]);
    }

    public function connect(Request $request)
    {
        if (! $this->drive->isConfigured()) {
            return response()->json(['message' => 'Set GOOGLE_DRIVE_CLIENT_ID and GOOGLE_DRIVE_CLIENT_SECRET in the server .env first.'], 422);
        }

        $state = Str::random(48);
        Cache::put("backup:oauth-state:{$state}", $request->user()->id, now()->addMinutes(10));

        return response()->json(['url' => $this->drive->authorizationUrl($state)]);
    }

    /** GET /backup/google/callback — Google redirects the Admin's browser here. */
    public function callback(Request $request)
    {
        $state = (string) $request->query('state');
        $userId = $state !== '' ? Cache::pull("backup:oauth-state:{$state}") : null;
        $user = $userId ? User::find($userId) : null;

        if (! $user || ! $user->hasPermissionTo(Permissions::BACKUP_MANAGE)) {
            return $this->backToAdmin('error', 'The Google sign-in link expired or was not started from the Backups screen. Try again.');
        }
        if ($request->query('error')) {
            return $this->backToAdmin('error', 'Google Drive access was not granted ('.$request->query('error').').');
        }

        try {
            $tokens = $this->drive->exchangeCode((string) $request->query('code'));

            BackupDriveConnection::query()->delete();
            Cache::forget('backup:drive-folders');
            $conn = BackupDriveConnection::create([
                'refresh_token' => $tokens['refresh_token'],
                'connected_by_user_id' => $user->id,
                'connected_at' => now(),
            ]);

            $about = $this->drive->about();
            $this->backups->folders();
            $conn->update(['account_email' => $about['email'], 'last_checked_at' => now()]);
        } catch (Throwable $e) {
            Log::error('Google Drive connect failed', ['error' => $e->getMessage()]);

            return $this->backToAdmin('error', 'Could not connect Google Drive: '.Str::limit($e->getMessage(), 150));
        }

        $this->audit->record(AuditEntity::BACKUP, $conn->id, AuditAction::BACKUP_SETTINGS, [
            'record' => 'Google Drive',
            'summary' => 'Connected Google Drive backup storage ('.($about['email'] ?? 'unknown').')',
            'actor' => $user,
        ]);

        return $this->backToAdmin('connected');
    }

    public function disconnect()
    {
        $conn = BackupDriveConnection::current();
        if ($conn) {
            try {
                // Best effort: tell Google to revoke the grant as well.
                Http::asForm()->timeout(15)->post('https://oauth2.googleapis.com/revoke', ['token' => $conn->refresh_token]);
            } catch (Throwable) {
            }
            BackupDriveConnection::query()->delete();
        }
        $this->drive->forgetAccessToken();
        Cache::forget('backup:drive-folders');

        $this->audit->record(AuditEntity::BACKUP, $conn?->id, AuditAction::BACKUP_SETTINGS, [
            'record' => 'Google Drive',
            'summary' => 'Disconnected Google Drive backup storage',
        ]);

        return response()->json(['message' => 'Google Drive disconnected. Existing backups stay in Drive.']);
    }

    private function backToAdmin(string $result, ?string $message = null)
    {
        $base = config('backup.google.admin_return_url');

        return redirect()->away($base.(str_contains($base, '?') ? '&' : '?').http_build_query(array_filter([
            'drive' => $result,
            'message' => $message,
        ])));
    }

    private function present(BackupRun $run): array
    {
        return [
            'id' => $run->id,
            'trigger' => $run->trigger,
            'triggered_by' => $run->triggeredBy?->name,
            'status' => $run->status,
            'upload_status' => $run->upload_status,
            'failed_stage' => $run->failed_stage,
            'error' => $run->error,
            'started_at' => $run->started_at?->toIso8601String(),
            'verified_at' => $run->verified_at?->toIso8601String(),
            'uploaded_at' => $run->uploaded_at?->toIso8601String(),
            'finished_at' => $run->finished_at?->toIso8601String(),
            'db_filename' => $run->db_filename,
            'db_size' => $run->db_size,
            'db_tables' => $run->db_tables,
            'db_rows' => $run->db_rows,
            'files_filename' => $run->files_filename,
            'files_size' => $run->files_size,
            'files_count' => $run->files_count,
            'total_size' => $run->totalSize(),
            'encrypted' => $run->isEncrypted(),
            'encryption_key_id' => $run->encryption_key_id,
            'on_drive' => $run->status === BackupRun::STATUS_UPLOADED && ! $run->drive_purged_at,
            'on_server' => in_array($run->status, [BackupRun::STATUS_VERIFIED, BackupRun::STATUS_UPLOADED], true) && ! $run->local_purged_at,
            'drive_purged_at' => $run->drive_purged_at?->toIso8601String(),
            'local_purged_at' => $run->local_purged_at?->toIso8601String(),
            // A verified copy still exists somewhere: on Drive, or on this server.
            'downloadable' => ($run->status === BackupRun::STATUS_UPLOADED && ! $run->drive_purged_at)
                || (in_array($run->status, [BackupRun::STATUS_VERIFIED, BackupRun::STATUS_UPLOADED], true) && ! $run->local_purged_at),
            'log' => $run->log,
        ];
    }
}
