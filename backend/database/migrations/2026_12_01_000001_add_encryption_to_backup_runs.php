<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Backups are now encrypted before upload. The existing db_* / files_*
     * size, sha256 and md5 columns describe the stored, encrypted artifact
     * (what Google Drive holds and is verified against). The *_plain_*
     * columns describe the archive inside, so a download can be checked after
     * decryption too. encryption_key_id is the non-secret id of the key used
     * (null = a pre-encryption run, stored as plain archives).
     */
    public function up(): void
    {
        Schema::table('backup_runs', function (Blueprint $table) {
            $table->char('encryption_key_id', 16)->nullable()->after('log');
            $table->char('db_plain_sha256', 64)->nullable()->after('db_md5');
            $table->unsignedBigInteger('db_plain_size')->nullable()->after('db_plain_sha256');
            $table->char('files_plain_sha256', 64)->nullable()->after('files_md5');
            $table->unsignedBigInteger('files_plain_size')->nullable()->after('files_plain_sha256');
        });
    }

    public function down(): void
    {
        Schema::table('backup_runs', function (Blueprint $table) {
            $table->dropColumn(['encryption_key_id', 'db_plain_sha256', 'db_plain_size', 'files_plain_sha256', 'files_plain_size']);
        });
    }
};
