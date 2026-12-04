<?php

namespace App\Models\Concerns;

use Illuminate\Database\Eloquent\Builder;

/**
 * Eloquent's bulk `forceDelete()` runs straight on the underlying query and
 * skips global scopes — so on a company-scoped model it would delete the
 * matching rows of *every* company. This builder applies the scopes first,
 * so a bulk force-delete stays inside the current company's books like every
 * other query does. (Nothing in the app calls it today; this keeps it safe
 * for whatever does later.)
 */
class CompanyScopedBuilder extends Builder
{
    public function forceDelete()
    {
        return $this->applyScopes()->getQuery()->delete();
    }
}
