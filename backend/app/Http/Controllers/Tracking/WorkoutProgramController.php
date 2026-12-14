<?php

namespace App\Http\Controllers\Tracking;

use App\Http\Controllers\Controller;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Tracking\WorkoutProgram;
use App\Services\WorkoutPlanScheduler;
use App\Services\WorkoutProgramService;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** A With Coach member's 30-day plan: the Training plan tab of the member profile. */
class WorkoutProgramController extends Controller
{
    public function __construct(
        private WorkoutProgramService $programs,
        private WorkoutPlanScheduler $scheduler,
    ) {
    }

    /**
     * The member's 30-day plans with the state of each day. This only reads:
     * the profile loads it together with the weekly plan, which schedules the
     * tasks, and two requests doing that at once could make them twice.
     */
    public function show($id)
    {
        abort_unless(Member::whereKey($id)->exists(), 404);

        return response()->json($this->programs->forMember((int) $id));
    }

    /** "Change plan": a new 30-day plan from today, in place of what is left of the old one. */
    public function store(Request $request, $id)
    {
        $validated = $request->validate(WorkoutProgramService::rules(required: true));

        DB::transaction(function () use ($id, $validated) {
            Member::whereKey($id)->lockForUpdate()->firstOrFail();
            $subscription = $this->runningSubscription((int) $id);
            $this->programs->assign(
                (int) $id,
                $validated['body_goal'],
                $validated['days_per_week'] ?? null,
                // With Coach may still have to start.
                max(today()->toDateString(), substr((string) $subscription->start_date, 0, 10)),
            );
            $this->scheduler->fillUpcomingWeek((int) $id);
        });

        return response()->json($this->programs->forMember((int) $id), 201);
    }

    /** "Edit": the exercises of one day, with the same limits as the weekly plan. */
    public function updateDay(Request $request, $id, $programId, $dayNumber)
    {
        $validated = $request->validate([
            'exercises' => 'present|array|max:20',
            'exercises.*.exercise' => 'required|string|max:255',
            'exercises.*.sets' => 'required|integer|min:1|max:99',
            'exercises.*.reps' => 'required|integer|min:1|max:999',
            'apply_to_later' => 'boolean',
        ]);
        $exercises = array_map(fn (array $exercise) => [
            'exercise' => strtoupper(trim($exercise['exercise'])),
            'sets' => (int) $exercise['sets'],
            'reps' => (int) $exercise['reps'],
        ], array_values($validated['exercises']));

        // Each exercise once a day: the camera could verify neither of two copies.
        $names = array_column($exercises, 'exercise');
        foreach (array_diff_key($names, array_unique($names)) as $index => $name) {
            throw ValidationException::withMessages([
                "exercises.{$index}.exercise" => ["{$name} is already in this day. Plan each exercise once a day."],
            ]);
        }

        DB::transaction(function () use ($id, $programId, $dayNumber, $exercises, $validated) {
            $program = WorkoutProgram::where('member_id', $id)->lockForUpdate()->findOrFail($programId);
            $this->runningSubscription((int) $id);
            $day = collect($program->days)->firstWhere('day', (int) $dayNumber);
            abort_if(!$day, 404);
            if ($day['date'] < today()->toDateString()) {
                throw ValidationException::withMessages([
                    'day' => ['Day ' . $day['day'] . ' (' . Carbon::parse($day['date'])->format('M j') . ') is over, so it can no longer be changed.'],
                ]);
            }

            $this->programs->updateDay($program, $day['day'], $exercises, (bool) ($validated['apply_to_later'] ?? false));
            $this->scheduler->fillUpcomingWeek((int) $id);
        });

        return response()->json($this->programs->forMember((int) $id));
    }

    /** The member's With Coach subscription; a plan cannot change without one, or while it is paused. */
    private function runningSubscription(int $memberId): Membership
    {
        $subscription = $this->scheduler->coachSubscription($memberId);
        if (!$subscription || $subscription->status === Membership::PAUSED) {
            throw ValidationException::withMessages([
                'member' => [$subscription
                    ? 'This With Coach package is paused. Resume it first, then change the plan.'
                    : 'Training plans are for With Coach members. Sell or upgrade this member to With Coach first.'],
            ]);
        }

        return $subscription;
    }
}
