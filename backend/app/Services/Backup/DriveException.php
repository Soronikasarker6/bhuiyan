<?php

namespace App\Services\Backup;

use RuntimeException;

/** A Google Drive request that failed after retries. */
class DriveException extends RuntimeException {}
