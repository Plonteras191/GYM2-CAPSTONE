<?php

namespace Tests\Feature;

use App\Models\Auth\Admin;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Tests\TestCase;

class AdminLoginTest extends TestCase
{
    use RefreshDatabase;

    private const EMAIL = 'admin@example.com';
    private const PASSWORD = 'correct-horse-battery';

    protected function setUp(): void
    {
        parent::setUp();
        Admin::create(['name' => 'Gym Owner', 'email' => self::EMAIL, 'password' => self::PASSWORD]);
    }

    public function test_email_and_password_sign_the_admin_in_without_a_verification_code(): void
    {
        Mail::fake();

        $response = $this->postJson('/api/auth/login', ['email' => self::EMAIL, 'password' => self::PASSWORD])
            ->assertOk()
            ->assertJsonPath('admin.email', self::EMAIL)
            ->assertJsonPath('message', 'Authentication successful');

        $this->assertNotEmpty($response->json('token'));
        $this->assertArrayNotHasKey('challenge_id', $response->json());
        $this->assertArrayNotHasKey('verification_pin', $response->json());
        $this->assertArrayNotHasKey('password', $response->json('admin'));
        Mail::assertNothingSent();
    }

    public function test_the_returned_token_opens_the_admin_area(): void
    {
        $token = $this->postJson('/api/auth/login', ['email' => self::EMAIL, 'password' => self::PASSWORD])->json('token');

        $this->withToken($token)->getJson('/api/admin/me')
            ->assertOk()
            ->assertJsonPath('email', self::EMAIL);
    }

    public function test_a_wrong_password_is_refused_and_no_token_is_issued(): void
    {
        $this->postJson('/api/auth/login', ['email' => self::EMAIL, 'password' => 'wrong'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('email');

        $this->assertSame(0, DB::table('personal_access_tokens')->count());
    }

    public function test_an_unknown_email_gets_the_same_refusal(): void
    {
        $this->postJson('/api/auth/login', ['email' => 'nobody@example.com', 'password' => self::PASSWORD])
            ->assertUnprocessable()
            ->assertJsonPath('errors.email.0', 'Invalid email or password. Please try again.');
    }

    public function test_the_old_login_verification_step_no_longer_exists(): void
    {
        $this->postJson('/api/auth/login/verify', ['challenge_id' => 1, 'pin' => '123456'])->assertNotFound();
    }

    public function test_the_password_reset_pin_is_still_available(): void
    {
        config(['mail.default' => 'array', 'auth.verification_mode' => 'display_pin']);
        $this->app['env'] = 'local';

        // Sent by email only: whoever asks never sees it, not even on a development computer.
        $response = $this->postJson('/api/auth/password-reset/request', ['email' => self::EMAIL])->assertOk();
        $this->assertSame(['message'], array_keys($response->json()));
        $this->assertSame(1, DB::table('password_reset_pins')->count());

        $sent = app('mailer')->getSymfonyTransport()->messages();
        $this->assertCount(1, $sent);
        $this->assertSame(self::EMAIL, $sent[0]->getEnvelope()->getRecipients()[0]->getAddress());
        $this->assertMatchesRegularExpression('/PIN is \d{6}/', $sent[0]->getOriginalMessage()->getTextBody());
    }

    public function test_no_pin_is_made_when_email_is_not_set_up(): void
    {
        foreach ([['mail.default' => 'log'], ['mail.default' => 'smtp', 'mail.mailers.smtp.password' => null]] as $settings) {
            config($settings);
            $this->postJson('/api/auth/password-reset/request', ['email' => self::EMAIL])->assertStatus(503);
        }
        $this->assertSame(0, DB::table('password_reset_pins')->count());
    }

    public function test_the_password_can_be_changed_on_the_computer_itself(): void
    {
        $this->artisan('admin:password')
            ->expectsQuestion('New password (at least 8 characters)', 'a-new-password')
            ->expectsQuestion('Type it again', 'a-new-password')
            ->assertSuccessful();
        $this->postJson('/api/auth/login', ['email' => self::EMAIL, 'password' => 'a-new-password'])->assertOk();

        $this->artisan('admin:password')
            ->expectsQuestion('New password (at least 8 characters)', 'short')
            ->expectsQuestion('Type it again', 'short')
            ->assertFailed();
    }
}
