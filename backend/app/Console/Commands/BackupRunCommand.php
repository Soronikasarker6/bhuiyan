<?php

namespace App\Console\Commands;

use App\Models\BackupRun;
use App\Services\Backup\BackupInProgressException;
use App\Services\Backup\OffsiteBackupService;
use Illuminate\Console\Command;

/**
 * The daily backup. Scheduled at 02:00 Asia/Dhaka in routes/console.php; can
 * also be run by hand. Exits non-zero unless the backup reached Google Drive
 * and was verified there, so a cron wrapper or log watcher sees failures.
 */
class BackupRunCommand extends Command
{
    protected $signature = 'backup:run {--trigger=cli : scheduled|cli}';

    protected $description = 'Back up the database and uploaded files, verify them, and upload them to Google Drive';

    public function handle(OffsiteBackupService $backups): int
    {
        $trigger = $this->option('trigger') === 'scheduled' ? 'scheduled' : 'cli';

        try {
            $run = $backups->run($trigger);
        } catch (BackupInProgressException $e) {
            $this->warn($e->getMessage());

            return self::FAILURE;
        }

        $this->line("Run #{$run->id}: status={$run->status} upload={$run->upload_status}");
        if ($run->db_filename) {
            $this->line("  database: {$run->db_filename} (".OffsiteBackupService::humanBytes($run->db_size).", {$run->db_tables} tables, {$run->db_rows} rows)");
        }
        if ($run->files_filename) {
            $this->line("  files:    {$run->files_filename} (".OffsiteBackupService::humanBytes($run->files_size).", {$run->files_count} files)");
        }

        if ($run->status === BackupRun::STATUS_UPLOADED) {
            $this->info('Backup uploaded to Google Drive and verified.');

            return self::SUCCESS;
        }

        $this->error("Backup not completed off-site — {$run->failed_stage}: {$run->error}");

        return self::FAILURE;
    }
}
