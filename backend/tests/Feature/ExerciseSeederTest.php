<?php

namespace Tests\Feature;

use App\Http\Controllers\Tracking\WorkoutController;
use App\Models\Gym\Exercise;
use Database\Seeders\ExerciseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ExerciseSeederTest extends TestCase
{
    use RefreshDatabase;

    public function test_the_table_matches_the_labeled_library(): void
    {
        Exercise::create(['exercise_id' => '0001', 'name' => '3/4 sit-up', 'gif_path' => '/dataset/videos/0001.gif']);

        $this->seed(ExerciseSeeder::class);
        $this->seed(ExerciseSeeder::class); // running it again changes nothing

        $this->assertEqualsCanonicalizing([
            // The first 11 the camera checked.
            'INCLINE DUMBBELL PRESS', 'FLAT BENCH DUMBBELL PRESS', 'DUMBBELL PULLOVER', 'DUMBBELL ROW',
            'DUMBBELL ROMANIAN DEADLIFT', 'STANDING OVERHEAD PRESS', 'DUMBBELL KICKBACK',
            'DUMBBELL HAMMER CURL', 'GOBLET SQUAT', 'DUMBBELL LUNGE', 'DUMBBELL LATERAL RAISE',
            // Added so each body part has 5. The coach checks these until the camera learns them
            // (the Front Raise is camera-checked since 2026-12-12). On 2026-12-13 the palm rotational
            // row left (it looks the same as the dumbbell row to the camera) and the one arm row became
            // the single leg deadlift (standing, no pull).
            'DUMBBELL FLY', 'DUMBBELL INCLINE FLY', 'DUMBBELL SINGLE LEG DEADLIFT', 'DUMBBELL DEADLIFT',
            'DUMBBELL SHRUG', 'DUMBBELL REAR LATERAL RAISE',
            'DUMBBELL FRONT RAISE', 'DUMBBELL UPRIGHT ROW', 'DUMBBELL ARNOLD PRESS',
            'DUMBBELL CONCENTRATION CURL', 'DUMBBELL BICEPS CURL', 'DUMBBELL STANDING TRICEPS EXTENSION',
            'DUMBBELL STEP UP', 'DUMBBELL STANDING CALF RAISE',
        ], Exercise::pluck('label')->all());

        // The five body parts the Training Plan uses, 5 exercises each.
        $this->assertEqualsCanonicalizing(
            ['chest', 'back', 'shoulders', 'arms', 'legs'],
            Exercise::distinct()->pluck('body_part')->all()
        );
        foreach (['chest', 'back', 'shoulders', 'arms', 'legs'] as $bodyPart) {
            $this->assertSame(5, Exercise::where('body_part', $bodyPart)->count(), $bodyPart);
        }

        // Each camera class has its exercise; the others have none (a coach verifies them).
        $this->assertEqualsCanonicalizing(
            WorkoutController::GESTURE_CLASSES,
            Exercise::whereNotNull('gesture_class')->pluck('gesture_class')->all()
        );

        foreach (Exercise::all() as $exercise) {
            // Workout logs save the upper-case name, so it must equal the label.
            $this->assertSame(strtoupper($exercise->name), $exercise->label);
            $this->assertFileExists(base_path('../frontend/public' . $exercise->gif_path));
        }
    }

    public function test_the_backend_copy_matches_the_frontend_library(): void
    {
        // Railway deploys only the backend folder and seeds from this copy.
        $this->assertJsonFileEqualsJsonFile(
            base_path(ExerciseSeeder::FRONTEND_LIBRARY),
            base_path(ExerciseSeeder::BACKEND_COPY),
            'Copy frontend/public/dataset/data/exercises.json to backend/database/data/exercises.json.'
        );
    }
}
