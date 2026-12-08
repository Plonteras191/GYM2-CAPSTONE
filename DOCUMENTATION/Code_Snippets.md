```javascript
import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  headers: {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  },
});

// Automatically attach the Sanctum token to every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('admin_token') || sessionStorage.getItem('admin_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('admin_token');
      sessionStorage.removeItem('admin_token');
      localStorage.removeItem('admin_name');
      if (window.location.pathname !== '/login') {
        window.location.assign('/login');
      }
    }

    return Promise.reject(error);
  }
);

/*
 * Shared GET requests: while a GET for a URL is still on its way, another
 * call for the same URL waits for that answer instead of sending its own.
 */
const inFlightGets = new Map();
const sendGet = api.get.bind(api);
const copyResponse = (response) => ({ ...response, data: structuredClone(response.data) });

api.get = (url, config) => {
  if (config) return sendGet(url, config);
  let request = inFlightGets.get(url);
  if (!request) {
    request = sendGet(url).finally(() => inFlightGets.delete(url));
    inFlightGets.set(url, request);
  }
  return request.then(copyResponse);
};
```

```javascript
export const LOYALTY_DISCOUNT_STEP = 20;
export const LOYALTY_PRICE_FLOOR = 300;

/** { price, discount } for a package, given how many months the member already bought. */
export function getLoyaltyPrice(plan, monthsBought) {
  const listPrice = Number(plan?.price) || 0;
  if (listPrice <= LOYALTY_PRICE_FLOOR) return { price: listPrice, discount: 0 };

  let discount = monthsBought * LOYALTY_DISCOUNT_STEP;
  let price = listPrice - discount;
  if (price < LOYALTY_PRICE_FLOOR) {
    price = LOYALTY_PRICE_FLOOR;
    discount = listPrice - LOYALTY_PRICE_FLOOR;
  }
  return { price, discount };
}

/** Whole days from one YYYY-MM-DD date to another (0 when either is missing). */
export function daysBetweenDateStrings(from, to) {
  const toUtc = (value) => {
    const [year, month, day] = String(value || '').slice(0, 10).split('-').map(Number);
    return year && month && day ? Date.UTC(year, month - 1, day) : null;
  };
  const start = toUtc(from);
  const end = toUtc(to);
  return start === null || end === null ? 0 : Math.round((end - start) / 86400000);
}
```

```javascript
export function useMembers() {
  const { getCache, setCache, invalidateCache, invalidateCachePrefix } = useDataCache();
  const [members, setMembers] = useState(() => getCache('members') || []);
  const [isLoading, setIsLoading] = useState(() => !getCache('members'));
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('All');
  // ...

  const loadMembers = useCallback(async (showSpinner = true) => {
    if (showSpinner) setIsLoading(true);
    try {
      const data = await memberService.getAll();
      setMembers(data);
      setCache('members', data);
    } catch (error) {
      console.error("Failed to load members", error);
      setAlertDialog({ isOpen: true, title: 'Error', message: 'Failed to load members list.', type: 'error' });
    } finally {
      setIsLoading(false);
    }
  }, [setCache]);

  useEffect(() => {
    // Stale-while-revalidate: if cache hit -> already showing data instantly,
    // just background-refresh. If cache miss -> show spinner and fetch.
    const hasCached = !!getCache('members');
    loadMembers(!hasCached);
  }, [loadMembers, getCache]);

  const filteredMembers = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    // A member ID can be typed as "12" or "#12".
    const idQuery = query.replace(/^#/, '');
    return members.filter(m => {
      const fullName = `${m.firstName || ''} ${m.lastName || ''}`.toLowerCase();
      const matchesSearch = fullName.includes(query) ||
                            (m.email && m.email.toLowerCase().includes(query)) ||
                            (m.phone && m.phone.includes(query)) ||
                            (m.address && m.address.toLowerCase().includes(query)) ||
                            (/^\d+$/.test(idQuery) && String(m.id) === idQuery);
      const matchesStatus = filterStatus === 'All' || m.status === filterStatus;
      return matchesSearch && matchesStatus;
    });
  }, [members, searchTerm, filterStatus]);
  // ...
}
```

