<?php

namespace Tests\Concerns;

use App\Models\User;
use Illuminate\Contracts\Auth\Authenticatable;
use Laravel\Sanctum\Sanctum;

/**
 * Industry and Traders have separate accounts (`users.business`), but these
 * tests exercise both businesses as "the same person". Whoever is signed in,
 * a request to /api/traders/* is sent as their Traders twin (same roles,
 * business = traders) and any other request as the Industry account.
 */
trait ActsInEachBusiness
{
    public function call($method, $uri, $parameters = [], $cookies = [], $files = [], $server = [], $content = null)
    {
        $current = auth('sanctum')->user();
        if ($current instanceof User) {
            $wanted = str_starts_with(ltrim(parse_url($uri, PHP_URL_PATH) ?? '', '/'), 'api/traders/') ? 'traders' : 'industry';
            if ($current->business !== $wanted) {
                Sanctum::actingAs($this->twinOf($current, $wanted), [], 'sanctum');
            }
        }

        return parent::call($method, $uri, $parameters, $cookies, $files, $server, $content);
    }

    private function twinOf(User $user, string $business): Authenticatable
    {
        $email = $user->email;
        $twin = User::where('business', $business)->where('email', $email)->first();
        if (! $twin) {
            $twin = User::create([
                'business' => $business, 'name' => $user->name, 'email' => $email,
                'password' => 'password', 'is_active' => $user->is_active ?? true,
            ]);
        }
        $twin->syncRoles($user->getRoleNames());
        $twin->syncPermissions($user->getDirectPermissions());

        return $twin;
    }
}
