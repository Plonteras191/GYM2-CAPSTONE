<?php

namespace Tests\Feature;

use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Tracking\Attendance;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * A member checks in at the camera first and subscribes or renews at the
 * desk a moment later: today's check-in shows the new subscription.
 */
class CheckInSubscriptionRefreshTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2026-11-29 09:30:00');
        $this->actingAsAdmin();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function member(): Member
    {
        return Member::create([
            'first_name' => 'Jheval', 'last_name' => 'Loise', 'email' => 'jheval@example.com',
            'phone' => '09170000000', 'plan' => 'None', 'status' => 'Active',
        ]);
    }

    private function checkedIn(Member $member, string $date, string $status, ?string $plan = null): Attendance
    {
        return Attendance::create([
            'member_id' => $member->id, 'member_name_snapshot' => 'Jheval Loise', 'date' => $date,
            'time_in' => '09:25:51', 'source' => 'face', 'subscription_status' => $status, 'plan_snapshot' => $plan,
        ]);
    }

    public function test_subscribing_after_checking_in_updates_todays_check_in(): void
    {
        $coach = Plan::create(['name' => 'With Coach', 'price' => 2500, 'duration_days' => 30, 'category' => 'with_coach']);
        $member = $this->member();
        $today = $this->checkedIn($member, '2026-11-29', 'none');

        $this->postJson('/api/memberships', [
            'member_id' => $member->id, 'plan_id' => $coach->id, 'start_date' => '2026-11-29',
            'status' => 'Active', 'payment_method' => 'Cash', 'color' => '#164E63',
        ])->assertCreated();

        $this->assertSame(['active', 'With Coach'], [$today->fresh()->subscription_status, $today->fresh()->plan_snapshot]);
        $this->getJson('/api/attendance/today')->assertOk()->assertJsonPath('0.subscription_status', 'active');
    }

    public function test_renewing_after_checking_in_updates_today_but_not_earlier_days(): void
    {
        $monthly = Plan::create(['name' => 'Monthly', 'price' => 1200, 'duration_days' => 30]);
        $member = $this->member();
        $old = Membership::create([
            'member_id' => $member->id, 'plan_id' => $monthly->id, 'plan_type' => 'Monthly',
            'start_date' => '2026-10-01', 'end_date' => '2026-10-31', 'status' => 'Expired', 'color' => '#10b981',
        ]);
        $lastWeek = $this->checkedIn($member, '2026-11-22', 'expired', 'Monthly');
        $today = $this->checkedIn($member, '2026-11-29', 'expired', 'Monthly');

        $this->postJson("/api/memberships/{$old->id}/renew", ['payment_method' => 'Cash'])->assertOk();

        $this->assertSame('active', $today->fresh()->subscription_status);
        $this->assertSame('expired', $lastWeek->fresh()->subscription_status, 'earlier days keep what was true then');
    }

    public function test_without_a_check_in_today_nothing_is_created(): void
    {
        $coach = Plan::create(['name' => 'With Coach', 'price' => 2500, 'duration_days' => 30, 'category' => 'with_coach']);
        $member = $this->member();

        $this->postJson('/api/memberships', [
            'member_id' => $member->id, 'plan_id' => $coach->id, 'start_date' => '2026-11-29',
            'status' => 'Active', 'payment_method' => 'Cash', 'color' => '#164E63',
        ])->assertCreated();

        $this->assertSame(0, Attendance::count());
    }
}
