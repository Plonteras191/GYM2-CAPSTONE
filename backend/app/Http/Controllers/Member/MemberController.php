<?php

namespace App\Http\Controllers\Member;

use App\Http\Controllers\Controller;
use App\Models\Member\Member;
use App\Services\MemberStatusService;
use App\Support\MemberMediaStorage;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class MemberController extends Controller
{
    public function __construct(
        private MemberMediaStorage $media,
        private MemberStatusService $memberStatus,
    ) {
    }

    public function index()
    {
        $this->memberStatus->demoteInactiveMembers();

        $members = Member::with('memberships.plan')->orderBy('created_at', 'desc')->get();
        $today = Carbon::today()->toDateString();

        foreach ($members as $member) {
            $activeMembership = $member->memberships
                ->filter(function ($membership) use ($today) {
                    $startDate = $membership->start_date ? Carbon::parse($membership->start_date)->toDateString() : null;
                    $endDate = $membership->end_date ? Carbon::parse($membership->end_date)->toDateString() : null;

                    // A paused subscription is still the member's current one (its days are kept).
                    if (strcasecmp((string) $membership->status, 'Paused') === 0) {
                        return true;
                    }

                    return strcasecmp((string) $membership->status, 'Active') === 0
                        && (!$startDate || $startDate <= $today)
                        && (!$endDate || $endDate >= $today);
                })
                ->sortByDesc('id')
                ->first();

            $member->setRelation('activeMembership', $activeMembership);

            // With nothing running or paused: when the last subscription ended, so
            // manual check-in can say "Ended Nov 30" (null = never subscribed).
            $latest = $member->memberships->sortByDesc('id')->first();
            $member->setAttribute(
                'last_subscription_end',
                !$activeMembership && $latest?->end_date ? Carbon::parse($latest->end_date)->toDateString() : null
            );

            $member->unsetRelation('memberships');
        }

        return response()->json($members);
    }

    /** Limits that catch typing mistakes; anyone real fits inside them. */
    private static function detailRules(): array
    {
        return [
            'phone' => ['required', 'string', 'regex:/^09\d{9}$/'],
            'dob' => [
                'required', 'date',
                'before_or_equal:' . Carbon::today()->subYears(10)->toDateString(),
                'after_or_equal:' . Carbon::today()->subYears(100)->toDateString(),
            ],
            'height' => ['required', 'numeric', 'between:50,250'],
            'weight' => ['required', 'numeric', 'between:20,300'],
        ];
    }

    private const DETAIL_MESSAGES = [
        'phone.regex' => 'Enter an 11-digit mobile number that starts with 09.',
        'dob.before_or_equal' => 'Check the date of birth: a member must be at least 10 years old.',
        'dob.after_or_equal' => 'Check the date of birth: it is more than 100 years ago.',
        'height.between' => 'Enter the height in centimeters, from 50 to 250.',
        'weight.between' => 'Enter the weight in kilograms, from 20 to 300.',
    ];

    public function store(Request $request)
    {
        $validatedData = $request->validate([
            ...self::detailRules(),
            'first_name' => 'required|string|max:255',
            'last_name' => 'required|string|max:255',
            'email' => 'required|email|unique:members,email',
            'plan' => 'required|string',
            'status' => ['required', Rule::in(MemberStatusService::STATUSES)],
            'profile_pic' => 'nullable|file|mimes:jpg,jpeg,png,webp|max:5120',
            'enrolled_face_id' => ['nullable', 'string', 'regex:' . MemberMediaStorage::FACE_DATA_URI_REGEX],
            // Registering a member needs the full record: personal, anthropometric and body type.
            'body_type' => ['required', Rule::in(Member::BODY_TYPES)],
            'address' => 'required|string|max:255'
        ], self::DETAIL_MESSAGES);

        // Only server-generated paths are ever saved for photos.
        unset($validatedData['profile_pic'], $validatedData['enrolled_face_id']);

        if ($request->hasFile('profile_pic')) {
            $validatedData['profile_pic'] = $this->media->storeProfilePicture($request->file('profile_pic'));
        }

        if ($request->filled('enrolled_face_id')) {
            $validatedData['enrolled_face_id'] = $this->media->storeFace($request->input('enrolled_face_id'));
        }

        $member = new Member($validatedData);
        $member->save();

        return response()->json(['message' => 'Member created successfully', 'member' => $member], 201);
    }

    public function update(Request $request, $id)
    {
        $member = Member::findOrFail($id);

        // A detail saved before these limits can stay until it is changed, so
        // the rest of the profile can still be updated.
        $detailRules = collect(self::detailRules())
            ->map(fn (array $rules, string $field) => (string) $request->input($field) !== '' && (string) $request->input($field) === $this->savedDetail($member, $field)
                ? ['sometimes']
                : ['sometimes', ...$rules])
            ->all();

        $validatedData = $request->validate([
            ...$detailRules,
            'first_name' => 'sometimes|required|string|max:255',
            'last_name' => 'sometimes|required|string|max:255',
            'email' => 'sometimes|required|email|unique:members,email,' . $member->id,
            'plan' => 'sometimes|required|string',
            'status' => ['sometimes', 'required', Rule::in(MemberStatusService::STATUSES)],
            'profile_pic' => 'nullable|file|mimes:jpg,jpeg,png,webp|max:5120',
            'enrolled_face_id' => ['nullable', 'string', 'regex:' . MemberMediaStorage::FACE_DATA_URI_REGEX],
            // Same rules as registration: a field that is sent cannot be blank.
            'body_type' => ['sometimes', 'required', Rule::in(Member::BODY_TYPES)],
            'address' => 'sometimes|required|string|max:255'
        ], self::DETAIL_MESSAGES);

        // Only server-generated paths are ever saved for photos.
        unset($validatedData['profile_pic'], $validatedData['enrolled_face_id']);

        if ($request->hasFile('profile_pic')) {
            if ($member->profile_pic) {
                $profilePicIsInHistory = DB::table('transactions')
                    ->where('member_profile_pic_snapshot', $member->profile_pic)
                    ->exists()
                    || DB::table('memberships')
                        ->where('member_profile_pic_snapshot', $member->profile_pic)
                        ->exists();
                if (!$profilePicIsInHistory) {
                    $this->media->deleteProfilePicture($member->profile_pic);
                }
            }
            $validatedData['profile_pic'] = $this->media->storeProfilePicture($request->file('profile_pic'));
        }

        if ($request->filled('enrolled_face_id')) {
            $newFacePath = $this->media->storeFace($request->input('enrolled_face_id'));
            $this->media->deleteFace($member->enrolled_face_id);
            $validatedData['enrolled_face_id'] = $newFacePath;
        }

        $statusChanged = isset($validatedData['status']) && $validatedData['status'] !== $member->status;

        $member->fill($validatedData);
        if ($statusChanged) {
            // Gives the member a fresh month before the inactivity rule applies again.
            $member->status_updated_at = Carbon::now();
        }
        $member->save();

        return response()->json(['message' => 'Member updated successfully', 'member' => $member]);
    }

    /** A saved detail as the form sends it back. */
    private function savedDetail(Member $member, string $field): string
    {
        $value = (string) $member->{$field};

        return $field === 'dob' ? substr($value, 0, 10) : $value;
    }

    /** The coach's private notes about a member (shown in the member profile). */
    public function showNotes($id)
    {
        $member = Member::findOrFail($id, ['id', 'coach_notes']);

        return response()->json(['coach_notes' => $member->coach_notes ?? '']);
    }

    public function updateNotes(Request $request, $id)
    {
        $member = Member::findOrFail($id);
        $validated = $request->validate([
            'coach_notes' => 'present|nullable|string|max:5000',
        ]);

        $member->coach_notes = trim((string) ($validated['coach_notes'] ?? '')) ?: null;
        $member->save();

        return response()->json(['coach_notes' => $member->coach_notes ?? '']);
    }

    public function destroy($id)
    {
        try {
            DB::transaction(function () use ($id) {
                $member = Member::findOrFail($id);

                $memberName = trim($member->first_name . ' ' . $member->last_name);
                DB::table('memberships')
                    ->where('member_id', $member->id)
                    ->whereIn('status', ['Active', 'Paused'])
                    ->update(['status' => 'Cancelled']);
                DB::table('transactions')
                    ->where('member_id', $member->id)
                    ->update([
                        'member_name_snapshot' => $memberName,
                        'member_profile_pic_snapshot' => $member->profile_pic,
                        'member_email_snapshot' => $member->email,
                        'member_id' => null,
                    ]);
                DB::table('memberships')
                    ->where('member_id', $member->id)
                    ->update([
                        'member_name_snapshot' => $memberName,
                        'member_profile_pic_snapshot' => $member->profile_pic,
                        'member_email_snapshot' => $member->email,
                        'member_id' => null,
                    ]);

                // Attendance is history too: keep it with the member's name.
                if (DB::getSchemaBuilder()->hasTable('attendances')) {
                    DB::table('attendances')
                        ->where('member_id', $member->id)
                        ->update([
                            'member_name_snapshot' => $memberName,
                            'member_id' => null,
                        ]);
                }

                foreach (['workout_logs', 'workout_plan_items', 'workout_programs'] as $table) {
                    if (DB::getSchemaBuilder()->hasTable($table)) {
                        DB::table($table)->where('member_id', $member->id)->delete();
                    }
                }

                $this->media->deleteFace($member->enrolled_face_id);

                $member->delete();
            });

            return response()->json(['message' => 'Member deleted. Payments, subscriptions and attendance were kept.']);

        } catch (\Illuminate\Database\QueryException $e) {
            return response()->json(['message' => 'A database error occurred while trying to delete.'], 500);
        }
    }
}
