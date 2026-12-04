<?php

namespace App\Services\Backup;

use RuntimeException;
use ZipArchive;

/**
 * Integrity checks run on every archive before a backup is called successful.
 *
 * Database dump: the whole gzip stream is inflated (zlib checks the CRC32
 * and length trailer at the end), the header/footer markers must be present,
 * and the per-table row counts announced in the dump must equal what the
 * dumper reported — so a truncated or partially-written file can never pass.
 *
 * Files archive: opened with ZipArchive::CHECKCONS, and every entry is read
 * back in full and its CRC32 recomputed and compared with the stored one.
 */
class BackupVerifier
{
    /**
     * @param  array<string, int>|null  $expectedPerTable
     * @return array{tables: int, rows: int}
     */
    public function verifyDatabaseDump(string $path, ?array $expectedPerTable = null): array
    {
        $fh = fopen($path, 'rb');
        if ($fh === false) {
            throw new RuntimeException('Dump file is missing.');
        }

        $inflate = inflate_init(ZLIB_ENCODING_GZIP);
        $buffer = '';
        $firstLine = null;
        $lastLine = '';
        $found = [];
        $ended = false;

        try {
            while (! feof($fh)) {
                $chunk = fread($fh, 1 << 20);
                if ($chunk === false) {
                    throw new RuntimeException('Read error while verifying the dump.');
                }
                $out = @inflate_add($inflate, $chunk, ZLIB_SYNC_FLUSH);
                if ($out === false) {
                    throw new RuntimeException('Dump is not a valid gzip stream (corrupt data).');
                }
                $buffer .= $out;
                if (inflate_get_status($inflate) === ZLIB_STREAM_END) {
                    $ended = true;
                }

                while (($pos = strpos($buffer, "\n")) !== false) {
                    $line = substr($buffer, 0, $pos);
                    $buffer = substr($buffer, $pos + 1);
                    $this->inspectLine($line, $firstLine, $lastLine, $found);
                }
            }

            if (! $ended) {
                $tail = @inflate_add($inflate, '', ZLIB_FINISH);
                if ($tail === false) {
                    throw new RuntimeException('Dump gzip stream is truncated.');
                }
                $buffer .= $tail;
                $ended = inflate_get_status($inflate) === ZLIB_STREAM_END;
            }
            if ($buffer !== '') {
                $this->inspectLine($buffer, $firstLine, $lastLine, $found);
            }
        } finally {
            fclose($fh);
        }

        // ZLIB_STREAM_END is only reached once the gzip trailer (CRC32 +
        // length) has been read and matched.
        if (! $ended) {
            throw new RuntimeException('Dump gzip stream did not end cleanly (truncated file).');
        }
        if ($firstLine !== DatabaseDumper::HEADER_MARKER) {
            throw new RuntimeException('Dump header is missing — not a backup produced by this system.');
        }
        if (! str_starts_with($lastLine, DatabaseDumper::FOOTER_MARKER)) {
            throw new RuntimeException('Dump footer is missing — the dump did not finish.');
        }
        if ($found === []) {
            throw new RuntimeException('Dump contains no tables.');
        }

        if ($expectedPerTable !== null) {
            ksort($expectedPerTable);
            $sorted = $found;
            ksort($sorted);
            if ($sorted !== $expectedPerTable) {
                throw new RuntimeException('Dump contents do not match what was read from the database.');
            }
        }

        return ['tables' => count($found), 'rows' => array_sum($found)];
    }

    /** @param array<string, int> $found */
    private function inspectLine(string $line, ?string &$firstLine, string &$lastLine, array &$found): void
    {
        $firstLine ??= $line;
        if ($line !== '') {
            $lastLine = $line;
        }
        if (str_starts_with($line, '-- Data: ') && preg_match('/^-- Data: (.+?) rows=(\d+)/', $line, $m)) {
            $found[$m[1]] = (int) $m[2];
        }
    }

    /** @return array{files: int} */
    public function verifyFilesArchive(string $path, ?int $expectedEntries = null): array
    {
        $zip = new ZipArchive;
        $result = $zip->open($path, ZipArchive::CHECKCONS);
        if ($result !== true) {
            throw new RuntimeException("Files archive failed the consistency check (zip error {$result}).");
        }

        try {
            if ($zip->locateName('manifest.json') === false) {
                throw new RuntimeException('Files archive is missing its manifest.');
            }

            $files = 0;
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $stat = $zip->statIndex($i);
                if (str_ends_with($stat['name'], '/')) {
                    continue;
                }

                $stream = $zip->getStream($stat['name']);
                if ($stream === false) {
                    throw new RuntimeException("Cannot read {$stat['name']} from the files archive.");
                }
                $ctx = hash_init('crc32b');
                $size = 0;
                while (! feof($stream)) {
                    $data = fread($stream, 1 << 20);
                    $size += strlen($data);
                    hash_update($ctx, $data);
                }
                fclose($stream);

                $crc = hexdec(hash_final($ctx));
                if ($crc !== ($stat['crc'] & 0xFFFFFFFF) || $size !== $stat['size']) {
                    throw new RuntimeException("Checksum mismatch for {$stat['name']} in the files archive.");
                }
                $files++;
            }
        } finally {
            $zip->close();
        }

        if ($expectedEntries !== null && $files !== $expectedEntries) {
            throw new RuntimeException("Files archive holds {$files} entries, expected {$expectedEntries}.");
        }

        return ['files' => $files];
    }
}
