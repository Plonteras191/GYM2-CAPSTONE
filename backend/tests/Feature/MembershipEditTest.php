<?php

namespace Tests\Feature;

use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Member\Transaction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Editing a subscription never takes days away and never gives a package or days for free. */
class MembershipEditTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2026-12-02 10:00:00');
        $this->actingAsAdmin();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function plan(string $name = 'Monthly', int $price = 600, string $category = 'normal'): Plan
    {
        return Plan::create(['name' => $name, 'price' => $price, 'duration_days' => 30, 'category' => $category]);
    }

    private function subscription(Plan $plan, string $start, string $end, string $status = 'Active', array $extra = []): Membership
    {
        $member = Member::firstOrCreate(['email' => 'ana@example.com'], [
            'first_name' => 'Ana', 'last_name' => 'Santos', 'phone' => '09170000000', 'plan' => 'Monthly', 'status' => 'Active',
        ]);

        return Membership::create($extra + [
            'member_id' => $member->id, 'plan_id' => $plan->id, 'plan_type' => $plan->name,
            'start_date' => $start, 'end_date' => $end, 'status' => $status,
            'payment_method' => 'Cash', 'color' => '#0891B2',
        ]);
    }

    /** The whole form, as an older page that still sends status "Active" would send it. */
    private function edit(Membership $sub, Plan $plan, array $changes = [])
    {
        return $this->putJson("/api/memberships/{$sub->id}", $changes + [
            'plan_id' => $plan->id, 'plan_type' => $plan->name,
            'start_date' => substr($sub->start_date, 0, 10), 'end_date' => substr($sub->end_date, 0, 10),
            'payment_method' => 'Maya', 'color' => '#0891B2', 'status' => 'Active', 'auto_renew' => 0,
        ]);
    }

    public function test_editing_a_paused_subscription_keeps_it_paused_with_its_days(): void
    {
        $plan = $this->plan();
        $sub = $this->subscription($plan, '2026-11-05', '2026-12-05', 'Paused', ['paused_at' => '2026-11-10']);

        $this->edit($sub, $plan, ['start_date' => '2026-12-02', 'end_date' => '2026-12-03'])->assertOk();

        $sub->refresh();
        $this->assertSame(['Paused', '2026-11-10', '2026-11-05', '2026-12-05', 'Maya'], [
            $sub->status, substr($sub->paused_at, 0, 10), substr($sub->start_date, 0, 10), substr($sub->end_date, 0, 10), $sub->payment_method,
        ]);

        // Paused with 25 days left: resuming today gives all 25 back.
        $this->postJson("/api/memberships/{$sub->id}/resume")->assertOk()->assertJson(['end_date' => '2026-12-27']);
    }

    public function test_a_paused_subscription_cannot_change_package_until_it_is_resumed(): void
    {
        $monthly = $this->plan();
        $coach = $this->plan('With Coach', 2500, 'with_coach');
        $sub = $this->subscription($monthly, '2026-11-05', '2026-12-25', 'Paused', ['paused_at' => '2026-11-10']);

        $this->edit($sub, $coach)->assertUnprocessable()->assertJsonValidationErrors('plan_id');
        $this->assertSame(['Monthly', 'Paused', 0], [$sub->refresh()->plan_type, $sub->status, Transaction::count()]);

        $this->postJson("/api/memberships/{$sub->id}/resume")->assertOk();
        $this->edit($sub->refresh(), $coach)->assertOk()->assertJson(['amount_charged' => 2500]);
        $this->assertSame(1, Transaction::where('type', 'Subscription Upgrade')->count());
    }

    public function test_an_ended_subscription_cannot_change_package_or_get_new_days_by_editing(): void
    {
        $monthly = $this->plan();
        $coach = $this->plan('With Coach', 2500, 'with_coach');
        $saved = ['Expired' => 'Expired', 'Active but past its end date' => 'Active'];

        foreach ($saved as $status) {
            $sub = $this->subscription($monthly, '2026-10-01', '2026-10-31', $status);
            $this->edit($sub, $coach)->assertUnprocessable()->assertJsonValidationErrors('plan_id');
            $this->edit($sub, $monthly, ['start_date' => '2026-12-02', 'end_date' => '2027-01-01'])
                ->assertUnprocessable()->assertJsonValidationErrors('end_date');

            // Anything else can still be corrected, and it stays as it was.
            $this->edit($sub, $monthly)->assertOk();
            $sub->refresh();
            $this->assertSame([$status, 'Monthly', '2026-10-31', 'Maya'], [$sub->status, $sub->plan_type, substr($sub->end_date, 0, 10), $sub->payment_method]);
            $sub->delete(); // a member has one subscription: clear it for the next case
        }
        $this->assertSame(0, Transaction::count());
    }

    public function test_renewing_an_ended_subscription_with_another_package_records_the_payment(): void
    {
        $coach = $this->plan('With Coach', 2500, 'with_coach');
        $sub = $this->subscription($this->plan(), '2026-10-01', '2026-10-31', 'Expired');

        $this->postJson("/api/memberships/{$sub->id}/renew", ['plan_id' => $coach->id, 'payment_method' => 'Cash'])
            ->assertOk()->assertJson(['amount_charged' => 2500]);
        $this->assertDatabaseHas('transactions', ['type' => 'Subscription Payment', 'package_name_snapshot' => 'With Coach', 'amount' => 2500]);
    }

    public function test_editing_a_renewed_subscription_keeps_the_end_date_it_is_sent(): void
    {
        $plan = $this->plan();
        $sub = $this->subscription($plan, '2026-11-20', '2026-12-20');
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash'])->assertOk();
        $this->assertSame('2027-01-19', substr($sub->refresh()->end_date, 0, 10));

        $this->edit($sub, $plan)->assertOk();
        $this->assertSame(['Active', '2027-01-19'], [$sub->refresh()->status, substr($sub->end_date, 0, 10)]);
    }

    public function test_a_running_subscription_can_still_be_upgraded_at_the_full_price(): void
    {
        $coach = $this->plan('With Coach', 2500, 'with_coach');
        $sub = $this->subscription($this->plan(), '2026-11-20', '2026-12-20');
        Transaction::create([
            'transaction_id' => 'TXN-001', 'transaction_date' => '2026-11-20', 'member_id' => $sub->member_id, 'membership_id' => $sub->id,
            'type' => 'Subscription Payment', 'payment_method' => 'Cash', 'amount' => 600, 'status' => 'Complete',
        ]);

        // The gym's rule: the full With Coach price, no credit for the old package.
        $this->edit($sub, $coach)->assertOk()->assertJson(['amount_charged' => 2500]);
        $this->assertSame(['With Coach', '2027-01-01'], [$sub->refresh()->plan_type, substr($sub->end_date, 0, 10)]);
    }
}
