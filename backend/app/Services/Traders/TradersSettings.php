<?php

namespace App\Services\Traders;

use App\Models\CompanySetting;
use App\Support\Company;
use App\Support\CompanyContext;

/**
 * Bhuiyan Traders' configuration (key/value rows in company_settings, scoped
 * to Traders — Industry has none of these and is never affected).
 *
 *   feet_per_ton     approximate conversion used only to *estimate* the other
 *                    unit on import/export forms (default 25). Never used for
 *                    pricing or totals, and snapshotted on each record.
 *   invoice_prefix   export invoice numbers: <PREFIX>-<YEAR>-<NNN>
 *   default_unit     unit preselected on new import/export lines
 *   pdf_footer_note  printed under Traders documents
 */
class TradersSettings
{
    public const DEFAULTS = [
        'feet_per_ton' => 25.0,
        'invoice_prefix' => 'TRD',
        'default_unit' => 'feet',
        'pdf_footer_note' => '',
    ];

    public function __construct(private CompanyContext $context) {}

    /** @return array{feet_per_ton: float, invoice_prefix: string, default_unit: string, pdf_footer_note: string} */
    public function all(): array
    {
        $this->assertTraders();
        $stored = CompanySetting::pluck('value', 'key')->all();
        $values = array_merge(self::DEFAULTS, array_intersect_key($stored, self::DEFAULTS));

        return [
            'feet_per_ton' => (float) $values['feet_per_ton'],
            'invoice_prefix' => (string) $values['invoice_prefix'],
            'default_unit' => $values['default_unit'] === 'ton' ? 'ton' : 'feet',
            'pdf_footer_note' => (string) ($values['pdf_footer_note'] ?? ''),
        ];
    }

    public function feetPerTon(): float
    {
        return $this->all()['feet_per_ton'];
    }

    /** @param array<string, mixed> $values already validated */
    public function update(array $values): array
    {
        $this->assertTraders();
        foreach (array_intersect_key($values, self::DEFAULTS) as $key => $value) {
            CompanySetting::updateOrCreate(['key' => $key], ['value' => (string) ($value ?? '')]);
        }

        return $this->all();
    }

    /** These settings only exist in Traders' books — reading them elsewhere is a bug. */
    private function assertTraders(): void
    {
        if (! $this->context->is(Company::TRADERS)) {
            throw new \LogicException('Traders settings are only available in the Bhuiyan Traders context.');
        }
    }
}
