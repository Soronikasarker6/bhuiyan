<?php

namespace App\Services\Backup;

use RuntimeException;

/**
 * Authenticated encryption of backup archives before they leave the server.
 *
 * Algorithm: libsodium secretstream (XChaCha20-Poly1305), bundled with PHP
 * since 7.2. It encrypts in 1 MiB chunks, so memory use stays flat for any
 * archive size. Every chunk is authenticated, and the last one carries a
 * FINAL tag, so a modified, reordered or truncated file is rejected rather
 * than silently decrypted into a partial dump.
 *
 * File layout (.enc):
 *   "BHBKENC1"  8 bytes  magic / format version
 *   key id      8 bytes  first 8 bytes of SHA-256("bhuiyan-backup-key-id:" . key)
 *   header     24 bytes  secretstream header (random nonce)
 *   chunks      repeated: 4-byte big-endian length + ciphertext (plaintext + 17 bytes)
 * The 16-byte magic + key id prefix is bound into every chunk as associated data.
 *
 * The key is a dedicated 32-byte secret (BACKUP_ENCRYPTION_KEY, or a file at
 * BACKUP_ENCRYPTION_KEY_FILE), deliberately not APP_KEY. It never goes into
 * any backup, the database, or an API response. Older keys can be listed in
 * BACKUP_PREVIOUS_ENCRYPTION_KEYS so backups taken before a rotation stay
 * readable. docs/tools/decrypt-backup.php decrypts the same format without
 * Laravel, for recovery when the application is gone.
 */
class BackupEncryptor
{
    public const MAGIC = 'BHBKENC1';

    private const CHUNK = 1048576;

    private const PREFIX_LEN = 16; // magic + key id

    public function isConfigured(): bool
    {
        try {
            $this->primaryKey();

            return true;
        } catch (RuntimeException) {
            return false;
        }
    }

    /** Throws, with the exact reason, unless a valid key is configured. */
    public function assertConfigured(): void
    {
        $this->primaryKey();
    }

    /** Hex id of the current key, safe to display and store (never the key itself). */
    public function keyId(): ?string
    {
        return $this->isConfigured() ? bin2hex(self::rawKeyId($this->primaryKey())) : null;
    }

    public function isEncrypted(string $path): bool
    {
        $fh = @fopen($path, 'rb');
        if (! $fh) {
            return false;
        }
        $magic = fread($fh, strlen(self::MAGIC));
        fclose($fh);

        return $magic === self::MAGIC;
    }

    /** @return string hex key id the file was encrypted with */
    public function encrypt(string $in, string $out): string
    {
        $key = $this->primaryKey();
        $prefix = self::MAGIC.self::rawKeyId($key);

        $src = fopen($in, 'rb');
        $dst = fopen($out, 'xb'); // never overwrite
        if (! $src || ! $dst) {
            throw new RuntimeException('Cannot open files for encryption.');
        }

        try {
            [$state, $header] = sodium_crypto_secretstream_xchacha20poly1305_init_push($key);
            $this->write($dst, $prefix.$header);

            $chunk = fread($src, self::CHUNK);
            do {
                $next = feof($src) ? '' : fread($src, self::CHUNK);
                $final = $next === '' && feof($src);
                $cipher = sodium_crypto_secretstream_xchacha20poly1305_push(
                    $state,
                    (string) $chunk,
                    $prefix,
                    $final ? SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_FINAL : SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_MESSAGE,
                );
                $this->write($dst, pack('N', strlen($cipher)).$cipher);
                $chunk = $next;
            } while (! $final);
        } catch (\Throwable $e) {
            fclose($dst);
            @unlink($out);
            throw $e;
        } finally {
            fclose($src);
            if (is_resource($dst)) {
                fclose($dst);
            }
        }

        return bin2hex(self::rawKeyId($key));
    }

