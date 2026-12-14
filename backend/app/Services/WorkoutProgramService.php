<?php

namespace App\Services;

use App\Http\Controllers\Tracking\WorkoutController;
use App\Models\Tracking\WorkoutLog;
use App\Models\Tracking\WorkoutProgram;
use Illuminate\Support\Carbon;
use Illuminate\Validation\Rule;

/**
 * Members' 30-day training plans.
 *
 * A plan is copied from a ready-made preset (database/data/workout_presets.json,
 * made from Workout_Presets_30_Days.md) that fits the member's body goal and
 * the days they can come each week. Day 1 is the first day of the plan, on
 * whatever weekday that falls. WorkoutPlanScheduler turns the coming 7 days of
 * a plan into the tasks the camera and the coach verify.
 */
class WorkoutProgramService
{
    public const GOALS = [
        'reduce_weight' => 'Reduce Body Weight',
        'gain_muscle' => 'Gain Muscle',
    ];

    /** What the presets file advises when the coach is not sure. */
    public const DEFAULT_DAYS_PER_WEEK = 3;

    public const LENGTH = 30;

    public function __construct(private WorkoutPlanScheduler $scheduler)
    {
    }

    /** Validation of the two choices, as sent by a sale, a renewal or "Change plan". */
    public static function rules(bool $required = false): array
    {
        return [
            'body_goal' => [$required ? 'required' : 'nullable', Rule::in(array_keys(self::GOALS))],
            'days_per_week' => ['nullable', 'integer', 'between:1,7'],
        ];
    }

    /**
     * Give a member a new 30-day plan from the preset of that goal and number
     * of days a week.
     *
     * It starts on $from and replaces what is left of older plans. With
     * $afterCurrent (renewing before the subscription ends) it waits until the
     * plans the member already has are finished.
     */
    public function assign(int $memberId, string $goal, ?int $daysPerWeek, string $from, bool $afterCurrent = false): WorkoutProgram
    {
        $daysPerWeek ??= self::DEFAULT_DAYS_PER_WEEK;
        $start = $this->firstDay($memberId, Carbon::parse($from)->startOfDay());

        if ($afterCurrent) {
            $lastDay = WorkoutProgram::where('member_id', $memberId)->max('end_date');
            if ($lastDay && Carbon::parse($lastDay)->gte($start)) {
                $start = Carbon::parse($lastDay)->startOfDay()->addDay();
            }
        } else {
            $this->endPlansBefore($memberId, $start->toDateString());
        }

        return WorkoutProgram::create([
            'member_id' => $memberId,
            'goal' => $goal,
            'days_per_week' => $daysPerWeek,
            'start_date' => $start->toDateString(),
            'end_date' => $start->copy()->addDays(self::LENGTH - 1)->toDateString(),
            'days' => $this->buildDays($goal, $daysPerWeek, $start),
        ]);
    }

    /** A subscription's start date moved: the plan days from that date on move with it. */
    public function shift(int $memberId, string $fromDate, int $days): void
    {
        if ($days === 0) {
            return;
        }
        $programs = WorkoutProgram::where('member_id', $memberId)->whereDate('end_date', '>=', $fromDate)->get();
        foreach ($programs as $program) {
            $moved = array_map(fn (array $day) => $day['date'] >= $fromDate
                ? ['date' => Carbon::parse($day['date'])->addDays($days)->toDateString()] + $day
                : $day, $program->days);
            $program->update([
                'days' => $moved,
                'start_date' => $moved[0]['date'],
                'end_date' => end($moved)['date'],
            ]);
        }
    }

    /**
     * A paused subscription goes on: the days that were left move later by the
     * days it was paused. A workout already done on the day of the pause stays.
     */
    public function resume(int $memberId, string $pausedOn, int $days): void
    {
        $this->shift($memberId, $this->firstOpenDay($memberId, $pausedOn), $days);
    }

    /**
     * Change the exercises of one day. With $applyToLater the same change is
     * repeated on that day of the later weeks (Day 8, 15, 22 and 29 for Day 1),
     * where the other exercises keep their own sets and reps.
     *
     * @param  array<int, array{exercise: string, sets: int, reps: int}>  $exercises
     */
    public function updateDay(WorkoutProgram $program, int $dayNumber, array $exercises, bool $applyToLater): void
    {
        $days = $program->days;
        $before = $days[$dayNumber - 1]['exercises'];

        foreach ($days as $index => $day) {
            $weeksLater = $day['day'] - $dayNumber;
            if ($weeksLater === 0) {
                $changed = $exercises;
            } elseif ($applyToLater && $weeksLater > 0 && $weeksLater % 7 === 0) {
                $changed = $this->repeatChange($before, $exercises, $day['exercises']);
            } else {
                continue;
            }
            $days[$index]['exercises'] = $changed;
            if ($changed && !$day['title']) {
                $days[$index]['title'] = 'Extra workout';
            }
        }

        $program->update(['days' => $days]);
    }

