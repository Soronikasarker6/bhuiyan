<?php

namespace App\Services\Backup;

use App\Models\BackupDriveConnection;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Minimal Google Drive v3 client over Laravel's HTTP client — no Google SDK
 * dependency (the official one is ~30 MB of generated code for the five
 * calls used here).
 *
 * Entirely server-side. The OAuth client secret and the refresh token are
 * read from config / the encrypted connection row; access tokens live only
 * in the server cache. Nothing here is ever returned to the browser.
 *
 * Failure handling:
 *   - 401 → the cached access token is dropped and refreshed once;
 *   - refresh refused (invalid_grant: revoked, expired, or the consent
 *     screen left in "Testing" mode) → DriveAuthException, which the UI
 *     shows as "reconnect Google Drive";
 *   - 429 / 5xx / network errors → retried with exponential backoff;
 *   - uploads use Drive's resumable protocol, so a dropped connection
 *     resumes from the last byte Drive acknowledged instead of restarting.
 */
class GoogleDriveClient
{
    private const TOKEN_URL = 'https://oauth2.googleapis.com/token';

    private const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

    private const API = 'https://www.googleapis.com/drive/v3';

    private const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

    private const FOLDER_MIME = 'application/vnd.google-apps.folder';

    private const TOKEN_CACHE_KEY = 'backup:google-drive:access-token';

    /** Seconds slept before each retry; overridden to zeros in tests. */
    public static array $backoff = [2, 5, 15, 30, 60];

    public function isConfigured(): bool
    {
        return filled(config('backup.google.client_id')) && filled(config('backup.google.client_secret'));
    }

    public function isConnected(): bool
    {
        return $this->isConfigured() && $this->refreshToken() !== null;
    }

    public function refreshToken(): ?string
    {
        if (filled(config('backup.google.refresh_token'))) {
            return config('backup.google.refresh_token');
        }

        try {
            return BackupDriveConnection::current()?->refresh_token;
        } catch (DecryptException) {
            // APP_KEY changed (e.g. restored onto a new server) — the stored
            // token can no longer be read; reconnecting fixes it.
            return null;
        }
    }

    // ----------------------------------------------------------------- OAuth

    public function authorizationUrl(string $state): string
    {
        return self::AUTH_URL.'?'.http_build_query([
            'client_id' => config('backup.google.client_id'),
            'redirect_uri' => config('backup.google.redirect_uri'),
            'response_type' => 'code',
            'scope' => implode(' ', config('backup.google.scopes')),
            // offline + consent: Google only issues a refresh token when asked
            // for one explicitly, and only re-issues it on a fresh consent.
            'access_type' => 'offline',
            'prompt' => 'consent',
            // No include_granted_scopes: the token must carry drive.file and
            // nothing else this client may have been granted in the past.
            'state' => $state,
        ]);
    }

    /** @return array{refresh_token: string, access_token: string, expires_in: int} */
    public function exchangeCode(string $code): array
    {
        $response = Http::asForm()->timeout(30)->post(self::TOKEN_URL, [
            'code' => $code,
            'client_id' => config('backup.google.client_id'),
            'client_secret' => config('backup.google.client_secret'),
            'redirect_uri' => config('backup.google.redirect_uri'),
            'grant_type' => 'authorization_code',
        ]);

        if (! $response->successful() || ! $response->json('refresh_token')) {
            throw new DriveAuthException('Google did not return a refresh token: '.($response->json('error_description') ?? $response->json('error') ?? $response->status()));
        }

        // Google's consent screen lets the user untick individual permissions;
        // without drive.file every upload would fail later with a 403.
        $granted = preg_split('/\s+/', (string) $response->json('scope'), -1, PREG_SPLIT_NO_EMPTY);
        $missing = array_diff(config('backup.google.scopes'), $granted);
        if ($missing !== []) {
            throw new DriveAuthException('The Google Drive permission was not granted. Connect again and make sure the box "See, edit, create, and delete only the specific Google Drive files you use with this app" is ticked.');
        }

        Cache::put(self::TOKEN_CACHE_KEY, $response->json('access_token'), max(60, (int) $response->json('expires_in', 3600) - 120));

        return $response->json();
    }

