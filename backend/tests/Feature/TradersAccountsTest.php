<?php

namespace Tests\Feature;

use App\Models\User;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Bhuiyan Traders has its own user accounts, separate from Bhuiyan Industry's. */
class TradersAccountsTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);
    }

    private function user(string $business, string $role = 'Admin', string $email = 'a@example.com'): User
    {
        $u = User::create(['business' => $business, 'name' => ucfirst($business).' person', 'email' => $email, 'password' => 'secret-pass', 'is_active' => true]);
        $u->assignRole($role);

        return $u;
    }

    public function test_each_sign_in_accepts_only_its_own_accounts(): void
    {
        $this->user('industry', 'Admin', 'ind@example.com');
        $this->user('traders', 'Admin', 'tr@example.com');

        $this->postJson('/api/login', ['email' => 'ind@example.com', 'password' => 'secret-pass'])->assertOk();
        $this->postJson('/api/login', ['email' => 'tr@example.com', 'password' => 'secret-pass'])->assertStatus(422);
        $this->postJson('/api/traders/login', ['email' => 'tr@example.com', 'password' => 'secret-pass'])->assertOk();
        $this->postJson('/api/traders/login', ['email' => 'ind@example.com', 'password' => 'secret-pass'])->assertStatus(422);
    }

    public function test_the_same_email_can_hold_one_account_in_each_business_with_its_own_password(): void
    {
        $this->user('industry');
        $t = $this->user('traders');
        $t->update(['password' => 'traders-only-pass']);

        $this->postJson('/api/traders/login', ['email' => 'a@example.com', 'password' => 'secret-pass'])->assertStatus(422);
        $this->postJson('/api/traders/login', ['email' => 'a@example.com', 'password' => 'traders-only-pass'])->assertOk();
        $this->postJson('/api/login', ['email' => 'a@example.com', 'password' => 'secret-pass'])->assertOk();
    }

    public function test_an_account_cannot_call_the_other_business(): void
    {
        Sanctum::actingAs($this->user('industry'), [], 'sanctum');
        $this->getJson('/api/products')->assertOk();
        $this->getJson('/api/traders/bootstrap')->assertForbidden();

        Sanctum::actingAs($this->user('traders', 'Admin', 'b@example.com'), [], 'sanctum');
        $this->getJson('/api/traders/bootstrap')->assertOk();
        $this->getJson('/api/products')->assertForbidden();
        $this->getJson('/api/users')->assertForbidden();
    }

    public function test_traders_settings_manage_only_traders_accounts(): void
    {
        $industry = $this->user('industry', 'Staff', 'ind@example.com');
        Sanctum::actingAs($this->user('traders', 'Admin', 'boss@example.com'), [], 'sanctum');

        $this->assertSame(['boss@example.com'], collect($this->getJson('/api/traders/users')->json())->pluck('email')->all());

        $id = $this->postJson('/api/traders/users', [
            'name' => 'Clerk', 'email' => 'ind@example.com', 'password' => 'password1', 'password_confirmation' => 'password1', 'roles' => ['Staff'],
        ])->assertCreated()->assertJsonPath('business', 'traders')->json('id');

        $this->putJson("/api/traders/users/{$id}", ['name' => 'Clerk', 'email' => 'ind@example.com', 'roles' => ['Manager']])->assertOk()->assertJsonPath('roles.0', 'Manager');
        $this->postJson("/api/traders/users/{$id}/reset-password", ['password' => 'password2', 'password_confirmation' => 'password2'])->assertOk();

        // Industry's account is invisible and untouchable from Traders.
        $this->putJson("/api/traders/users/{$industry->id}", ['name' => 'X', 'email' => 'x@example.com'])->assertNotFound();
        $this->deleteJson("/api/traders/users/{$industry->id}")->assertNotFound();
        $this->assertTrue(User::whereKey($industry->id)->where('name', 'Industry person')->exists());

        $this->deleteJson("/api/traders/users/{$id}")->assertNoContent();
    }

    public function test_me_and_sign_out_work_with_a_traders_sign_in(): void
    {
        $token = $this->user('traders')->createToken('bhuiyan-traders')->plainTextToken;

        $this->withToken($token)->getJson('/api/me')->assertOk()->assertJsonPath('business', 'traders');
        $this->withToken($token)->postJson('/api/logout')->assertOk();
    }

    public function test_industry_users_list_never_shows_traders_accounts(): void
    {
        $this->user('traders', 'Staff', 'tr@example.com');
        Sanctum::actingAs($this->user('industry', 'Admin', 'ind@example.com'), [], 'sanctum');

        $this->assertSame(['ind@example.com'], collect($this->getJson('/api/users')->json())->pluck('email')->all());
        $tr = User::where('business', 'traders')->first();
        $this->deleteJson("/api/users/{$tr->id}")->assertNotFound();
    }

    public function test_only_traders_settings_editors_can_manage_traders_users(): void
    {
        Sanctum::actingAs($this->user('traders', 'Staff', 's@example.com'), [], 'sanctum');
        $this->getJson('/api/traders/users')->assertForbidden();
        $this->postJson('/api/traders/users', ['name' => 'X', 'email' => 'x@example.com', 'password' => 'password1', 'password_confirmation' => 'password1'])->assertForbidden();
    }

    public function test_traders_roles_tab_changes_only_traders_permissions_and_keeps_its_own_roles(): void
    {
        Sanctum::actingAs($this->user('traders', 'Admin', 'boss@example.com'), [], 'sanctum');
        $names = collect($this->getJson('/api/traders/roles')->assertOk()->json())->pluck('name')->all();
        $this->assertEqualsCanonicalizing(['Admin', 'Manager', 'Staff'], $names);

        // Shared role: Traders permissions change, Industry permissions stay, rename refused.
        $manager = \Spatie\Permission\Models\Role::findByName('Manager', 'api');
        $industryPerms = $manager->permissions->pluck('name')->reject(fn ($p) => str_starts_with($p, 'TRADERS_'))->sort()->values()->all();
        $this->putJson("/api/traders/roles/{$manager->id}", ['name' => 'Manager', 'permissions' => ['TRADERS_DASHBOARD_VIEW', 'SALES_VIEW']])->assertOk();
        $after = $manager->fresh('permissions')->permissions->pluck('name');
        $this->assertSame(['TRADERS_DASHBOARD_VIEW'], $after->filter(fn ($p) => str_starts_with($p, 'TRADERS_'))->values()->all());
        $this->assertSame($industryPerms, $after->reject(fn ($p) => str_starts_with($p, 'TRADERS_'))->sort()->values()->all());
        $this->putJson("/api/traders/roles/{$manager->id}", ['name' => 'Boss', 'permissions' => []])->assertStatus(422);
        $this->deleteJson("/api/traders/roles/{$manager->id}")->assertStatus(422);

        // Traders-only role: only TRADERS_* kept, assignable to Traders users, invisible to Industry.
        $id = $this->postJson('/api/traders/roles', ['name' => 'Cashier', 'permissions' => ['TRADERS_LEDGER_VIEW', 'SALES_VIEW']])
            ->assertCreated()->assertJsonPath('business', 'traders')->assertJsonPath('permissions', ['TRADERS_LEDGER_VIEW'])->json('id');
        $this->postJson('/api/traders/users', ['name' => 'C', 'email' => 'c@example.com', 'password' => 'password1', 'password_confirmation' => 'password1', 'roles' => ['Cashier']])->assertCreated();

        Sanctum::actingAs($this->user('industry', 'Admin', 'ind@example.com'), [], 'sanctum');
        $this->assertNotContains('Cashier', collect($this->getJson('/api/roles')->json())->pluck('name')->all());
        $this->putJson("/api/roles/{$id}", ['name' => 'Cashier', 'permissions' => []])->assertNotFound();
        $this->postJson('/api/users', ['name' => 'D', 'email' => 'd@example.com', 'password' => 'password1', 'password_confirmation' => 'password1', 'roles' => ['Cashier']])->assertStatus(422);
    }

    public function test_industry_roles_tab_never_changes_traders_permissions(): void
    {
        Sanctum::actingAs($this->user('industry', 'Admin', 'ind@example.com'), [], 'sanctum');

        // Shared role edited from Industry: its Industry set is replaced, its TRADERS_* set is untouched.
        $staff = \Spatie\Permission\Models\Role::findByName('Staff', 'api');
        $tradersPerms = $staff->permissions->pluck('name')->filter(fn ($p) => str_starts_with($p, 'TRADERS_'))->sort()->values()->all();
        $this->assertNotEmpty($tradersPerms);
        $this->putJson("/api/roles/{$staff->id}", ['name' => 'Staff', 'permissions' => ['SALES_VIEW', 'TRADERS_AUDIT_VIEW']])->assertOk();
        $after = $staff->fresh('permissions')->permissions->pluck('name');
        $this->assertSame(['SALES_VIEW'], $after->reject(fn ($p) => str_starts_with($p, 'TRADERS_'))->values()->all());
        $this->assertSame($tradersPerms, $after->filter(fn ($p) => str_starts_with($p, 'TRADERS_'))->sort()->values()->all());

        // A role created in Industry never gets Traders permissions.
        $this->postJson('/api/roles', ['name' => 'Clerk', 'permissions' => ['SALES_VIEW', 'TRADERS_LEDGER_VIEW']])
            ->assertCreated()->assertJsonPath('permissions', ['SALES_VIEW']);
    }
}
