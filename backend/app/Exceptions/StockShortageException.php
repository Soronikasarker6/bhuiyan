<?php

namespace App\Exceptions;

use App\Support\Permissions;
use Illuminate\Http\JsonResponse;
use RuntimeException;

/**
 * A Bhuiyan Traders export would take more finished goods than are in stock,
 * and no authorized override was given. Answered as 422 with the shortages,
 * so the form can warn and (for an authorized user) offer the override.
 */
class StockShortageException extends RuntimeException
{
    /** @param list<array{product_id: int, product: string, unit: string, available: float, requested: float, deficit: float}> $shortages */
    public function __construct(public readonly array $shortages)
    {
        parent::__construct('Not enough stock for this export.');
    }

    public function render(): JsonResponse
    {
        return response()->json([
            'message' => $this->getMessage(),
            'code' => 'stock_shortage',
            'shortages' => $this->shortages,
            'can_override' => (bool) auth()->user()?->can(Permissions::TRADERS_STOCK_OVERRIDE),
        ], 422);
    }
}
