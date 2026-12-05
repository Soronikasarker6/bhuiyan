<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Support\CompanyRules;
use App\Models\Product;
use Illuminate\Http\Request;

/** The raw-material / finished-good catalog — dynamic, not hardcoded. */
class ProductController extends Controller
{
    public function index()
    {
        return Product::orderBy('name')->get();
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['required', 'string', 'max:40', CompanyRules::uniqueProductCode()],
            'description' => ['nullable', 'string', 'max:255'],
            'unit' => ['required', 'string', 'max:40'],
            'active' => ['boolean'],
            'default_price_per_ton' => ['nullable', 'numeric', 'min:0'],
            'default_price_per_feet' => ['nullable', 'numeric', 'min:0'],
        ]);

        return response()->json(Product::create($data), 201);
    }

    public function update(Request $request, Product $product)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['required', 'string', 'max:40', CompanyRules::uniqueProductCode($product->id)],
            'description' => ['nullable', 'string', 'max:255'],
            'unit' => ['required', 'string', 'max:40'],
            'active' => ['boolean'],
            'default_price_per_ton' => ['nullable', 'numeric', 'min:0'],
            'default_price_per_feet' => ['nullable', 'numeric', 'min:0'],
        ]);

        $product->update($data);

        return $product;
    }

    public function destroy(Product $product)
    {
        return $this->guardedDelete(
            fn () => $product->delete(),
            'This product is still referenced by shipments, production, or sales — deactivate it instead of deleting.'
        );
    }
}
