<?php

namespace Tests\Feature;

use App\Models\Auth\Admin;
use App\Models\Gym\Plan;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class DatabaseSeederTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_new_database_has_only_what_the_system_needs(): void
    {
        $this->seed(DatabaseSeeder::class);

        $this->assertDatabaseCount('admins', 1);
        $this->assertDatabaseCount('exercises', 25);
        $this->assertEqualsCanonicalizing(['normal', 'walk_in', 'with_coach'], Plan::pluck('category')->all());
        foreach (['members', 'memberships', 'transactions', 'attendances', 'workout_logs', 'workout_programs'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }
    }

    public function test_seeding_again_keeps_the_admin_and_the_owners_prices(): void
    {
        $this->seed(DatabaseSeeder::class);
        $password = Admin::first()->password;
        Plan::where('category', 'normal')->update(['price' => 650]);
        Plan::where('category', 'walk_in')->delete();

        $this->seed(DatabaseSeeder::class);

        $this->assertSame($password, Admin::sole()->password);
        $this->assertDatabaseCount('plans', 2);
        $this->assertEquals(650, Plan::where('category', 'normal')->value('price'));
    }
}