    public function forgetAccessToken(): void
    {
        Cache::forget(self::TOKEN_CACHE_KEY);
    }

    public function accessToken(bool $fresh = false): string
    {
        if (! $fresh && ($cached = Cache::get(self::TOKEN_CACHE_KEY))) {
            return $cached;
        }

        $refresh = $this->refreshToken();
        if (! $this->isConfigured()) {
            throw new DriveAuthException('Google Drive is not configured (GOOGLE_DRIVE_CLIENT_ID / GOOGLE_DRIVE_CLIENT_SECRET missing).');
        }
        if ($refresh === null) {
            throw new DriveAuthException('Google Drive is not connected. Connect it from the Backup console (/backup).');
        }

        $response = $this->withRetry(fn () => Http::asForm()->timeout(30)->post(self::TOKEN_URL, [
            'client_id' => config('backup.google.client_id'),
            'client_secret' => config('backup.google.client_secret'),
            'refresh_token' => $refresh,
            'grant_type' => 'refresh_token',
        ]));

        if (! $response->successful() || ! $response->json('access_token')) {
            $error = $response->json('error');
            throw new DriveAuthException($error === 'invalid_grant'
                ? 'Google Drive authorization has expired or was revoked. Reconnect Google Drive from the Backup console (/backup).'
                : 'Could not refresh the Google Drive access token: '.($response->json('error_description') ?? $error ?? $response->status()));
        }

        // Google normally keeps the same refresh token, but may issue a new one;
        // if it does, the old one stops working — persist the replacement.
        $rotated = $response->json('refresh_token');
        if ($rotated && $rotated !== $refresh) {
            $conn = filled(config('backup.google.refresh_token')) ? null : BackupDriveConnection::current();
            if ($conn) {
                $conn->update(['refresh_token' => $rotated]);
            } else {
                Log::warning('Google issued a new refresh token but GOOGLE_DRIVE_REFRESH_TOKEN is set in .env — update it, or connect through the Backup console (/backup) instead.');
            }
        }

        $token = $response->json('access_token');
        Cache::put(self::TOKEN_CACHE_KEY, $token, max(60, (int) $response->json('expires_in', 3600) - 120));

        return $token;
    }

    // ------------------------------------------------------------- requests

    private function api(): PendingRequest
    {
        return Http::withToken($this->accessToken())->acceptJson()->timeout(60);
    }

