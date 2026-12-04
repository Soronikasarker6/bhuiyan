<?php

namespace App\Services\Backup;

use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;
use PDO;
use RuntimeException;

/**
 * Writes a complete, gzip-compressed SQL dump of the database in pure PHP.
 *
 * Pure PHP on purpose: shared hosting (Hostinger included) commonly disables
 * exec()/proc_open(), so a backup that shells out to `mysqldump` would fail
 * on exactly the server it exists to protect.
 *
 * Format guarantees the restorer ({@see DatabaseRestorer}) and the verifier
 * rely on:
 *   - the first line is HEADER_MARKER, the last line is FOOTER_MARKER;
 *   - every SQL statement sits on exactly one line and ends in ";" (string
 *     values containing line breaks are hex-encoded so this always holds);
 *   - each table's data block is announced by a "-- Data: <table> rows=<n>"
 *     comment, which verification counts against what was dumped.
 *
 * MySQL/MariaDB (production) and SQLite (tests) are supported. On MySQL the
 * whole dump is read inside one consistent-snapshot transaction, so a sale
 * saved mid-backup can never leave the dump with half of its rows.
 */
class DatabaseDumper
{
    public const HEADER_MARKER = '-- Bhuiyan Industry database backup';

    public const FOOTER_MARKER = '-- Dump completed';

    private const CHUNK = 500;

    /**
     * @param  list<string>  $excludeData  tables whose rows are skipped (structure kept)
     * @return array{tables: int, rows: int, per_table: array<string, int>}
     */
    public function dump(string $path, array $excludeData = [], ?Connection $connection = null): array
    {
        $connection ??= DB::connection();
        $driver = $connection->getDriverName();

        if (! in_array($driver, ['mysql', 'mariadb', 'sqlite'], true)) {
            throw new RuntimeException("Database driver [{$driver}] is not supported by the backup dumper.");
        }

        $gz = gzopen($path, 'wb6');
        if ($gz === false) {
            throw new RuntimeException("Cannot open {$path} for writing.");
        }

        $pdo = $connection->getPdo();
        $isMysql = $driver !== 'sqlite';
        $perTable = [];
        // Already inside a transaction (only ever the case in tests): its
        // snapshot is used as-is — starting another would implicitly commit
        // it on MySQL and is an error on SQLite.
        $ownTransaction = $connection->transactionLevel() === 0;

        try {
            if ($ownTransaction && $isMysql) {
                $pdo->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
                $pdo->exec('START TRANSACTION WITH CONSISTENT SNAPSHOT');
            } elseif ($ownTransaction) {
                $pdo->exec('BEGIN');
            }

            $this->write($gz, self::HEADER_MARKER);
            $this->write($gz, '-- Generated: '.now()->toIso8601String());
            $this->write($gz, '-- Driver: '.$driver.'  Database: '.$connection->getDatabaseName());
            $this->write($gz, '');

            if ($isMysql) {
                $this->write($gz, 'SET NAMES utf8mb4;');
                $this->write($gz, 'SET FOREIGN_KEY_CHECKS=0;');
                $this->write($gz, "SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';");
                $this->write($gz, 'SET UNIQUE_CHECKS=0;');
            } else {
                $this->write($gz, 'PRAGMA foreign_keys=OFF;');
            }

            $tables = $isMysql ? $this->mysqlTables($pdo) : $this->sqliteTables($pdo);

            foreach ($tables as $table) {
                $this->write($gz, '');
                $this->write($gz, "-- Table: {$table}");
                $this->write($gz, 'DROP TABLE IF EXISTS '.$this->quoteIdent($table, $isMysql).';');
                $this->write($gz, $this->oneLine($this->createStatement($pdo, $table, $isMysql)).';');

                if (in_array($table, $excludeData, true)) {
                    $this->write($gz, "-- Data: {$table} rows=0 (excluded)");
                    $perTable[$table] = 0;

                    continue;
                }

                $perTable[$table] = $this->dumpRows($gz, $pdo, $table, $isMysql);
            }

            if ($isMysql) {
                foreach ($this->mysqlViews($pdo) as $view) {
                    $row = $pdo->query('SHOW CREATE VIEW '.$this->quoteIdent($view, true))->fetch(PDO::FETCH_NUM);
                    $this->write($gz, '');
                    $this->write($gz, "-- View: {$view}");
                    $this->write($gz, 'DROP VIEW IF EXISTS '.$this->quoteIdent($view, true).';');
                    $this->write($gz, $this->oneLine($row[1]).';');
                }
                $this->write($gz, '');
                $this->write($gz, 'SET FOREIGN_KEY_CHECKS=1;');
                $this->write($gz, 'SET UNIQUE_CHECKS=1;');
            } else {
                $this->write($gz, '');
                $this->write($gz, 'PRAGMA foreign_keys=ON;');
            }
            if ($ownTransaction) {
                $pdo->exec('COMMIT');
            }

            $rows = array_sum($perTable);
            $this->write($gz, sprintf('%s: %s tables=%d rows=%d', self::FOOTER_MARKER, now()->toIso8601String(), count($perTable), $rows));
        } catch (\Throwable $e) {
            try {
                if ($ownTransaction) {
                    $pdo->exec('ROLLBACK');
                }
            } catch (\Throwable) {
                // The original error is the one worth reporting.
            }
            gzclose($gz);
            throw $e;
        }

        if (gzclose($gz) === false) {
            throw new RuntimeException('Failed to finalise the compressed dump.');
        }

        return ['tables' => count($perTable), 'rows' => array_sum($perTable), 'per_table' => $perTable];
    }

