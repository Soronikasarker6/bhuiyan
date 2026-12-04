<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Housekeeping only: an expired token is already refused on use by
// SessionPolicy. This just removes rows for sign-ins nobody came back to
// (a browser closed mid-session), a day after they expired.
Schedule::command('sanctum:prune-expired --hours=24')->daily();

// Daily off-site backup — database + uploaded files, verified, then uploaded
// to Google Drive (config/backup.php). Needs the host's cron to call
// `php artisan schedule:run` every minute; see
// docs/BACKUP_AND_DISASTER_RECOVERY.md for the Hostinger cron line.
Schedule::command('backup:run --trigger=scheduled')
    ->dailyAt(config('backup.schedule_time', '02:00'))
    ->timezone(config('backup.schedule_timezone', 'Asia/Dhaka'))
    ->withoutOverlapping(240)
    ->onFailure(fn () => logger()->error('Scheduled backup:run reported failure'));