    /**
     * Runs an authenticated call, refreshing the token once on a 401 and
     * retrying transient failures.
     */
    private function call(callable $send): Response
    {
        $response = $this->withRetry(fn () => $send($this->api()));

        if ($response->status() === 401) {
            $this->forgetAccessToken();
            $this->accessToken(true);
            $response = $this->withRetry(fn () => $send($this->api()));
        }

        if ($response->failed()) {
            $reason = $response->json('error.errors.0.reason') ?? $response->json('error.details.0.reason');
            if ($response->status() === 403 && in_array($reason, ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientFilePermissions'], true)) {
                throw new DriveAuthException('Google Drive refused access ('.$reason.'). Reconnect Google Drive from the Backup console (/backup) and grant the Drive permission.', 403);
            }
            throw new DriveException($this->describe($response), $response->status());
        }

        return $response;
    }

    private function withRetry(callable $send): Response
    {
        $attempts = max(1, (int) config('backup.google.max_attempts', 5));
        $lastError = null;

        for ($attempt = 1; $attempt <= $attempts; $attempt++) {
            try {
                $response = $send();
                if (! $this->isTransient($response)) {
                    return $response;
                }
                $lastError = $this->describe($response);
                if ($attempt === $attempts) {
                    return $response;
                }
            } catch (ConnectionException $e) {
                $lastError = $e->getMessage();
                if ($attempt === $attempts) {
                    throw new DriveException('Could not reach Google Drive: '.$lastError, 0, $e);
                }
            }
            $this->sleep($attempt);
        }

        throw new DriveException('Google Drive request failed: '.$lastError);
    }

    private function isTransient(Response $response): bool
    {
        if ($response->status() === 429 || $response->serverError()) {
            return true;
        }
        // Drive signals per-user rate limiting as a 403 with these reasons.
        $reason = $response->json('error.errors.0.reason');

        return $response->status() === 403 && in_array($reason, ['rateLimitExceeded', 'userRateLimitExceeded'], true);
    }

    private function sleep(int $attempt): void
    {
        $seconds = self::$backoff[min($attempt - 1, count(self::$backoff) - 1)] ?? 0;
        if ($seconds > 0) {
            sleep($seconds);
        }
    }

    private function describe(Response $response): string
    {
        return 'Google Drive error '.$response->status().': '.($response->json('error.message') ?? $response->json('error_description') ?? substr($response->body(), 0, 200));
    }

    // ------------------------------------------------------------ operations

    /** @return array{email: ?string, name: ?string, limit: ?int, usage: int, free: ?int} */
    public function about(): array
    {
        $json = $this->call(fn (PendingRequest $h) => $h->get(self::API.'/about', [
            'fields' => 'user(emailAddress,displayName),storageQuota(limit,usage)',
        ]))->json();

        // No `limit` means unlimited storage (some Workspace plans).
        $limit = isset($json['storageQuota']['limit']) ? (int) $json['storageQuota']['limit'] : null;
        $usage = (int) ($json['storageQuota']['usage'] ?? 0);

        return [
            'email' => $json['user']['emailAddress'] ?? null,
            'name' => $json['user']['displayName'] ?? null,
            'limit' => $limit,
            'usage' => $usage,
            'free' => $limit === null ? null : max(0, $limit - $usage),
        ];
    }

    /** Finds a folder this app created under $parent (or My Drive root), creating it if absent. */
    public function ensureFolder(string $name, ?string $parent = null): string
    {
        $q = sprintf("name = '%s' and mimeType = '%s' and trashed = false and '%s' in parents",
            str_replace(['\\', "'"], ['\\\\', "\\'"], $name), self::FOLDER_MIME, $parent ?? 'root');

        $found = $this->call(fn (PendingRequest $h) => $h->get(self::API.'/files', [
            'q' => $q, 'fields' => 'files(id,name)', 'spaces' => 'drive', 'pageSize' => 1,
        ]))->json('files.0.id');

        if ($found) {
            return $found;
        }

        return $this->call(fn (PendingRequest $h) => $h->post(self::API.'/files?fields=id', [
            'name' => $name,
            'mimeType' => self::FOLDER_MIME,
            'parents' => [$parent ?? 'root'],
        ]))->json('id');
    }

    /** @return array{id: string, name: string, size: int, md5Checksum: ?string, trashed: bool}|null */
    public function getFile(string $id): ?array
    {
        try {
            $json = $this->call(fn (PendingRequest $h) => $h->get(self::API.'/files/'.urlencode($id), [
                'fields' => 'id,name,size,md5Checksum,trashed',
            ]))->json();
        } catch (DriveException $e) {
            if ($e->getCode() === 404) {
                return null;
            }
            throw $e;
        }

        return [
            'id' => $json['id'],
            'name' => $json['name'] ?? '',
            'size' => (int) ($json['size'] ?? 0),
            'md5Checksum' => $json['md5Checksum'] ?? null,
            'trashed' => (bool) ($json['trashed'] ?? false),
        ];
    }

    public function delete(string $id): void
    {
        try {
            $this->call(fn (PendingRequest $h) => $h->delete(self::API.'/files/'.urlencode($id)));
        } catch (DriveException $e) {
            if ($e->getCode() !== 404) {
                throw $e;
            }
        }
    }

    /** Streams a Drive file to a local path. */
    public function download(string $id, string $sinkPath): void
    {
        $this->call(fn (PendingRequest $h) => $h->timeout(600)
            ->withOptions(['sink' => $sinkPath])
            ->get(self::API.'/files/'.urlencode($id), ['alt' => 'media']));
    }

    /**
     * Resumable upload. Returns the created file's id, size and md5 as Drive
     * reports them — the caller compares those with its own checksum.
     *
     * @param  array<string, string>  $appProperties
     * @return array{id: string, size: int, md5Checksum: ?string}
     */
    public function upload(string $path, string $name, string $parentId, string $mime, string $description = '', array $appProperties = []): array
    {
        $size = filesize($path);
        if ($size === false) {
            throw new DriveException("Local file {$path} is missing.");
        }

        $session = $this->call(fn (PendingRequest $h) => $h
            ->withHeaders(['X-Upload-Content-Type' => $mime, 'X-Upload-Content-Length' => (string) $size])
            ->post(self::UPLOAD_API.'/files?uploadType=resumable&fields=id,size,md5Checksum', [
                'name' => $name,
                'parents' => [$parentId],
                'mimeType' => $mime,
                'description' => $description,
                'appProperties' => (object) $appProperties,
            ]));

        $uri = $session->header('Location');
        if (! $uri) {
            throw new DriveException('Google Drive did not return a resumable upload session.');
        }

        $chunk = (int) config('backup.google.chunk_bytes', 8 * 1024 * 1024);
        $fh = fopen($path, 'rb');
        $offset = 0;
        $failures = 0;
        $maxFailures = max(1, (int) config('backup.google.max_attempts', 5));

        try {
            while (true) {
                fseek($fh, $offset);
                $data = $size === 0 ? '' : fread($fh, $chunk);
                $end = $offset + strlen($data) - 1;
                $range = $size === 0 ? 'bytes */0' : "bytes {$offset}-{$end}/{$size}";

                try {
                    $response = Http::withToken($this->accessToken())
                        ->withOptions(['allow_redirects' => false])
                        ->timeout(300)
                        ->withHeaders(['Content-Range' => $range])
                        ->withBody($data, $mime)
                        ->put($uri);
                } catch (ConnectionException $e) {
                    $response = null;
                }

                if ($response && in_array($response->status(), [200, 201], true)) {
                    $json = $response->json();

                    return [
                        'id' => $json['id'],
                        'size' => (int) ($json['size'] ?? $size),
                        'md5Checksum' => $json['md5Checksum'] ?? null,
                    ];
                }

                if ($response && $response->status() === 308) {
                    $offset = $this->acknowledgedOffset($response);
                    $failures = 0;

                    continue;
                }

                if ($response && $response->status() === 401) {
                    $this->forgetAccessToken();
                    $this->accessToken(true);
                } elseif ($response && ! $this->isTransient($response) && $response->status() !== 404) {
                    throw new DriveException('Upload rejected: '.$this->describe($response), $response->status());
                } elseif ($response && $response->status() === 404) {
                    throw new DriveException('Upload session expired before the upload finished.', 404);
                }

                if (++$failures >= $maxFailures) {
                    throw new DriveException('Upload failed after '.$failures.' attempts: '.($response ? $this->describe($response) : 'network error'));
                }
                $this->sleep($failures);

                // Ask Drive how much it actually received, then resume from there.
                $offset = $this->queryOffset($uri, $size) ?? $offset;
            }
        } finally {
            fclose($fh);
        }
    }

    private function acknowledgedOffset(Response $response): int
    {
        $range = $response->header('Range'); // e.g. "bytes=0-8388607"
        if ($range && preg_match('/bytes=0-(\d+)/', $range, $m)) {
            return (int) $m[1] + 1;
        }

        return 0;
    }

    private function queryOffset(string $uri, int $size): ?int
    {
        try {
            $response = Http::withToken($this->accessToken())
                ->withOptions(['allow_redirects' => false])
                ->timeout(60)
                ->withHeaders(['Content-Range' => "bytes */{$size}", 'Content-Length' => '0'])
                ->put($uri);
        } catch (ConnectionException) {
            return null;
        }

        return $response->status() === 308 ? $this->acknowledgedOffset($response) : null;
    }
}
