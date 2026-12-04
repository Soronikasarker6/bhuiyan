<?php

namespace App\Services\Backup;

use Illuminate\Database\Connection;
use RuntimeException;
use ZipArchive;

/**
 * Restores archives produced by {@see DatabaseDumper} / {@see FilesArchiver}.
 * Used by `php artisan backup:restore` — on a replacement server after a
 * disaster, or into a scratch database to prove a backup actually restores.
 */
class BackupRestorer
{
    public function __construct(
        private BackupVerifier $verifier,
        private BackupEncryptor $encryptor,
    ) {}

    /** @return array{statements: int} */
    public function restoreDatabase(string $dumpPath, Connection $connection): array
    {
        return $this->withPlaintext($dumpPath, fn ($plain) => $this->restorePlainDatabase($plain, $connection));
    }

    /** @return array{files: int} */
    public function restoreFiles(string $zipPath, string $targetDir): array
    {
        return $this->withPlaintext($zipPath, fn ($plain) => $this->restorePlainFiles($plain, $targetDir));
    }

    /**
     * Encrypted (.enc) archives are decrypted — and authenticated — into a
     * private temp file first; plain archives (older runs, or a delivered
     * bundle) are used as they are.
     */
    private function withPlaintext(string $path, callable $use): array
    {
        if (! $this->encryptor->isEncrypted($path)) {
            return $use($path);
        }

        $tmp = tempnam(sys_get_temp_dir(), 'bhuiyan-restore-');
        @unlink($tmp); // decrypt() refuses to overwrite
        try {
            $umask = umask(0077); // plaintext readable by this user only, from creation
            try {
                $this->encryptor->decrypt($path, $tmp);
            } finally {
                umask($umask);
            }

            return $use($tmp);
        } finally {
            @unlink($tmp);
        }
    }

    /** @return array{statements: int} */
    private function restorePlainDatabase(string $dumpPath, Connection $connection): array
    {
        // Refuse anything that would not pass the same check a fresh backup must.
        $this->verifier->verifyDatabaseDump($dumpPath);

        $gz = gzopen($dumpPath, 'rb');
        if ($gz === false) {
            throw new RuntimeException("Cannot open {$dumpPath}.");
        }

        $pdo = $connection->getPdo();
        $count = 0;
        $buffer = '';

        try {
            while (($line = gzgets($gz)) !== false) {
                $buffer .= $line;
                if (! str_ends_with($buffer, "\n") && ! gzeof($gz)) {
                    continue; // very long line — gzgets returned part of it
                }
                $statement = rtrim($buffer, "\r\n");
                $buffer = '';

                if ($statement === '' || str_starts_with($statement, '--')) {
                    continue;
                }
                $pdo->exec($statement);
                $count++;
            }
        } finally {
            gzclose($gz);
        }

        return ['statements' => $count];
    }

    /**
     * Extracts a files archive into $targetDir (normally storage/app),
     * checking every file against the archive's manifest.
     *
     * @return array{files: int}
     */
    private function restorePlainFiles(string $zipPath, string $targetDir): array
    {
        $this->verifier->verifyFilesArchive($zipPath);

        $zip = new ZipArchive;
        if ($zip->open($zipPath) !== true) {
            throw new RuntimeException("Cannot open {$zipPath}.");
        }

        try {
            $manifest = json_decode((string) $zip->getFromName('manifest.json'), true);
            $expected = collect($manifest['files'] ?? [])->keyBy('path');
            $targetDir = rtrim($targetDir, '/');
            $restored = 0;

            for ($i = 0; $i < $zip->numFiles; $i++) {
                $name = $zip->getNameIndex($i);
                if ($name === 'manifest.json' || str_ends_with($name, '/')) {
                    continue;
                }
                // Zip-slip guard: no absolute paths, no "..".
                if (str_starts_with($name, '/') || str_contains($name, '..') || str_contains($name, '\\')) {
                    throw new RuntimeException("Unsafe path in archive: {$name}");
                }

                $dest = $targetDir.'/'.$name;
                if (! is_dir(dirname($dest))) {
                    mkdir(dirname($dest), 0755, true);
                }
                $in = $zip->getStream($name);
                $out = fopen($dest, 'wb');
                stream_copy_to_stream($in, $out);
                fclose($in);
                fclose($out);

                if ($expected->has($name) && hash_file('sha256', $dest) !== $expected[$name]['sha256']) {
                    throw new RuntimeException("Restored file {$name} does not match the manifest checksum.");
                }
                $restored++;
            }
        } finally {
            $zip->close();
        }

        return ['files' => $restored];
    }
}
