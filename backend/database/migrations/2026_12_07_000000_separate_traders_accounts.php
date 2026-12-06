<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Bhuiyan Traders gets its own user accounts. `users.business` says which
 * business an account signs in to ('industry' or 'traders'); an email is
 * unique within a business, so the same address can hold one account in each.
 *
 * So Traders isn't locked out on day one, every active Industry Admin gets a
 * matching Traders Admin account (same name, email and password hash). From
 * then on the two accounts are independent — Traders Settings → Users
 * manages Traders' accounts.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $t) {
            $t->string('business', 20)->default('industry')->after('id')->index();
        });

        Schema::table('users', function (Blueprint $t) {
            $t->dropUnique('users_email_unique');
            $t->unique(['business', 'email']);
        });

        $adminRoleId = DB::table('roles')->where('name', 'Admin')->value('id');
        if (! $adminRoleId) {
            return;
        }

        $admins = DB::table('users')
            ->join('model_has_roles', function ($j) use ($adminRoleId) {
                $j->on('model_has_roles.model_id', '=', 'users.id')
                    ->where('model_has_roles.model_type', 'App\\Models\\User')
                    ->where('model_has_roles.role_id', $adminRoleId);
            })
            ->where('users.business', 'industry')
            ->where('users.is_active', true)
            ->select('users.name', 'users.email', 'users.password')
            ->get();

        foreach ($admins as $a) {
            $id = DB::table('users')->insertGetId([
                'business' => 'traders',
                'name' => $a->name,
                'email' => $a->email,
                'password' => $a->password,
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('model_has_roles')->insert(['role_id' => $adminRoleId, 'model_type' => 'App\\Models\\User', 'model_id' => $id]);
        }
    }

    public function down(): void
    {
        $ids = DB::table('users')->where('business', 'traders')->pluck('id');
        DB::table('model_has_roles')->where('model_type', 'App\\Models\\User')->whereIn('model_id', $ids)->delete();
        DB::table('personal_access_tokens')->where('tokenable_type', 'App\\Models\\User')->whereIn('tokenable_id', $ids)->delete();
        DB::table('users')->whereIn('id', $ids)->delete();

        Schema::table('users', function (Blueprint $t) {
            $t->dropUnique(['business', 'email']);
            $t->unique('email');
            $t->dropColumn('business');
        });
    }
};
