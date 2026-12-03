<?php

namespace App\Models\Member;

use App\Models\Gym\Plan;
use Illuminate\Database\Eloquent\Model;

/**
 * A finished period of a member's subscription (its history).
 *
 * A member has one subscription record. When it ends and they pay again,
 * the period that ended is saved here and the same record starts over.
 */
class MembershipPeriod extends Model
{
    protected $fillable = [
        'membership_id',
        'plan_id',
        'plan_type',
        'start_date',
        'end_date',
        'status',
        'was_upgraded',
        'period_opened_at',
        'closed_at',
    ];

    protected $casts = [
        'was_upgraded' => 'boolean',
        'period_opened_at' => 'datetime',
        'closed_at' => 'datetime',
    ];

    public function membership()
    {
        return $this->belongsTo(Membership::class);
    }

    public function plan()
    {
        return $this->belongsTo(Plan::class);
    }
}
