<?php

namespace Tests\Feature;

use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Tracking\WorkoutLog;
use App\Models\Tracking\WorkoutProgram;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Selling With Coach with a body goal puts a ready-made 30-day plan in the
 * member's Training Plan. Today is Monday, December 14, 2026.
 */
class WorkoutProgramTest extends TestCase
{
    use RefreshDatabase;

    private Plan $coach;

    private Plan $monthly;

    private Member $member;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2026-12-14 10:00:00');
        $this->actingAsAdmin()->withAiEngineToken();

        $this->coach = Plan::create(['name' => 'With Coach', 'price' => 2500, 'duration_days' => 30, 'category' => 'with_coach']);
        $this->monthly = Plan::create(['name' => 'Monthly', 'price' => 500, 'duration_days' => 30, 'category' => 'normal']);
        $this->member = $this->member('ana@example.com');
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    // ---- helpers

    private function member(string $email): Member
    {
        return Member::create([
            'first_name' => 'Ana', 'last_name' => 'Santos', 'email' => $email,
            'phone' => '09170000000', 'plan' => 'Walk-in', 'status' => 'Active',
        ]);
    }

    private function sell(array $extra = [])
    {
        return $this->postJson('/api/memberships', array_merge([
            'member_id' => $this->member->id, 'plan_id' => $this->coach->id, 'start_date' => today()->toDateString(),
            'status' => 'Active', 'payment_method' => 'Cash', 'color' => '#164E63',
            'body_goal' => 'gain_muscle', 'days_per_week' => 3,
        ], $extra));
    }

    private function sold(array $extra = []): Membership
    {
        $this->sell($extra)->assertCreated();

        return Membership::where('member_id', $this->member->id)->sole();
    }

    private function shown(): array
    {
        return $this->getJson("/api/members/{$this->member->id}/workout-program")->assertOk()->json();
    }

    /** One day of the member's first shown plan. */
    private function day(int $number): array
    {
        return $this->shown()['programs'][0]['days'][$number - 1];
    }

    /** How many pending tasks each date has: ['2026-12-14' => 6, ...]. */
    private function tasksPerDate(): array
    {
        return WorkoutLog::where('member_id', $this->member->id)->where('exercise', 'like', 'ASSIGNED: %')
            ->orderBy('date')->get()->countBy(fn ($log) => substr($log->date, 0, 10))->all();
    }

    /** "GOBLET SQUAT 2x10" for each exercise. */
    private function lines(array $exercises): array
    {
        return array_map(fn ($exercise) => "{$exercise['exercise']} {$exercise['sets']}x{$exercise['reps']}", $exercises);
    }

    /** The camera saw the member finish an exercise. */
    private function finish(string $exercise): void
    {
        $this->postJson('/api/ai/log-workout', ['member_id' => $this->member->id, 'exercise' => $exercise, 'counted_reps' => 20])
            ->assertOk()->assertJson(['status' => 'logged']);
    }

    private function changePlan(array $choice)
    {
        return $this->postJson("/api/members/{$this->member->id}/workout-program", $choice);
    }

    private function editDay(int $day, array $exercises, bool $later = false, ?int $program = null)
    {
        $program ??= WorkoutProgram::where('member_id', $this->member->id)->orderBy('start_date')->firstOrFail()->id;

        return $this->putJson("/api/members/{$this->member->id}/workout-program/{$program}/days/{$day}", [
            'exercises' => $exercises, 'apply_to_later' => $later,
        ]);
    }

    // ---- the presets file

