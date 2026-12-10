<?php

namespace Tests\Feature;

use App\Models\Member\Transaction;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class TransactionRulesTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->actingAsAdmin();

        Schema::create('transactions', function (Blueprint $table) {
            $table->id();
            $table->string('transaction_id')->unique();
            $table->date('transaction_date');
            $table->unsignedBigInteger('member_id')->nullable();
            $table->string('member_name_snapshot')->nullable();
            $table->string('member_email_snapshot')->nullable();
            $table->string('member_profile_pic_snapshot')->nullable();
            $table->unsignedBigInteger('membership_id')->nullable();
            $table->string('type');
            $table->string('description')->nullable();
            $table->string('payment_method');
            $table->decimal('amount', 10, 2);
            $table->string('package_name_snapshot')->nullable();
            $table->string('package_category_snapshot')->nullable();
            $table->string('status')->default('Complete');
            $table->string('reference_number')->nullable();
            $table->timestamps();
        });

        Schema::create('plans', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->decimal('price', 10, 2);
            $table->integer('duration_days');
            $table->string('category')->default('normal');
            $table->string('category_detail')->nullable();
            $table->timestamps();
        });
    }

    protected function tearDown(): void
    {
        Schema::dropIfExists('transactions');
        Schema::dropIfExists('plans');
        parent::tearDown();
    }

    public function test_payments_cannot_be_refunded(): void
    {
        // Muscle Bros.ph does not refund; a subscription is paused instead.
        $transaction = Transaction::create([
            'transaction_id' => 'TXN-001',
            'transaction_date' => '2026-10-21',
            'type' => 'Subscription Payment',
            'description' => 'Monthly Plan Payment',
            'payment_method' => 'Cash',
            'amount' => 1250,
            'status' => 'Complete',
        ]);

        $this->postJson("/api/transactions/{$transaction->id}/refund")->assertNotFound();

        $this->assertDatabaseHas('transactions', ['id' => $transaction->id, 'amount' => 1250, 'status' => 'Complete']);
        $this->assertDatabaseCount('transactions', 1);
    }

    public function test_money_records_cannot_be_edited_or_deleted(): void
    {
        $transaction = Transaction::create([
            'transaction_id' => 'TXN-001',
            'transaction_date' => '2026-10-21',
            'type' => 'Subscription Payment',
            'description' => 'Monthly Plan Payment',
            'payment_method' => 'Cash',
            'amount' => 1250,
            'status' => 'Complete',
        ]);

        $this->putJson("/api/transactions/{$transaction->id}", [
            'transaction_date' => '2026-10-21', 'type' => 'Subscription Payment',
            'payment_method' => 'Cash', 'amount' => 1, 'status' => 'Complete',
        ])->assertNotFound();  // there is no edit route
        $this->deleteJson("/api/transactions/{$transaction->id}")->assertNotFound();  // and no delete route

        $this->assertDatabaseHas('transactions', ['id' => $transaction->id, 'amount' => 1250, 'status' => 'Complete']);
    }

    public function test_only_walk_in_packages_can_be_recorded_as_a_transaction(): void
    {
        $plans = [
            ['name' => 'Day Pass', 'category' => 'walk_in', 'expected_type' => 'Walk-In'],
            ['name' => 'Monthly', 'category' => 'normal', 'expected_type' => null],
            ['name' => 'With Coach', 'category' => 'with_coach', 'expected_type' => null],
            // The kind decides, not the name: a "Daily Pass" of the normal kind is a subscription.
            ['name' => 'Daily Pass', 'category' => 'normal', 'expected_type' => null],
            ['name' => 'Gym Visit', 'category' => 'walk_in', 'expected_type' => 'Walk-In'],
        ];

        foreach ($plans as $index => $plan) {
            $planId = \Illuminate\Support\Facades\DB::table('plans')->insertGetId([
                'name' => $plan['name'],
                'price' => 150,
                'duration_days' => 30,
                'category' => $plan['category'],
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $transactionData = [
                'plan_id' => $planId,
                'description' => $plan['name'],
                'payment_method' => 'Cash',
                'amount' => 150,
                'status' => $index === 0 ? 'Pending' : 'Failed',
            ];
            if ($index > 0) {
                $transactionData['transaction_date'] = now()->subDays(3)->toDateString();
            }

            if ($plan['expected_type'] === null) {
                $this->postJson('/api/transactions', $transactionData)
                    ->assertUnprocessable()
                    ->assertJsonValidationErrors('plan_id');
                continue;
            }

            $response = $this->postJson('/api/transactions', $transactionData)
                ->assertCreated()
                ->assertJsonPath('transaction.status', 'Complete')
                ->assertJsonPath('transaction.type', $plan['expected_type']);
            if ($index === 0) {
                $response->assertJsonPath('transaction.transaction_date', now()->toDateString());
            }
        }

        $this->assertDatabaseCount('transactions', 2);
        $this->assertDatabaseMissing('transactions', ['status' => 'Pending']);
        $this->assertDatabaseMissing('transactions', ['status' => 'Failed']);
    }

    public function test_transaction_amount_must_be_within_the_package_price_limit(): void
    {
        $planId = \Illuminate\Support\Facades\DB::table('plans')->insertGetId([
            'name' => 'Day Pass',
            'price' => 150,
            'duration_days' => 1,
            'category' => 'walk_in',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $transactionData = [
            'plan_id' => $planId,
            'payment_method' => 'Cash',
        ];

        $this->postJson('/api/transactions', [...$transactionData, 'amount' => -1])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('amount');
        $this->postJson('/api/transactions', [...$transactionData, 'amount' => 10000000])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('amount');

        $response = $this->postJson('/api/transactions', [...$transactionData, 'amount' => 9999999.99])
            ->assertCreated();
        $this->assertSame(9999999.99, (float) $response->json('transaction.amount'));
    }

    public function test_each_payment_gets_its_own_number_from_its_id(): void
    {
        $first = Transaction::create([
            'transaction_date' => '2026-12-10', 'type' => 'Walk-In', 'payment_method' => 'Cash', 'amount' => 60,
        ]);
        $second = Transaction::create([
            'transaction_date' => '2026-12-10', 'type' => 'Walk-In', 'payment_method' => 'Cash', 'amount' => 60,
        ]);

        $this->assertSame('TXN-' . str_pad((string) $first->id, 3, '0', STR_PAD_LEFT), $first->fresh()->transaction_id);
        $this->assertSame('TXN-' . str_pad((string) $second->id, 3, '0', STR_PAD_LEFT), $second->fresh()->transaction_id);
        $this->assertNotSame($first->transaction_id, $second->transaction_id);

        // A number given on purpose is kept.
        $given = Transaction::create([
            'transaction_id' => 'TXN-OLD-7', 'transaction_date' => '2026-12-10', 'type' => 'Walk-In',
            'payment_method' => 'Cash', 'amount' => 60,
        ]);
        $this->assertSame('TXN-OLD-7', $given->fresh()->transaction_id);
    }

    public function test_a_walk_in_without_an_account_keeps_the_guest_name(): void
    {
        $planId = \Illuminate\Support\Facades\DB::table('plans')->insertGetId([
            'name' => 'Daily', 'price' => 60, 'duration_days' => 1, 'category' => 'walk_in',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->postJson('/api/transactions', [
            'plan_id' => $planId, 'payment_method' => 'Cash', 'amount' => 60, 'guest_name' => '  Juan Dela Cruz ',
        ])->assertCreated();
        $this->postJson('/api/transactions', [
            'plan_id' => $planId, 'payment_method' => 'Gcash', 'amount' => 60,
        ])->assertCreated();

        $names = Transaction::orderBy('id')->pluck('member_name_snapshot')->all();
        $this->assertSame(['Juan Dela Cruz', null], $names);
    }
}
