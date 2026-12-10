<?php

namespace Tests\Feature;

use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Member\Transaction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/** A payment keeps the day it was paid and the days it paid for, so its receipt never changes. */
class PaymentDateAndReceiptTest extends TestCase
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
        $this->monthly = Plan::create(['name' => 'Gym Monthly', 'price' => 600, 'duration_days' => 30, 'category' => 'normal']);
        $this->coach = Plan::create(['name' => 'Gym With Coach', 'price' => 2500, 'duration_days' => 30, 'category' => 'with_coach']);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function sale(string $start, int $amount = 600): void
    {
        $this->postJson('/api/memberships', [
            'member_id' => $this->member->id, 'plan_id' => $this->monthly->id, 'start_date' => $start,
            'status' => 'Active', 'payment_method' => 'Cash', 'color' => '#0891B2', 'amount' => $amount,
        ])->assertCreated();
    }

    /** [date paid, first day, last day, package price] of each payment, as the page receives them. */
    private function payments(): array
    {
        return collect($this->getJson('/api/transactions')->assertOk()->json())
            ->sortBy('id')
            ->map(fn ($t) => [$t['transaction_date'], $t['period_start'], $t['period_end'], $t['list_price'] === null ? null : (float) $t['list_price']])
            ->values()
            ->all();
    }

    public function test_an_advance_payment_is_income_of_the_day_it_is_paid(): void
    {
        $this->sale('2026-12-20');

        $this->assertSame([['2026-12-02', '2026-12-20', '2027-01-19', 600.0]], $this->payments());
        $kpis = collect($this->getJson('/api/reports?start=2026-12-02&end=2026-12-02')->json('Payments.kpis'))->pluck('value', 'label');
        $this->assertSame(['₱ 800', '1'], [$kpis['Total Income'], $kpis['Payments']]); // with the ₱200 entrance fee
        $later = collect($this->getJson('/api/reports?start=2026-12-20&end=2026-12-20')->json('Payments.kpis'))->pluck('value', 'label');
        $this->assertSame('₱ 0', $later['Total Income']);
    }

    public function test_the_days_of_earlier_payments_stay_after_a_renewal_and_an_upgrade(): void
    {
        $this->sale('2026-12-02', 580);
        $sub = Membership::sole();
        $first = ['2026-12-02', '2026-12-02', '2027-01-01', 600.0];
        $this->assertSame([$first], $this->payments());

        Carbon::setTestNow('2026-12-10 10:00:00');
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash'])->assertOk();
        $renewal = ['2026-12-10', '2027-01-01', '2027-01-31', 600.0];
        $this->assertSame([$first, $renewal], $this->payments());

        Carbon::setTestNow('2026-12-15 10:00:00');
        $this->putJson("/api/memberships/{$sub->id}", ['plan_id' => $this->coach->id, 'payment_method' => 'Cash'])->assertOk();
        $this->assertSame([$first, $renewal, ['2026-12-15', '2026-12-15', '2027-01-14', 2500.0]], $this->payments());

        // A later price change or a deleted subscription does not touch them either.
        $this->monthly->update(['price' => 800]);
        $this->deleteJson("/api/memberships/{$sub->id}")->assertOk();
        $this->assertSame([$first, $renewal], array_slice($this->payments(), 0, 2));
    }

    public function test_renewing_an_ended_subscription_saves_the_new_days(): void
    {
        $sub = Membership::create([
            'member_id' => $this->member->id, 'plan_id' => $this->monthly->id, 'plan_type' => 'Gym Monthly',
            'start_date' => '2026-10-01', 'end_date' => '2026-10-31', 'status' => 'Expired', 'payment_method' => 'Cash', 'color' => '#0891B2',
        ]);
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash'])->assertOk();
        $this->assertSame([['2026-12-02', '2026-12-02', '2027-01-01', 600.0]], $this->payments());
    }

    public function test_existing_payments_get_their_days_when_the_system_is_updated(): void
    {
        $migration = require database_path('migrations/2026_12_02_000001_add_receipt_details_to_transactions.php');
        $migration->down();
        $this->assertFalse(Schema::hasColumn('transactions', 'period_start'));

        $row = fn (int $id, string $type, string $date, ?string $description, ?string $package) => DB::table('transactions')->insert([
            'id' => $id, 'transaction_id' => "TXN-00{$id}", 'transaction_date' => $date, 'type' => $type, 'description' => $description,
            'payment_method' => 'Cash', 'amount' => 600, 'status' => 'Complete', 'package_name_snapshot' => $package,
        ]);
        $row(1, 'Subscription Payment', '2026-11-20', 'Gym Monthly Plan Payment', 'Gym Monthly');
        $row(2, 'Subscription Renewal', '2026-12-01', 'Gym Monthly renewal (Dec 20, 2026 to Jan 19, 2027)', 'Gym Monthly');
        $row(3, 'Subscription Upgrade', '2026-12-02', 'Upgrade from Gym Monthly to Gym With Coach', 'Gym With Coach');
        $row(4, 'Walk-In', '2026-12-02', 'Daily Package', 'Daily');
        $row(5, 'Subscription Payment', '2026-11-20', 'Old Promo Plan Payment', 'A package that was deleted');

        $migration->up();

        $saved = DB::table('transactions')->orderBy('id')->get()->map(fn ($t) => [$t->period_start, $t->period_end])->all();
        $this->assertSame([
            ['2026-11-20', '2026-12-20'], ['2026-12-20', '2027-01-19'], ['2026-12-02', '2027-01-01'], [null, null], [null, null],
        ], $saved);
    }
}