    public function test_the_presets_file_has_every_plan_and_only_exercises_of_the_library(): void
    {
        $file = json_decode(file_get_contents(database_path('data/workout_presets.json')), true);
        $library = json_decode(file_get_contents(database_path('data/exercises.json')), true);
        $names = array_map(fn ($exercise) => strtoupper($exercise['name']), $library['data'] ?? $library);

        $this->assertSame(['reduce_weight', 'gain_muscle'], array_keys($file['presets']));
        $this->assertSame([], array_diff($file['one_side_at_a_time'], $names));
        foreach ($file['presets'] as $goal => $presets) {
            $this->assertSame([1, 2, 3, 4, 5, 6, 7], array_keys($presets));
            foreach ($presets as $daysPerWeek => $workouts) {
                $this->assertCount($daysPerWeek, $workouts, "{$goal} {$daysPerWeek}");
                foreach ($workouts as $workout) {
                    $planned = array_column($workout['exercises'], 'exercise');
                    $where = "{$goal} {$daysPerWeek} {$workout['title']}";
                    $this->assertNotEmpty($planned, $where);
                    $this->assertSame([], array_diff($planned, $names), $where);
                    $this->assertSame($planned, array_unique($planned), $where);
                    // The camera cannot tell these two apart.
                    $this->assertNotCount(2, array_intersect($planned, ['DUMBBELL HAMMER CURL', 'DUMBBELL BICEPS CURL']), $where);
                    foreach ($workout['exercises'] as $exercise) {
                        $this->assertCount(4, $exercise['weeks'], $where);
                    }
                }
            }
        }
    }

    public function test_every_goal_and_number_of_days_gives_a_whole_30_day_plan(): void
    {
        // Workouts in 30 days, as listed in Workout_Presets_30_Days.md.
        $expected = [1 => 5, 2 => 9, 3 => 13, 4 => 18, 5 => 22, 6 => 26, 7 => 30];
        $this->sold();

        foreach (['reduce_weight', 'gain_muscle'] as $goal) {
            foreach ($expected as $daysPerWeek => $workouts) {
                $plan = $this->changePlan(['body_goal' => $goal, 'days_per_week' => $daysPerWeek])->assertCreated()->json('programs.0');
                $this->assertSame([$goal, $daysPerWeek, $workouts], [$plan['goal'], $plan['days_per_week'], $plan['workouts_total']]);
                $this->assertSame(range(1, 30), array_column($plan['days'], 'day'));
                // Days 29 and 30 go back to the numbers of Week 1.
                $this->assertSame($this->lines($plan['days'][0]['exercises']), $this->lines($plan['days'][28]['exercises']));
                $this->assertSame($this->lines($plan['days'][1]['exercises']), $this->lines($plan['days'][29]['exercises']));
            }
        }
        $this->assertSame(1, WorkoutProgram::count());
    }

    // ---- selling With Coach

    public function test_a_with_coach_sale_puts_the_preset_in_the_training_plan(): void
    {
        $this->sell()->assertCreated()->assertJsonPath('training_plan', [
            'goal' => 'Gain Muscle', 'days_per_week' => 3, 'start_date' => '2026-12-14',
        ]);

        $plan = $this->shown()['programs'][0];
        $this->assertSame(['Gain Muscle', '2026-12-14', '2027-01-12', 13, 0], [
            $plan['goal_label'], $plan['start_date'], $plan['end_date'], $plan['workouts_total'], $plan['workouts_done'],
        ]);

        // Preset G3, Monday (Day 1), and the same workout in Week 4 (Day 22).
        $this->assertSame(['Full Body A', 'today', '2026-12-14'], [$plan['days'][0]['title'], $plan['days'][0]['status'], $plan['days'][0]['date']]);
        $this->assertSame($this->presetLines('gain_muscle', 3, 1, 1), $this->lines($plan['days'][0]['exercises']));
        $this->assertSame($this->presetLines('gain_muscle', 3, 1, 4), $this->lines($plan['days'][21]['exercises']));
        $this->assertSame(['rest', []], [$plan['days'][1]['status'], $plan['days'][1]['exercises']]);
        $this->assertSame('upcoming', $plan['days'][2]['status']);

        // The two exercises of Day 3 marked * in the presets file: their reps are both sides together.
        $oneSide = array_filter($plan['days'][2]['exercises'], fn ($exercise) => $exercise['both_sides']);
        $this->assertSame(['DUMBBELL LUNGE', 'DUMBBELL STANDING TRICEPS EXTENSION'], array_column($oneSide, 'exercise'));
        $this->assertContains('DUMBBELL LUNGE', $this->shown()['one_side_at_a_time']);

        // The camera gets today's tasks; the coming days are scheduled too.
        $this->assertSame(['2026-12-14' => 6, '2026-12-16' => 6, '2026-12-18' => 6], $this->tasksPerDate());
        $first = $plan['days'][0]['exercises'][0];
        $this->getJson('/api/ai/workout-plans')->assertOk()->assertJsonCount(6)->assertJsonFragment([
            'exercise' => 'ASSIGNED: ' . $first['exercise'], 'gesture_class' => $first['exercise'],
            'sets' => $first['sets'], 'reps' => $first['reps'],
        ]);
    }

