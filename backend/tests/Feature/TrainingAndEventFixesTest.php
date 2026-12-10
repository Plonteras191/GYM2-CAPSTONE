<?php

namespace Tests\Feature;

use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Member\Transaction;
use App\Models\Tracking\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Training tasks, coach events, and the last subscription / walk-in guards. */
class TrainingAndEventFixesTest extends TestCase
{
    use RefreshDatabase;

    private Member $member;

    private Plan $coach;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2026-12-02 10:00:00'); // a Wednesday
        $this->actingAsAdmin();
        $this->member = Member::create([
            'first_name' => 'Ana', 'last_name' => 'Santos', 'email' => 'ana@example.com', 'phone' => '09170000000',
            'plan' => 'Walk-in', 'status' => 'Active',
        ]);
        Plan::query()->delete();
        $this->coach = Plan::create(['name' => 'With Coach', 'price' => 2500, 'duration_days' => 30, 'category' => 'with_coach']);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function sellCoach(array $extra = []): Membership
    {
        $this->postJson('/api/memberships', array_merge([
            'member_id' => $this->member->id, 'plan_id' => $this->coach->id, 'start_date' => today()->toDateString(),
            'status' => 'Active', 'payment_method' => 'Cash', 'color' => '#164E63',
        ], $extra))->assertCreated();

        return Membership::sole();
    }

    private function task(string $date, string $exercise = 'Goblet Squat'): array
    {
        return ['exercise' => $exercise, 'sets' => 3, 'reps' => 10, 'date' => $date, 'gesture_class' => 'GOBLET SQUAT'];
    }

    private function plan(array $tasks)
    {
        return $this->postJson("/api/members/{$this->member->id}/workout-plan", ['tasks' => $tasks]);
    }

    private function pending(): array
    {
        return WorkoutLog::where('member_id', $this->member->id)->where('exercise', 'like', 'ASSIGNED: %')
            ->orderBy('date')->pluck('date')->map(fn ($d) => substr((string) $d, 0, 10))->all();
    }

    // ---- 4: a task done today stays done

    public function test_saving_the_plan_again_does_not_bring_back_a_task_done_today(): void
    {
        $this->sellCoach();
        $this->plan([$this->task('2026-12-02')])->assertOk();
        $log = WorkoutLog::where('member_id', $this->member->id)->sole();
        $this->putJson("/api/workouts/{$log->id}/manual-verify")->assertOk();

        $this->plan([$this->task('2026-12-02')])->assertOk();

        $this->assertSame(['GOBLET SQUAT'], WorkoutLog::where('member_id', $this->member->id)->pluck('exercise')->all());
    }

    // ---- 16: each exercise once a day

    public function test_the_same_exercise_twice_on_one_day_is_refused(): void
    {
        $this->sellCoach();
        $this->plan([$this->task('2026-12-03'), $this->task('2026-12-03', 'goblet squat ')])
            ->assertUnprocessable()->assertJsonValidationErrors('tasks.1.exercise');
        $this->assertSame([], $this->pending());

        $this->plan([$this->task('2026-12-03'), $this->task('2026-12-04')])->assertOk();
    }

    // ---- 8: tasks only while With Coach runs

    public function test_only_with_coach_members_can_get_a_training_plan(): void
    {
        // A walk-in (no subscription at all) cannot get a plan.
        $this->plan([$this->task('2026-12-03')])
            ->assertUnprocessable()->assertJsonValidationErrors('tasks');
        $this->assertSame(0, \App\Models\Tracking\WorkoutPlanItem::count());

        // Nor can a Monthly member.
        $monthly = Plan::create(['name' => 'Monthly', 'price' => 600, 'duration_days' => 30, 'category' => 'normal']);
        $this->sellCoach(['plan_id' => $monthly->id]);
        $this->plan([$this->task('2026-12-03')])
            ->assertUnprocessable()->assertJsonValidationErrors('tasks');
        $this->assertSame([], $this->pending());

        // Clearing a plan is always allowed.
        $this->plan([])->assertOk();
    }

    public function test_a_paused_with_coach_member_can_still_change_their_plan(): void
    {
        $sub = $this->sellCoach();
        $this->postJson("/api/memberships/{$sub->id}/pause")->assertOk();

        $this->plan([$this->task('2026-12-05')])->assertOk();
        $this->assertSame([], $this->pending(), 'no tasks while paused');

        $this->postJson("/api/memberships/{$sub->id}/resume")->assertOk();
        $this->assertSame(['2026-12-05'], $this->pending());
    }

    public function test_an_ended_with_coach_subscription_cannot_get_a_new_plan(): void
    {
        $this->sellCoach(['start_date' => '2026-11-02'])->update(['end_date' => '2026-12-01']); // ended yesterday

        $this->plan([$this->task('2026-12-03')])
            ->assertUnprocessable()->assertJsonValidationErrors('tasks');
    }