    /**
     * What the Training Plan tab shows: the member's plans that are not over
     * yet (the one running, then the next one), or the last one when all are
     * over. Empty when the member has no With Coach subscription.
     */
    public function forMember(int $memberId): array
    {
        $latest = WorkoutProgram::where('member_id', $memberId)->orderByDesc('start_date')->orderByDesc('id')->first();
        $subscription = $this->scheduler->coachSubscription($memberId);
        $isPaused = $subscription?->status === 'Paused';

        $plans = collect();
        if ($latest && $subscription) {
            // While paused nothing is missed: the days from the pause on wait.
            $openDay = $isPaused && $subscription->paused_at
                ? $this->firstOpenDay($memberId, substr((string) $subscription->paused_at, 0, 10))
                : today()->toDateString();
            $plans = WorkoutProgram::where('member_id', $memberId)
                ->whereDate('end_date', '>=', $openDay)
                ->orderBy('start_date')->orderBy('id')
                ->get();
            $plans = ($plans->isEmpty() ? collect([$latest]) : $plans)
                ->map(fn (WorkoutProgram $program) => $this->present($program, $openDay, $isPaused));
        }

        return [
            'programs' => $plans->values()->all(),
            'is_paused' => $isPaused,
            'subscription_ends' => $subscription && !$isPaused ? substr((string) $subscription->end_date, 0, 10) : null,
            // Day 1 of a plan made now with "Change plan".
            'new_plan_starts' => $subscription && !$isPaused
                ? $this->firstDay($memberId, Carbon::parse($subscription->start_date)->startOfDay())->toDateString()
                : null,
            // Fills in the choices when the member renews or changes plan.
            'last_choice' => $latest ? ['body_goal' => $latest->goal, 'days_per_week' => $latest->days_per_week] : null,
            // Exercises whose reps are both sides together, for one added in "Edit".
            'one_side_at_a_time' => $this->presets()['one_side_at_a_time'],
        ];
    }

    /** True when a 30-day plan covers today, so the weekly plan is not used. */
    public function isRunning(int $memberId): bool
    {
        return WorkoutProgram::where('member_id', $memberId)
            ->whereDate('start_date', '<=', today())
            ->whereDate('end_date', '>=', today())
            ->exists();
    }

    /**
     * Day 1 of a new plan: the chosen date, or today when that has passed. It
     * is tomorrow when nobody could do it today: the gym has closed, or the
     * member already did a workout.
     */
    private function firstDay(int $memberId, Carbon $from): Carbon
    {
        $today = today();
        if ($from->gt($today)) {
            return $from;
        }

        return $this->isAfterClosing() || $this->didWorkout($memberId, $today->toDateString())
            ? $today->addDay()
            : $today;
    }

    /** The day itself, or the next one when the member already did a workout on it. */
    private function firstOpenDay(int $memberId, string $date): string
    {
        return $this->didWorkout($memberId, $date)
            ? Carbon::parse($date)->addDay()->toDateString()
            : $date;
    }

    private function didWorkout(int $memberId, string $date): bool
    {
        return WorkoutLog::where('member_id', $memberId)
            ->whereDate('date', $date)
            ->where('exercise', 'not like', WorkoutController::ASSIGNED_PREFIX . '%')
            ->exists();
    }

    /** Same rule as the website (utils/gymHours.js): closed from the closing time on. */
    private function isAfterClosing(): bool
    {
        return now()->gte(today()->setTimeFromTimeString(config('gym.close_time', '21:00')));
    }

    /** Older plans stop the day before $date; one that had not begun by then is removed. */
    private function endPlansBefore(int $memberId, string $date): void
    {
        $programs = WorkoutProgram::where('member_id', $memberId)->whereDate('end_date', '>=', $date)->get();
        foreach ($programs as $program) {
            $kept = array_values(array_filter($program->days, fn (array $day) => $day['date'] < $date));
            if ($kept) {
                $program->update(['days' => $kept, 'end_date' => end($kept)['date']]);
            } else {
                $program->delete();
            }
        }
    }

    private function buildDays(string $goal, int $daysPerWeek, Carbon $start): array
    {
        $workouts = collect($this->presets()['presets'][$goal][$daysPerWeek])->keyBy('position');

        return array_map(function (int $day) use ($workouts, $start) {
            $workout = $workouts->get(($day - 1) % 7 + 1);
            // Days 29 and 30 go back to the numbers of Week 1.
            $week = intdiv($day - 1, 7) % 4;

            return [
                'day' => $day,
                'date' => $start->copy()->addDays($day - 1)->toDateString(),
                'title' => $workout['title'] ?? null,
                'note' => $workout['note'] ?? null,
                'exercises' => array_map(fn (array $exercise) => [
                    'exercise' => $exercise['exercise'],
                    'sets' => $exercise['weeks'][$week][0],
                    'reps' => $exercise['weeks'][$week][1],
                ], $workout['exercises'] ?? []),
            ];
        }, range(1, self::LENGTH));
    }

