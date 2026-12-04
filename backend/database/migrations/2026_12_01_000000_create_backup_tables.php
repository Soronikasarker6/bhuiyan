<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    /**
     * backup_runs — one row per backup attempt (scheduled or manual), the
     * history the Admin backup screen shows and the record that decides which
     * archive is the "latest verified" one.
     *
     * backup_drive_connections — the single Google Drive connection. The
     * refresh token is stored encrypted (APP_KEY) and its rows are excluded
     * from every database dump (config/backup.php), so the credential never
     * leaves this server inside an archive.
     *
     * Also grants the new Admin-only BACKUP_MANAGE permission to the Admin
     * role, for the same reason 2026_11_02_000000 does: production deploys
     * never rerun RoleSeeder.
     */
    public function up(): void
    {
        Schema::create('backup_runs', function (Blueprint $table) {
            $table->id();
            $table->string('trigger', 20); // scheduled | manual | cli
            $table->foreignId('triggered_by_user_id')->nullable()->constrained('users')->nullOnDelete();

            // running → verified (local archives built and checked) →
            // uploaded (both archives on Drive with matching checksums).
            // failed at any step, with failed_stage + error saying where/why.
            $table->string('status', 20)->index();
            $table->string('failed_stage', 30)->nullable();
            $table->text('error')->nullable();

            $table->timestamp('started_at');
            $table->timestamp('verified_at')->nullable();
            $table->timestamp('uploaded_at')->nullable()->index();
            $table->timestamp('finished_at')->nullable();

            $table->string('db_filename')->nullable();
            $table->unsignedBigInteger('db_size')->nullable();
            $table->char('db_sha256', 64)->nullable();
            $table->char('db_md5', 32)->nullable();
            $table->unsignedInteger('db_tables')->nullable();
            $table->unsignedBigInteger('db_rows')->nullable();

            $table->string('files_filename')->nullable();
            $table->unsignedBigInteger('files_size')->nullable();
            $table->char('files_sha256', 64)->nullable();
            $table->char('files_md5', 32)->nullable();
            $table->unsignedInteger('files_count')->nullable();

            $table->string('drive_db_file_id')->nullable();
            $table->string('drive_files_file_id')->nullable();
            $table->string('upload_status', 30)->nullable(); // pending | uploaded | failed | not_configured
            $table->unsignedTinyInteger('upload_attempts')->default(0);

            $table->timestamp('local_purged_at')->nullable();
            $table->timestamp('drive_purged_at')->nullable();

            $table->json('log')->nullable();
            $table->timestamps();
        });

        Schema::create('backup_drive_connections', function (Blueprint $table) {
            $table->id();
            $table->text('refresh_token'); // encrypted cast
            $table->string('account_email')->nullable();
            $table->string('root_folder_id')->nullable();
            $table->string('db_folder_id')->nullable();
            $table->string('files_folder_id')->nullable();
            $table->foreignId('connected_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('connected_at')->nullable();
            $table->timestamp('last_checked_at')->nullable();
            $table->string('last_error')->nullable();
            $table->timestamps();
        });

        $admin = Role::where('name', 'Admin')->where('guard_name', 'api')->first();
        if ($admin) {
            Permission::firstOrCreate(['name' => 'BACKUP_MANAGE', 'guard_name' => 'api']);
            $admin->givePermissionTo('BACKUP_MANAGE');
            app(PermissionRegistrar::class)->forgetCachedPermissions();
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('backup_drive_connections');
        Schema::dropIfExists('backup_runs');
    }
};
