<?php

namespace Tests\Feature;

use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Member\Transaction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Prices are decided by the server. A member's first month on Monthly costs
 * the price plus a one-time ₱200 entrance fee (₱500 + ₱200 = ₱700); every
 * month after that is ₱500, for good. With Coach never has the fee.
 */
class SubscriptionPricingTest extends TestCase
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
        Plan::query()->delete(); // the default packages from the migrations
        $this->monthly = Plan::create(['name' => 'Monthly', 'price' => 500, 'duration_days' => 30, 'category' => 'normal']);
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
            'member_id' => $this->member->id, 'plan_id' => $this->monthly->id, 'start_date' => today()->toDateString(),
            'status' => 'Active', 'payment_method' => 'Cash', 'color' => '#0891B2',
        ], $extra));
    }

    private function renew(array $extra = [])
    {
        return $this->postJson('/api/memberships/' . Membership::sole()->id . '/renew', array_merge(['payment_method' => 'Cash'], $extra));
    }

    private function amounts(): array
    {
        return Transaction::orderBy('id')->pluck('amount')->map(fn ($amount) => (float) $amount)->all();
    }

    // ---- the price is decided here

    public function test_a_first_sale_on_monthly_is_the_price_plus_the_entrance_fee_whatever_amount_is_sent(): void
    {
        $this->sale(['amount' => 1])->assertCreated()->assertJsonPath('amount_charged', 700);
        $this->assertSame([700.0], $this->amounts());
    }

    public function test_a_renewal_amount_sent_by_the_page_is_ignored(): void
    {
        $this->sale()->assertCreated();
        $this->renew(['amount' => 0])->assertOk()->assertJsonPath('amount_charged', 500);
    }

    // ---- the entrance fee: once, on the first month

    public function test_every_month_after_the_first_is_the_package_price(): void
    {
        $this->sale()->assertCreated();
        $this->renew()->assertOk();
        $this->renew()->assertOk();
        $this->renew()->assertOk();

        $this->assertSame([700.0, 500.0, 500.0, 500.0], $this->amounts());
    }

    public function test_coming_back_after_a_break_does_not_pay_the_entrance_fee_again(): void
    {
        Carbon::setTestNow('2026-09-01 09:00:00');
        $this->sale(['start_date' => '2026-09-01'])->assertCreated();
        Carbon::setTestNow('2026-12-02 10:00:00'); // it ended in October
        $this->renew()->assertOk()->assertJsonPath('amount_charged', 500);
    }

    public function test_with_coach_never_has_the_entrance_fee(): void
    {
        $this->sale(['plan_id' => $this->coach->id])->assertCreated()->assertJsonPath('amount_charged', 2500);
        $this->renew()->assertOk()->assertJsonPath('amount_charged', 2500);
    }

    public function test_voided_payments_and_walk_ins_do_not_count_as_a_month_bought(): void
    {
        $dayPass = Plan::create(['name' => 'Walk-in', 'price' => 60, 'duration_days' => 1, 'category' => 'walk_in']);
        $this->postJson('/api/transactions', ['plan_id' => $dayPass->id, 'member_id' => $this->member->id, 'payment_method' => 'Cash', 'amount' => 60])->assertCreated();
        $this->sale()->assertCreated();
        $this->deleteJson('/api/memberships/' . Membership::sole()->id)->assertOk(); // voided: a mistake

        $this->sale()->assertCreated()->assertJsonPath('amount_charged', 700);
    }

    public function test_an_upgrade_in_the_first_month_does_not_count_the_entrance_fee_as_paid(): void
    {
        $this->sale()->assertCreated(); // ₱700 = ₱500 + ₱200 entrance fee

        // With Coach costs ₱2,500; ₱500 of package money is already paid.
        $this->putJson('/api/memberships/' . Membership::sole()->id, ['plan_id' => $this->coach->id, 'payment_method' => 'Cash'])
            ->assertOk()->assertJsonPath('amount_charged', 2000);
    }

    public function test_an_upgrade_after_the_first_month(): void
    {
        Carbon::setTestNow('2026-10-01 09:00:00');
        $this->sale(['start_date' => '2026-10-01'])->assertCreated();
        Carbon::setTestNow('2026-12-02 10:00:00');
        $this->renew()->assertOk(); // ₱500
        Carbon::setTestNow('2026-12-02 11:00:00');

        $this->putJson('/api/memberships/' . Membership::sole()->id, ['plan_id' => $this->coach->id, 'payment_method' => 'Cash'])
            ->assertOk()->assertJsonPath('amount_charged', 2000);
    }

    public function test_the_list_gives_the_page_the_counts_it_shows_prices_with(): void
    {
        Carbon::setTestNow('2026-10-01 09:00:00');
        $this->sale(['start_date' => '2026-10-01'])->assertCreated();
        Carbon::setTestNow('2026-12-02 10:00:00');
        $this->renew()->assertOk();

        $row = $this->getJson('/api/memberships')->assertOk()->json('0');
        $this->assertSame([2, 1], [$row['loyalty_count'], $row['loyalty_count_before_period']]);
    }

    // ---- packages: the kind decides

    public function test_a_walk_in_package_cannot_be_sold_renewed_or_upgraded_to_as_a_subscription(): void
    {
        $dayPass = Plan::create(['name' => 'Day Pass', 'price' => 80, 'duration_days' => 1, 'category' => 'walk_in']);

        $this->sale(['plan_id' => $dayPass->id])->assertUnprocessable()->assertJsonValidationErrors('plan_id');
        $this->sale()->assertCreated();
        $id = Membership::sole()->id;
        $this->putJson("/api/memberships/{$id}", ['plan_id' => $dayPass->id])->assertUnprocessable()->assertJsonValidationErrors('plan_id');

        Carbon::setTestNow('2027-02-01 10:00:00'); // it has ended
        $this->postJson("/api/memberships/{$id}/renew", ['payment_method' => 'Cash', 'plan_id' => $dayPass->id])
            ->assertUnprocessable()->assertJsonValidationErrors('plan_id');
    }

    public function test_a_sale_without_a_package_is_refused(): void
    {
        $this->sale(['plan_id' => null])->assertUnprocessable()->assertJsonValidationErrors('plan_id');
        $this->assertSame(0, Membership::count());
    }

    public function test_only_cash_gcash_and_maya_are_taken_and_saved_the_same_way(): void
    {
        $this->sale(['payment_method' => 'banana'])->assertUnprocessable()->assertJsonValidationErrors('payment_method');
        $this->sale(['payment_method' => 'GCASH'])->assertCreated();

        $this->assertSame('Gcash', Transaction::sole()->payment_method);
        $this->assertSame('Gcash', Membership::sole()->payment_method);
        $this->renew(['payment_method' => 'card'])->assertUnprocessable()->assertJsonValidationErrors('payment_method');
    }

    public function test_walk_ins_must_be_dated_today_or_recently_and_cost_something(): void
    {
        $dayPass = Plan::create(['name' => 'Day Pass', 'price' => 80, 'duration_days' => 1, 'category' => 'walk_in']);
        $walkIn = fn (array $extra) => $this->postJson('/api/transactions', array_merge(['plan_id' => $dayPass->id, 'payment_method' => 'Cash', 'amount' => 80], $extra));

        $walkIn(['transaction_date' => '2030-01-01'])->assertUnprocessable()->assertJsonValidationErrors('transaction_date');
        $walkIn(['transaction_date' => '2026-09-01'])->assertUnprocessable()->assertJsonValidationErrors('transaction_date');
        $walkIn(['amount' => 0])->assertUnprocessable()->assertJsonValidationErrors('amount');
        $walkIn(['payment_method' => 'IOU'])->assertUnprocessable()->assertJsonValidationErrors('payment_method');
        $walkIn(['transaction_date' => '2026-11-30', 'amount' => 60])->assertCreated(); // a late entry with a lower price
    }

    public function test_a_package_costs_at_least_one_peso(): void
    {
        $this->postJson('/api/plans', ['name' => 'Free', 'price' => 0, 'duration_days' => 30, 'category' => 'normal'])
            ->assertUnprocessable()->assertJsonPath('errors.price.0', 'The price must be at least ₱1.');
    }

    public function test_the_kind_of_a_package_in_use_cannot_change(): void
    {
        $this->sale(['plan_id' => $this->coach->id])->assertCreated();

        $this->putJson("/api/plans/{$this->coach->id}", ['name' => 'With Coach', 'price' => 2500, 'duration_days' => 30, 'category' => 'normal'])
            ->assertUnprocessable()->assertJsonValidationErrors('category');
        $this->assertSame('with_coach', $this->coach->refresh()->category);

        // Its price and name can still change.
        $this->putJson("/api/plans/{$this->coach->id}", ['name' => 'Coached Monthly', 'price' => 2700, 'duration_days' => 30, 'category' => 'with_coach'])
            ->assertOk();
    }

    public function test_renaming_a_package_renames_it_on_the_subscriptions_using_it_now(): void
    {
        $this->sale()->assertCreated();

        $this->putJson("/api/plans/{$this->monthly->id}", ['name' => 'Monthly Pass', 'price' => 600, 'duration_days' => 30, 'category' => 'normal'])->assertOk();

        $this->assertSame('Monthly Pass', Membership::sole()->plan_type);
        $this->assertSame('Monthly Pass', $this->member->refresh()->plan);
        // The payment keeps the name it was sold under.
        $this->assertSame('Monthly', Transaction::sole()->package_name_snapshot);
    }

    public function test_an_unused_package_can_change_its_kind(): void
    {
        $this->putJson("/api/plans/{$this->monthly->id}", ['name' => 'Monthly', 'price' => 500, 'duration_days' => 30, 'category' => 'with_coach'])
            ->assertOk();
    }
}