    /** What the presets file says for one workout in one week (1 to 4). */
    private function presetLines(string $goal, int $daysPerWeek, int $position, int $week): array
    {
        $file = json_decode(file_get_contents(database_path('data/workout_presets.json')), true);
        $workout = collect($file['presets'][$goal][$daysPerWeek])->firstWhere('position', $position);

        return array_map(fn ($exercise) => "{$exercise['exercise']} {$exercise['weeks'][$week - 1][0]}x{$exercise['weeks'][$week - 1][1]}", $workout['exercises']);
    }

    public function test_days_per_week_is_3_when_not_sent_and_wrong_choices_are_refused(): void
    {
        $this->sell(['body_goal' => 'get_taller'])->assertUnprocessable()->assertJsonValidationErrors('body_goal');
        $this->sell(['days_per_week' => 8])->assertUnprocessable()->assertJsonValidationErrors('days_per_week');
        $this->assertSame([0, 0], [Membership::count(), WorkoutProgram::count()]);

        $this->sold(['body_goal' => 'reduce_weight', 'days_per_week' => null]);
        $this->assertSame(['reduce_weight', 3], [WorkoutProgram::sole()->goal, WorkoutProgram::sole()->days_per_week]);
    }

    public function test_only_with_coach_gets_a_plan_and_only_with_a_goal(): void
    {
        $this->sell(['plan_id' => $this->monthly->id])->assertCreated()->assertJsonPath('training_plan', null);
        $this->assertSame([], $this->shown()['programs']);

        $this->member = $this->member('ben@example.com');
        $this->sell(['body_goal' => null, 'days_per_week' => null])->assertCreated()->assertJsonPath('training_plan', null);
        $this->assertSame(0, WorkoutProgram::count());
        $this->assertSame([], $this->tasksPerDate());
    }

    public function test_day_1_is_the_start_date_whatever_the_weekday(): void
    {
        $this->sold(['start_date' => '2026-12-17']); // a Thursday, three days from now

        $this->assertSame(['2026-12-17', 'Full Body A', 'upcoming'], [$this->day(1)['date'], $this->day(1)['title'], $this->day(1)['status']]);
        $this->assertSame(['2026-12-19', 'Full Body B'], [$this->day(3)['date'], $this->day(3)['title']]);
        $this->assertSame(['2026-12-17' => 6, '2026-12-19' => 6], $this->tasksPerDate());
        // Another plan would also wait for the first day of With Coach.
        $this->assertSame('2026-12-17', $this->shown()['new_plan_starts']);
        $this->changePlan(['body_goal' => 'reduce_weight', 'days_per_week' => 1])->assertCreated();
        $this->assertSame(['2026-12-17'], array_column($this->shown()['programs'], 'start_date'));
    }

    public function test_a_late_entry_starts_the_plan_today_and_after_closing_tomorrow(): void
    {
        $this->sold(['start_date' => '2026-12-10']);
        $this->assertSame('2026-12-14', $this->day(1)['date']);

        Carbon::setTestNow('2026-12-14 21:00:00');
        $this->member = $this->member('ben@example.com');
        $this->sold();
        $this->assertSame('2026-12-15', $this->day(1)['date']);
    }

