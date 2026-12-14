<?php

namespace App\Models\Tracking;

use App\Models\Member\Member;
use Illuminate\Database\Eloquent\Model;

/**
 * A member's 30-day training plan. Each entry of `days` is
 * { day, date, title, note, exercises: [{ exercise, sets, reps }] };
 * a day with no exercises is a rest day.
 */
class WorkoutProgram extends Model
{
    protected $fillable = [
        'member_id', 'goal', 'days_per_week', 'start_date', 'end_date', 'days',
    ];

    protected $casts = [
        'days_per_week' => 'integer',
        'days' => 'array',
    ];

    public function member()
    {
        return $this->belongsTo(Member::class);
    }

    /** The plan's entry for a date (YYYY-MM-DD), or null when the plan has no day on it. */
    public function dayOn(string $date): ?array
    {
        foreach ($this->days as $day) {
            if ($day['date'] === $date) {
                return $day;
            }
        }

        return null;
    }
}
