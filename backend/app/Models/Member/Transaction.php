<?php

namespace App\Models\Member;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use App\Models\Member\Membership;

class Transaction extends Model
{
    use HasFactory;

    protected $fillable = [
        'transaction_id', 'transaction_date', 'member_id', 'membership_id', 'type',
        'description', 'payment_method', 'amount', 'status', 'reference_number',
        'member_name_snapshot', 'member_profile_pic_snapshot', 'member_email_snapshot',
        'package_name_snapshot', 'package_category_snapshot',
        'period_start', 'period_end', 'list_price',
        'void_reason', 'voided_at',
    ];

    /** A payment recorded by mistake: kept in the list, not counted as income. Not a refund. */
    public const VOIDED = 'Voided';

    protected $casts = [
        'voided_at' => 'datetime',
    ];

    /**
     * The package a payment was for, as lists and reports show it. $plans is
     * only used for very old payments that saved no package of their own.
     *
     * @return array{title: string, category: string}
     */
    public function packageDetails($plans): array
    {
        $plan = $this->membership?->plan;
        $planName = trim((string) ($this->package_name_snapshot ?: $plan?->name ?: $this->membership?->plan_type));
        if (! $plan && $planName === '') {
            $description = trim((string) $this->description);
            $plan = $plans->first(fn ($item) => str_contains(strtolower($description), strtolower($item->name)));
            $planName = trim((string) ($plan?->name ?: $description));
        }

        return [
            'title' => ($planName ?: 'Unknown') . ' Package Payment'
                . match ($this->type) {
                    'Subscription Upgrade' => ' + Upgraded',
                    'Subscription Renewal' => ' + Renewed',
                    default => '',
                },
            'category' => match ($this->package_category_snapshot ?: $plan?->category) {
                'with_coach' => 'With Coach Subscription',
                'walk_in' => 'Walk-In Package',
                default => 'Normal Subscription',
            },
        ];
    }

    public function member()
    {
        return $this->belongsTo(Member::class);
    }

    public function membership()
    {
        return $this->belongsTo(Membership::class);
    }
}