    // ---- upgrade and renewal

    public function test_an_upgrade_to_with_coach_starts_the_plan_today(): void
    {
        $sub = $this->sold(['plan_id' => $this->monthly->id, 'start_date' => '2026-12-01']);

        $this->putJson("/api/memberships/{$sub->id}", [
            'plan_id' => $this->coach->id, 'payment_method' => 'Cash', 'body_goal' => 'reduce_weight', 'days_per_week' => 2,
        ])->assertOk()->assertJsonPath('training_plan.goal', 'Reduce Body Weight')->assertJsonPath('training_plan.start_date', '2026-12-14');

        $this->assertSame(['2026-12-14', 'Full Body A'], [$this->day(1)['date'], $this->day(1)['title']]);
        $this->assertSame(9, $this->shown()['programs'][0]['workouts_total']);
    }

    public function test_renewing_early_adds_the_next_plan_after_the_current_one(): void
    {
        $sub = $this->sold();

        $this->postJson("/api/memberships/{$sub->id}/renew", [
            'payment_method' => 'Cash', 'body_goal' => 'reduce_weight', 'days_per_week' => 4,
        ])->assertOk()->assertJsonPath('training_plan.start_date', '2027-01-13');

        $shown = $this->shown();
        $this->assertSame(
            [['gain_muscle', '2026-12-14', '2027-01-12'], ['reduce_weight', '2027-01-13', '2027-02-11']],
            array_map(fn ($plan) => [$plan['goal'], $plan['start_date'], $plan['end_date']], $shown['programs'])
        );
        $this->assertSame(['body_goal' => 'reduce_weight', 'days_per_week' => 4], $shown['last_choice']);

        // The next plan takes over by itself.
        Carbon::setTestNow('2027-01-13 08:00:00');
        $this->getJson('/api/ai/workout-plans')->assertOk()->assertJsonCount(count($this->day(1)['exercises']));
        $this->assertSame(['reduce_weight'], array_column($this->shown()['programs'], 'goal'));
    }

    public function test_renewing_early_never_cuts_a_plan_that_was_changed_late(): void
    {
        $sub = $this->sold();
        Carbon::setTestNow('2027-01-04 10:00:00');
        $this->changePlan(['body_goal' => 'reduce_weight', 'days_per_week' => 3])->assertCreated(); // runs until February 2

        // The paid days end on January 13, but the changed plan is finished first.
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash', 'body_goal' => 'gain_muscle'])
            ->assertOk()->assertJsonPath('training_plan.start_date', '2027-02-03');
        $this->assertSame(['2027-02-02', '2027-02-03'], [$this->day(30)['date'], $this->shown()['programs'][1]['start_date']]);
    }

    public function test_renewing_after_the_end_starts_a_new_plan_today(): void
    {
        $sub = $this->sold();

        Carbon::setTestNow('2027-02-01 09:00:00');
        $this->assertSame([], $this->shown()['programs']);
        $this->assertSame('gain_muscle', $this->shown()['last_choice']['body_goal']);
        $this->postJson("/api/memberships/{$sub->id}/renew", [
            'payment_method' => 'Cash', 'body_goal' => 'gain_muscle', 'days_per_week' => 3,
        ])->assertOk();

        $this->assertSame(['2027-02-01', 'today'], [$this->day(1)['date'], $this->day(1)['status']]);
        $this->assertCount(1, $this->shown()['programs']);
    }

    // ---- pause, resume, moved start date, delete

