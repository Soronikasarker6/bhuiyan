<?php

namespace App\Http\Requests;

use App\Models\Sale;
use App\Support\CompanyRules;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreSaleRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        $raw = $this->isRawMaterial();

        return [
            'date' => ['required', 'date', 'before_or_equal:today'],
            'customer_id' => ['required', CompanyRules::exists('customers')],
            'sale_type' => ['nullable', Rule::in(Sale::TYPES)],
            'truck_no' => ['nullable', 'string', 'max:40'],
            'notes' => ['nullable', 'string', 'max:500'],
            'paid_at_sale' => ['nullable', 'numeric', 'gte:0'],
            // Optional; recorded beside the sale, never added to its total or posted.
            'transport_cost' => ['nullable', 'numeric', 'gte:0', 'max:999999999'],
            // Which Cash & Bank account a "paid at sale" amount lands in — falls
            // back to the system Cash account when omitted (see SalesService).
            'account_id' => ['nullable', CompanyRules::account()],
        ] + ($raw ? [
            // Raw material sale: one material, its net weight as entered at
            // billing, one rate. The line is built server-side from these
            // (see SalesService::withRawMaterialLine).
            'product_id' => ['required', CompanyRules::exists('products')],
            'net_weight_kg' => ['required', 'numeric', 'gt:0'],
            'rate_per_ton' => ['required', 'numeric', 'gt:0'],
            // Optional weighbridge readings — stored as a record only. The
            // net weight above is what is billed and deducted, even when it
            // was edited away from gross − tare.
            'gross_weight_kg' => ['nullable', 'numeric', 'gte:0'],
            'tare_weight_kg' => ['nullable', 'numeric', 'gte:0'],
        ] : [
            'items' => ['required', 'array', 'min:1'],
            'items.*.product_id' => ['required', CompanyRules::exists('products')],
            'items.*.mesh_size_id' => ['required', 'exists:mesh_sizes,id'],
            'items.*.bags' => ['required', 'integer', 'gt:0'],
            'items.*.rate_per_ton' => ['required', 'numeric', 'gt:0'],
            'items.*.actual_weight_ton' => ['nullable', 'numeric', 'gt:0'],
        ]);
    }

    private function isRawMaterial(): bool
    {
        return $this->input('sale_type') === Sale::TYPE_RAW_MATERIAL;
    }

    /** Cannot collect more at sale time than the invoice total. */
    public function withValidator($validator): void
    {
        $validator->after(function ($validator) {
            if ($this->isRawMaterial()) {
                $this->validateWeighbridge($validator);
            }

            $items = $this->isRawMaterial() ? [] : $this->input('items', []);
            $total = 0.0;
            foreach ($items as $item) {
                if (! isset($item['bags'], $item['rate_per_ton'], $item['mesh_size_id'])) {
                    continue;
                }
                $mesh = \App\Models\MeshSize::find($item['mesh_size_id']);
                if (! $mesh) {
                    continue;
                }
                $calculated = ((float) $item['bags'] * (float) $mesh->bag_kg) / 1000;
                $actual = (float) ($item['actual_weight_ton'] ?? 0);
                $weight = $actual > 0 ? $actual : $calculated;
                $total += $weight * (float) $item['rate_per_ton'];
            }

            if ($this->isRawMaterial() && is_numeric($this->input('net_weight_kg')) && is_numeric($this->input('rate_per_ton'))) {
                $total = ((float) $this->input('net_weight_kg') / 1000) * (float) $this->input('rate_per_ton');
            }

            $paid = (float) $this->input('paid_at_sale', 0);
            if ($paid > $total) {
                $validator->errors()->add('paid_at_sale', 'Cannot collect more than the invoice total.');
            }
        });
    }

    /**
     * Gross and tare go together: one without the other cannot give a net,
     * so it is refused rather than half-recorded. When both are present the
     * truck must weigh more loaded than empty.
     */
    private function validateWeighbridge($validator): void
    {
        $gross = $this->input('gross_weight_kg');
        $tare = $this->input('tare_weight_kg');
        $hasGross = $gross !== null && $gross !== '';
        $hasTare = $tare !== null && $tare !== '';

        if ($hasGross && ! $hasTare) {
            $validator->errors()->add('tare_weight_kg', 'Enter the tare weight too, or clear the gross weight.');
        } elseif ($hasTare && ! $hasGross) {
            $validator->errors()->add('gross_weight_kg', 'Enter the gross weight too, or clear the tare weight.');
        } elseif ($hasGross && $hasTare && is_numeric($gross) && is_numeric($tare) && (float) $gross <= (float) $tare) {
            $validator->errors()->add('gross_weight_kg', 'Gross weight must be more than tare weight.');
        }
    }
}
