<?php

namespace Tests\Feature;

use App\Models\Member\Member;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/** The member list tells manual check-in when a member's last subscription ended. */
class MemberListSubscriptionEndTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->actingAsAdmin();
        Carbon::setTestNow('2026-12-05 10:00:00');

        Schema::create('members', function (Blueprint $table) {
            $table->id();
            $table->string('first_name');
            $table->string('last_name');
            $table->string('email')->unique();
            $table->string('phone');
            $table->string('plan')->default('None');
            $table->string('status')->default('Active');
            $table->timestamp('status_updated_at')->nullable();
            $table->string('profile_pic')->nullable();
            $table->longText('enrolled_face_id')->nullable();
            $table->timestamps();
        });
        Schema::create('attendances', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('member_id');
            $table->string('member_name_snapshot')->nullable();
            $table->date('date');
            $table->time('time_in')->nullable();
            $table->timestamps();
        });
        Schema::create('memberships', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('member_id')->nullable();
            $table->unsignedBigInteger('plan_id')->nullable();
            $table->string('status')->default('Active');
            $table->date('start_date')->nullable();
            $table->date('end_date')->nullable();
            $table->timestamps();
        });
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function member(string $name, ?array $subscription = null): int
    {
        $member = Member::create([
            'first_name' => $name,
            'last_name' => 'Test',
            'email' => strtolower($name) . '@example.com',
            'phone' => '09170000000',
        ]);
        if ($subscription) {
            DB::table('memberships')->insert(['member_id' => $member->id, ...$subscription]);
        }
        return $member->id;
    }

    public function test_only_members_without_a_current_subscription_get_its_end_date(): void
    {
        $ended = $this->member('Ended', ['status' => 'Active', 'start_date' => '2026-10-31', 'end_date' => '2026-11-30']);
        $running = $this->member('Running', ['status' => 'Active', 'start_date' => '2026-12-01', 'end_date' => '2026-12-31']);
        $paused = $this->member('Paused', ['status' => 'Paused', 'start_date' => '2026-11-20', 'end_date' => '2026-12-20']);
        $never = $this->member('Never');

        $byId = collect($this->getJson('/api/members')->assertOk()->json())->keyBy('id');

        $this->assertSame('2026-11-30', $byId[$ended]['last_subscription_end']);
        $this->assertNull($byId[$running]['last_subscription_end']);
        $this->assertNull($byId[$paused]['last_subscription_end']);
        $this->assertSame('Paused', $byId[$paused]['active_membership']['status']);
        $this->assertNull($byId[$never]['last_subscription_end']);
        $this->assertNull($byId[$never]['active_membership']);
    }
}
