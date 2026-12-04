<?php

namespace App\Console\Commands;

use App\Services\Backup\BackupEncryptor;
use Illuminate\Console\Command;

/**
 * Decrypts a .enc backup with the configured key(s), e.g. a file downloaded
 * straight from Google Drive. Authentication failure (wrong key, corruption,
 * tampering, truncation) leaves no output file behind.
 */
class BackupDecryptCommand extends Command
{
    protected $signature = 'backup:decrypt {input : The .enc file} {output? : Defaults to the input name without .enc}';

    protected $description = 'Decrypt an encrypted backup archive';

    public function handle(BackupEncryptor $encryptor): int
    {
        $in = $this->argument('input');
        $out = $this->argument('output') ?? preg_replace('/\.enc$/', '', $in);

        if ($out === $in) {
            $this->error('Give an output path (input does not end in .enc).');

            return self::FAILURE;
        }
        if (file_exists($out)) {
            $this->error("{$out} already exists — refusing to overwrite.");

            return self::FAILURE;
        }

        $sha = $encryptor->decrypt($in, $out);
        $this->info("Decrypted and authenticated → {$out}");
        $this->line("SHA-256: {$sha}");

        return self::SUCCESS;
    }
}