    public function test_no_tasks_after_the_subscription_ends(): void
    {
        // With Coach from Nov 4 to Dec 4: of the next 7 days, only Dec 2 to Dec 4 get tasks.
        $this->sellCoach(['start_date' => '2026-11-04']);
        $days = collect(range(0, 6))->map(fn ($n) => $this->task(today()->addDays($n)->toDateString()))->all();

        $this->plan($days)->assertOk();

        $this->assertSame(['2026-12-02', '2026-12-03', '2026-12-04'], $this->pending());
    }

    public function test_pausing_removes_the_pending_tasks_and_resuming_brings_them_back(): void
    {
        $sub = $this->sellCoach();
        $this->plan([$this->task('2026-12-02'), $this->task('2026-12-05')])->assertOk();
        $this->assertCount(2, $this->pending());

        $this->postJson("/api/memberships/{$sub->id}/pause")->assertOk();
        $this->assertSame([], $this->pending());
        $this->artisan('workouts:schedule-week')->assertSuccessful();
        $this->assertSame([], $this->pending(), 'no tasks are made while paused');

        $this->postJson("/api/memberships/{$sub->id}/resume")->assertOk();
        $this->assertSame(['2026-12-02', '2026-12-05'], $this->pending());
    }

    public function test_a_with_coach_sale_starting_later_can_be_planned_ahead(): void
    {
        $this->sellCoach(['start_date' => '2026-12-04']); // starts Friday

        $this->plan([$this->task('2026-12-03'), $this->task('2026-12-05')])->assertOk();

        // Only the days the subscription runs get tasks.
        $this->assertSame(['2026-12-05'], $this->pending());
    }

    // ---- 12: a verified task is not verified again

    public function test_a_task_the_camera_verified_cannot_be_verified_again(): void
    {
        $this->sellCoach();
        $this->plan([$this->task('2026-12-02')])->assertOk();
        $log = WorkoutLog::where('member_id', $this->member->id)->sole();
        $log->update(['exercise' => 'GOBLET SQUAT', 'verified_by' => WorkoutLog::VERIFIED_BY_AI]);

        $this->putJson("/api/workouts/{$log->id}/manual-verify")
            ->assertUnprocessable()->assertJsonPath('errors.task.0', 'This task is already verified by the camera.');
        $this->assertSame('ai', $log->refresh()->verified_by);
    }

    // ---- 13: an event ends after it starts

    public function test_a_one_day_event_must_end_after_it_starts(): void
    {
        $event = fn (array $extra) => $this->postJson('/api/coach-events', array_merge([
            'title' => 'Boxing', 'category' => 'Class', 'color' => '#112233', 'location' => 'Ring',
            'start_date' => '2026-12-05', 'end_date' => '2026-12-05', 'start_time' => '18:00', 'end_time' => '09:00',
        ], $extra));

        $event([])->assertUnprocessable()->assertJsonValidationErrors('end_time');
        $event(['end_time' => '18:00'])->assertUnprocessable()->assertJsonValidationErrors('end_time');
        $event(['end_date' => '2026-12-06'])->assertCreated(); // past midnight: ends the next day
        $event(['end_time' => '20:00'])->assertCreated();
    }

    // ---- 9: the member of a subscription stays

    public function test_the_member_of_a_subscription_cannot_be_changed(): void
    {
        $sub = $this->sellCoach();
        $other = Member::create([
            'first_name' => 'Ben', 'last_name' => 'Cruz', 'email' => 'ben@example.com', 'phone' => '09170000001',
            'plan' => 'Walk-in', 'status' => 'Active',
        ]);

        $this->putJson("/api/memberships/{$sub->id}", ['member_id' => $other->id, 'payment_method' => 'Cash'])
            ->assertUnprocessable()->assertJsonValidationErrors('member_id');
        $this->putJson("/api/memberships/{$sub->id}", ['member_id' => $this->member->id, 'payment_method' => 'Maya'])->assertOk();
        $this->assertSame($this->member->id, $sub->refresh()->member_id);
    }

    // ---- 10: a double click records one walk-in

    public function test_the_same_walk_in_sent_twice_quickly_is_recorded_once(): void
    {
        $dayPass = Plan::create(['name' => 'Day Pass', 'price' => 80, 'duration_days' => 1, 'category' => 'walk_in']);
        $walkIn = fn () => $this->postJson('/api/transactions', ['plan_id' => $dayPass->id, 'payment_method' => 'Cash', 'amount' => 80]);

        $walkIn()->assertCreated();
        $walkIn()->assertUnprocessable()->assertJsonValidationErrors('plan_id');
        $this->assertSame(1, Transaction::count());

        Carbon::setTestNow('2026-12-02 10:00:30'); // another guest a little later
        $walkIn()->assertCreated();
        $this->assertSame(2, Transaction::count());
    }
}
