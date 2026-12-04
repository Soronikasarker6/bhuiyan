<?php

namespace App\Console\Commands;

use App\Services\Backup\BackupRestorer;
use Illuminate\Console\Command;
use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;

/**
 * Restores a backup produced by `backup:run`.
 *
 *   # disaster recovery onto a fresh server (replaces the configured database):
 *   php artisan backup:restore bhuiyan-db-….sql.gz --files=bhuiyan-files-….zip --force
 *
 *   # safe rehearsal: restore into a separate scratch database and compare
 *   php artisan backup:restore bhuiyan-db-….sql.gz --database=bhuiyan_restore_test --compare
 */
class BackupRestoreCommand extends Command
{
    protected $signature = 'backup:restore
        {dump : Path to the database backup (.sql.gz.enc, or a decrypted .sql.gz)}
        {--files= : Path to the files backup (.zip.enc or .zip; extracted into storage/app, or --files-target)}
        {--files-target= : Extract files here instead of storage/app}
        {--database= : Restore into this separate database (created if missing) instead of the configured one}
        {--compare : After restoring into --database, compare every table\'s row count with the live database}
        {--force : Do not ask for confirmation before replacing the configured database}';

    protected $description = 'Restore a database (and optionally files) backup created by backup:run';

    public function handle(BackupRestorer $restorer): int
    {
        $dump = $this->argument('dump');
        if (! is_file($dump)) {
            $this->error("Dump not found: {$dump}");

            return self::FAILURE;
        }

        $target = $this->option('database');
        $default = config('database.default');

        if ($target) {
            $connection = $this->scratchConnection($default, $target);
        } else {
            $connection = DB::connection();
            if (! $this->option('force') && ! $this->confirm(
                'This REPLACES every table in database ['.$connection->getDatabaseName().']. Continue?'
            )) {
                return self::FAILURE;
            }
        }

        $this->info('Verifying and restoring database into ['.$connection->getDatabaseName().'] …');
        $result = $restorer->restoreDatabase($dump, $connection);
        $this->line("  executed {$result['statements']} statements");

        if ($files = $this->option('files')) {
            $dest = $this->option('files-target') ?: storage_path('app');
            $this->info("Verifying and restoring files into {$dest} …");
            $r = $restorer->restoreFiles($files, $dest);
            $this->line("  restored {$r['files']} files (each checked against the manifest)");
        }

        if ($target && $this->option('compare')) {
            return $this->compare(DB::connection(), $connection);
        }

        $this->info('Restore complete.');

        return self::SUCCESS;
    }

    private function scratchConnection(string $default, string $database): Connection
    {
        $config = config("database.connections.{$default}");

        if (in_array($config['driver'], ['mysql', 'mariadb'], true)) {
            if ($database === $config['database']) {
                throw new \InvalidArgumentException('--database must differ from the configured database.');
            }
            DB::connection()->statement('CREATE DATABASE IF NOT EXISTS `'.str_replace('`', '', $database).'` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
        } elseif (! file_exists($database)) {
            touch($database);
        }

        config(['database.connections.backup_restore' => array_merge($config, ['database' => $database, 'url' => null])]);
        DB::purge('backup_restore');

        return DB::connection('backup_restore');
    }

    private function compare($live, $restored): int
    {
        $schema = $live->getDriverName() === 'sqlite' ? null : $live->getDatabaseName();
        $tables = collect($live->getSchemaBuilder()->getTableListing($schema, false))
            ->reject(fn ($t) => in_array($t, config('backup.exclude_table_data', []), true))
            // A backup records its own still-running row; that row changes as
            // soon as the dump finishes, so it can never match by design.
            ->reject(fn ($t) => $t === 'backup_runs')
            ->values();

        $rows = [];
        $mismatch = 0;
        foreach ($tables as $table) {
            $a = $live->table($table)->count();
            $exists = $restored->getSchemaBuilder()->hasTable($table);
            $b = $exists ? $restored->table($table)->count() : null;
            // Row counts alone would miss a changed value — hash the contents too.
            $sameData = $exists && $a === $b && $this->contentHash($live, $table) === $this->contentHash($restored, $table);
            $mismatch += $sameData ? 0 : 1;
            $rows[] = [$table, $a, $b ?? 'MISSING', $sameData ? 'identical' : 'DIFF'];
        }

        $this->table(['table', 'live rows', 'restored rows', 'contents'], $rows);

        if ($mismatch) {
            $this->warn("{$mismatch} table(s) differ — expected only if data changed after the backup was taken.");

            return self::FAILURE;
        }
        $this->info("All {$tables->count()} tables are identical to the live database (row counts and contents).");

        return self::SUCCESS;
    }

    private function contentHash($connection, string $table): string
    {
        $columns = $connection->getSchemaBuilder()->getColumnListing($table);
        $query = $connection->table($table);
        foreach ($columns as $column) {
            $query->orderBy($column);
        }

        $ctx = hash_init('sha256');
        foreach ($query->cursor() as $row) {
            hash_update($ctx, json_encode(array_map(fn ($v) => $v === null ? null : (string) $v, (array) $row))."\n");
        }

        return hash_final($ctx);
    }
}
