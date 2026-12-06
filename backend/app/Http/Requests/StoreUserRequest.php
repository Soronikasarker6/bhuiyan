<?php

namespace App\Http\Requests;

use Illuminate\Validation\Rule;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rules\Password;

class StoreUserRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:190', Rule::unique('users', 'email')->where('business', $this->routeIs('traders.*') ? 'traders' : 'industry')],
            'password' => ['required', 'confirmed', Password::min(8)],
            'is_active' => ['boolean'],
            'roles' => ['array'],
            // Only roles of this business: Traders-only roles never reach Industry accounts.
            'roles.*' => ['string', Rule::exists('roles', 'name')->where(fn ($q) => $this->routeIs('traders.*')
                ? $q->where(fn ($w) => $w->whereNull('business')->orWhere('business', 'traders'))
                : $q->where(fn ($w) => $w->whereNull('business')->orWhere('business', '!=', 'traders')))],
        ];
    }
}
