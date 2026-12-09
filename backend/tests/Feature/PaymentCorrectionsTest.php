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
 * Correcting mistakes in payments (Muscle Bros.ph gives no refunds: these
 * only fix wrong entries), and the dates a sale may have.
 */
class PaymentCorrectionsTest extends TestCase
{
    use RefreshDatabase;

    private Member $member;

    private Plan $monthly;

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
            'status' => 'Active', 'payment_method' => 'Cash', 'color' => '#0891B2', 'reference_number' => 'R-1',
        ], $extra));
    }

    private function walkIn(): Transaction
    {
        $dayPass = Plan::create(['name' => 'Day Pass', 'price' => 80, 'duration_days' => 1, 'category' => 'walk_in']);
        $this->postJson('/api/transactions', ['plan_id' => $dayPass->id, 'payment_method' => 'Cash', 'amount' => 80])->assertCreated();

        return Transaction::latest('id')->first();
    }

    private function income(): float
    {
        return (float) $this->getJson('/api/dashboard')->assertOk()->json('stats.revenue');
    }

    // ---- 32: a mistaken sale is voided, not counted

    public function test_deleting_a_mistaken_sale_voids_its_payment(): void
    {
        $this->sale()->assertCreated();
        $this->assertEquals(800, $this->income()); // ₱600 + ₱200 entrance fee

        $this->deleteJson('/api/memberships/' . Membership::sole()->id)->assertOk();

        $payment = Transaction::sole();
        $this->assertSame(['Voided', 'The subscription was deleted as a mistake.'], [$payment->status, $payment->void_reason]);
        $this->assertNotNull($payment->voided_at);
        $this->assertEquals(0, $this->income());
        $this->getJson('/api/reports?start=2026-12-01&end=2026-12-31')->assertOk()
            ->assertJsonPath('Payments.kpis.0.value', '₱ 0');
    }

    public function test_deleting_the_latest_period_voids_only_that_periods_payment(): void
    {
        Carbon::setTestNow('2026-10-01 09:00:00');
        $this->sale(['start_date' => '2026-10-01'])->assertCreated();
        Carbon::setTestNow('2026-12-02 10:00:00');
        $sub = Membership::sole();
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Gcash'])->assertOk();

        $this->deleteJson("/api/memberships/{$sub->id}")->assertOk();

        $this->assertSame(['Complete', 'Voided'], Transaction::orderBy('id')->pluck('status')->all());
        $this->assertEquals(800, $this->income()); // October: ₱600 + ₱200 entrance fee
    }

    public function test_a_walk_in_recorded_by_mistake_can_be_voided_with_a_reason(): void
    {
        $walkIn = $this->walkIn();

        $this->putJson("/api/transactions/{$walkIn->id}/void", [])->assertUnprocessable()->assertJsonValidationErrors('reason');
        $this->putJson("/api/transactions/{$walkIn->id}/void", ['reason' => 'Entered twice'])->assertOk();

        $walkIn->refresh();
        $this->assertSame(['Voided', 'Entered twice'], [$walkIn->status, $walkIn->void_reason]);
        $this->assertEquals(0, $this->income());
        $this->getJson('/api/transactions')->assertOk()->assertJsonPath('0.status', 'Voided')->assertJsonPath('0.void_reason', 'Entered twice');

        $this->putJson("/api/transactions/{$walkIn->id}/void", ['reason' => 'Again'])->assertUnprocessable();
    }

    public function test_a_subscription_payment_is_voided_by_deleting_the_subscription_not_here(): void
    {
        $this->sale()->assertCreated();
        $payment = Transaction::sole();

        $this->putJson("/api/transactions/{$payment->id}/void", ['reason' => 'Wrong member'])
            ->assertUnprocessable()->assertJsonValidationErrors('reason');
        $this->assertSame('Complete', $payment->refresh()->status);
    }

    // ---- 33: Edit corrects the payment record too

    public function test_editing_the_payment_method_and_reference_changes_the_payment_too(): void
    {
        $this->sale()->assertCreated();
        $sub = Membership::sole();

        $this->putJson("/api/memberships/{$sub->id}", [
            'plan_id' => $this->monthly->id, 'start_date' => '2026-12-02', 'payment_method' => 'Gcash', 'reference_number' => 'GC-999',
        ])->assertOk();

        $payment = Transaction::sole();
        $this->assertSame(['Gcash', 'GC-999'], [$payment->payment_method, $payment->reference_number]);
        $this->assertSame('Gcash', $sub->refresh()->payment_method);
    }

    public function test_editing_after_a_renewal_changes_the_payment_of_this_period_only(): void
    {
        Carbon::setTestNow('2026-10-01 09:00:00');
        $this->sale(['start_date' => '2026-10-01'])->assertCreated();
        Carbon::setTestNow('2026-12-02 10:00:00');
        $sub = Membership::sole();
        $this->postJson("/api/memberships/{$sub->id}/renew", ['payment_method' => 'Cash', 'reference_number' => 'R-2'])->assertOk();

        $this->putJson("/api/memberships/{$sub->id}", ['payment_method' => 'Maya', 'reference_number' => 'MY-5'])->assertOk();

        $this->assertSame([['Cash', 'R-1'], ['Maya', 'MY-5']], Transaction::orderBy('id')->get()
            ->map(fn ($t) => [$t->payment_method, $t->reference_number])->all());
    }

    // ---- 34: the package decides the end date

    public function test_the_end_date_always_comes_from_the_package(): void
    {
        $this->sale(['end_date' => '2030-01-01'])->assertCreated();

        $this->assertSame('2027-01-01', substr(Membership::sole()->end_date, 0, 10));
        $this->assertSame('2027-01-01', substr(Transaction::sole()->period_end, 0, 10));
    }

    // ---- 5: start dates within reach

    public function test_a_start_date_too_far_away_is_refused(): void
    {
        foreach (['2036-12-02', '2016-01-01', '2026-10-01', '2027-02-15'] as $tooFar) {
            $this->sale(['start_date' => $tooFar])->assertUnprocessable()
                ->assertJsonPath('errors.start_date.0', 'The start date must be within 30 days before or 60 days after today.');
        }
        $this->assertSame(0, Membership::count());

        // A late entry (paid two weeks ago) and a sale paid ahead are fine.
        $this->sale(['start_date' => '2026-11-18'])->assertCreated();
    }

    public function test_a_wrong_start_date_no_longer_blocks_the_right_sale(): void
    {
        $this->sale(['start_date' => '2036-12-02'])->assertUnprocessable();
        $this->sale()->assertCreated();
    }

    public function test_moving_the_start_date_of_an_upcoming_sale_too_far_is_refused(): void
    {
        $this->sale(['start_date' => '2026-12-10'])->assertCreated();
        $sub = Membership::sole();

        $this->putJson("/api/memberships/{$sub->id}", ['start_date' => '2027-06-01', 'end_date' => '2027-07-01'])
            ->assertUnprocessable()->assertJsonValidationErrors('start_date');
        $this->putJson("/api/memberships/{$sub->id}", ['start_date' => '2026-12-20', 'end_date' => '2027-01-19'])->assertOk();
    }
}
