<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One backup attempt. See the backup_runs migration for the status lifecycle.
 *
 * "Latest verified backup" is always {@see scopeDeliverable()} ordered by
 * uploaded_at: the newest run whose archives reached Google Drive and whose
 * Drive checksums matched the local ones — never simply the newest file.
 */
class BackupRun extends Model
{
    public const STATUS_RUNNING = 'running';

    public const STATUS_VERIFIED = 'verified';

    public const STATUS_UPLOADED = 'uploaded';

    public const STATUS_FAILED = 'failed';

    public const KIND_DATABASE = 'database';

    public const KIND_FILES = 'files';

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'started_at' => 'datetime',
            'verified_at' => 'datetime',
            'uploaded_at' => 'datetime',
            'finished_at' => 'datetime',
            'local_purged_at' => 'datetime',
            'drive_purged_at' => 'datetime',
            'log' => 'array',
            'db_size' => 'integer',
            'files_size' => 'integer',
            'db_tables' => 'integer',
            'db_rows' => 'integer',
            'files_count' => 'integer',
            'upload_attempts' => 'integer',
            'db_plain_size' => 'integer',
            'files_plain_size' => 'integer',
        ];
    }

    public function triggeredBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'triggered_by_user_id');
    }

    /** Uploaded, Drive-verified, and not yet removed from Drive by retention. */
    public function scopeDeliverable(Builder $query): Builder
    {
        return $query->where('status', self::STATUS_UPLOADED)
            ->whereNotNull('drive_db_file_id')
            ->whereNotNull('drive_files_file_id')
            ->whereNull('drive_purged_at');
    }

    public static function latestDeliverable(): ?self
    {
        return self::deliverable()->orderByDesc('uploaded_at')->orderByDesc('id')->first();
    }

    public function totalSize(): int
    {
        return (int) $this->db_size + (int) $this->files_size;
    }

    public function filenameFor(string $kind): ?string
    {
        return $kind === self::KIND_DATABASE ? $this->db_filename : $this->files_filename;
    }

    public function driveIdFor(string $kind): ?string
    {
        return $kind === self::KIND_DATABASE ? $this->drive_db_file_id : $this->drive_files_file_id;
    }

    public function md5For(string $kind): ?string
    {
        return $kind === self::KIND_DATABASE ? $this->db_md5 : $this->files_md5;
    }

    public function sha256For(string $kind): ?string
    {
        return $kind === self::KIND_DATABASE ? $this->db_sha256 : $this->files_sha256;
    }

    public function plainSha256For(string $kind): ?string
    {
        return $kind === self::KIND_DATABASE ? $this->db_plain_sha256 : $this->files_plain_sha256;
    }

    public function isEncrypted(): bool
    {
        return $this->encryption_key_id !== null;
    }

    /** The name of the archive inside the encrypted file, e.g. ….sql.gz for ….sql.gz.enc */
    public function plainFilenameFor(string $kind): ?string
    {
        $name = $this->filenameFor($kind);

        return $name && str_ends_with($name, '.enc') ? substr($name, 0, -4) : $name;
    }

    public function appendLog(string $message): void
    {
        $log = $this->log ?? [];
        $log[] = ['at' => now()->toIso8601String(), 'message' => $message];
        $this->log = $log;
    }
}
