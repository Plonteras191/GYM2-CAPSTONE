<?php

namespace Tests\Feature;

use App\Models\Auth\Admin;
use App\Models\Gym\Plan;
use App\Models\Member\Member;
use App\Models\Member\Membership;
use App\Models\Member\Transaction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/** The problems found in the system check of December 2, 2026. */
class SystemCheckFixesTest extends TestCase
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

    private function member(string $email = 'ana@example.com', array $extra = []): Member
    {
        return Member::create($extra + [
            'first_name' => 'Ana', 'last_name' => 'Santos', 'email' => $email, 'phone' => '09170000000', 'plan' => 'Monthly', 'status' => 'Active',
        ]);
    }

    private function subscription(?Member $member, string $start, string $end, string $status = 'Active'): Membership
    {
        return Membership::create([
            'member_id' => $member?->id, 'plan_type' => 'Monthly', 'start_date' => $start, 'end_date' => $end, 'status' => $status,
            'payment_method' => 'Cash', 'color' => '#0891B2', 'paused_at' => $status === 'Paused' ? '2026-12-01' : null,
        ]);
    }

    private function payment(string $id, string $date, float $amount): void
    {
        Transaction::create([
            'transaction_id' => $id, 'transaction_date' => $date, 'type' => 'Walk-In', 'payment_method' => 'Cash', 'amount' => $amount, 'status' => 'Complete',
        ]);
    }

    /* ── Overview and notifications ── */

    public function test_the_income_chart_shows_six_different_months_on_any_day(): void
    {
        foreach ([
            '2026-12-31' => ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
            '2026-07-31' => ['Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul'],
            '2027-03-30' => ['Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'],
        ] as $day => $months) {
            Carbon::setTestNow("{$day} 10:00:00");
            $this->assertSame($months, collect($this->getJson('/api/dashboard')->assertOk()->json('salesData'))->pluck('name')->all());
        }
    }

    public function test_the_income_chart_and_reports_use_the_day_it_was_paid(): void
    {
        $this->payment('T1', '2026-11-30', 50);
        $this->payment('T2', '2026-12-01', 600);
        $this->payment('T3', '2026-06-30', 999);

        $chart = collect($this->getJson('/api/dashboard')->json('salesData'))->pluck('revenue', 'name');
        $this->assertEquals([50, 600, 0], [$chart['Nov'], $chart['Dec'], $chart['Jul']]);
        $report = collect($this->getJson('/api/reports?start=2026-11-01&end=2026-11-30')->json('Payments.kpis'))->pluck('value', 'label');
        $this->assertSame('₱ 50', $report['Total Income']);
    }

    public function test_the_alert_says_today_tomorrow_and_later_correctly(): void
    {
        $this->subscription($this->member('a@example.com'), '2026-11-02', '2026-12-02');
        $this->subscription($this->member('b@example.com'), '2026-11-03', '2026-12-03');
        $this->subscription($this->member('c@example.com'), '2026-11-07', '2026-12-07');

        $this->assertSame([
            [0, 'Subscription expires TODAY — Monthly plan.'],
            [1, 'Subscription expires in 1 day — Monthly plan.'],
            [5, 'Subscription expires in 5 days — Monthly plan.'],
        ], collect($this->getJson('/api/notifications')->json())->where('type', 'expiring')->map(fn ($a) => [$a['days_left'], $a['message']])->values()->all());
    }

    /* ── Members ── */

    private function register(array $changes)
    {
        return $this->postJson('/api/members', $changes + [
            'first_name' => 'Ana', 'last_name' => 'Santos', 'email' => 'new@example.com', 'phone' => '09170000000', 'plan' => 'Walk-in', 'status' => 'Active',
            'dob' => '1995-01-01', 'height' => 165, 'weight' => 60, 'body_type' => 'Mesomorph', 'address' => '1 Test Street',
        ]);
    }

    public function test_wrong_member_details_are_refused(): void
    {
        foreach ([
            'dob' => ['2026-12-02', '2020-01-01', '1900-01-01', 'abc'],
            'height' => [1, 49, 251, 'tall'],
            'weight' => [1, 19, 301, 9999],
            'phone' => ['abc', '0917', '90090900911', '091700000001'],
        ] as $field => $values) {
            foreach ($values as $value) {
                $this->register([$field => $value])->assertUnprocessable()->assertJsonValidationErrors($field);
            }
        }
        $this->assertSame(0, Member::count());
        $this->register([])->assertCreated();
    }

    public function test_a_detail_saved_before_can_stay_but_not_be_changed_to_a_wrong_one(): void
    {
        $member = $this->member('old@example.com', ['phone' => '90090900911', 'dob' => '2026-11-20', 'height' => 170, 'weight' => 60]);

        $this->putJson("/api/members/{$member->id}", ['phone' => '90090900911', 'dob' => '2026-11-20', 'first_name' => 'Anna'])->assertOk();
        $this->assertSame('Anna', $member->refresh()->first_name);
        $this->putJson("/api/members/{$member->id}", ['dob' => '2026-11-21'])->assertUnprocessable()->assertJsonValidationErrors('dob');
        $this->putJson("/api/members/{$member->id}", ['phone' => ''])->assertUnprocessable()->assertJsonValidationErrors('phone');
        $this->putJson("/api/members/{$member->id}", ['dob' => '1999-05-05', 'phone' => '09171234567'])->assertOk();
    }

    public function test_deleting_a_member_keeps_payments_subscriptions_and_attendance(): void
    {
        $member = $this->member();
        $sub = $this->subscription($member, '2026-11-20', '2026-12-20');
        DB::table('attendances')->insert(['member_id' => $member->id, 'date' => '2026-12-01', 'time_in' => '10:00:00']);

        $this->deleteJson("/api/members/{$member->id}")->assertOk();

        $this->assertSame(['Cancelled', 'Ana Santos'], [$sub->refresh()->status, $sub->member_name_snapshot]);
        $this->assertDatabaseHas('attendances', ['member_id' => null, 'member_name_snapshot' => 'Ana Santos']);
    }

    /* ── Packages ── */

    public function test_a_package_name_is_used_only_once(): void
    {
        $plan = ['price' => 100, 'duration_days' => 30, 'category' => 'normal'];
        $this->postJson('/api/plans', $plan + ['name' => 'Student Promo'])->assertOk();
        foreach (['Student Promo', 'student promo', '  STUDENT PROMO '] as $name) {
            $this->postJson('/api/plans', $plan + ['name' => $name])->assertUnprocessable()->assertJsonPath('errors.name.0', 'There is already a package with this name.');
        }
        $this->postJson('/api/plans', $plan + ['name' => 'Summer Promo'])->assertOk();

        $summer = Plan::where('name', 'Summer Promo')->sole();
        $this->putJson("/api/plans/{$summer->id}", $plan + ['name' => 'student promo'])->assertUnprocessable();
        $this->putJson("/api/plans/{$summer->id}", ['name' => 'Summer promo', 'price' => 200] + $plan)->assertOk();
    }

    /* ── Reports ── */

    public function test_reports_count_active_paused_and_expired_like_the_other_pages(): void
    {
        $this->subscription($this->member('1@example.com'), '2026-10-01', '2026-10-31');            // ended, still saved as Active
        $this->subscription($this->member('2@example.com'), '2026-10-01', '2026-10-31', 'Expired');
        $this->subscription($this->member('3@example.com'), '2026-11-20', '2026-12-02');            // last day
        $this->subscription($this->member('4@example.com'), '2026-12-10', '2027-01-09');            // not started
        $this->subscription($this->member('5@example.com'), '2026-11-20', '2026-12-20', 'Paused');
        $this->subscription(null, '2026-11-20', '2026-12-20');                                      // deleted member

        $report = $this->getJson('/api/reports?start=2026-12-01&end=2026-12-02')->assertOk()->json('Memberships');
        $kpis = collect($report['kpis'])->pluck('value', 'label');
        $this->assertSame(['1', '1', '2'], [$kpis['Total Active'], $kpis['Total Paused'], $kpis['Total Expired']]);
        $this->assertSame(1, $this->getJson('/api/dashboard')->json('stats.activeSubs'));
        $this->assertSame(2, collect($this->getJson('/api/memberships')->json())->where('status', 'Expired')->count());
        $this->assertSame('Expired', collect($report['rows'])->first(fn ($row) => substr($row[3], 0, 10) === '2026-10-31')[4]);
    }

    public function test_a_wrong_report_date_gets_a_clear_message(): void
    {
        $this->getJson('/api/reports?start=abc&end=2026-12-02')->assertUnprocessable()->assertJsonPath('errors.start.0', 'The start date is not a valid date.');
        $this->getJson('/api/reports?start=2026-12-02&end=2026-13-45')->assertUnprocessable()->assertJsonValidationErrors('end');
        $this->getJson('/api/reports?start=2026-12-02&end=2026-12-01')->assertUnprocessable()->assertJsonPath('errors.end.0', 'The end date must be on or after the start date.');
        $this->getJson('/api/reports?start=&end=')->assertOk();
        $this->getJson('/api/reports')->assertOk();
    }

    /* ── Camera ── */

    public function test_the_camera_is_told_that_a_paused_member_is_paused(): void
    {
        config(['services.ai_engine.token' => 'secret']);
        foreach (['active' => ['2026-11-20', '2026-12-20', 'Active'], 'paused' => ['2026-11-20', '2026-12-20', 'Paused'], 'expired' => ['2026-10-01', '2026-10-31', 'Expired'], 'none' => null] as $name => $sub) {
            $member = $this->member("{$name}@example.com");
            $member->forceFill(['first_name' => $name, 'enrolled_face_id' => "/faces/{$name}.png"])->save();
            if ($sub) {
                $this->subscription($member, ...$sub);
            }
        }

        $faces = collect($this->getJson('/api/ai/members-faces', ['X-AI-Engine-Token' => 'secret'])->assertOk()->json());
        $this->assertSame(['active' => 'active', 'paused' => 'paused', 'expired' => 'expired', 'none' => 'none'],
            $faces->mapWithKeys(fn ($face) => [explode(' ', $face['name'])[0] => $face['subscription_status']])->all());
    }

    /* ── Cleanup ── */

    public function test_features_with_no_button_are_gone(): void
    {
        $member = $this->member();
        $this->postJson('/api/plans/bulk-update', ['plans' => []])->assertStatus(405);
        $this->postJson("/api/members/{$member->id}/assign-task", ['exercise' => 'x'])->assertNotFound();
    }

    public function test_an_unused_table_is_only_removed_when_it_is_empty(): void
    {
        $this->assertFalse(Schema::hasTable('payments'));
        $migration = require database_path('migrations/2026_12_02_000002_drop_unused_tables.php');
        $migration->down();
        $this->assertTrue(Schema::hasTable('payments') && Schema::hasTable('gesture_logs'));

        $admin = Admin::create(['name' => 'Second', 'email' => 'second@example.com', 'password' => 'password-1']);
        DB::table('auth_verification_codes')->insert([
            'admin_id' => $admin->id, 'email' => 'second@example.com', 'purpose' => 'login', 'code_hash' => 'x', 'expires_at' => now(),
        ]);
        $migration->up();
        $this->assertFalse(Schema::hasTable('payments') || Schema::hasTable('gesture_logs'));
        $this->assertTrue(Schema::hasTable('auth_verification_codes'));
    }
}
