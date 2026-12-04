<?php

/*
 * Standalone decryptor for Bhuiyan Industry encrypted backups (*.enc).
 *
 * Needs only PHP 7.2+ with the bundled sodium extension — no Laravel, no
 * database, no application code. Use it when the server is gone and you have
 * downloaded the .enc files straight from Google Drive.
 *
 *   BACKUP_ENCRYPTION_KEY='base64:…' php decrypt-backup.php bhuiyan-db-….sql.gz.enc
 *   php decrypt-backup.php bhuiyan-files-….zip.enc            (asks for the key)
 *
 * Writes the file next to the input without ".enc" and prints its SHA-256.
 * A wrong key, a corrupted or tampered file, or a truncated download is
 * rejected and leaves no output behind.
 *
 * Format (must match backend/app/Services/Backup/BackupEncryptor.php):
 *   "BHBKENC1" | key id (8) | secretstream header (24) | { len (4, BE) | chunk }*
 *   associated data for every chunk = the 16-byte magic + key id prefix.
 */

if (PHP_SAPI !== 'cli') {
    exit("Run from the command line.\n");
}
if (! function_exists('sodium_crypto_secretstream_xchacha20poly1305_init_pull')) {
    fwrite(STDERR, "This PHP has no sodium extension (php -m | grep sodium).\n");
    exit(1);
}

$in = $argv[1] ?? null;
if (! $in || ! is_file($in)) {
    fwrite(STDERR, "Usage: php decrypt-backup.php <file.enc> [output]\n");
    exit(1);
}
$out = $argv[2] ?? preg_replace('/\.enc$/', '', $in);
if ($out === $in || file_exists($out)) {
    fwrite(STDERR, "Output {$out} already exists or equals the input — give another output path.\n");
    exit(1);
}

$keyText = getenv('BACKUP_ENCRYPTION_KEY');
if (! $keyText) {
    fwrite(STDOUT, 'Backup encryption key (base64:…): ');
    $keyText = trim((string) fgets(STDIN));
}
$key = strpos($keyText, 'base64:') === 0 ? base64_decode(substr($keyText, 7), true) : false;
if ($key === false || strlen($key) !== SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_KEYBYTES) {
    fwrite(STDERR, "Malformed key: expected base64: followed by 32 bytes.\n");
    exit(1);
}

function fail(string $message, $dst, string $out): void
{
    if (is_resource($dst)) {
        fclose($dst);
    }
    @unlink($out);
    fwrite(STDERR, "FAILED: {$message}\n");
    exit(1);
}

$src = fopen($in, 'rb');
$prefix = fread($src, 16);
if (strlen($prefix) !== 16 || substr($prefix, 0, 8) !== 'BHBKENC1') {
    fail('not an encrypted Bhuiyan Industry backup', null, $out);
}
$expectedId = substr(hash('sha256', 'bhuiyan-backup-key-id:'.$key, true), 0, 8);
if (! hash_equals($expectedId, substr($prefix, 8, 8))) {
    fail('this file was encrypted with a different key (file key id '.bin2hex(substr($prefix, 8, 8)).', your key id '.bin2hex($expectedId).')', null, $out);
}

$header = fread($src, SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_HEADERBYTES);
$state = sodium_crypto_secretstream_xchacha20poly1305_init_pull($header, $key);
$old = umask(0077);
$dst = fopen($out, 'xb');
umask($old);
$hash = hash_init('sha256');

while (true) {
    $len = fread($src, 4);
    if (strlen($len) !== 4) {
        fail('file is truncated (no final chunk) — download it again', $dst, $out);
    }
    $size = unpack('N', $len)[1];
    $cipher = '';
    while (strlen($cipher) < $size && ! feof($src)) {
        $cipher .= fread($src, $size - strlen($cipher));
    }
    if (strlen($cipher) !== $size) {
        fail('file is truncated — download it again', $dst, $out);
    }
    $result = sodium_crypto_secretstream_xchacha20poly1305_pull($state, $cipher, $prefix);
    if ($result === false) {
        fail('authentication failed — file corrupted or tampered with', $dst, $out);
    }
    [$plain, $tag] = $result;
    fwrite($dst, $plain);
    hash_update($hash, $plain);
    if ($tag === SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_FINAL) {
        break;
    }
}
fclose($dst);
fclose($src);

echo "OK: {$out}\nSHA-256: ".hash_final($hash)."\n";