    public function test_a_paused_plan_waits_and_goes_on_when_resumed(): void
    {
        $sub = $this->sold();
        Carbon::setTestNow('2026-12-18 10:00:00'); // Day 5
        $this->postJson("/api/memberships/{$sub->id}/pause")->assertOk();

        Carbon::setTestNow('2026-12-28 10:00:00');
        $this->assertSame([true, null], [$this->shown()['is_paused'], $this->shown()['new_plan_starts']]);
        // Nothing is missed while paused, and the coming dates are not known yet.
        $this->assertSame(['missed', '2026-12-16'], [$this->day(3)['status'], $this->day(3)['date']]);
        $this->assertSame(['upcoming', null, false], [$this->day(5)['status'], $this->day(5)['date'], $this->day(5)['can_edit']]);
        $this->assertSame(['2026-12-14', '2026-12-16'], array_keys($this->tasksPerDate()));

        $this->postJson("/api/memberships/{$sub->id}/resume")->assertOk();
        $this->assertSame(['today', '2026-12-28'], [$this->day(5)['status'], $this->day(5)['date']]);
        $this->assertSame(['2026-12-14', '2027-01-22'], [$this->shown()['programs'][0]['start_date'], $this->shown()['programs'][0]['end_date']]);
        $this->getJson('/api/ai/workout-plans')->assertOk()->assertJsonCount(6);
    }

    public function test_a_workout_done_on_the_day_of_the_pause_stays_there(): void
    {
        $sub = $this->sold();
        $this->finish($this->day(1)['exercises'][0]['exercise']);
        $this->postJson("/api/memberships/{$sub->id}/pause")->assertOk();
        $this->assertSame(['partly_done', '2026-12-14'], [$this->day(1)['status'], $this->day(1)['date']]);

        Carbon::setTestNow('2026-12-24 10:00:00');
        $this->postJson("/api/memberships/{$sub->id}/resume")->assertOk();
        $this->assertSame(['partly_done', '2026-12-14'], [$this->day(1)['status'], $this->day(1)['date']]);
        $this->assertSame(['2026-12-25', '2026-12-26'], [$this->day(2)['date'], $this->day(3)['date']]);
    }

    public function test_moving_the_start_date_moves_the_plan(): void
    {
        $sub = $this->sold(['start_date' => '2026-12-18']);

        $this->putJson("/api/memberships/{$sub->id}", ['start_date' => '2026-12-16'])->assertOk();
        $this->assertSame(['2026-12-16', '2026-12-18'], [$this->day(1)['date'], $this->day(3)['date']]);
        $this->assertSame(['2026-12-16' => 6, '2026-12-18' => 6, '2026-12-20' => 6], $this->tasksPerDate());

        $this->putJson("/api/memberships/{$sub->id}", ['start_date' => '2027-01-05'])->assertOk();
        $this->assertSame(['2027-01-05', '2027-02-03'], [$this->day(1)['date'], $this->day(30)['date']]);
        $this->assertSame([], $this->tasksPerDate());
    }

    public function test_deleting_the_sale_or_the_member_deletes_the_plan(): void
    {
        $sub = $this->sold();
        $this->deleteJson("/api/memberships/{$sub->id}")->assertOk();
        $this->assertSame([0, []], [WorkoutProgram::count(), $this->tasksPerDate()]);

        // Only the plan of the deleted period goes, not the one before it.
        $sub = $this->sold();
        Carbon::setTestNow('2027-02-01 09:00:00');
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash', 'body_goal' => 'reduce_weight'])->assertOk();
        $this->assertSame(2, WorkoutProgram::count());
        $this->deleteJson("/api/memberships/{$sub->id}")->assertOk();
        $this->assertSame('gain_muscle', WorkoutProgram::sole()->goal);

        $this->deleteJson("/api/members/{$this->member->id}")->assertOk();
        $this->assertSame(0, WorkoutProgram::count());
    }

    // ---- "Change plan"

    public function test_change_plan_replaces_what_is_left(): void
    {
        $this->sold();
        Carbon::setTestNow('2026-12-16 10:00:00'); // Day 3

        $this->changePlan(['body_goal' => 'reduce_weight', 'days_per_week' => 1])->assertCreated();
        $this->assertSame(['2026-12-16', 'Full Body', 'today'], [$this->day(1)['date'], $this->day(1)['title'], $this->day(1)['status']]);
        $this->assertSame('2026-12-15', substr(WorkoutProgram::where('goal', 'gain_muscle')->sole()->end_date, 0, 10));
        $this->assertSame(['2026-12-14' => 6, '2026-12-16' => 7], $this->tasksPerDate());
    }

