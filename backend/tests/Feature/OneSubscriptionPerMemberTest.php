<?php

namespace Tests\Feature;

use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Member\MembershipPeriod;
use App\Models\Member\Transaction;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * A member has one subscription record for good. When it ends and they pay
 * again, the same record starts a new period and the ended one is history.
 */
class OneSubscriptionPerMemberTest extends TestCase
{
    use RefreshDatabase;

    private Member $member;

    private Plan $monthly;

    private Plan $coach;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2026-12-02 10:00:00');
        $this->actingAsAdmin();
        $this->member = Member::create([
            'first_name' => 'Ana', 'last_name' => 'Santos', 'email' => 'ana@example.com', 'phone' => '09170000000',
            'plan' => 'Monthly', 'status' => 'Active',
        ]);
        $this->monthly = Plan::create(['name' => 'Monthly', 'price' => 600, 'duration_days' => 30, 'category' => 'normal']);
        $this->coach = Plan::create(['name' => 'With Coach', 'price' => 2500, 'duration_days' => 30, 'category' => 'with_coach']);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function sale(array $extra = [])
    {
        return $this->postJson('/api/memberships', array_merge([
            'member_id' => $this->member->id, 'plan_id' => $this->monthly->id, 'start_date' => '2026-12-02',
            'status' => 'Active', 'payment_method' => 'Cash', 'color' => '#0891B2',
        ], $extra));
    }

    /** A subscription that ended Oct 1, paid for on Sep 1. */
    private function endedSubscription(): Membership
    {
        Carbon::setTestNow('2026-09-01 09:00:00');
        $this->sale(['start_date' => '2026-09-01'])->assertCreated();
        Carbon::setTestNow('2026-12-02 10:00:00');

        return Membership::firstOrFail();
    }

    public function test_the_database_refuses_a_second_record_for_a_member(): void
    {
        $this->sale()->assertCreated();

        $this->expectException(QueryException::class);
        Membership::create([
            'member_id' => $this->member->id, 'plan_type' => 'Monthly', 'start_date' => '2026-12-02',
            'end_date' => '2027-01-01', 'status' => 'Active', 'color' => '#0891B2',
        ]);
    }

    public function test_a_new_sale_for_an_ended_subscription_starts_a_new_period_on_the_same_record(): void
    {
        $sub = $this->endedSubscription();

        $this->sale(['plan_id' => $this->coach->id])->assertCreated();

        $this->assertSame(1, Membership::count());
        $sub->refresh();
        $this->assertSame(['With Coach', 'Active', '2026-12-02', '2027-01-01'], [
            $sub->plan_type, $sub->status, substr($sub->start_date, 0, 10), substr($sub->end_date, 0, 10),
        ]);
        $period = MembershipPeriod::sole();
        $this->assertSame(['Monthly', 'Expired', '2026-09-01', '2026-10-01'], [
            $period->plan_type, $period->status, substr($period->start_date, 0, 10), substr($period->end_date, 0, 10),
        ]);
        // Both payments stay with the member's one subscription.
        $this->assertSame(2, Transaction::where('membership_id', $sub->id)->count());
    }

    public function test_a_new_sale_is_refused_while_the_subscription_runs(): void
    {
        $this->sale()->assertCreated();

        $this->sale(['plan_id' => $this->coach->id])->assertUnprocessable()->assertJsonValidationErrors('member_id');
        $this->assertSame(0, MembershipPeriod::count());
        $this->assertSame(1, Transaction::count());
    }

    public function test_renewing_an_ended_subscription_keeps_the_same_record(): void
    {
        $sub = $this->endedSubscription();

        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash'])->assertOk();

        $this->assertSame(1, Membership::count());
        $this->assertSame(['Active', '2026-12-02'], [$sub->refresh()->status, substr($sub->start_date, 0, 10)]);
        $this->assertSame(1, MembershipPeriod::count());
    }

    public function test_the_list_shows_one_row_with_its_history(): void
    {
        $sub = $this->endedSubscription();
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash'])->assertOk();

        $rows = $this->getJson('/api/memberships')->assertOk()->json();
        $this->assertCount(1, $rows);
        $this->assertSame('Active', $rows[0]['status']);
        $this->assertCount(1, $rows[0]['periods']);
        $this->assertSame('Expired', $rows[0]['periods'][0]['status']);
    }

    public function test_an_upgrade_counts_only_the_payments_of_the_current_period(): void
    {
        $sub = $this->endedSubscription();
        Carbon::setTestNow('2026-12-02 10:00:00');
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash'])->assertOk();
        Carbon::setTestNow('2026-12-02 11:00:00');

        // ₱600 for September does not count; only this period's ₱580 does
        // (₱20 loyalty discount for September). The upgrade costs what With
        // Coach would cost this member, ₱2,480, minus ₱580.
        $listed = $this->getJson('/api/memberships')->json()[0];
        $this->assertEquals(580, $listed['amount_paid']);
        $this->putJson("/api/memberships/{$sub->id}", [
            'plan_id' => $this->coach->id, 'plan_type' => 'With Coach', 'payment_method' => 'Cash',
        ])->assertOk()->assertJson(['amount_charged' => 1900]);
    }

    public function test_deleting_goes_back_to_the_previous_period(): void
    {
        $sub = $this->endedSubscription();
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash'])->assertOk();

        $this->deleteJson("/api/memberships/{$sub->id}")->assertOk();

        $sub->refresh();
        $this->assertSame(['Monthly', 'Expired', '2026-09-01'], [$sub->plan_type, $sub->status, substr($sub->start_date, 0, 10)]);
        $this->assertSame(0, MembershipPeriod::count());
        $this->assertSame('Walk-in', $this->member->refresh()->plan);
        // Payments are records: they stay.
        $this->assertSame(2, Transaction::count());
    }

    public function test_deleting_a_subscription_without_history_removes_it(): void
    {
        $this->sale()->assertCreated();
        $sub = Membership::sole();

        $this->deleteJson("/api/memberships/{$sub->id}")->assertOk();

        $this->assertSame(0, Membership::count());
        $this->assertSame(1, Transaction::count());
    }

    public function test_reports_list_every_period_that_began_in_the_dates(): void
    {
        $sub = $this->endedSubscription();
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash'])->assertOk();

        $september = $this->getJson('/api/reports?start=2026-09-01&end=2026-09-30')->assertOk()->json('Memberships.rows');
        $december = $this->getJson('/api/reports?start=2026-12-01&end=2026-12-31')->assertOk()->json('Memberships.rows');

        $this->assertCount(1, $september);
        $this->assertSame(['2026-09-01', 'Expired'], [$september[0][2], $september[0][4]]);
        $this->assertCount(1, $december);
        $this->assertSame(['2026-12-02', 'Active'], [substr($december[0][2], 0, 10), $december[0][4]]);
    }
}
