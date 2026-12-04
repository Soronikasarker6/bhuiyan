<?php

namespace App\Services\Backup;

use RuntimeException;
use ZipArchive;

/**
 * Zips the uploaded business files (company logo and anything else stored
 * under storage/app/public and storage/app/private) into one archive, with a
 * manifest.json listing every file and its SHA-256 — so a restore can check
 * each file individually, not just the archive as a whole.
 *
 * The backups directory is always excluded: archiving last night's archives
 * would make every backup larger than the one before it.
 */
class FilesArchiver
{
    /**
     * @param  list<string>  $sources  directories relative to $baseDir
     * @return array{files: int, bytes: int} files excludes the manifest
     */
    public function archive(string $zipPath, string $baseDir, array $sources, string $excludeDir): array
    {
        $zip = new ZipArchive;
        if ($zip->open($zipPath, ZipArchive::CREATE | ZipArchive::EXCL) !== true) {
            throw new RuntimeException("Cannot create files archive at {$zipPath}.");
        }

        $baseDir = rtrim(realpath($baseDir) ?: $baseDir, DIRECTORY_SEPARATOR);
        $excludeReal = realpath($excludeDir) ?: $excludeDir;
        $manifest = [];
        $bytes = 0;

        foreach ($sources as $source) {
            $dir = $baseDir.DIRECTORY_SEPARATOR.trim($source, '/\\');
            if (! is_dir($dir)) {
                continue;
            }

            $iterator = new \RecursiveIteratorIterator(
                new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
            );

            foreach ($iterator as $file) {
                /** @var \SplFileInfo $file */
                if (! $file->isFile() || $file->isLink()) {
                    continue;
                }
                $real = $file->getRealPath();
                if ($real === false || str_starts_with($real, $excludeReal.DIRECTORY_SEPARATOR) || $file->getFilename() === '.gitignore') {
                    continue;
                }

                $relative = str_replace(DIRECTORY_SEPARATOR, '/', substr($real, strlen($baseDir) + 1));
                if (! $zip->addFile($real, $relative)) {
                    throw new RuntimeException("Could not add {$relative} to the files archive.");
                }
                $manifest[] = [
                    'path' => $relative,
                    'size' => $file->getSize(),
                    'sha256' => hash_file('sha256', $real),
                ];
                $bytes += $file->getSize();
            }
        }

        $zip->addFromString('manifest.json', json_encode([
            'generated_at' => now()->toIso8601String(),
            'base' => 'storage/app',
            'files' => $manifest,
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));

        if (! $zip->close()) {
            throw new RuntimeException('Failed to finalise the files archive (disk full?).');
        }

        return ['files' => count($manifest), 'bytes' => $bytes];
    }
}