    public function test_change_plan_waits_for_tomorrow_after_a_workout_today(): void
    {
        $this->sold();
        $this->assertSame('2026-12-14', $this->shown()['new_plan_starts']);
        $done = $this->day(1)['exercises'][0]['exercise'];
        $this->finish($done);
        $this->assertSame('2026-12-15', $this->shown()['new_plan_starts']);

        $this->changePlan(['body_goal' => 'reduce_weight', 'days_per_week' => 7])->assertCreated();
        $plans = $this->shown()['programs'];
        $this->assertSame(['gain_muscle', 'reduce_weight'], array_column($plans, 'goal'));
        $this->assertSame(['today', 1, '2026-12-15'], [$plans[0]['days'][0]['status'], $plans[0]['days'][0]['done'], $plans[1]['start_date']]);
        // The rest of today's workout can still be finished, and the log keeps what was done.
        $this->assertSame(5, $this->tasksPerDate()['2026-12-14']);
        $this->assertDatabaseHas('workout_logs', ['exercise' => $done, 'verified_by' => 'ai']);
    }

    public function test_a_plan_needs_with_coach_and_cannot_change_while_paused(): void
    {
        $choice = ['body_goal' => 'gain_muscle', 'days_per_week' => 3];
        $this->changePlan($choice)->assertUnprocessable()->assertJsonValidationErrors('member');

        $sub = $this->sold();
        $this->changePlan([])->assertUnprocessable()->assertJsonValidationErrors('body_goal');
        $this->postJson("/api/memberships/{$sub->id}/pause")->assertOk();
        $this->changePlan($choice)->assertUnprocessable()->assertJsonValidationErrors('member');
        $this->editDay(5, [])->assertUnprocessable()->assertJsonValidationErrors('member');
        $this->getJson('/api/members/999/workout-program')->assertNotFound();
    }

    // ---- "Edit"

    public function test_edit_changes_one_day_and_keeps_the_reps_already_counted(): void
    {
        $this->sold();
        $this->postJson('/api/ai/log-workout', [
            'member_id' => $this->member->id, 'exercise' => 'GOBLET SQUAT', 'counted_reps' => 8, 'completed' => false,
        ])->assertOk()->assertJson(['status' => 'progress']);

        $this->editDay(1, [
            ['exercise' => 'Goblet Squat', 'sets' => 3, 'reps' => 5],
            ['exercise' => 'Dumbbell Shrug', 'sets' => 2, 'reps' => 15],
        ])->assertOk();

        $this->assertSame(['GOBLET SQUAT 3x5', 'DUMBBELL SHRUG 2x15'], $this->lines($this->day(1)['exercises']));
        $this->assertSame(8, $this->day(1)['exercises'][0]['counted_reps']);
        $this->assertSame(2, $this->tasksPerDate()['2026-12-14']);
        $this->assertDatabaseHas('workout_logs', ['exercise' => 'ASSIGNED: GOBLET SQUAT', 'date' => '2026-12-14', 'sets' => 3, 'reps' => 5, 'counted_reps' => 8]);
        // The same workout next week is untouched.
        $this->assertSame($this->presetLines('gain_muscle', 3, 1, 2), $this->lines($this->day(8)['exercises']));
    }

