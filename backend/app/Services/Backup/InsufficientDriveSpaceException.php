<?php

namespace App\Services\Backup;

/** Drive has too little free space for the new backup, even after retention-eligible cleanup. */
class InsufficientDriveSpaceException extends DriveException {}
