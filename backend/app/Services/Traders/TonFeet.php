<?php

namespace App\Services\Traders;

/**
 * TON ↔ Feet for Bhuiyan Traders — always an *approximation*.
 *
 * A record is billed in one unit; that quantity is what the user entered and
 * is never altered. The other unit is:
 *   - the actual measurement, if the user typed one (flag false) — kept as is;
 *   - otherwise an estimate from the Feet-per-TON factor (flag true).
 * Estimates are display/reporting aids only: pricing and totals always use the
 * billed unit, so a converted quantity is never added to an actual one.
 */
class TonFeet
{
    /**
     * @param  'ton'|'feet'  $unit  the billed unit
     * @return array{ton: float, feet: float|null, ton_estimated: bool, feet_estimated: bool}|array{ton: float|null, feet: float, ton_estimated: bool, feet_estimated: bool}
     */
    public static function resolve(string $unit, ?float $ton, ?float $feet, bool $otherIsEstimate, float $feetPerTon): array
    {
        if ($unit === 'ton') {
            $actualOther = ! $otherIsEstimate && $feet !== null;

            return [
                'ton' => (float) $ton,
                'feet' => $actualOther ? $feet : round((float) $ton * $feetPerTon, 3),
                'ton_estimated' => false,
                'feet_estimated' => ! $actualOther,
            ];
        }

        $actualOther = ! $otherIsEstimate && $ton !== null;

        return [
            'ton' => $actualOther ? $ton : round((float) $feet / $feetPerTon, 3),
            'feet' => (float) $feet,
            'ton_estimated' => ! $actualOther,
            'feet_estimated' => false,
        ];
    }

    /** Quantity in the billed unit. */
    public static function billed(string $unit, array $resolved): float
    {
        return (float) ($unit === 'ton' ? $resolved['ton'] : $resolved['feet']);
    }
}
