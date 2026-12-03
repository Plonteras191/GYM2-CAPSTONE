<?php

namespace Tests\Feature;

use App\Models\Member\Member;
use App\Support\MemberMediaStorage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

/**
 * The Gesture Engine downloads face photos when the backend runs on another
 * computer (Railway), so the photo must be available to the engine's token
 * and to nobody else.
 */
class AiMemberFaceDownloadTest extends TestCase
{
    use RefreshDatabase;

    private const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    private array $saved = [];

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.ai_engine.token' => 'secret']);
    }

    protected function tearDown(): void
    {
        foreach ($this->saved as $path) {
            app(MemberMediaStorage::class)->deleteFace($path);
        }
        parent::tearDown();
    }

    private function memberWithFace(?string $facePath): Member
    {
        return Member::forceCreate([
            'first_name' => 'Face', 'last_name' => 'Owner', 'email' => uniqid() . '@example.com', 'phone' => '09170000000',
            'plan' => 'Monthly', 'status' => 'Active',
            'enrolled_face_id' => $facePath,
        ]);
    }

    public function test_the_engine_downloads_an_enrolled_face(): void
    {
        $this->saved[] = $path = app(MemberMediaStorage::class)->storeFace('data:image/png;base64,' . self::PNG);
        $member = $this->memberWithFace($path);

        $response = $this->get("/api/ai/members/{$member->id}/face", ['X-AI-Engine-Token' => 'secret']);

        $response->assertOk();
        $this->assertSame(base64_decode(self::PNG), File::get($response->baseResponse->getFile()->getPathname()));
    }

    public function test_the_face_needs_the_engine_token(): void
    {
        $this->saved[] = $path = app(MemberMediaStorage::class)->storeFace('data:image/png;base64,' . self::PNG);
        $member = $this->memberWithFace($path);

        $this->getJson("/api/ai/members/{$member->id}/face")->assertUnauthorized();
        $this->getJson("/api/ai/members/{$member->id}/face", ['X-AI-Engine-Token' => 'wrong'])->assertUnauthorized();
    }

    public function test_a_missing_or_crafted_face_path_gives_not_found(): void
    {
        foreach ([null, '/faces/missing.png', '/faces/../../.env', '/../.env'] as $facePath) {
            $member = $this->memberWithFace($facePath);
            $this->getJson("/api/ai/members/{$member->id}/face", ['X-AI-Engine-Token' => 'secret'])->assertNotFound();
        }
    }
}
