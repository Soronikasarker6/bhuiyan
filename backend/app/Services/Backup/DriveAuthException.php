<?php

namespace App\Services\Backup;

/**
 * Google refused the credentials — not configured, not connected, or the
 * refresh token was revoked/expired. Retrying will not help; an Admin has to
 * reconnect Google Drive.
 */
class DriveAuthException extends DriveException {}