    /** A change made to one day, repeated on the same day of a later week. */
    private function repeatChange(array $before, array $after, array $later): array
    {
        $before = array_column($before, null, 'exercise');
        $after = array_column($after, null, 'exercise');
        $later = array_column($later, null, 'exercise');

        foreach ($before as $name => $exercise) {
            if (!isset($later[$name])) {
                continue;
            }
            if (!isset($after[$name])) {
                unset($later[$name]);
            } elseif ([$after[$name]['sets'], $after[$name]['reps']] !== [$exercise['sets'], $exercise['reps']]) {
                $later[$name] = $after[$name];
            }
        }

        // Added exercises go last; one the later day already has keeps its numbers.
        return array_values($later + array_diff_key($after, $before));
    }

    /** One plan with the state of each day and exercise, from the workout logs. */
    private function present(WorkoutProgram $program, string $openDay, bool $isPaused): array
    {
        $logs = WorkoutLog::where('member_id', $program->member_id)
            ->whereDate('date', '>=', $program->start_date)
            ->whereDate('date', '<=', $program->end_date)
            ->get(['exercise', 'date', 'counted_reps', 'verified_by'])
            // A finished one counts when the same exercise is there twice.
            ->sortByDesc(fn (WorkoutLog $log) => $this->isPending($log))
            ->keyBy(fn (WorkoutLog $log) => substr((string) $log->date, 0, 10) . '|' . $this->nameOf($log));
        $oneSide = array_flip($this->presets()['one_side_at_a_time']);
        $closed = $this->isAfterClosing();

        $days = array_map(function (array $day) use ($logs, $oneSide, $openDay, $isPaused, $closed) {
            $isToday = !$isPaused && $day['date'] === today()->toDateString();
            $isOver = $day['date'] < $openDay || ($isToday && $closed);

            $exercises = array_map(function (array $exercise) use ($day, $logs, $oneSide, $isOver) {
                $log = $logs->get($day['date'] . '|' . $exercise['exercise']);
                $isDone = $log && !$this->isPending($log);

                return $exercise + [
                    'both_sides' => isset($oneSide[$exercise['exercise']]),
                    'status' => $isDone ? 'done' : ($isOver ? 'missed' : 'to_do'),
                    'counted_reps' => $log?->counted_reps,
                    'verified_by' => $isDone ? $log->verified_by : null,
                ];
            }, $day['exercises']);
            $done = count(array_filter($exercises, fn (array $exercise) => $exercise['status'] === 'done'));

            return [
                'day' => $day['day'],
                // The date of a paused day is only known when the package is resumed.
                'date' => $isPaused && $day['date'] >= $openDay ? null : $day['date'],
                'title' => $day['title'],
                'note' => $day['note'],
                'is_today' => $isToday,
                'can_edit' => !$isPaused && !$isOver,
                'done' => $done,
                'status' => match (true) {
                    !$exercises => 'rest',
                    $done === count($exercises) => 'done',
                    $isOver => $done > 0 ? 'partly_done' : 'missed',
                    $isToday => 'today',
                    default => 'upcoming',
                },
                'exercises' => $exercises,
            ];
        }, $program->days);

        $workouts = collect($days)->where('status', '!=', 'rest');

        return [
            'id' => $program->id,
            'goal' => $program->goal,
            'goal_label' => self::GOALS[$program->goal] ?? $program->goal,
            'days_per_week' => $program->days_per_week,
            'start_date' => substr((string) $program->start_date, 0, 10),
            'end_date' => substr((string) $program->end_date, 0, 10),
            'workouts_total' => $workouts->count(),
            'workouts_done' => $workouts->where('status', 'done')->count(),
            'days' => $days,
        ];
    }

    private function isPending(WorkoutLog $log): bool
    {
        return str_starts_with((string) $log->exercise, WorkoutController::ASSIGNED_PREFIX);
    }

    private function nameOf(WorkoutLog $log): string
    {
        return strtoupper(trim(str_replace(WorkoutController::ASSIGNED_PREFIX, '', (string) $log->exercise)));
    }

    /** The ready-made plans: presets[goal][days per week], with the numbers of Weeks 1 to 4. */
    private function presets(): array
    {
        static $presets = null;

        return $presets ??= json_decode(file_get_contents(database_path('data/workout_presets.json')), true, 512, JSON_THROW_ON_ERROR);
    }
}