```javascript
export async function checkFacePhoto(dataUrl, viewLabel, oppositeTurn = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENGINE_TIMEOUT_MS);
  try {
    const response = await aiEngineFetch('/check_enrollment_view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: dataUrl, view: viewLabel, opposite_turn: oppositeTurn }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Engine check failed (${response.status})`);
    const result = await response.json();
    // Only "no face" or "more than one face" rejects the photo; any other
    // issue is kept as a warning.
    const issues = result.issues || [];
    const blocking = issues.filter(issue => BLOCKING_ISSUES.has(issue.code));
    return {
      blocked: blocking.length > 0,
      messages: (blocking.length ? blocking : issues).map(issue => issue.message),
      turn: result.metrics?.turn ?? null,
      offline: false,
    };
  } catch {
    return localCheck(dataUrl);   // engine offline: check in the browser instead
  } finally {
    clearTimeout(timer);
  }
}

/** Brightness and sharpness of the centre of the photo, measured in the browser. */
async function localCheck(dataUrl) {
  // ... the photo is drawn on a 100 x 100 canvas ...
  const gray = new Float32Array(size * size);
  let sum = 0;
  for (let i = 0; i < gray.length; i += 1) {
    gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    sum += gray[i];
  }
  const brightness = sum / gray.length;

  // Variance of the Laplacian (higher = sharper).
  const laplacian = [];
  for (let y = 1; y < size - 1; y += 1) {
    for (let x = 1; x < size - 1; x += 1) {
      const i = y * size + x;
      laplacian.push(gray[i - 1] + gray[i + 1] + gray[i - size] + gray[i + size] - 4 * gray[i]);
    }
  }
  const mean = laplacian.reduce((a, b) => a + b, 0) / laplacian.length;
  const sharpness = laplacian.reduce((a, b) => a + (b - mean) ** 2, 0) / laplacian.length;

  const messages = [];
  if (brightness < BRIGHTNESS_MIN) messages.push(LOCAL_MESSAGES.too_dark);
  else if (brightness > BRIGHTNESS_MAX) messages.push(LOCAL_MESSAGES.too_bright);
  else if (sharpness < SHARPNESS_MIN) messages.push(LOCAL_MESSAGES.blurry);
  return { ...base, blocked: false, messages };   // warnings only
}
```

```javascript
/**
 * Runs `task` now and again `delay` ms after it finishes, so a slow server
 * never gets a pile of queued requests. Waits while the tab is hidden.
 */
