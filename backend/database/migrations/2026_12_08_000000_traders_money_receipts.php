<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

/**
 * Bhuiyan Traders — Money Receipts, and an Import reference number.
 *
 * A Money Receipt records money (cash or a cheque) a customer handed over.
 * Creating one writes ONE customer payment (customer_transactions, via
 * CustomerLedgerService) with no Cash & Bank row — the due drops / advance
 * appears at once, but no account balance moves. "Post to Cash/Bank" later
 * writes the single Cash & Bank row, linked both to that same customer
 * payment (customer_transaction_id) and to the receipt
 * (transactions.trader_money_receipt_id), so the payment is never counted
 * twice. Cancelling or a bounced cheque voids the customer payment (and the
 * cash row if it was posted); the receipt itself is kept with its status.
 */
return new class extends Migration
{
    private const PERMISSIONS = ['TRADERS_RECEIPTS_VIEW', 'TRADERS_RECEIPTS_CREATE', 'TRADERS_RECEIPTS_EDIT', 'TRADERS_RECEIPTS_DELETE'];

    public function up(): void
    {
        Schema::create('trader_money_receipts', function (Blueprint $t) {
            $t->id();
            $t->string('company', 20)->default('traders')->index();
            $t->string('receipt_no', 40);
            $t->date('date')->index();
            $t->foreignId('customer_id')->constrained('customers')->restrictOnDelete();
            $t->string('description', 255)->nullable();
            $t->decimal('amount', 15, 2);
            $t->enum('method', ['cash', 'cheque']);
            $t->string('bank_name', 120)->nullable();
            $t->string('cheque_no', 60)->nullable()->index();
            $t->date('cheque_date')->nullable();
            // pending = recorded, not yet in any account; posted = in Cash/Bank;
            // cancelled = withdrawn; bounced = cheque not honoured.
            $t->enum('status', ['pending', 'posted', 'cancelled', 'bounced'])->default('pending')->index();
            $t->foreignId('customer_transaction_id')->nullable()->constrained('customer_transactions')->nullOnDelete();
            $t->foreignId('posted_account_id')->nullable()->constrained('accounts')->nullOnDelete();
            $t->date('posted_date')->nullable();
            $t->foreignId('posted_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $t->string('status_reason')->nullable();
            $t->foreignId('status_changed_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->unique(['company', 'receipt_no']);
        });

        Schema::table('transactions', function (Blueprint $t) {
            // Unique: a receipt can be posted to Cash/Bank at most once.
            $t->foreignId('trader_money_receipt_id')->nullable()->unique()->constrained('trader_money_receipts')->nullOnDelete();
        });

        Schema::table('trader_imports', function (Blueprint $t) {
            $t->string('reference_no', 40)->nullable()->after('company');
        });
        // Existing imports get IMP-<year>-<nnn> in date order, so history is searchable too.
        $seq = [];
        foreach (DB::table('trader_imports')->orderBy('date')->orderBy('id')->get(['id', 'date']) as $row) {
            $year = substr((string) $row->date, 0, 4);
            $seq[$year] = ($seq[$year] ?? 0) + 1;
            DB::table('trader_imports')->where('id', $row->id)->update(['reference_no' => sprintf('IMP-%s-%03d', $year, $seq[$year])]);
        }
        Schema::table('trader_imports', function (Blueprint $t) {
            $t->unique(['company', 'reference_no']);
        });

        foreach (self::PERMISSIONS as $name) {
            Permission::firstOrCreate(['name' => $name, 'guard_name' => 'api']);
        }
        $grants = [
            'Admin' => self::PERMISSIONS,
            'Manager' => self::PERMISSIONS,
            'Staff' => ['TRADERS_RECEIPTS_VIEW', 'TRADERS_RECEIPTS_CREATE'],
        ];
        foreach ($grants as $roleName => $permissions) {
            Role::where('name', $roleName)->where('guard_name', 'api')->first()?->givePermissionTo($permissions);
        }
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        Schema::table('trader_imports', function (Blueprint $t) {
            $t->dropUnique(['company', 'reference_no']);
            $t->dropColumn('reference_no');
        });
        Schema::table('transactions', function (Blueprint $t) {
            $t->dropConstrainedForeignId('trader_money_receipt_id');
        });
        Schema::dropIfExists('trader_money_receipts');
        Permission::whereIn('name', self::PERMISSIONS)->delete();
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }
};
