<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * The one Google Drive connection backups are shipped to.
 *
 * `refresh_token` is encrypted at rest with APP_KEY and hidden from every
 * serialisation — no API response ever contains it. Its rows are also left
 * out of database dumps (config/backup.php `exclude_table_data`).
 */
class BackupDriveConnection extends Model
{
    protected $guarded = [];

    protected $hidden = ['refresh_token'];

    protected function casts(): array
    {
        return [
            'refresh_token' => 'encrypted',
            'connected_at' => 'datetime',
            'last_checked_at' => 'datetime',
        ];
    }

    public static function current(): ?self
    {
        return self::query()->latest('id')->first();
    }
}