    /** @return list<string> */
    private function mysqlTables(PDO $pdo): array
    {
        $rows = $pdo->query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'")->fetchAll(PDO::FETCH_NUM);

        return array_map(fn ($r) => $r[0], $rows);
    }

    /** @return list<string> */
    private function mysqlViews(PDO $pdo): array
    {
        $rows = $pdo->query("SHOW FULL TABLES WHERE Table_type = 'VIEW'")->fetchAll(PDO::FETCH_NUM);

        return array_map(fn ($r) => $r[0], $rows);
    }

    /** @return list<string> */
    private function sqliteTables(PDO $pdo): array
    {
        return $pdo->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
            ->fetchAll(PDO::FETCH_COLUMN);
    }

    private function createStatement(PDO $pdo, string $table, bool $isMysql): string
    {
        if ($isMysql) {
            return $pdo->query('SHOW CREATE TABLE '.$this->quoteIdent($table, true))->fetch(PDO::FETCH_NUM)[1];
        }

        $stmt = $pdo->prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?");
        $stmt->execute([$table]);

        return (string) $stmt->fetchColumn();
    }

    /** @param resource $gz */
    private function dumpRows($gz, PDO $pdo, string $table, bool $isMysql): int
    {
        $quoted = $this->quoteIdent($table, $isMysql);
        $order = $this->orderColumns($pdo, $table, $isMysql);
        $orderSql = $order ? ' ORDER BY '.implode(', ', array_map(fn ($c) => $this->quoteIdent($c, $isMysql), $order)) : '';

        $total = (int) $pdo->query("SELECT COUNT(*) FROM {$quoted}")->fetchColumn();
        $this->write($gz, "-- Data: {$table} rows={$total}");

        $written = 0;
        for ($offset = 0; $offset < $total; $offset += self::CHUNK) {
            $rows = $pdo->query("SELECT * FROM {$quoted}{$orderSql} LIMIT ".self::CHUNK." OFFSET {$offset}")
                ->fetchAll(PDO::FETCH_ASSOC);

            if ($rows === []) {
                break;
            }

            $columns = implode(', ', array_map(fn ($c) => $this->quoteIdent($c, $isMysql), array_keys($rows[0])));
            $values = [];
            foreach ($rows as $row) {
                $values[] = '('.implode(', ', array_map(fn ($v) => $this->literal($pdo, $v, $isMysql), $row)).')';
            }

            $this->write($gz, "INSERT INTO {$quoted} ({$columns}) VALUES ".implode(', ', $values).';');
            $written += count($rows);
        }

        if ($written !== $total) {
            throw new RuntimeException("Table {$table}: expected {$total} rows, dumped {$written}.");
        }

        return $written;
    }

    /** Primary-key columns, so chunked reads are stable; empty when the table has none. */
    private function orderColumns(PDO $pdo, string $table, bool $isMysql): array
    {
        if ($isMysql) {
            $rows = $pdo->query('SHOW KEYS FROM '.$this->quoteIdent($table, true)." WHERE Key_name = 'PRIMARY'")
                ->fetchAll(PDO::FETCH_ASSOC);
            usort($rows, fn ($a, $b) => $a['Seq_in_index'] <=> $b['Seq_in_index']);

            return array_map(fn ($r) => $r['Column_name'], $rows);
        }

        $cols = $pdo->query('PRAGMA table_info('.$this->quoteIdent($table, false).')')->fetchAll(PDO::FETCH_ASSOC);
        $pk = array_filter($cols, fn ($c) => (int) $c['pk'] > 0);
        usort($pk, fn ($a, $b) => $a['pk'] <=> $b['pk']);

        return $pk ? array_map(fn ($c) => $c['name'], $pk) : ['rowid'];
    }

    private function literal(PDO $pdo, mixed $value, bool $isMysql): string
    {
        if ($value === null) {
            return 'NULL';
        }
        if (is_bool($value)) {
            return $value ? '1' : '0';
        }
        if (is_int($value) || is_float($value)) {
            return (string) $value;
        }

        $value = (string) $value;

        // Line breaks (and anything not valid UTF-8, i.e. binary) go in as hex,
        // so every statement stays on one line whatever the driver's escaping.
        if (str_contains($value, "\n") || str_contains($value, "\r") || ! mb_check_encoding($value, 'UTF-8')) {
            $hex = bin2hex($value);

            return $isMysql ? "X'{$hex}'" : "CAST(X'{$hex}' AS TEXT)";
        }

        return $pdo->quote($value);
    }

    private function quoteIdent(string $name, bool $isMysql): string
    {
        return $isMysql
            ? '`'.str_replace('`', '``', $name).'`'
            : '"'.str_replace('"', '""', $name).'"';
    }

    /** DDL from the server may span lines; the format requires one line per statement. */
    private function oneLine(string $sql): string
    {
        return trim(preg_replace('/\s*\R\s*/', ' ', $sql));
    }

    /** @param resource $gz */
    private function write($gz, string $line): void
    {
        if (gzwrite($gz, $line."\n") === false) {
            throw new RuntimeException('Failed writing to the compressed dump (disk full?).');
        }
    }
}
