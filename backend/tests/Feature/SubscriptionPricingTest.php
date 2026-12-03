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
 * Prices are decided by the server. Loyalty discount: ₱20 off for every month
 * already bought, on packages over ₱300, never below ₱300; for new sales,
 * renewals (early or late) and upgrades alike.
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

    public function test_a_first_sale_is_full_price_whatever_amount_is_sent(): void
    {
        $this->sale(['amount' => 1])->assertCreated()->assertJsonPath('amount_charged', 600);
        $this->assertSame([600.0], $this->amounts());
    }

    public function test_a_renewal_amount_sent_by_the_page_is_ignored(): void
    {
        $this->sale()->assertCreated();
        $this->renew(['amount' => 0])->assertOk()->assertJsonPath('amount_charged', 580);
    }

    // ---- loyalty: every month bought counts

    public function test_early_renewals_get_the_loyalty_discount_and_it_grows(): void
    {
        $this->sale()->assertCreated();
        $this->renew()->assertOk();
        $this->renew()->assertOk();
        $this->renew()->assertOk();

        $this->assertSame([600.0, 580.0, 560.0, 540.0], $this->amounts());
    }

    public function test_renewing_on_time_costs_the_same_as_letting_it_lapse(): void
    {
        // Ana renews early.
        $this->sale()->assertCreated();
        $this->renew()->assertOk();

        // Ben lets his subscription end, then comes back.
        $ben = Member::create([
            'first_name' => 'Ben', 'last_name' => 'Cruz', 'email' => 'ben@example.com', 'phone' => '09170000001',
            'plan' => 'Walk-in', 'status' => 'Active',
        ]);
        Carbon::setTestNow('2026-10-01 09:00:00');
        $this->sale(['member_id' => $ben->id, 'start_date' => '2026-10-01'])->assertCreated();
        Carbon::setTestNow('2026-12-02 10:00:00');
        $bens = Membership::where('member_id', $ben->id)->sole();
        $this->postJson("/api/memberships/{$bens->id}/renew", ['payment_method' => 'Cash'])->assertOk();

        $this->assertSame([580.0, 580.0], Transaction::where('type', '!=', 'Subscription Upgrade')
            ->orderBy('id')->get()->filter(fn ($t) => $t->amount < 600)->pluck('amount')->map(fn ($a) => (float) $a)->values()->all());
    }

    public function test_the_price_never_goes_below_300_and_cheap_packages_get_no_discount(): void
    {
        $cheap = Plan::create(['name' => 'Student', 'price' => 300, 'duration_days' => 30, 'category' => 'normal']);
        Transaction::insert(collect(range(1, 20))->map(fn ($n) => [
            'transaction_id' => 'OLD-' . $n, 'transaction_date' => '2025-01-01', 'member_id' => $this->member->id,
            'type' => 'Subscription Payment', 'payment_method' => 'Cash', 'amount' => 600, 'status' => 'Complete',
            'created_at' => '2025-01-01 00:00:00', 'updated_at' => '2025-01-01 00:00:00',
        ])->all());

        $this->sale()->assertCreated()->assertJsonPath('amount_charged', 300);
        Membership::sole()->delete();
        $this->sale(['plan_id' => $cheap->id])->assertCreated()->assertJsonPath('amount_charged', 300);
    }

    public function test_voided_payments_and_walk_ins_do_not_count(): void
    {
        $dayPass = Plan::create(['name' => 'Day Pass', 'price' => 80, 'duration_days' => 1, 'category' => 'walk_in']);
        $this->postJson('/api/transactions', ['plan_id' => $dayPass->id, 'member_id' => $this->member->id, 'payment_method' => 'Cash', 'amount' => 80])->assertCreated();
        $this->sale()->assertCreated();
        $this->deleteJson('/api/memberships/' . Membership::sole()->id)->assertOk(); // voided: a mistake

        $this->sale()->assertCreated()->assertJsonPath('amount_charged', 600);
    }

    public function test_an_upgrade_keeps_the_loyalty_discount(): void
    {
        Carbon::setTestNow('2026-10-01 09:00:00');
        $this->sale(['start_date' => '2026-10-01'])->assertCreated();
        Carbon::setTestNow('2026-12-02 10:00:00');
        $this->renew()->assertOk(); // ₱580: one month bought before
        Carbon::setTestNow('2026-12-02 11:00:00');

        // With Coach for this member costs 2,500 - 20 = 2,480; 580 is already paid.
        $this->putJson('/api/memberships/' . Membership::sole()->id, ['plan_id' => $this->coach->id, 'payment_method' => 'Cash'])
            ->assertOk()->assertJsonPath('amount_charged', 1900);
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
        $this->putJson("/api/plans/{$this->monthly->id}", ['name' => 'Monthly', 'price' => 600, 'duration_days' => 30, 'category' => 'with_coach'])
            ->assertOk();
    }
}
