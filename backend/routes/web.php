<?php

use Illuminate\Support\Facades\Route;

Route::get('/', function () {
    return view('welcome');
});

// Google OAuth redirect target for connecting backup storage (Settings →
// Backups). Unauthenticated by necessity — Google's redirect carries no API
// token — and bound to the Admin who started it by a single-use `state`.
Route::get('/backup/google/callback', [\App\Http\Controllers\Api\OffsiteBackupController::class, 'callback'])
    ->middleware('throttle:10,1');