export function poll(task, delay) {
  let stopped = false;
  let timer;
  const run = async () => {
    if (stopped) return;
    if (!document.hidden) await task();
    if (!stopped) timer = setTimeout(run, delay);
  };
  const onVisible = () => {
    if (!document.hidden) task();
  };
  run();
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
```

```jsx
export default function GestureMonitor() {
  const navigate = useNavigate();
  const camera = useMonitorCamera('gesture_feed');
  const [recentLogs, setRecentLogs] = useState([]);

  useEffect(() => poll(async () => {
    try {
      const res = await api.get('/workouts/live');
      setRecentLogs(res.data);
    } catch (error) {
      console.error('Failed to fetch live gesture logs:', error);
    }
  }, 3000), []);

  return (
    <div className="p-3 sm:p-4 md:p-6 max-w-7xl mx-auto min-h-full h-auto lg:h-full flex flex-col">
      <div className="flex flex-col lg:flex-row gap-4 sm:gap-6 flex-1 min-h-0">
        <MonitorCamera camera={camera} alt="Live AI Gesture Feed" />
        {/* ... */}
        {recentLogs.map((log) => (
          <div key={log.id} className="flex items-start gap-3 py-3">
            <div className="w-[68px] font-display text-sm font-semibold text-muted">{log.time}</div>
            <div className="min-w-0">
              <button type="button"
                onClick={() => log.member_id && navigate('/members', { state: { memberId: log.member_id } })}
                className="block truncate text-left text-sm font-semibold text-ink">{log.name}</button>
              <p className={`mt-1 text-xs font-medium ${log.event.includes('Pending') ? 'text-warn' : 'text-positive'}`}>
                {log.event}
              </p>
            </div>
          </div>
        ))}
        {/* ... */}
      </div>
    </div>
  );
}
```

```php
// --- 1. AUTHENTICATION ROUTES (rate limited per IP) ---
Route::middleware('throttle:10,1')->group(function () {
    Route::post('/auth/login', [AuthController::class, 'login']);
    Route::post('/auth/password-reset/verify', [AuthController::class, 'verifyPasswordResetPin']);
    Route::post('/auth/password-reset', [AuthController::class, 'resetPassword']);
});

// PROTECTED ADMIN ROUTES (React dashboard) - require a Sanctum token
Route::middleware('auth:sanctum')->group(function () {
    Route::post('/auth/logout', [AuthController::class, 'logout']);

    Route::get('/members', [MemberController::class, 'index']);
    Route::post('/members', [MemberController::class, 'store']);
    Route::put('/members/{id}', [MemberController::class, 'update']);
    Route::delete('/members/{id}', [MemberController::class, 'destroy']);

    Route::get('/memberships', [MembershipController::class, 'index']);
    Route::post('/memberships', [MembershipController::class, 'store']);
    Route::post('/memberships/{id}/renew', [MembershipController::class, 'renew']);
    Route::post('/memberships/{id}/pause', [MembershipController::class, 'pause']);
    Route::post('/memberships/{id}/resume', [MembershipController::class, 'resume']);

    Route::get('/transactions', [TransactionController::class, 'index']);
    Route::post('/transactions', [TransactionController::class, 'store']);
    Route::put('/transactions/{id}/void', [TransactionController::class, 'void']);

    Route::get('/reports', [ReportController::class, 'index']);
    Route::get('/dashboard', [DashboardController::class, 'index']);

    Route::get('/attendance/today', [AttendanceController::class, 'getTodayAttendance']);
    Route::post('/attendance/manual', [AttendanceController::class, 'manualCheckIn']);

    Route::get('/members/{id}/workout-plan', [WorkoutController::class, 'showPlan']);
    Route::post('/members/{id}/workout-plan', [WorkoutController::class, 'syncPlan']);
    Route::get('/workouts/live', [WorkoutController::class, 'live']);
    // ...
});

// PYTHON AI BRIDGE ROUTES - require the shared X-AI-Engine-Token header
Route::middleware('ai.engine')->group(function () {
    Route::get('/ai/members-faces', [AiBridgeController::class, 'memberFaces']);
    Route::get('/ai/members/{member}/face', [AiBridgeController::class, 'memberFace']);
    Route::get('/ai/workout-plans', [AiBridgeController::class, 'workoutPlans']);
    Route::post('/ai/log-attendance', [AttendanceController::class, 'logAttendance']);
    Route::post('/ai/log-workout', [AiBridgeController::class, 'logWorkout']);
});
```

```php
class EnsureAiEngineToken
{
    public const HEADER = 'X-AI-Engine-Token';

    public function handle(Request $request, Closure $next): Response
    {
        $expected = (string) config('services.ai_engine.token');

        if ($expected === '') {
            return response()->json([
                'message' => 'AI engine access is not configured. Set AI_ENGINE_TOKEN in backend/.env.',
            ], 503);
        }

        $provided = (string) $request->header(self::HEADER, '');

        if ($provided === '' || !hash_equals($expected, $provided)) {
            return response()->json(['message' => 'Invalid AI engine token.'], 401);
        }

        return $next($request);
    }
}
```

```php
public function login(Request $request)
{
    // 1. Validate the incoming data from React
    $request->validate([
        'email' => 'required|email',
        'password' => 'required',
    ]);

    // 2. Find the admin in the database
    $admin = Admin::where('email', $request->email)->first();

    // 3. Check if the admin exists and the password is correct
    if (!$admin || !Hash::check($request->password, $admin->password)) {
        throw ValidationException::withMessages([
            'email' => ['Invalid email or password. Please try again.'],
        ]);
    }

    $token = $admin->createToken('admin-token')->plainTextToken;

    return response()->json([
        'admin' => $admin,
        'token' => $token,
        'message' => 'Authentication successful',
    ]);
}

public function logout(Request $request)
{
    $token = $request->user()->currentAccessToken();

    if ($token) {
        $token->delete();
    }

    return response()->json(['message' => 'Logged out successfully']);
}
```

```php
public function checkIn(Member $member, ?Carbon $at = null, array $details = []): array
{
    $at ??= Carbon::now();

    if (!$this->isWithinOperatingHours($at)) {
        return ['status' => self::OUTSIDE_HOURS, 'reactivated' => false, 'attendance' => null];
    }

    $date = $at->toDateString();
    $existing = Attendance::where('member_id', $member->id)->where('date', $date)->first();
    if ($existing) {
        return ['status' => self::ALREADY_LOGGED, 'reactivated' => false, 'attendance' => $existing];
    }

    $wasInactive = $member->status === 'Inactive';
    [$subscriptionStatus, $planName] = $this->subscriptionOn($member, $date);

    try {
        $attendance = DB::transaction(function () use (
            $member, $date, $at, $details, $wasInactive, $subscriptionStatus, $planName
        ) {
            $attendance = Attendance::create([
                'member_id' => $member->id,
                'member_name_snapshot' => trim($member->first_name . ' ' . $member->last_name),
                'date' => $date,
                'time_in' => $at->toTimeString(),
                'source' => $details['source'] ?? self::SOURCE_FACE,
                'camera_source' => $details['camera_source'] ?? null,
                'match_distance' => $details['match_distance'] ?? null,
                'subscription_status' => $subscriptionStatus,
                'plan_snapshot' => $planName,
                'reactivated' => $wasInactive,
                'recorded_by_admin_id' => $details['recorded_by_admin_id'] ?? null,
                'reason' => $details['reason'] ?? null,
            ]);

            // A returning member is active again.
            if ($wasInactive) {
                $member->forceFill([
                    'status' => 'Active',
                    'status_updated_at' => Carbon::now(),
                ])->save();
            }

            return $attendance;
        });
    } catch (UniqueConstraintViolationException) {
        // Another request recorded this member a moment ago: the
        // database's one-per-day rule kept a single record.
        return [
            'status' => self::ALREADY_LOGGED,
            'reactivated' => false,
            'attendance' => Attendance::where('member_id', $member->id)->where('date', $date)->first(),
        ];
    }

    return ['status' => self::LOGGED, 'reactivated' => $wasInactive, 'attendance' => $attendance];
}

public function isWithinOperatingHours(Carbon $at): bool
{
    $open = $at->copy()->setTimeFromTimeString(config('gym.open_time', '09:00'));
    $close = $at->copy()->setTimeFromTimeString(config('gym.close_time', '21:30'));

    return $at->between($open, $close);
}
```

```php
class SubscriptionPricing
{
    public const DISCOUNT_STEP = 20;
    public const PRICE_FLOOR = 300;

    /** The payments that are a month bought: a sale or a renewal, paid and not voided. */
    public const PURCHASE_TYPES = ['Subscription Payment', 'Subscription Renewal', 'New Subscription'];

    public function loyaltyCount(?int $memberId, ?Membership $beforePeriodOf = null): int
    {
        if (! $memberId) {
            return 0;
        }

        return Transaction::where('member_id', $memberId)
            ->where('status', 'Complete')
            ->where('amount', '>', 0)
            ->whereIn('type', self::PURCHASE_TYPES)
            ->when($beforePeriodOf, fn ($query) => $query->where('created_at', '<', $beforePeriodOf->period_opened_at ?? $beforePeriodOf->created_at))
            ->count();
    }

    /** ['price' => what the member pays, 'discount' => the loyalty discount] for a package. */
    public function priceFor(Plan $plan, int $loyaltyCount): array
    {
        $listPrice = (float) $plan->price;
        if ($listPrice <= self::PRICE_FLOOR) {
            return ['price' => $listPrice, 'discount' => 0.0];
        }

        $price = max(self::PRICE_FLOOR, $listPrice - $loyaltyCount * self::DISCOUNT_STEP);

        return ['price' => (float) $price, 'discount' => (float) ($listPrice - $price)];
    }
}
```

```php
// The subscription, the member's plan and the payment are saved together,
// or not at all. Locking the member stops two sales at the same moment.
$membership = DB::transaction(function () use ($request, $validatedData, $plan, &$price) {
    Member::whereKey($validatedData['member_id'])->lockForUpdate()->first();

    $this->ensureNoPausedSubscription($validatedData['member_id']);
    $existing = Membership::where('member_id', $validatedData['member_id'])->lockForUpdate()->first();
    if ($existing && $existing->isOngoing()) {
        throw ValidationException::withMessages([
            'member_id' => ['This member already has an active subscription. Upgrade the existing subscription instead.'],
        ]);
    }

    // ... create or reopen the membership record ...

    $member = Member::find($request->member_id);
    if ($member) {
        $member->update([
            'plan' => $validatedData['plan_type'],
            'status' => 'Active'
        ]);
    }

    $latest = Transaction::latest('id')->first();
    $nextId = $latest ? $latest->id + 1 : 1;
    // The price is decided here (with the loyalty discount), not by the page.
    $price = $this->pricing()->priceFor($plan, $this->pricing()->loyaltyCount((int) $validatedData['member_id']))['price'];

    Transaction::create([
        'transaction_id' => 'TXN-' . str_pad($nextId, 3, '0', STR_PAD_LEFT),
        'transaction_date' => today()->toDateString(),
        'period_start' => Carbon::parse($membership->start_date)->toDateString(),
        'period_end' => Carbon::parse($membership->end_date)->toDateString(),
        // ...
    ]);
    // ...
});
```

```php
public function logWorkout(Request $request)
{
    $request->validate([
        'member_id' => 'required|exists:members,id',
        'exercise' => 'required|string',
        'counted_reps' => 'nullable|integer|min:0|max:9999',
        'completed' => 'nullable|boolean',
    ]);
    $completed = $request->boolean('completed', true);
    $countedReps = $request->filled('counted_reps') ? (int) $request->input('counted_reps') : null;

    $isEligibleForAi = Member::whereKey($request->member_id)
        ->where('status', 'Active')
        ->whereHas('memberships', function ($query) {
            $query->activeWithCoach();
        })
        ->exists();

    if (!$isEligibleForAi) {
        return response()->json([
            'status' => 'ineligible',
            'message' => 'AI workout verification requires an active With Coach membership.',
        ], 403);
    }

    $exerciseName = strtoupper($request->exercise);
    $today = Carbon::today()->toDateString();

    // Check if there is a PENDING task assigned for this exercise today
    $assignedTasks = WorkoutLog::where('member_id', $request->member_id)
        ->where('date', $today)
        ->where('exercise', 'like', self::ASSIGNED_PREFIX . '%')
        ->where('gesture_class', $exerciseName)
        ->get();

    if (!$completed) {
        // Progress only: the camera is still counting repetitions. The
        // count never goes down, so a restarted engine cannot undo reps.
        $task = $assignedTasks->first();
        if (!$task || $countedReps === null) {
            return response()->json(['status' => 'ignored']);
        }
        $task->update(['counted_reps' => max((int) $task->counted_reps, $countedReps)]);

        return response()->json(['status' => 'progress', 'counted_reps' => $task->counted_reps]);
    }

    if ($assignedTasks->count() === 1) {
        $assignedTask = $assignedTasks->first();
        // Task Verified! Strip the "ASSIGNED: " tag to mark it completed
        $assignedTask->update([
            'exercise' => substr($assignedTask->exercise, strlen(self::ASSIGNED_PREFIX)),
            'counted_reps' => $countedReps ?? $assignedTask->counted_reps,
            'verified_by' => WorkoutLog::VERIFIED_BY_AI,
            'verified_at' => Carbon::now(),
        ]);
        return response()->json(['status' => 'logged', 'message' => 'Task verified!']);
    }
    // ...
}
```

```python
def face_distances(matrix, encoding):
    """Distance from one encoding to every row of matrix: 1 - cosine similarity.

    0 = identical, about 1 = unrelated faces. Encodings from
    face_enrollment are unit length, so this is one matrix product.
    """
    matrix = np.asarray(matrix, dtype=np.float32)
    if matrix.size == 0:
        return np.empty(0, dtype=np.float32)
    return 1.0 - matrix @ np.asarray(encoding, dtype=np.float32).reshape(-1)

def best_member_match(distances, member_ids, threshold, margin):
    """Pick a member from distances to every enrolled encoding.

    Members can have several enrolled views, so distances are first reduced
    to the closest view per member. The ambiguity margin is then measured
    against the closest *different* member, never against another view of
    the same person.

    Returns (member_id or None, best_distance, second_member_distance).
    """
    best_per_member = {}
    for member_id, distance in zip(member_ids, distances):
        distance = float(distance)
        if member_id not in best_per_member or distance < best_per_member[member_id]:
            best_per_member[member_id] = distance

    if not best_per_member:
        return None, float('inf'), float('inf')

    ranked = sorted(best_per_member.items(), key=lambda item: item[1])
    best_id, best_distance = ranked[0]
    second_distance = ranked[1][1] if len(ranked) > 1 else float('inf')

    if best_distance >= threshold:
        return None, best_distance, second_distance
    if second_distance - best_distance < margin:
        return None, best_distance, second_distance
    return best_id, best_distance, second_distance
```

```python
class IdentityVote:
    """Stabilise one face track's identity across several recognition samples.

    A member is confirmed only after `required` agreeing samples within the
    last `window` samples. Once confirmed, a single stray result cannot flip
    the identity.
    """

    def __init__(self, window=6, required=3, release_after=4):
        self.history = deque(maxlen=window)
        self.required = required
        self.release_after = release_after
        self.confirmed = None
        self.non_confirming = 0

    def add(self, member_id, weight=1.0):
        """Record one sample. Returns True if a member was newly confirmed."""
        self.history.append((member_id, weight))
        counts = Counter()
        for sample_id, sample_weight in self.history:
            if sample_id is not None:
                counts[sample_id] += sample_weight
        counts = Counter({k: v + 1e-9 for k, v in counts.items()})

        if self.confirmed is not None:
            if member_id == self.confirmed:
                self.non_confirming = 0
                return False
            self.non_confirming += 1
            challenger = member_id
            if (
                challenger is not None
                and counts[challenger] >= self.required
                and counts[challenger] > counts[self.confirmed]
            ):
                self.confirmed = challenger
                self.non_confirming = 0
                return True
            if self.non_confirming >= self.release_after:
                self.confirmed = None
                self.non_confirming = 0
                self.history.clear()
            return False

        if counts:
            leader, votes = counts.most_common(1)[0]
            if votes >= self.required:
                self.confirmed = leader
                self.non_confirming = 0
                return True
        return False
```

```python
# Face Mesh landmark indices: (outer corner, upper 1, upper 2, inner corner, lower 2, lower 1)
LEFT_EYE = (33, 160, 158, 133, 153, 144)
RIGHT_EYE = (362, 385, 387, 263, 373, 380)

def eye_aspect_ratio(points, eye):
    """EAR for one eye. points: (N, 2) array of pixel coordinates."""
    outer, upper1, upper2, inner, lower2, lower1 = (points[i] for i in eye)
    width = np.linalg.norm(outer - inner)
    if width < 1e-6:
        return None
    height = (np.linalg.norm(upper1 - lower1) + np.linalg.norm(upper2 - lower2)) / 2
    return float(height / width)

class BlinkDetector:
    """Detects one blink in a stream of EAR values for a single face."""

    def add(self, ear, now=None):
        """Feed one EAR sample. Returns True once a blink has been seen."""
        if self.blinked or ear is None:
            return self.blinked
        now = time.monotonic() if now is None else now

        if self._state == 'closed' and now - self._closed_at > self.max_blink_seconds:
            # Eyes stayed "closed" too long: not a blink.
            self._state = 'unknown'

        if ear >= self.ear_open:
            if self._state == 'closed':
                self.blinked = True
            else:
                self._state = 'open'
        elif ear <= self.ear_closed and self._state == 'open':
            self._state = 'closed'
            self._closed_at = now

        return self.blinked
```

```python
def torso_length(points):
    """Mid-shoulder to mid-hip distance, or None if those joints are hidden."""
    torso = points[[L_SHOULDER, R_SHOULDER, L_HIP, R_HIP]]
    if (torso[:, 3] < MIN_VISIBILITY).any():
        return None
    shoulders = (points[L_SHOULDER, :2] + points[R_SHOULDER, :2]) / 2
    hips = (points[L_HIP, :2] + points[R_HIP, :2]) / 2
    length = float(np.linalg.norm(shoulders - hips))
    return length if length > 1e-4 else None

def scaled_model_input(points, train_torso):
    """Model input row (1, 132) with the body rescaled to the training size.

    Same layout as training: nose-relative x, y, z plus raw visibility.
    Returns None when the torso cannot be measured.
    """
    length = torso_length(points)
    if length is None:
        return None
    scale = float(np.clip(train_torso / length, 0.2, 20.0))
    relative = points[:, :3] - points[NOSE, :3]
    row = np.column_stack([relative * scale, points[:, 3]])
    return row.astype(np.float32).reshape(1, -1)

def movement_features(rows):
    """How the main joints moved over `rows`, (n, 132) model rows, oldest first.

    For each joint and axis (x, y, z): the range it covered, how much it
    moved back and forth (standard deviation), and where it went (last minus
    first). A single row gives zeros.
    """
    window = np.asarray(rows, dtype=np.float32).reshape(len(rows), 33, 4)[:, MOVEMENT_JOINTS, :3]
    return np.concatenate([
        (window.max(axis=0) - window.min(axis=0)).ravel(),
        window.std(axis=0).ravel(),
        (window[-1] - window[0]).ravel(),
    ]).astype(np.float32)

def model_input_from_rows(rows):
    """(1, MODEL_INPUTS): the newest row plus the movement over all `rows`."""
    rows = np.asarray(rows, dtype=np.float32).reshape(len(rows), FRAME_INPUTS)
    return np.concatenate([rows[-1], movement_features(rows)]).reshape(1, -1)
```

```python
def joint_angle(first, middle, last):
    """Angle in degrees at `middle` between the lines to `first` and `last`."""
    a = np.asarray(first, dtype=np.float64) - np.asarray(middle, dtype=np.float64)
    b = np.asarray(last, dtype=np.float64) - np.asarray(middle, dtype=np.float64)
    norm = np.linalg.norm(a) * np.linalg.norm(b)
    if norm < 1e-9:
        return None
    cosine = float(np.clip(np.dot(a, b) / norm, -1.0, 1.0))
    return math.degrees(math.acos(cosine))

# Exercise: the joint whose angle is measured, and the starting
# "flexed" and "extended" angle limits in degrees.
EXERCISE_ANGLES = {
    'INCLINE DUMBBELL PRESS': _rule(_ELBOW, 100.0, 145.0),
    'GOBLET SQUAT': _rule(_KNEE, 110.0, 155.0),
    'DUMBBELL ROMANIAN DEADLIFT': _rule(_HIP, 115.0, 155.0),
    # ... 11 exercises in total
}

# Two repetitions closer together than this are a landmark glitch, not a rep.
MIN_REP_SECONDS = 0.4
# Smoothing of the measured angle (0 = none, 1 = ignore new readings).
ANGLE_SMOOTHING = 0.4

class RepCounter:
    """Counts full repetitions of one exercise from successive landmark frames.

    phase is 'up' (joint extended, between reps) or 'down' (joint flexed,
    in the middle of a rep). A rep is counted when the joint straightens
    again after having been flexed.
    """

    def update(self, points, now=0.0, aspect=1.0):
        """Feed one frame of landmarks; returns the count so far."""
        angle = measured_angle(points, self.joints, aspect)
        if angle is None:
            return self.count  # joint hidden this frame: keep the state
        self.frame += 1
        if self.angle is None:
            self.angle = angle
        else:
            self.angle = ANGLE_SMOOTHING * self.angle + (1.0 - ANGLE_SMOOTHING) * angle

        for track in self.tracks:
            if track['phase'] == 'up' and self.angle <= track['flexed']:
                track['phase'], track['down_frame'] = 'down', self.frame
            elif track['phase'] == 'down' and self.angle >= track['extended']:
                track['phase'] = 'up'
                # Another view's limits may already have counted this bend.
                if self.last_rep_frame is not None and track['down_frame'] <= self.last_rep_frame:
                    continue
                if self.last_rep_at is None or now - self.last_rep_at >= MIN_REP_SECONDS:
                    self.count += 1
                    self.last_rep_at = now
                    self.last_rep_frame = self.frame
        return self.count
```

```python
def classify(window, candidates):
    # Rescale the body to the training data's size so near and far members
    # look the same to the model, add how it moved in the last 1.5 s, then
    # add one prediction to the stability buffer. Only `candidates` can be
    # the answer; the pending exercises the body cannot be doing are ruled out.
    pose_array = model_input(window, TRAIN_TORSO, ml_inputs)
    if pose_array is None:
        return
    probabilities = ml_model.predict_proba(pose_array)[0]
    prediction, confidence = select_assigned_prediction(
        probabilities, ml_classes, candidates, ruled_out=expected - candidates,
    )
    state['buffer'].append((prediction, confidence))
    state['exercise'] = collections.Counter(
        label for label, _ in state['buffer']
    ).most_common(1)[0][0]
    # ...
```

```python
def possible_exercises(expected, history, aspect=1.0):
    """Pending exercises the body could be doing right now: the joints are
    visible, the body position fits and the right joint is moving."""
    if not history:
        return set()
    points = history[-1][1]
    return {
        exercise for exercise in expected
        if joints_visible_for(exercise, points)
        and posture_fits(exercise, points, aspect)
        and movement_fits(exercise, history, aspect)
    }
```

```python
def new_model():
    return RandomForestClassifier(
        n_estimators=200, min_samples_leaf=2, class_weight='balanced', random_state=42, n_jobs=-1,
    )

def predict_unseen(data, inputs=None):
    """The model's answer for every frame, from a model that never saw that person."""
    inputs = model_inputs(data) if inputs is None else inputs
    guess = pd.Series(index=data.index, dtype=object)
    for person in sorted(data['person'].unique()):
        test = (data['person'] == person).to_numpy()
        train = ~test
        if data.loc[train, 'class_label'].nunique() < 2:
            continue
        model = new_model().fit(inputs[train], data.loc[train, 'class_label'])
        # A label nobody else recorded cannot be tested on this person.
        testable = test & data['class_label'].isin(model.classes_).to_numpy()
        if testable.any():
            guess[testable] = model.predict(inputs[testable])
    return guess

def main():
    # ...
    data = load()
    problems = report_counts(data)
    # ...
    inputs = model_inputs(data)
    evaluate(data, inputs)

    model = new_model().fit(inputs, data['class_label'])
    if os.path.exists(MODEL_PATH):
        shutil.copy2(MODEL_PATH, BACKUP_PATH)
    with open(MODEL_PATH, 'wb') as model_file:
        pickle.dump(model, model_file)

    limits = measure_rep_limits(data)
    with open(REP_LIMITS_PATH, 'w', encoding='utf-8') as limits_file:
        json.dump(limits, limits_file, indent=2)
    print("Restart the Gesture Engine to use it.")
```

```python
class AttendanceSender:

    def submit(self, member_id, name, camera_source=None, match_distance=None):
        """Send a check-in now; queue it if Laravel cannot be reached."""
        entry = {
            'member_id': member_id,
            'name': name,
            'checked_in_at': self._now().strftime(TIME_FORMAT),
            'camera_source': camera_source,
            'match_distance': None if match_distance is None else round(float(match_distance), 4),
        }
        outcome, detail = self._send(entry)
        if outcome == QUEUED:
            with self._lock:
                self._write(self._read() + [entry])
            print(f"[ATTENDANCE] Could not reach Laravel ({detail}). Saved {name}'s check-in; will retry.")
        elif outcome == REJECTED:
            print(f"[ATTENDANCE ERROR] Laravel refused {name}'s check-in: {detail}")
        return outcome, detail

    def _send(self, entry):
        payload = {key: value for key, value in entry.items() if key != 'name' and value is not None}
        try:
            response = self._post(self.url, json=payload, headers=self.headers, timeout=self.timeout)
        except requests.RequestException as error:
            return QUEUED, type(error).__name__

        code = response.status_code
        if 200 <= code < 300:
            try:
                return SENT, str(response.json().get('status', 'ok'))
            except ValueError:
                return SENT, 'ok'
        if code >= 500 or code in (408, 429):
            return QUEUED, f"HTTP {code}"

        try:
            message = response.json().get('message', '')
        except ValueError:
            message = ''
        return REJECTED, f"HTTP {code} {message}".strip()
```
