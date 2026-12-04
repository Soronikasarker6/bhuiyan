<?php

namespace App\Console\Commands;

use App\Services\Backup\BackupEncryptor;
use Illuminate\Console\Command;

/**
 * Prints a new backup encryption key. Deliberately does not write it into
 * .env: the operator must also store it somewhere off the server, and making
 * them copy it by hand is the moment that happens.
 */
class BackupGenerateKeyCommand extends Command
{
    protected $signature = 'backup:generate-key';

    protected $description = 'Generate a new encryption key for off-site backups';

    public function handle(): int
    {
        $key = BackupEncryptor::generateKey();

        $this->line('');
        $this->line('  BACKUP_ENCRYPTION_KEY='.$key);
        $this->line('');
        $this->warn('  1. Put this line in the server .env (or the value alone in the file named by BACKUP_ENCRYPTION_KEY_FILE).');
        $this->warn('  2. Save a copy OFF the server now — password manager, plus a sealed printed copy with the owner.');
        $this->warn('     Without this key, the backups in Google Drive cannot be decrypted. It is not stored in any backup.');
        $this->warn('  3. Replacing an existing key? Move the old one to BACKUP_PREVIOUS_ENCRYPTION_KEYS so older backups stay readable.');
        $this->line('');

        return self::SUCCESS;
    }
}