    /**
     * Decrypts and authenticates $in. Writes the plaintext to $out when given;
     * with $out = null it only verifies. Returns the plaintext's SHA-256.
     */
    public function decrypt(string $in, ?string $out = null): string
    {
        $src = fopen($in, 'rb');
        if (! $src) {
            throw new RuntimeException("Cannot open {$in}.");
        }
        $dst = null;
        $hash = hash_init('sha256');

        try {
            $prefix = fread($src, self::PREFIX_LEN);
            if (strlen($prefix) !== self::PREFIX_LEN || ! str_starts_with($prefix, self::MAGIC)) {
                throw new RuntimeException('Not an encrypted Bhuiyan Industry backup (bad header).');
            }
            $key = $this->keyFor(substr($prefix, strlen(self::MAGIC)));

            $header = fread($src, SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_HEADERBYTES);
            if (strlen($header) !== SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_HEADERBYTES) {
                throw new RuntimeException('Encrypted backup is truncated (header).');
            }
            $state = sodium_crypto_secretstream_xchacha20poly1305_init_pull($header, $key);

            if ($out !== null) {
                $dst = fopen($out, 'xb');
                if (! $dst) {
                    throw new RuntimeException("Cannot create {$out}.");
                }
            }

            while (true) {
                $len = fread($src, 4);
                if (strlen($len) !== 4) {
                    throw new RuntimeException('Encrypted backup is truncated (missing final chunk).');
                }
                $size = unpack('N', $len)[1];
                if ($size < SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_ABYTES || $size > self::CHUNK + 1024) {
                    throw new RuntimeException('Encrypted backup is corrupt (bad chunk length).');
                }
                $cipher = $this->readExactly($src, $size);
                $result = sodium_crypto_secretstream_xchacha20poly1305_pull($state, $cipher, $prefix);
                if ($result === false) {
                    throw new RuntimeException('Encrypted backup failed authentication — corrupted, tampered with, or the wrong key.');
                }
                [$plain, $tag] = $result;
                hash_update($hash, $plain);
                if ($dst) {
                    $this->write($dst, $plain);
                }
                if ($tag === SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_FINAL) {
                    if (fread($src, 1) !== '') {
                        throw new RuntimeException('Encrypted backup has unexpected data after the final chunk.');
                    }
                    break;
                }
            }
        } catch (\Throwable $e) {
            if ($dst) {
                fclose($dst);
                $dst = null;
                @unlink($out);
            }
            throw $e;
        } finally {
            fclose($src);
            if ($dst) {
                fclose($dst);
            }
        }

        return hash_final($hash);
    }

    public static function generateKey(): string
    {
        return 'base64:'.base64_encode(sodium_crypto_secretstream_xchacha20poly1305_keygen());
    }

    // ---------------------------------------------------------------- keys

    private function primaryKey(): string
    {
        $value = config('backup.encryption.key');
        $file = config('backup.encryption.key_file');

        if (blank($value) && filled($file)) {
            if (! is_readable($file)) {
                throw new RuntimeException("Backup encryption key file {$file} is not readable.");
            }
            $value = trim((string) file_get_contents($file));
        }
        if (blank($value)) {
            throw new RuntimeException('Backup encryption key is not configured. Run `php artisan backup:generate-key`, store the key safely, and set BACKUP_ENCRYPTION_KEY (or BACKUP_ENCRYPTION_KEY_FILE).');
        }

        return self::decodeKey($value);
    }

    /** @return list<string> every key that may decrypt: current first, then previous ones */
    private function allKeys(): array
    {
        $keys = [];
        try {
            $keys[] = $this->primaryKey();
        } catch (RuntimeException) {
            // Decryption with previous keys only is still possible.
        }
        foreach (array_filter(array_map('trim', explode(',', (string) config('backup.encryption.previous_keys')))) as $old) {
            $keys[] = self::decodeKey($old);
        }

        return $keys;
    }

    private function keyFor(string $rawId): string
    {
        foreach ($this->allKeys() as $key) {
            if (hash_equals(self::rawKeyId($key), $rawId)) {
                return $key;
            }
        }

        throw new RuntimeException('This backup was encrypted with a different key (key id '.bin2hex($rawId).'). Add that key to BACKUP_ENCRYPTION_KEY or BACKUP_PREVIOUS_ENCRYPTION_KEYS.');
    }

    public static function decodeKey(string $value): string
    {
        $raw = str_starts_with($value, 'base64:') ? base64_decode(substr($value, 7), true) : false;
        if ($raw === false || strlen($raw) !== SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_KEYBYTES) {
            throw new RuntimeException('Backup encryption key is malformed — expected "base64:" followed by 32 random bytes (use `php artisan backup:generate-key`).');
        }

        return $raw;
    }

    private static function rawKeyId(string $key): string
    {
        return substr(hash('sha256', 'bhuiyan-backup-key-id:'.$key, true), 0, 8);
    }

    // ------------------------------------------------------------------ io

    /** @param resource $fh */
    private function write($fh, string $data): void
    {
        if (fwrite($fh, $data) !== strlen($data)) {
            throw new RuntimeException('Write failed while processing the encrypted backup (disk full?).');
        }
    }

    /** @param resource $fh */
    private function readExactly($fh, int $length): string
    {
        $data = '';
        while (strlen($data) < $length && ! feof($fh)) {
            $data .= fread($fh, $length - strlen($data));
        }
        if (strlen($data) !== $length) {
            throw new RuntimeException('Encrypted backup is truncated.');
        }

        return $data;
    }
}
