<?php

namespace Tests\Feature;

use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Member\Transaction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use RuntimeException;
use Tests\TestCase;

/** Dates and statuses of a subscription, and what saving or deleting one changes. */
class MembershipRulesTest extends TestCase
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
            'plan' => 'Walk-in', 'status' => 'Active',
        ]);
        $this->monthly = Plan::create(['name' => 'Monthly', 'price' => 600, 'duration_days' => 30, 'category' => 'normal']);
        $this->coach = Plan::create(['name' => 'With Coach', 'price' => 2500, 'duration_days' => 30, 'category' => 'with_coach']);
    }

    protected function tearDown(): void
    {
        Transaction::flushEventListeners();
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function subscription(string $start, string $end, string $status = 'Active', ?Plan $plan = null): Membership
    {
        $plan ??= $this->monthly;

        return Membership::create([
            'member_id' => $this->member->id, 'plan_id' => $plan->id, 'plan_type' => $plan->name,
            'start_date' => $start, 'end_date' => $end, 'status' => $status, 'payment_method' => 'Cash', 'color' => '#0891B2',
            'paused_at' => $status === 'Paused' ? '2026-12-01' : null,
        ]);
    }

    private function dates(Membership $sub): array
    {
        $sub->refresh();

        return [substr($sub->start_date, 0, 10), substr($sub->end_date, 0, 10)];
    }

    private function sale(array $changes = [])
    {
        return $this->postJson('/api/memberships', $changes + [
            'member_id' => $this->member->id, 'plan_id' => $this->coach->id, 'start_date' => '2026-12-02',
            'status' => 'Active', 'payment_method' => 'Cash', 'color' => '#164E63', 'amount' => 2500,
        ]);
    }

    public function test_the_dates_of_a_started_subscription_cannot_be_moved(): void
    {
        $sub = $this->subscription('2026-11-20', '2026-12-20');

        foreach ([
            ['start_date' => '2026-12-10', 'end_date' => '2027-01-09'],
            ['start_date' => '2026-11-20', 'end_date' => '2027-06-01'],
            ['end_date' => '2026-12-25'],
            ['start_date' => '2026-12-10'],
        ] as $dates) {
            $this->putJson("/api/memberships/{$sub->id}", $dates)->assertUnprocessable()->assertJsonValidationErrors('start_date');
        }
        $this->assertSame(['2026-11-20', '2026-12-20'], $this->dates($sub));

        // The rest of the form still saves.
        $this->putJson("/api/memberships/{$sub->id}", ['start_date' => '2026-11-20', 'end_date' => '2026-12-20', 'payment_method' => 'Maya'])->assertOk();
        $this->assertSame('Maya', $sub->refresh()->payment_method);
    }

    public function test_a_subscription_that_starts_today_counts_as_started(): void
    {
        $sub = $this->subscription('2026-12-02', '2027-01-01');
        $this->putJson("/api/memberships/{$sub->id}", ['start_date' => '2026-12-05', 'end_date' => '2027-01-04'])
            ->assertUnprocessable()->assertJsonValidationErrors('start_date');
    }

    public function test_a_subscription_that_has_not_started_can_move_but_keeps_its_days(): void
    {
        $sub = $this->subscription('2026-12-10', '2027-01-09');

        // The end date sent is ignored: it always moves with the start date.
        $this->putJson("/api/memberships/{$sub->id}", ['start_date' => '2026-12-15', 'end_date' => '2028-01-01'])->assertOk();
        $this->assertSame(['2026-12-15', '2027-01-14'], $this->dates($sub));
        $this->putJson("/api/memberships/{$sub->id}", ['start_date' => '2026-12-05'])->assertOk();
        $this->assertSame(['2026-12-05', '2027-01-04'], $this->dates($sub));

        $this->putJson("/api/memberships/{$sub->id}", ['start_date' => '2026-12-01'])->assertUnprocessable()->assertJsonValidationErrors('start_date');
        $this->assertSame(['2026-12-05', '2027-01-04'], $this->dates($sub));
    }

    public function test_an_end_date_before_the_start_date_is_refused(): void
    {
        $this->sale(['end_date' => '2026-12-01'])->assertUnprocessable()->assertJsonValidationErrors('end_date');
        $this->assertSame(0, Membership::count());

        $ended = $this->subscription('2026-10-01', '2026-10-31', 'Expired');
        $this->putJson("/api/memberships/{$ended->id}", ['end_date' => '2026-09-01'])
            ->assertUnprocessable()
            ->assertJsonPath('errors.end_date.0', 'The end date must be on or after the start date.');
        $this->assertSame(['2026-10-01', '2026-10-31'], $this->dates($ended));
    }

    public function test_only_real_statuses_are_accepted_and_editing_never_changes_the_status(): void
    {
        foreach (['Banana', 'Expired', 'Paused', 'Cancelled'] as $status) {
            $this->sale(['status' => $status])->assertUnprocessable()->assertJsonValidationErrors('status');
        }
        $this->assertSame(0, Membership::count());

        foreach (['Active' => ['2026-11-20', '2026-12-20'], 'Paused' => ['2026-11-20', '2026-12-20'], 'Expired' => ['2026-10-01', '2026-10-31']] as $saved => [$start, $end]) {
            $sub = $this->subscription($start, $end, $saved);
            foreach (['Banana', 'Active', 'Paused', 'Expired', 'Cancelled'] as $status) {
                $response = $this->putJson("/api/memberships/{$sub->id}", ['status' => $status]);
                if (in_array($status, ['Active', $saved], true)) {
                    $response->assertOk();
                } else {
                    $response->assertUnprocessable()->assertJsonValidationErrors('status');
                }
                $this->assertSame($saved, $sub->refresh()->status, "{$saved} edited to {$status}");
            }
            $sub->delete();
        }
    }

    public function test_deleting_a_mistaken_sale_updates_the_member_and_voids_the_payment(): void
    {
        $this->sale()->assertCreated();
        $this->assertSame('With Coach', $this->member->refresh()->plan);

        $this->deleteJson('/api/memberships/' . Membership::first()->id)->assertOk();

        $this->assertSame(['Walk-in', 'Active'], [$this->member->refresh()->plan, $this->member->status]);
        // The payment stays in the list, marked Voided: it is not income any more.
        $this->assertDatabaseHas('transactions', ['member_id' => $this->member->id, 'amount' => 2500, 'status' => 'Voided', 'package_name_snapshot' => 'With Coach']);
    }

    public function test_deleting_a_running_subscription_sets_the_plan_back_to_walk_in(): void
    {
        $this->member->update(['plan' => 'With Coach']);
        $running = $this->subscription('2026-11-20', '2026-12-20', 'Active', $this->coach);

        $this->deleteJson("/api/memberships/{$running->id}")->assertOk();
        $this->assertSame('Walk-in', $this->member->refresh()->plan);
        $this->assertNull($running->fresh());
    }

    public function test_deleting_a_paused_subscription_updates_the_member_too(): void
    {
        $this->member->update(['plan' => 'Monthly']);
        $sub = $this->subscription('2026-11-20', '2026-12-20', 'Paused');
        $this->deleteJson("/api/memberships/{$sub->id}")->assertOk();
        $this->assertSame('Walk-in', $this->member->refresh()->plan);
    }

    public function test_deleting_a_subscription_that_is_gone_is_reported(): void
    {
        $this->deleteJson('/api/memberships/999')->assertNotFound();
    }

    public function test_a_subscription_is_not_saved_without_its_payment(): void
    {
        $old = $this->subscription('2026-09-01', '2026-10-01', 'Active');
        Transaction::creating(fn () => throw new RuntimeException('The payment could not be saved.'));

        $this->sale()->assertServerError();

        $this->assertSame(0, Transaction::count());
        $this->assertSame([$old->id], Membership::pluck('id')->all());
        $this->assertSame('Active', $old->refresh()->status);
        $this->assertSame('Walk-in', $this->member->refresh()->plan);
    }

    public function test_a_sale_saves_the_subscription_the_plan_and_the_payment(): void
    {
        $this->sale()->assertCreated()->assertJsonPath('membership.plan_type', 'With Coach');

        $sub = Membership::sole();
        $this->assertSame(['2026-12-02', '2027-01-01'], $this->dates($sub));
        $this->assertDatabaseHas('transactions', ['membership_id' => $sub->id, 'amount' => 2500, 'type' => 'Subscription Payment']);
        $this->assertSame('With Coach', $this->member->refresh()->plan);
    }
}
