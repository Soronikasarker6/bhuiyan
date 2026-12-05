<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use App\Support\Company;
use App\Support\CompanyContext;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Storage;

/**
 * The single source of truth for the business's own identity — who it is,
 * what it does, who answers for it, and how to reach it. Every printed
 * document (invoice, register, report) reads this instead of carrying its
 * own copy, so a change here reaches every future document at once and
 * never leaves one PDF disagreeing with another.
 *
 * A singleton by convention, not by schema constraint: `current()` is the
 * only way the rest of the app touches this model, and it always resolves
 * to the same one row (creating it, seeded with sensible defaults, the
 * first time anything asks). There is deliberately no route to create a
 * second row.
 */
class CompanyProfile extends Model
{
    use BelongsToCompany;

    protected $fillable = [
        'name', 'tagline', 'owner_name', 'designation',
        'phone', 'email', 'address', 'website', 'logo_path',
    ];

    protected $hidden = ['logo_path'];

    protected $appends = ['logo_url'];

    /** First-run defaults per company — each business has its own profile row (BelongsToCompany). */
    private const DEFAULTS = [
        Company::INDUSTRY => [
            'name' => 'BHUIYAN INDUSTRY',
            'tagline' => 'Agro-Based Limestone Manufacturing Company',
            'owner_name' => 'Aminul Islam Bhuiyan',
            'designation' => 'Founder & CEO',
        ],
        Company::TRADERS => [
            'name' => 'BHUIYAN TRADERS',
            'tagline' => 'Limestone Import & Trading',
            'owner_name' => 'Aminul Islam Bhuiyan',
            'designation' => 'Proprietor',
        ],
    ];

    /** The current company's profile (Industry's on Industry routes, Traders' on /traders routes). */
    public static function current(): self
    {
        return static::query()->first()
            ?? static::create(self::DEFAULTS[app(CompanyContext::class)->current()]);
    }

    /**
     * Served through the API (`GET /api/public/company-logo`), not as a
     * `/storage/...` file URL: on the live host only `/api` reaches Laravel —
     * the web root is the frontend build, so a storage URL fell through to the
     * SPA's index.html and rendered as a broken image. `v` busts the browser
     * cache whenever the logo is replaced.
     */
    public function getLogoUrlAttribute(): ?string
    {
        if (! $this->logo_path) {
            return null;
        }

        $path = $this->company === Company::TRADERS ? '/api/public/traders/company-logo' : '/api/public/company-logo';

        return url($path).'?v='.substr(md5($this->logo_path), 0, 12);
    }

    /** The stored logo file, or null when none is set or the file is missing. */
    public function logoFile(): ?string
    {
        return $this->logo_path && Storage::disk('public')->exists($this->logo_path)
            ? Storage::disk('public')->path($this->logo_path)
            : null;
    }
}
