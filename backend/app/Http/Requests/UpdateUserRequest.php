<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateUserRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        $user = $this->route('user');

        return [
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:190', Rule::unique('users', 'email')->where('business', $this->routeIs('traders.*') ? 'traders' : 'industry')->ignore($user)],
            'is_active' => ['boolean'],
            // Present only for a caller who holds USERS_ROLE_ASSIGNMENT_EDIT —
            // the controller ignores this field entirely otherwise.
            'roles' => ['array'],
            // Only roles of this business: Traders-only roles never reach Industry accounts.
            'roles.*' => ['string', Rule::exists('roles', 'name')->where(fn ($q) => $this->routeIs('traders.*')
                ? $q->where(fn ($w) => $w->whereNull('business')->orWhere('business', 'traders'))
                : $q->where(fn ($w) => $w->whereNull('business')->orWhere('business', '!=', 'traders')))],
        ];
    }
}
