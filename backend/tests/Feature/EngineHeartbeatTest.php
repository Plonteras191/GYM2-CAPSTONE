<?php

namespace Tests\Feature;

use App\Http\Controllers\AI\AiBridgeController;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * The camera engine records with nobody watching it, so it reports every
 * 30 s, and the website warns when it stops or its camera gives no picture.
 */
class EngineHeartbeatTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function beat(bool $cameraConnected = true, array $extra = [])
    {
        return $this->withAiEngineToken()->postJson('/api/ai/heartbeat', [
            'camera_connected' => $cameraConnected,
            'camera_label' => 'Reolink CCTV',
            'fps' => 15,
        ] + $extra);
    }

    private function engineStatus()
    {
        return $this->actingAsAdmin()->getJson('/api/engine-status')->assertOk();
    }

    public function test_nothing_is_known_before_an_engine_reports(): void
    {
        $this->engineStatus()->assertExactJson(['known' => false]);
    }

    public function test_a_running_engine_with_its_camera(): void
    {
        $this->beat(true, ['pending_check_ins' => 2])->assertOk();

        $this->engineStatus()->assertJson([
            'known' => true,
            'online' => true,
            'camera_connected' => true,
            'camera_label' => 'Reolink CCTV',
            'fps' => 15,
            'pending_check_ins' => 2,
        ]);
    }

    public function test_an_engine_that_stopped_reporting_is_offline(): void
    {
        Carbon::setTestNow('2026-12-10 09:00:00');
        $this->beat();

        Carbon::setTestNow(Carbon::parse('2026-12-10 09:00:00')->addSeconds(AiBridgeController::ENGINE_ONLINE_SECONDS + 1));

        $this->engineStatus()->assertJson(['known' => true, 'online' => false, 'camera_connected' => false]);
    }

    public function test_camera_down_keeps_when_it_last_gave_pictures(): void
    {
        Carbon::setTestNow('2026-12-10 09:00:00');
        $this->beat(true);
        Carbon::setTestNow('2026-12-10 09:00:30');
        $this->beat(false);

        $status = $this->engineStatus()->assertJson(['online' => true, 'camera_connected' => false])->json();
        $this->assertTrue(Carbon::parse($status['camera_seen_at'])->eq(Carbon::parse('2026-12-10 09:00:00')));
    }

    public function test_the_status_says_whether_the_gym_is_open(): void
    {
        config(['gym.open_time' => '07:00', 'gym.close_time' => '21:00']);
        Carbon::setTestNow('2026-12-10 20:59:00');
        $this->beat();
        $this->engineStatus()->assertJson(['gym_open' => true, 'online' => true]);

        // The laptop is switched off after closing: offline, but no alarm.
        Carbon::setTestNow('2026-12-10 22:30:00');
        $this->engineStatus()->assertJson(['gym_open' => false, 'online' => false]);

        Carbon::setTestNow('2026-12-11 06:59:00');
        $this->engineStatus()->assertJson(['gym_open' => false]);
        Carbon::setTestNow('2026-12-11 07:00:00');
        $this->engineStatus()->assertJson(['gym_open' => true, 'online' => false]);
    }

    public function test_the_heartbeat_needs_the_engine_token(): void
    {
        $this->postJson('/api/ai/heartbeat', ['camera_connected' => true])->assertUnauthorized();
        $this->actingAsAdmin()->postJson('/api/ai/heartbeat', ['camera_connected' => true])->assertUnauthorized();
    }

    public function test_the_status_needs_a_login(): void
    {
        $this->getJson('/api/engine-status')->assertUnauthorized();
    }

    public function test_a_bad_report_is_refused(): void
    {
        $this->withAiEngineToken()->postJson('/api/ai/heartbeat', ['fps' => 'fast'])->assertUnprocessable();
    }

    public function test_admins_get_the_tunnel_address_and_a_signed_ticket(): void
    {
        Carbon::setTestNow('2026-12-11 09:00:00');
        $this->beat(true, ['public_url' => 'https://quiet-river-blue-moon.trycloudflare.com/'])->assertOk();

        $remote = $this->engineStatus()->json('remote_view');

        $this->assertSame('https://quiet-river-blue-moon.trycloudflare.com', $remote['url']);
        [$expires, $signature] = explode('.', $remote['ticket']);
        $this->assertSame(Carbon::now()->addSeconds(AiBridgeController::REMOTE_VIEW_TICKET_SECONDS)->getTimestamp(), (int) $expires);
        // Same signature as remote_view.py checks, with the shared engine token.
        $this->assertSame(hash_hmac('sha256', 'remote-view:' . $expires, self::AI_ENGINE_TEST_TOKEN), $signature);
    }

    public function test_no_remote_viewing_without_an_address_or_a_running_engine(): void
    {
        Carbon::setTestNow('2026-12-11 09:00:00');
        $this->beat();
        $this->engineStatus()->assertJson(['remote_view' => null]);

        $this->beat(true, ['public_url' => 'https://quiet-river-blue-moon.trycloudflare.com']);
        Carbon::setTestNow(Carbon::parse('2026-12-11 09:00:00')->addSeconds(AiBridgeController::ENGINE_ONLINE_SECONDS + 1));
        $this->engineStatus()->assertJson(['online' => false, 'remote_view' => null]);
    }

    public function test_only_a_secure_tunnel_address_is_accepted(): void
    {
        $this->beat(true, ['public_url' => 'http://quiet-river-blue-moon.trycloudflare.com'])->assertUnprocessable();
        $this->beat(true, ['public_url' => 'javascript:alert(1)'])->assertUnprocessable();
    }
}