    public function test_edit_can_repeat_the_change_in_the_later_weeks(): void
    {
        $this->sold();
        $day = array_map(fn ($exercise) => array_intersect_key($exercise, ['exercise' => 1, 'sets' => 1, 'reps' => 1]), $this->day(1)['exercises']);
        $removed = $day[2]['exercise'];
        unset($day[2]);
        $day[3] = ['sets' => 5, 'reps' => 7] + $day[3];
        $day[] = ['exercise' => 'DUMBBELL SHRUG', 'sets' => 2, 'reps' => 15];

        $this->editDay(1, array_values($day), later: true)->assertOk();

        // Day 22 is Week 4: exercises that were not touched keep their own harder numbers.
        $week4 = $this->presetLines('gain_muscle', 3, 1, 4);
        $this->assertSame(
            [$week4[0], $week4[1], $day[3]['exercise'] . ' 5x7', $week4[4], $week4[5], 'DUMBBELL SHRUG 2x15'],
            $this->lines($this->day(22)['exercises'])
        );
        foreach ([1, 8, 15, 22, 29] as $number) {
            $names = array_column($this->day($number)['exercises'], 'exercise');
            $this->assertNotContains($removed, $names, "Day {$number}");
            $this->assertSame('DUMBBELL SHRUG', end($names), "Day {$number}");
        }
        // The week's other workouts stay as they were.
        $this->assertSame($this->presetLines('gain_muscle', 3, 3, 1), $this->lines($this->day(3)['exercises']));
    }

    public function test_a_rest_day_can_get_a_workout_and_a_workout_day_can_become_a_rest_day(): void
    {
        $this->sold();
        $this->editDay(2, [['exercise' => 'Dumbbell Fly', 'sets' => 2, 'reps' => 12]])->assertOk();
        $this->editDay(3, [])->assertOk();

        $this->assertSame(['Extra workout', 'upcoming'], [$this->day(2)['title'], $this->day(2)['status']]);
        $this->assertSame('rest', $this->day(3)['status']);
        $this->assertSame(['2026-12-14' => 6, '2026-12-15' => 1, '2026-12-18' => 6], $this->tasksPerDate());
    }

    public function test_edit_refuses_mistakes(): void
    {
        $this->sold();
        $squat = ['exercise' => 'Goblet Squat', 'sets' => 3, 'reps' => 10];

        $this->editDay(1, [$squat, $squat])->assertUnprocessable()->assertJsonValidationErrors('exercises.1.exercise');
        $this->editDay(1, [['sets' => 0] + $squat])->assertUnprocessable()->assertJsonValidationErrors('exercises.0.sets');
        $this->editDay(31, [$squat])->assertNotFound();

        $id = $this->shown()['programs'][0]['id'];
        Carbon::setTestNow('2026-12-15 10:00:00');
        $this->editDay(1, [$squat])->assertUnprocessable()->assertJsonValidationErrors('day');

        // Another member's plan is not reachable through this member.
        $this->member = $this->member('ben@example.com');
        $this->sold();
        $this->editDay(3, [$squat], program: $id)->assertNotFound();
    }

    // ---- what each day shows

    public function test_days_show_what_the_camera_and_the_coach_verified(): void
    {
        $this->sold();
        [$first, $second, $third] = array_column($this->day(1)['exercises'], 'exercise');
        $this->finish($first);
        $this->assertSame([1, 'today'], [$this->day(1)['done'], $this->day(1)['status']]);

        $task = WorkoutLog::where('exercise', "ASSIGNED: {$second}")->where('date', '2026-12-14')->sole();
        $this->putJson("/api/workouts/{$task->id}/manual-verify")->assertOk();
        $exercises = array_column($this->day(1)['exercises'], null, 'exercise');
        $this->assertSame(['done', 'ai', 20], [$exercises[$first]['status'], $exercises[$first]['verified_by'], $exercises[$first]['counted_reps']]);
        $this->assertSame(['done', 'coach'], [$exercises[$second]['status'], $exercises[$second]['verified_by']]);
        $this->assertSame('to_do', $exercises[$third]['status']);

        // From closing time on, what was not done is missed.
        Carbon::setTestNow('2026-12-14 21:00:00');
        $this->assertSame(['partly_done', false], [$this->day(1)['status'], $this->day(1)['can_edit']]);

        Carbon::setTestNow('2026-12-16 10:00:00');
        foreach ($this->day(3)['exercises'] as $exercise) {
            $this->finish($exercise['exercise']);
        }
        $this->assertSame('done', $this->day(3)['status']);
        $this->assertSame(1, $this->shown()['programs'][0]['workouts_done']);

        Carbon::setTestNow('2026-12-19 10:00:00');
        $this->assertSame('missed', $this->day(5)['status']);
    }

    // ---- members who still have a weekly plan

    public function test_a_weekly_plan_goes_on_until_the_first_30_day_plan_starts(): void
    {
        $sub = $this->sold(['body_goal' => null]);
        $saveWeekly = fn () => $this->postJson("/api/members/{$this->member->id}/workout-plan", ['tasks' => array_map(fn ($days) => [
            'exercise' => 'Dumbbell Fly', 'sets' => 3, 'reps' => 10, 'date' => today()->addDays($days)->toDateString(), 'gesture_class' => 'DUMBBELL FLY',
        ], range(0, 6))]); // every day of the week
        $saveWeekly()->assertOk();
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash', 'body_goal' => 'gain_muscle'])->assertOk();

        // Renewed early: the weekly plan still runs, and can still be changed.
        $this->assertSame('2027-01-13', $this->shown()['programs'][0]['start_date']);
        $saveWeekly()->assertOk();
        Carbon::setTestNow('2027-01-11 08:00:00'); // two days before
        $this->getJson("/api/members/{$this->member->id}/workout-plan")->assertOk();
        $thisWeek = fn () => array_filter($this->tasksPerDate(), fn ($date) => $date >= '2027-01-11', ARRAY_FILTER_USE_KEY);
        $expected = ['2027-01-11' => 1, '2027-01-12' => 1, '2027-01-13' => 6, '2027-01-15' => 6, '2027-01-17' => 6];
        $this->assertSame($expected, $thisWeek());
        // Saving the weekly plan now leaves the days of the 30-day plan alone.
        $saveWeekly()->assertOk();
        $this->assertSame($expected, $thisWeek());

        // From Day 1 on only the 30-day plan counts.
        Carbon::setTestNow('2027-01-18 08:00:00'); // Day 6, a rest day
        $this->getJson('/api/ai/workout-plans')->assertOk()->assertExactJson([]);
        $saveWeekly()->assertUnprocessable()->assertJsonValidationErrors('tasks');

        // The 30 days are over on the last paid day: the old weekly plan does not come back.
        Carbon::setTestNow('2027-02-12 08:00:00');
        $this->getJson('/api/ai/workout-plans')->assertOk()->assertExactJson([]);
        $this->assertSame('2027-02-11', $this->shown()['programs'][0]['end_date']);
    }

    // ---- more tasks than before

    public function test_the_live_queue_shows_todays_tasks_before_later_ones(): void
    {
        $this->sold(['days_per_week' => 7]);
        $todays = $this->tasksPerDate()['2026-12-14'];
        // Newer sales that start tomorrow: their tasks used to push today's off the list.
        Carbon::setTestNow('2026-12-14 11:00:00');
        foreach (range(1, 3) as $number) {
            $this->member = $this->member("later{$number}@example.com");
            $this->sold(['days_per_week' => 7, 'start_date' => '2026-12-15']);
        }

        $times = array_column($this->getJson('/api/workouts/live')->assertOk()->assertJsonCount(50)->json(), 'time');
        $this->assertSame(array_fill(0, $todays, 'Dec 14'), array_slice($times, 0, $todays));
        $this->assertNotContains('Dec 14', array_slice($times, $todays));
    }

    public function test_the_workout_log_keeps_older_workouts(): void
    {
        $this->sold(['days_per_week' => 7]);
        foreach (range(1, 60) as $number) {
            WorkoutLog::create(['member_id' => $this->member->id, 'exercise' => "OLD {$number}", 'date' => '2026-11-20', 'sets' => 1, 'reps' => 1]);
        }

        $this->assertGreaterThan(80, count($this->getJson("/api/members/{$this->member->id}/workouts")->assertOk()->json()));
    }
}
