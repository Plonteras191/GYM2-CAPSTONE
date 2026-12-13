import React, { useState } from 'react';
import {
  FiX, FiMapPin, FiPhone, FiCalendar,
  FiChevronDown, FiChevronUp, FiLock, FiPlus, FiTrash2, FiInfo, FiCamera, FiCheck, FiCopy, FiPrinter, FiLoader, FiSearch
} from 'react-icons/fi';
import api from '../../../api';
import { openPrintWindow, workoutLogHtml, workoutPlanHtml } from '../workoutPrint';
import MemberAttendanceCalendar from './MemberAttendanceCalendar';
import Pagination from '../../../components/ui/Pagination';
import StyledSelect from '../../../components/ui/StyledSelect';
import ManualCheckInModal from '../../../components/ui/ManualCheckInModal';
import ExerciseThumb from './ExerciseThumb';
import useUnsavedChangesGuard from '../../../components/ui/useUnsavedChangesGuard.jsx';
import { getBmiInfo } from '../../../utils/bmi';
import { isAfterClosing } from '../../../utils/gymHours';
import DatePicker from '../../../components/ui/DatePicker';

// The workout print bar's From and To dates. From a tablet up they keep one
// width, so choosing a new date does not move the row.
const printDateClass = 'h-9 w-full min-w-0 rounded-lg border border-line bg-field px-2 text-sm text-ink transition-colors hover:bg-hover sm:w-36 sm:px-2.5';

const getTaskStatus = (log) => {
  if (!log.exercise.startsWith('ASSIGNED: ')) return 'VERIFIED';
  const logDay = log.date ? new Date(`${log.date}T00:00:00`) : new Date(new Date(log.created_at).toDateString());
  const today = new Date(new Date().toDateString());
  if (logDay < today) return 'MISSED';
  if (logDay > today) return 'SCHEDULED';
  if (logDay.getTime() === today.getTime()) {
    // Today's task is missed once the gym has closed.
    return isAfterClosing() ? 'MISSED' : 'PENDING';
  }
  return 'PENDING';
};

const getInitials = (first, last) => `${(first || '').charAt(0)}${(last || '').charAt(0)}`.toUpperCase();

const calculateAge = (dob) => {
  if (!dob) return 'N/A';
  return Math.abs(new Date(Date.now() - new Date(dob).getTime()).getUTCFullYear() - 1970);
};

const daysOfWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const defaultRoutine = { Monday: [], Tuesday: [], Wednesday: [], Thursday: [], Friday: [], Saturday: [], Sunday: [] };
const createEmptyRoutine = () => Object.fromEntries(daysOfWeek.map(day => [day, []]));
const formatExerciseName = (name) => name.toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());
/** The Gesture Engine class labeled on the exercise, or null when the coach confirms it by hand. */
const getGestureClass = (exercise) => exercise?.gesture_class || null;
const VIEW_NAMES = { FRONT: 'front', LEFT: 'left side', RIGHT: 'right side' };

/** The member's current subscription when it is a With Coach one (running or paused), else null. */
const coachMembership = (member) => {
  const membership = member?.activeMembership || member?.active_membership;
  if (!membership) return null;
  const isCoach = membership.plan?.category === 'with_coach'
    || (!membership.plan && String(membership.plan_type || '').toLowerCase().includes('with coach'));
  return isCoach ? membership : null;
};

/** True while the member has a running With Coach package: the only members the camera tracks for workouts. */
const hasCoachPackage = (member) => {
  const membership = coachMembership(member);
  return Boolean(membership) && membership.status !== 'Paused';
};

/** The date a weekday's tasks are scheduled for: today, or the next upcoming one (same rule the save uses). */
/** YYYY-MM-DD in the local calendar, `daysAgo` days before today. */
const localDayKey = (daysAgo = 0) => {
  const day = new Date();
  day.setDate(day.getDate() - daysAgo);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
};

const getPlanDate = (dayIndex) => {
  const today = new Date();
  const todayIndex = (today.getDay() + 6) % 7;
  const daysUntil = (dayIndex - todayIndex + 7) % 7;
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + daysUntil);
};

// The week as the member will live it: today first, then the next six days,
// so the dates always go up (Thu Dec 10, Fri Dec 11, ... Wed Dec 16).
const todayPlanIndex = () => (new Date().getDay() + 6) % 7;
const planDaysFromToday = () => daysOfWeek.map((_, offset) => daysOfWeek[(todayPlanIndex() + offset) % 7]);
const todayPlanDay = () => daysOfWeek[todayPlanIndex()];

export default function MemberProfileModal({ isOpen, member, onClose, onShowAlert, initialTab = 'workouts' }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  // Phone and tablet: the profile sits above the tabs, so a tab's content starts
  // below the screen. Choosing a tab scrolls the tabs up to the top, so what was
  // picked is in view at once (no thinking the button did nothing).
  const tabsRef = React.useRef(null);
  const showTabContent = React.useCallback(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 1024) return;
    requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, []);
  const chooseTab = (key) => { setActiveTab(key); showTabContent(); };
  const [attendance, setAttendance] = useState([]);
  const [isManualCheckInOpen, setIsManualCheckInOpen] = useState(false);
  const [workouts, setWorkouts] = useState([]);
  const [coachNotes, setCoachNotes] = useState('');
  // idle | loading | saving | saved | error — shown under the Coach Notes box.
  const [notesStatus, setNotesStatus] = useState('idle');
  const notesTimerRef = React.useRef(null);
  const notesLoadedRef = React.useRef(false);
  const pendingNotesRef = React.useRef(null); // { memberId, value } waiting to be sent
  const [workoutPage, setWorkoutPage] = useState(1);
  const [expandedDate, setExpandedDate] = useState(null);
  const [weeklyRoutine, setWeeklyRoutine] = useState(defaultRoutine);
  const [planLogs, setPlanLogs] = useState(null);
  const [activeDay, setActiveDay] = useState(todayPlanDay);
  const [exercisesLib, setExercisesLib] = useState([]);
  // Exercise class -> camera sides its repetitions cannot be counted from (written when the model is trained).
  const [notCountedViews, setNotCountedViews] = useState({});
  const [exSearch, setExSearch] = useState('');
  const [selectedBodyPart, setSelectedBodyPart] = useState('all');
  const [cameraOnly, setCameraOnly] = useState(false);
  const [isCopyOpen, setIsCopyOpen] = useState(false);
  const [exercisePage, setExercisePage] = useState(1);
  const [mobileCoachView, setMobileCoachView] = useState('routine');
  // The exercise just added on a phone, to say so under the day picker.
  const [lastAdded, setLastAdded] = useState(null);
  const [isSavingPlan, setIsSavingPlan] = useState(false);
  // The dates of the printed workout log: the last 7 days unless the coach picks others.
  const [printFrom, setPrintFrom] = useState(() => localDayKey(6));
  const [printTo, setPrintTo] = useState(() => localDayKey(0));
  const [isProfileDataLoading, setIsProfileDataLoading] = useState(false);
  const [profileDataError, setProfileDataError] = useState('');
  const [profileDataRetry, setProfileDataRetry] = useState(0);
  

  React.useEffect(() => {
    if (!isOpen || !member) return;
    let isCurrent = true;
    setActiveTab(initialTab || 'workouts');
    if (initialTab && initialTab !== 'workouts') showTabContent();
    setWorkoutPage(1);
    setExpandedDate(null);
    setCoachNotes('');
    setNotesStatus('loading');
    notesLoadedRef.current = false;
    setWeeklyRoutine(defaultRoutine);
    setPlanLogs(null);
    setActiveDay(todayPlanDay());
    setIsProfileDataLoading(true);
    setProfileDataError('');

    (async () => {
      try {
        const [attRes, workRes, planRes] = await Promise.all([
          api.get(`/members/${member.id}/attendance`),
          api.get(`/members/${member.id}/workouts`),
          api.get(`/members/${member.id}/workout-plan`)
        ]);
        if (!isCurrent) return;
        setAttendance(attRes.data);
        setWorkouts(workRes.data);
        setPlanLogs(planRes.data);
      } catch (err) {
        console.error('Failed to load profile logs', err);
        if (isCurrent) setProfileDataError('Member activity could not be loaded. Check your connection and retry.');
      } finally {
        if (isCurrent) setIsProfileDataLoading(false);
      }
    })();

    // Coach Notes live in the database. Notes typed before this change were kept
    // only in this browser; they are moved to the server once, then removed here.
    (async () => {
      const legacyKey = `notes_${member.id}`;
      try {
        const res = await api.get(`/members/${member.id}/notes`);
        if (!isCurrent) return;
        let notes = res.data?.coach_notes || '';
        const legacy = localStorage.getItem(legacyKey);
        if (!notes && legacy && legacy.trim()) {
          const saved = await api.put(`/members/${member.id}/notes`, { coach_notes: legacy });
          notes = saved.data?.coach_notes || legacy;
        }
        if (legacy !== null) localStorage.removeItem(legacyKey);
        if (!isCurrent) return;
        setCoachNotes(notes);
        setNotesStatus('idle');
        notesLoadedRef.current = true;
      } catch (err) {
        console.error('Failed to load coach notes', err);
        if (isCurrent) setNotesStatus('error');
      }
    })();

    fetch('/dataset/data/exercises.json')
      .then(r => r.json())
      .then(d => setExercisesLib(d.data || d))
      .catch(() => {});
    fetch('/dataset/data/camera_views.json')
      .then(r => r.json())
      .then(d => { if (isCurrent) setNotCountedViews(d.not_counted || {}); })
      .catch(() => {});
    return () => { isCurrent = false; };
  }, [isOpen, member, profileDataRetry, initialTab, showTabContent]);

  // The routine as last loaded from, or saved to, the server. Anything different is unsaved.
  const savedRoutineRef = React.useRef('');
  const isPlanDirty = isOpen && planLogs !== null && JSON.stringify(weeklyRoutine) !== savedRoutineRef.current;
  const unsavedChangesGuard = useUnsavedChangesGuard(isPlanDirty);

  React.useEffect(() => {
    if (planLogs === null) return;
    const routine = createEmptyRoutine();
    planLogs.forEach(log => {
      const date = String(log.date || '').slice(0, 10);
      const day = new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' });
      if (!routine[day]) return;
      const exerciseName = log.exercise.replace(/^ASSIGNED:\s*/i, '');
      const catalogExercise = exercisesLib.find(ex => ex.name.toUpperCase() === exerciseName.toUpperCase());
      routine[day].push({
        // A planned exercise that left the library keeps the class it was assigned with.
        ...(catalogExercise || { id: `planned-${log.id}`, name: exerciseName, gesture_class: log.gesture_class }),
        sets: log.sets || 3,
        reps: log.reps || 10
      });
    });
    setWeeklyRoutine(routine);
    savedRoutineRef.current = JSON.stringify(routine);
  }, [planLogs, exercisesLib]);

  // The task being verified, and why the last try failed (shown on that task).
  const [verifyingId, setVerifyingId] = useState(null);
  const [verifyError, setVerifyError] = useState(null);
  const handleManualVerify = async (logId) => {
    if (verifyingId) return;
    setVerifyingId(logId);
    setVerifyError(null);
    try {
      await api.put(`/workouts/${logId}/manual-verify`);
      const res = await api.get(`/members/${member.id}/workouts`);
      setWorkouts(res.data);
    } catch (error) {
      const reason = Object.values(error.response?.data?.errors || {}).flat()[0]
        || error.response?.data?.message
        || 'Could not verify this task. Check your connection and try again.';
      setVerifyError({ logId, message: reason });
      // A task the camera verified meanwhile: show its real state.
      api.get(`/members/${member.id}/workouts`).then(res => setWorkouts(res.data)).catch(() => {});
    } finally {
      setVerifyingId(null);
    }
  };

  // Notes save on their own a moment after the coach stops typing.
  const saveCoachNotes = React.useCallback(async (memberId, value) => {
    pendingNotesRef.current = null;
    setNotesStatus('saving');
    try {
      await api.put(`/members/${memberId}/notes`, { coach_notes: value });
      setNotesStatus('saved');
    } catch (err) {
      console.error('Failed to save coach notes', err);
      setNotesStatus('error');
    }
  }, []);
  const handleCoachNotesChange = (value) => {
    setCoachNotes(value);
    if (!notesLoadedRef.current) return;
    setNotesStatus('saving');
    window.clearTimeout(notesTimerRef.current);
    const memberId = member.id;
    pendingNotesRef.current = { memberId, value };
    notesTimerRef.current = window.setTimeout(() => saveCoachNotes(memberId, value), 700);
  };
  const flushCoachNotes = () => {
    if (!notesTimerRef.current || !notesLoadedRef.current) return;
    window.clearTimeout(notesTimerRef.current);
    notesTimerRef.current = null;
    saveCoachNotes(member.id, coachNotes);
  };
  // Closing the profile (or switching member) while a save is waiting sends it right away.
  React.useEffect(() => () => {
    window.clearTimeout(notesTimerRef.current);
    const pending = pendingNotesRef.current;
    pendingNotesRef.current = null;
    if (pending) {
      api.put(`/members/${pending.memberId}/notes`, { coach_notes: pending.value })
        .catch(err => console.error('Failed to save coach notes', err));
    }
  }, [isOpen, member?.id]);

  const handleAssignWeeklyPlan = async () => {
    if (isSavingPlan) return;

    setIsSavingPlan(true);
    try {
      const today = new Date();
      const todayIndex = (today.getDay() + 6) % 7;
      const tasks = daysOfWeek.flatMap((day, index) => {
        const daysUntil = (index - todayIndex + 7) % 7;
        const scheduledDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + daysUntil);
        const date = [scheduledDate.getFullYear(), String(scheduledDate.getMonth() + 1).padStart(2, '0'), String(scheduledDate.getDate()).padStart(2, '0')].join('-');
        return weeklyRoutine[day].map(ex => ({
          exercise: ex.name.toUpperCase(),
          sets: Number(ex.sets),
          reps: Number(ex.reps),
          date,
          gesture_class: getGestureClass(ex)
        }));
      });

      const saved = await api.post(`/members/${member.id}/workout-plan`, { tasks });
      savedRoutineRef.current = JSON.stringify(weeklyRoutine);
      const scheduled = saved.data?.scheduled_count ?? tasks.length;
      if (saved.data?.has_coach_subscription === false) {
        onShowAlert('Plan saved', 'It starts when the member has a running With Coach subscription.', 'success');
      } else {
        const skipped = tasks.length - scheduled;
        const lines = [`${scheduled} exercise${scheduled === 1 ? '' : 's'} set. It repeats every week.`];
        if (skipped > 0) lines.push(`${skipped} skipped (done today or after the subscription ends).`);
        if (tasks.some(task => !task.gesture_class)) lines.push("If the camera doesn't check an exercise, press Verify when it's done.");
        onShowAlert('Plan saved', lines.join('\n'), 'success');
      }

      try {
        const res = await api.get(`/members/${member.id}/workouts`);
        setWorkouts(res.data);
      } catch (err) {
        console.error('Plan was saved, but workout logs could not be refreshed', err);
        onShowAlert('Plan saved', "The logs didn't refresh. Reopen the profile to see them.", 'error');
      }
    } catch (err) {
      onShowAlert("Couldn't save the plan", err.response?.data?.message || 'Try again.', 'error');
    } finally {
      setIsSavingPlan(false);
    }
  };

  const handleAddExercise = (ex) => {
    if (!weeklyRoutine[activeDay].some(e => e.id === ex.id)) {
      setWeeklyRoutine({ 
        ...weeklyRoutine, 
        [activeDay]: [...weeklyRoutine[activeDay], { ...ex, sets: 3, reps: 10 }] 
      });
      setLastAdded({ name: ex.name, day: activeDay });
    }
  };

  const updateExerciseDetail = (index, field, value) => {
    const updatedRoutine = { ...weeklyRoutine };
    updatedRoutine[activeDay][index][field] = value;
    setWeeklyRoutine(updatedRoutine);
  };

  const groupedWorkouts = Object.values(workouts.reduce((acc, log) => {
    const dateValue = log.date ? new Date(`${log.date}T12:00:00`) : new Date(log.created_at);
    const dateStr = dateValue.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    if (!acc[dateStr]) acc[dateStr] = { date: dateStr, exercises: [] };
    acc[dateStr].exercises.push(log);
    return acc;
  }, {})).sort((a, b) => new Date(b.date) - new Date(a.date));

  const workoutsPerPage = 9;
  const totalWorkoutPages = Math.ceil(groupedWorkouts.length / workoutsPerPage);
  const currentGroupedWorkouts = groupedWorkouts.slice((workoutPage - 1) * workoutsPerPage, workoutPage * workoutsPerPage);
  const bodyPartOptions = [...new Set(exercisesLib.map(ex => ex.body_part).filter(Boolean))].sort();
  const matchingExercises = exercisesLib.filter(ex =>
    (selectedBodyPart === 'all' || ex.body_part === selectedBodyPart) &&
    (!cameraOnly || getGestureClass(ex)) &&
    [ex.name, ex.target, ex.body_part, ex.equipment]
      .some(value => value?.toLowerCase().includes(exSearch.trim().toLowerCase()))
  );
  const plannedExerciseCount = daysOfWeek.reduce((total, day) => total + weeklyRoutine[day].length, 0);
  // Copies the open day's exercises (with their sets and reps) onto another day, skipping ones already there.
  const copyDayTo = (targetDay) => {
    const existingIds = new Set(weeklyRoutine[targetDay].map(ex => ex.id));
    const additions = weeklyRoutine[activeDay].filter(ex => !existingIds.has(ex.id)).map(ex => ({ ...ex }));
    setWeeklyRoutine({ ...weeklyRoutine, [targetDay]: [...weeklyRoutine[targetDay], ...additions] });
    setIsCopyOpen(false);
  };
  const exercisesPerPage = 50;
  const totalExercisePages = Math.ceil(matchingExercises.length / exercisesPerPage);
  const currentExercises = matchingExercises.slice((exercisePage - 1) * exercisesPerPage, exercisePage * exercisesPerPage);

  const localDateKey = (date = new Date()) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const visitsThisMonth = attendance.filter(log => String(log.date).startsWith(localDateKey().slice(0, 7))).length;
  // The newest check-in day, e.g. "Today", "Yesterday" or "Dec 8".
  const lastVisitDate = attendance.reduce((latest, log) => (String(log.date) > latest ? String(log.date).slice(0, 10) : latest), '');
  const lastVisitLabel = !lastVisitDate ? 'None yet'
    : lastVisitDate === localDateKey() ? 'Today'
      : lastVisitDate === localDayKey(1) ? 'Yesterday'
        : new Date(`${lastVisitDate}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: lastVisitDate.slice(0, 4) === localDateKey().slice(0, 4) ? undefined : 'numeric' });

  const uncountedNote = (exercise) => {
    const views = notCountedViews[getGestureClass(exercise)];
    if (!views?.length) return null;
    return views.length >= Object.keys(VIEW_NAMES).length
      ? 'Reps not counted by the camera'
      : `Reps not counted from the ${views.map(view => VIEW_NAMES[view] || view).join(' or ')}`;
  };

  if (!isOpen || !member) return null;

  // Printed copies for the member: only With Coach members get plans and checked workouts.
  const canPrintWorkouts = hasCoachPackage(member);
  // Training plans are part of With Coach. A paused With Coach member keeps theirs.
  const planMembership = coachMembership(member);
  const canPlanWorkouts = Boolean(planMembership);
  const planIsPaused = planMembership?.status === 'Paused';
  const memberFullName = `${member.firstName || member.first_name || ''} ${member.lastName || member.last_name || ''}`.trim();
  const printBlocked = () => onShowAlert('Print window blocked', 'The browser blocked the print window. Allow pop-ups for this page, then try again.', 'error');
  const printDatesValid = Boolean(printFrom && printTo && printFrom <= printTo);
  const handlePrintWorkoutLog = () => {
    if (!printDatesValid) return;
    const html = workoutLogHtml({ memberName: memberFullName, packageName: member.plan, logs: workouts, from: printFrom, to: printTo, statusOf: getTaskStatus });
    if (!openPrintWindow(html)) printBlocked();
  };
  const handlePrintWorkoutPlan = () => {
    const html = workoutPlanHtml({ memberName: memberFullName, packageName: member.plan, routine: weeklyRoutine, cameraChecks: ex => Boolean(getGestureClass(ex)) });
    if (!openPrintWindow(html)) printBlocked();
  };

  const profileBmi = getBmiInfo(member.height, member.weight);

  // "Not saved yet" + Save plan + Print, shown in one place per screen size.
  const planSaveBar = (
    <>
      <p aria-live="polite" className={`mb-2 flex items-center gap-1.5 px-1 text-sm font-medium ${isPlanDirty ? 'text-warn' : 'text-muted'}`}>
        {isPlanDirty
          ? <>Not saved yet. Press “Save plan” to keep your changes.</>
          : <><FiCheck size={14} aria-hidden="true" /> All changes saved</>}
      </p>
      <div className="mx-1 flex gap-2">
      {canPrintWorkouts && (
        <button
          type="button"
          onClick={handlePrintWorkoutPlan}
          disabled={isPlanDirty || plannedExerciseCount === 0}
          title={isPlanDirty ? 'Save the plan first, so the printed copy matches it.' : plannedExerciseCount === 0 ? 'Nothing planned yet.' : undefined}
          className="flex min-h-[38px] min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-line bg-panel px-3.5 py-2 text-[15px] font-medium text-ink shadow-sm transition-all hover:bg-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <FiPrinter size={16} aria-hidden="true" /> <span className="sm:hidden">Print</span><span className="hidden sm:inline">Print workout plan</span>
        </button>
      )}
      <button onClick={handleAssignWeeklyPlan} disabled={isSavingPlan || !isPlanDirty} className="flex min-h-[38px] min-w-0 flex-1 items-center justify-center rounded-lg border-0 bg-brand-gold hover:bg-brand-gold-500 px-3.5 py-2 font-sans text-[15px] font-medium normal-case text-brand-dark shadow-sm transition-all active:scale-95 disabled:cursor-not-allowed disabled:opacity-60">
        {isSavingPlan ? 'Saving plan…' : 'Save plan'}
      </button>
      </div>
    </>
  );
  const requestClose = () => unsavedChangesGuard.requestClose(onClose);

  return (
    <>
    <div className="animate-fade-in fixed inset-0 z-[70] flex items-center justify-center bg-brand-dark/70 p-0 backdrop-blur-sm sm:p-4 lg:p-8">
      <div role="dialog" aria-modal="true" aria-labelledby="member-profile-name" className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 relative flex h-dvh w-full max-w-7xl flex-col overflow-hidden rounded-none border-0 border-line bg-panel shadow-2xl sm:h-[90vh] sm:rounded-3xl sm:border">

        {/* Phone and tablet: a top bar with the close button, so it never sits on the content. */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel py-2 pl-4 pr-2 lg:hidden">
          <p className="text-[15px] font-semibold text-ink">Member profile</p>
          <button onClick={requestClose} aria-label="Close member profile" className="press flex h-10 w-10 items-center justify-center rounded-lg text-muted hover:bg-negative-soft hover:text-negative">
            <FiX size={20} />
          </button>
        </div>

        <div className="absolute top-4 right-4 z-20 hidden lg:block">
          <button onClick={requestClose} aria-label="Close member profile" className="press flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-panel/90 text-muted backdrop-blur-md hover:border-negative/40 hover:bg-negative-soft hover:text-negative">
            <FiX size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">

          {/* LEFT SIDEBAR */}
          <div className="w-full lg:w-[32%] bg-field border-r border-line p-4 sm:p-6 lg:p-8 flex flex-col items-center flex-shrink-0 lg:overflow-y-auto">
            <div className="flex w-full items-center justify-between gap-4 lg:flex-col lg:justify-center lg:gap-0">
              <div className="flex items-center gap-3 lg:flex-col">
                <div className="relative group mt-0 lg:mt-2 shrink-0">
                  {member.profilePicUrl ? (
                    <img src={member.profilePicUrl} alt="Avatar" className="w-16 h-16 lg:w-36 lg:h-36 rounded-full object-cover border-2 lg:border-4 border-white dark:border-line shadow-md lg:shadow-lg" />
                  ) : (
                    <div className="w-16 h-16 lg:w-36 lg:h-36 rounded-full bg-line dark:bg-hover flex items-center justify-center text-ink-2 font-medium text-lg lg:text-4xl border-2 lg:border-4 border-white dark:border-line shadow-md lg:shadow-lg">
                      {getInitials(member.firstName, member.lastName)}
                    </div>
                  )}
                </div>
                <div className="min-w-0 text-left lg:text-center">
                  <h2 id="member-profile-name" className="text-lg font-medium tracking-[-0.02em] text-ink lg:text-2xl">{member.firstName} {member.lastName}</h2>
                  <p className="mt-0.5 border-b border-line pb-3 text-xs font-medium text-warn dark:border-line dark:text-warn lg:mt-1 lg:text-xs">{member.plan}</p>
                </div>
              </div>
            </div>

            {/* Member information, visible on mobile and desktop */}
            <div className="block w-full mt-4 lg:mt-6 animate-in fade-in">
              <div className="w-full space-y-3 mb-6">
                <div className="flex items-center gap-3 text-sm text-ink-2 bg-panel p-3 rounded-xl border border-line shadow-sm">
                  <FiMapPin className="text-ink flex-shrink-0" size={16} />
                  <span className="truncate">{member.address || 'No address provided'}</span>
                </div>
                <div className="flex items-center gap-3 text-sm text-ink-2 bg-panel p-3 rounded-xl border border-line shadow-sm">
                  <FiPhone className="text-ink flex-shrink-0" size={16} />
                  <span>{member.phone}</span>
                </div>
                <div className="flex items-center gap-3 text-sm text-ink-2 bg-panel p-3 rounded-xl border border-line shadow-sm">
                  <FiCalendar className="text-ink flex-shrink-0" size={16} />
                  <span>
                    <span className="mr-2 text-xs font-semibold text-muted">Birthday</span>
                    {member.dob
                      ? new Date(`${member.dob.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
                      : 'Not provided'}
                  </span>
                </div>
              </div>

              {/* Body Metrics */}
              <div className="w-full bg-panel rounded-xl border border-line p-4 shadow-sm mb-6">
                <h4 className="text-xs font-medium text-muted mb-3 border-b border-line pb-2">Body Metrics</h4>
                <div className="grid grid-cols-2 gap-4 text-center">
                  <div>
                    <p className="text-xs text-muted font-medium">Age</p>
                    <p className="text-lg font-medium text-ink">{calculateAge(member.dob)}</p>
                  </div>
                  <div className="flex flex-col items-center justify-center">
                    <p className="text-xs text-muted font-medium">BMI</p>
                    <p className="text-[17px] font-medium leading-none my-1.5 text-ink tracking-tighter">{profileBmi.value}</p>
                    <span className={`inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-medium ${profileBmi.color}`}>{profileBmi.label}</span>
                  </div>
                  <div>
                    <p className="text-xs text-muted font-medium">Height</p>
                    <p className="text-sm font-medium text-ink">{member.height || '-'} cm</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted font-medium">Weight</p>
                    <p className="text-sm font-medium text-ink">{member.weight || '-'} kg</p>
                  </div>
                  <div className="col-span-2 border-t border-line pt-3">
                    <p className="text-xs text-muted font-medium">Body type</p>
                    <p className="text-sm font-medium text-ink">{member.bodyType || member.body_type || 'Not set'}</p>
                  </div>
                </div>
              </div>

              {/* Coach Notes */}
              <div className="w-full bg-panel rounded-xl border border-line p-4 shadow-sm mb-2">
                <h4 className="text-xs font-medium text-muted mb-3 border-b border-line pb-2">Coach Notes</h4>
                <textarea
                  className="w-full bg-field border border-line rounded-lg p-3 text-sm focus:outline-none focus:border-focus focus:ring-2 focus:ring-focus/25 text-ink transition-colors min-h-[90px] disabled:opacity-60"
                  placeholder={notesStatus === 'loading' ? 'Loading notes…' : 'Add notes about this member…'}
                  value={coachNotes}
                  maxLength={5000}
                  disabled={notesStatus === 'loading'}
                  onChange={(e) => handleCoachNotesChange(e.target.value)}
                  onBlur={flushCoachNotes}
                />
                <p aria-live="polite" className={`mt-1.5 min-h-4 text-xs ${notesStatus === 'error' ? 'text-negative' : 'text-muted'}`}>
                  {notesStatus === 'saving' ? 'Saving…'
                    : notesStatus === 'saved' ? 'Saved'
                      : notesStatus === 'error' ? 'Notes could not be saved or loaded. Check the connection and try again.'
                        : ''}
                </p>
              </div>
            </div>
          </div>

          {/* RIGHT CONTENT */}
          <div className="w-full lg:w-[68%] flex flex-col h-full bg-panel">
            {/* Tabs */}
            {/* Phone: three equal tabs with short names, so all of them fit on any screen. */}
            <div ref={tabsRef} className="grid shrink-0 scroll-mt-0 grid-cols-3 border-b border-line px-2 pt-3 sm:flex sm:items-center sm:gap-6 sm:px-8 sm:pt-6">
              {[['workouts', 'Workout Logs', 'Workouts'], ['attendance', 'Attendance Calendar', 'Attendance'], ['plan', 'Training plan', 'Plan']].map(([key, label, short]) => (
                <button key={key} onClick={() => chooseTab(key)} className={`press relative min-w-0 whitespace-nowrap pb-3 text-center text-sm font-semibold transition-colors sm:shrink-0 sm:pb-4 sm:text-[15px] ${activeTab === key ? 'text-ink' : 'text-muted hover:text-ink'}`}>
                  <span className="sm:hidden">{short}</span>
                  <span className="hidden sm:inline">{label}</span>
                  {activeTab === key && <div className="animate-in fade-in absolute bottom-0 left-0 h-1 w-full rounded-t-full bg-brand-gold" />}
                </button>
              ))}
            </div>

            {profileDataError && !isProfileDataLoading && (
              <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-xl border border-negative/40 bg-negative-soft px-4 py-3 text-sm text-negative">
                <p role="alert">{profileDataError}</p>
                <button type="button" onClick={() => setProfileDataRetry(retry => retry + 1)} className="shrink-0 font-medium underline">
                  Retry
                </button>
              </div>
            )}

            {/* Tab Content (a spinner in the middle while the member's activity loads) */}
            {isProfileDataLoading ? (
              <div role="status" className="flex flex-1 flex-col items-center justify-center gap-3 text-ink-2">
                <FiLoader size={30} className="animate-spin text-brand-gold" aria-hidden="true" />
                <p className="text-sm font-medium">Loading member activity…</p>
              </div>
            ) : (
            <div className="flex-1 p-1 flex flex-col min-h-0 overflow-hidden">

              {/* ATTENDANCE CALENDAR */}
              {activeTab === 'attendance' && (
                <div className="animate-in fade-in slide-in-from-bottom-2 h-full flex flex-col min-h-0">
                  <div className="border border-line rounded-xl p-4 bg-panel shadow-sm relative flex-1 overflow-hidden flex flex-col min-h-0">
                    {/* Two quick facts on the left, the button on the right, always one line
                        (the button says just "Check in" on a phone). */}
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <dl className="flex min-w-0 items-center gap-4 text-[13px] sm:gap-5">
                        <div>
                          <dt className="text-muted">This month</dt>
                          <dd className="font-semibold text-ink">{visitsThisMonth} {visitsThisMonth === 1 ? 'visit' : 'visits'}</dd>
                        </div>
                        <div>
                          <dt className="text-muted">Last visit</dt>
                          <dd className="font-semibold text-ink">{lastVisitLabel}</dd>
                        </div>
                      </dl>
                      <button
                        type="button"
                        onClick={() => setIsManualCheckInOpen(true)}
                        title="Check in this member by hand"
                        className="press inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-panel px-3 text-sm font-medium normal-case text-ink-2 hover:border-line-strong hover:text-ink"
                      >
                        <FiPlus size={14} aria-hidden="true" />
                        <span className="sm:hidden">Check in</span>
                        <span className="hidden sm:inline">Manual check-in</span>
                      </button>
                    </div>
                    <ManualCheckInModal
                      isOpen={isManualCheckInOpen}
                      member={{
                        id: member.id,
                        name: `${member.firstName || member.first_name || ''} ${member.lastName || member.last_name || ''}`.trim(),
                      }}
                      onClose={() => setIsManualCheckInOpen(false)}
                      onDone={(title, message, type) => {
                        onShowAlert?.(title, message, type);
                        api.get(`/members/${member.id}/attendance`).then(res => setAttendance(res.data)).catch(() => {});
                      }}
                    />
                    <MemberAttendanceCalendar attendance={attendance} memberFirstName={member.firstName} />
                  </div>
                </div>
              )}

              {/* WORKOUT LOGS */}
              {activeTab === 'workouts' && (
                <div className="animate-in fade-in slide-in-from-bottom-2 h-full flex min-h-0 flex-col">
                  {/* One card: the print bar on top, the history below. */}
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-sm dark:border-line dark:bg-panel">
                  {canPrintWorkouts && (
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-ink">Workout history</p>
                        {!printDatesValid && <p role="alert" className="text-xs font-medium text-negative">Pick a From date on or before the To date.</p>}
                      </div>
                      {/* From, To and Print stay on one row; on a phone the dates shrink to fit. */}
                      <div className="grid w-full grid-cols-[1fr_1fr_auto] items-end gap-2 sm:flex sm:w-auto sm:items-center">
                        <label className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-1.5">
                          <span className="text-xs font-medium text-muted">From</span>
                          {/* Printing needs both dates, so there is no Clear. */}
                          <DatePicker label="Print from" clearable={false} value={printFrom} max={printTo || undefined} onChange={setPrintFrom} className={printDateClass} containerClassName="min-w-0" />
                        </label>
                        <label className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-1.5">
                          <span className="text-xs font-medium text-muted">To</span>
                          <DatePicker label="Print to" clearable={false} value={printTo} min={printFrom || undefined} onChange={setPrintTo} className={printDateClass} containerClassName="min-w-0" />
                        </label>
                        <button type="button" onClick={handlePrintWorkoutLog} disabled={!printDatesValid} aria-label="Print workout history" className="press flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-brand-gold px-3 text-sm font-medium text-brand-dark shadow-sm transition-colors hover:bg-brand-gold-500 disabled:cursor-not-allowed disabled:opacity-60 sm:px-3.5">
                          <FiPrinter size={15} aria-hidden="true" /> <span className="hidden sm:inline">Print</span>
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 z-10 bg-field border-b border-line">
                        <tr>
                          <th className="px-3 py-3 text-left text-xs font-medium text-muted sm:w-1/4 sm:px-6 sm:text-center">Date</th>
                          <th className="hidden px-6 py-3 text-center text-xs font-medium text-muted sm:table-cell">Exercises Logged</th>
                          <th className="px-3 py-3 text-right text-xs font-medium text-muted sm:w-1/4 sm:px-6 sm:text-center">Verification</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {currentGroupedWorkouts.length === 0 ? (
                          <tr><td colSpan="3" className="px-6 py-8 text-center text-muted font-medium">No workout history logged yet.</td></tr>
                        ) : currentGroupedWorkouts.map((group, idx) => {
                          const isExpanded = expandedDate === group.date;
                          const totalTasks = group.exercises.length;
                          const verifiedTasks = group.exercises.filter(log => getTaskStatus(log) === 'VERIFIED').length;
                          const isToday = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) === group.date;
                          const hasFaceIdToday = isToday ? attendance.some(att => att.date === localDateKey()) : true;

                          let groupBadge;
                          if (verifiedTasks === totalTasks) {
                            groupBadge = <span className="inline-flex items-center justify-center px-2 py-1 rounded-md text-xs font-medium bg-positive-soft text-positive border border-positive/40 dark:bg-positive-soft dark:text-positive">VERIFIED</span>;
                          } else if (verifiedTasks > 0) {
                            groupBadge = <span className="inline-flex items-center justify-center px-2 py-1 rounded-md text-xs font-medium bg-brand-navy-50 text-brand-navy border border-brand-navy/30 dark:bg-brand-navy-200/10 dark:text-brand-navy-200">INCOMPLETE</span>;
                          } else {
                            const hasPending = group.exercises.some(log => getTaskStatus(log) === 'PENDING');
                            const hasScheduled = group.exercises.some(log => getTaskStatus(log) === 'SCHEDULED');
                            groupBadge = hasPending
                              ? <span className="inline-flex items-center justify-center px-2 py-1 rounded-md text-xs font-medium bg-warn-soft text-warn border border-warn/40 dark:bg-warn-soft dark:text-warn">PENDING</span>
                              : hasScheduled
                                ? <span className="inline-flex items-center justify-center px-2 py-1 rounded-md text-xs font-medium bg-brand-navy-50 text-brand-navy border border-brand-navy/30 dark:bg-brand-navy-200/10 dark:text-brand-navy-200">SCHEDULED</span>
                                : <span className="inline-flex items-center justify-center px-2 py-1 rounded-md text-xs font-medium bg-negative-soft text-negative border border-negative/40 dark:bg-negative-soft dark:text-negative">MISSED</span>;
                          }

                          return (
                            <React.Fragment key={idx}>
                              <tr onClick={() => setExpandedDate(prev => prev === group.date ? null : group.date)} className="hover:bg-hover transition-colors cursor-pointer group">
                                <td className="px-3 py-3 text-left sm:px-6 sm:py-4 sm:text-center">
                                  <div className="whitespace-nowrap font-medium text-ink dark:text-muted text-sm">{group.date}</div>
                                  <div className="mt-0.5 text-xs text-muted sm:hidden">{group.exercises.length} {group.exercises.length === 1 ? 'exercise' : 'exercises'}</div>
                                </td>
                                <td className="hidden px-6 py-4 text-center sm:table-cell"><span className="text-sm font-medium text-muted group-hover:text-neutral-900 dark:group-hover:text-neutral-100 transition-colors">{group.exercises.length} {group.exercises.length === 1 ? 'exercise' : 'exercises'}</span></td>
                                <td className="whitespace-nowrap px-3 py-3 sm:px-6 sm:py-4">
                                  <div className="flex items-center justify-end gap-2 sm:justify-center sm:gap-3">
                                    {groupBadge}
                                    {isExpanded ? <FiChevronUp className="text-muted" size={18} /> : <FiChevronDown className="text-muted group-hover:text-neutral-900 transition-colors" size={18} />}
                                  </div>
                                </td>
                              </tr>
                              {isExpanded && (
                                <tr className="bg-field dark:bg-field shadow-inner">
                                  <td colSpan="3" className="px-3 py-4 sm:px-6 border-t border-line dark:border-line animate-in fade-in slide-in-from-top-2">
                                    <div className="flex flex-wrap gap-2 justify-center">
                                      {group.exercises.map(log => {
                                        const taskStatus = getTaskStatus(log);
                                        const exName = log.exercise.replace('ASSIGNED: ', '');
                                        const exercise = exercisesLib.find(item => item.name.toUpperCase() === exName.toUpperCase());
                                        const timeFormatted = taskStatus === 'SCHEDULED'
                                          ? new Date(`${log.date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                                          : new Date(log.created_at).toLocaleTimeString('en-US', { timeStyle: 'short' });
                                        const badgeClass = taskStatus === 'VERIFIED'
                                          ? 'bg-panel border-positive/40 text-positive dark:bg-panel dark:border-positive/40 dark:text-positive'
                                          : taskStatus === 'PENDING'
                                            ? 'bg-warn-soft border-warn/40 text-warn dark:bg-warn-soft dark:border-warn/40 dark:text-warn'
                                            : taskStatus === 'SCHEDULED'
                                              ? 'bg-brand-navy-50 border-brand-navy/30 text-brand-navy dark:bg-brand-navy-200/10 dark:border-brand-navy-200/30 dark:text-brand-navy-200'
                                              : 'bg-negative-soft border-negative/40 text-negative dark:bg-negative-soft dark:border-negative/40 dark:text-negative';
                                        return (
                                          <div key={log.id} className={`flex items-center gap-3 w-full sm:w-[calc(50%-0.5rem)] xl:w-[calc(33.333%-0.55rem)] min-w-0 rounded-xl border p-3 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md ${badgeClass}`}>
                                            <ExerciseThumb exercise={exercise} cameraChecks={Boolean(exercise && getGestureClass(exercise))} alt="" className="h-12 w-12" iconSize={19} />
                                            <div className="min-w-0 flex-1">
                                              <p className="font-medium text-xs truncate">{formatExerciseName(exName)}</p>
                                              <p className="text-[10px] opacity-70 mt-0.5">{timeFormatted}</p>
                                              {log.sets && log.reps && <p className="text-[10px] font-medium mt-1">{log.sets} sets x {log.reps} reps</p>}
                                              {log.counted_reps != null && <p className="text-[10px] mt-0.5 opacity-80">{log.counted_reps} reps counted by camera</p>}
                                              {verifyError?.logId === log.id && <p role="alert" className="mt-1 text-[11px] font-semibold normal-case text-negative">{verifyError.message}</p>}
                                            </div>
                                            <div className="flex flex-col items-end gap-1 flex-shrink-0">
                                              {taskStatus === 'PENDING' && (hasFaceIdToday
                                                ? <button onClick={() => handleManualVerify(log.id)} disabled={Boolean(verifyingId)} className="bg-brand-gold hover:bg-brand-gold-500 text-brand-dark text-white px-2 py-1 rounded-md text-[10px] font-medium transition-colors active:scale-95 shadow-sm disabled:opacity-60">{verifyingId === log.id ? 'VERIFYING…' : 'VERIFY'}</button>
                                                : <span className="opacity-50" title="Locked: No Face ID Today"><FiLock size={12} /></span>)}
                                              {taskStatus !== 'PENDING' && <span className="text-xs font-medium">{taskStatus}</span>}
                                              {taskStatus === 'VERIFIED' && log.verified_by && <span className="text-[10px] opacity-70">{log.verified_by === 'coach' ? 'by coach' : 'by camera'}</span>}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  </div>
                  <Pagination
                    currentPage={workoutPage}
                    totalPages={totalWorkoutPages}
                    onPageChange={setWorkoutPage}
                    totalItems={groupedWorkouts.length}
                    itemsPerPage={workoutsPerPage}
                    itemsLabel="dates"
                  />
                </div>
              )}

              {/* COACH PLAN: only for With Coach members */}
              {activeTab === 'plan' && !canPlanWorkouts && (
                <div className="animate-in fade-in flex min-h-80 flex-1 flex-col items-center justify-center px-6 py-12 text-center">
                  <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-hover text-muted">
                    <FiLock size={22} aria-hidden="true" />
                  </div>
                  <p className="text-base font-semibold text-ink">Training plans are for With Coach members.</p>
                  <p className="mt-1 max-w-sm text-sm text-muted">
                    {member.firstName || 'This member'} is not on With Coach. Sell or upgrade to With Coach in Packages to make a plan.
                  </p>
                </div>
              )}
              {activeTab === 'plan' && canPlanWorkouts && (
                <div className="animate-in fade-in slide-in-from-bottom-2 relative flex h-full min-h-0 flex-col">
                  {/* Phone: switch between the exercise list and the day's plan. */}
                  <div className="mb-2 grid w-full shrink-0 grid-cols-2 gap-1 rounded-xl border border-line bg-field p-1 sm:hidden">
                    {[['library', 'Browse exercises'], ['routine', `${activeDay.slice(0, 3)} plan (${weeklyRoutine[activeDay].length})`]].map(([view, label]) => (
                      <button
                        key={view}
                        type="button"
                        onClick={() => setMobileCoachView(view)}
                        aria-pressed={mobileCoachView === view}
                        className={`press flex min-h-8 items-center justify-center rounded-lg px-2 text-sm font-semibold normal-case ${mobileCoachView === view ? 'bg-panel text-ink shadow-[0_1px_2px_rgb(13_13_13/0.08),0_0_0_1px_var(--ui-line)]' : 'text-muted hover:text-ink'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {planIsPaused && (
                    <div role="note" className="mb-2 flex items-start gap-3 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-ink">
                      <FiInfo size={18} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
                      <p>
                        <span className="font-semibold">{member.firstName}'s With Coach package is paused.</span>{' '}
                        You can still change the plan. Its tasks start again when the package is resumed.
                      </p>
                    </div>
                  )}

                  <div className="relative flex min-h-0 flex-1 flex-col">
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-sm sm:flex-row lg:absolute lg:inset-0">

                    {/* Exercise Library */}
                    <div className={`w-full sm:w-1/2 min-h-0 min-w-0 flex flex-col overflow-y-auto border-b sm:overflow-hidden sm:border-b-0 sm:border-r border-line bg-field dark:bg-field ${mobileCoachView === 'library' ? 'flex flex-1' : 'hidden sm:flex'}`}>
                      <div className="shrink-0 space-y-2 border-b border-line bg-panel p-3">
                        {/* 1. Which day the exercises go to (on a phone you can change it here). */}
                        <p className="hidden text-sm text-ink-2 sm:block">
                          Adding to <span className="font-semibold text-ink">{activeDay}, {getPlanDate(daysOfWeek.indexOf(activeDay)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                        </p>
                        <div className="sm:hidden">
                          <label className="flex items-center gap-2">
                            <span className="shrink-0 text-[13px] font-medium text-muted">Adding to</span>
                            <StyledSelect
                              value={activeDay}
                              onChange={event => { setActiveDay(event.target.value); setIsCopyOpen(false); }}
                              aria-label="Day to add exercises to"
                              className="h-10 w-full min-w-0 rounded-lg border border-line bg-panel px-3 text-sm font-semibold text-ink"
                            >
                              {planDaysFromToday().map(day => {
                                const dayIndex = daysOfWeek.indexOf(day);
                                const count = weeklyRoutine[day].length;
                                const when = dayIndex === todayPlanIndex()
                                  ? `Today (${day.slice(0, 3)})`
                                  : `${day.slice(0, 3)}, ${getPlanDate(dayIndex).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
                                return (
                                  <option key={day} value={day}>
                                    {when} — {count === 0 ? 'no exercises' : `${count} exercise${count === 1 ? '' : 's'}`}
                                  </option>
                                );
                              })}
                            </StyledSelect>
                          </label>
                          <p aria-live="polite" className="mt-1 truncate px-0.5 text-xs text-muted">
                            {lastAdded?.day === activeDay
                              ? <span className="text-positive"><FiCheck size={12} className="mr-1 inline" aria-hidden="true" />Added {formatExerciseName(lastAdded.name)}</span>
                              : weeklyRoutine[activeDay].length === 0 ? 'Nothing on this day yet. Tap Add below.' : null}
                          </p>
                        </div>

                        {/* 2. Find an exercise. */}
                        <div className="relative">
                          <FiSearch size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                          <input
                            type="text"
                            placeholder="Search name, muscle or equipment"
                            aria-label="Search exercises"
                            value={exSearch}
                            onChange={e => { setExSearch(e.target.value); setExercisePage(1); }}
                            className="h-10 w-full rounded-lg border border-line bg-field pl-9 pr-9 text-sm text-ink outline-none placeholder:text-muted focus:border-focus focus:ring-2 focus:ring-focus/25"
                          />
                          {exSearch && (
                            <button onClick={() => { setExSearch(''); setExercisePage(1); }} aria-label="Clear search" className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:text-ink">
                              <FiX size={14} />
                            </button>
                          )}
                        </div>

                        {/* 3. Narrow it down: body part, and camera-checked only. */}
                        <div className="flex items-center gap-2">
                          <StyledSelect
                            value={selectedBodyPart}
                            onChange={e => { setSelectedBodyPart(e.target.value); setExercisePage(1); }}
                            aria-label="Filter exercises by body part"
                            className="h-10 w-full min-w-0 rounded-lg border border-line bg-panel px-3 text-sm font-medium text-ink outline-none focus:border-focus focus:ring-2 focus:ring-focus/25"
                          >
                            <option value="all">All body parts</option>
                            {bodyPartOptions.map(bodyPart => <option key={bodyPart} value={bodyPart}>{formatExerciseName(bodyPart)}</option>)}
                          </StyledSelect>
                          <button
                            type="button"
                            aria-pressed={cameraOnly}
                            title="Show only exercises the camera can check"
                            onClick={() => { setCameraOnly(on => !on); setExercisePage(1); }}
                            className={`press inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-sm font-medium normal-case transition-colors ${cameraOnly ? 'border-positive/50 bg-positive-soft text-positive' : 'border-line bg-panel text-ink-2 hover:border-line-strong hover:text-ink'}`}
                          >
                            {cameraOnly ? <FiCheck size={14} aria-hidden="true" /> : <FiCamera size={14} aria-hidden="true" />} Camera only
                          </button>
                        </div>
                      </div>
                      <div className="space-y-2 p-3 sm:flex-1 sm:overflow-y-auto">
                        {currentExercises.length === 0 ? (
                          <p className="py-8 text-center text-xs font-medium text-muted">No matching exercises</p>
                        ) : currentExercises.map(ex => {
                          return (
                            <div key={ex.id} className="flex items-center bg-panel p-2 rounded-lg border border-line shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md group">
                              <ExerciseThumb exercise={ex} cameraChecks={Boolean(getGestureClass(ex))} className="h-16 w-16" />
                              <div className="flex-1 min-w-0 px-3">
                                <span className="font-medium text-sm text-ink truncate block">{formatExerciseName(ex.name)}</span>
                                <span className="text-xs text-muted capitalize truncate block mt-0.5">{ex.target || ex.body_part} · {ex.equipment}</span>
                                {getGestureClass(ex) && (
                                  <span className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-positive">
                                    <FiCamera size={12} aria-hidden="true" /> Camera checks this
                                  </span>
                                )}
                                {uncountedNote(ex) && <span className="mt-0.5 block text-xs font-medium text-warn">{uncountedNote(ex)}</span>}
                              </div>
                              {weeklyRoutine[activeDay].some(item => item.id === ex.id) ? (
                                <span className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-positive/40 bg-positive-soft px-3 text-sm font-medium text-positive">
                                  <FiCheck size={15} aria-hidden="true" /> Added
                                </span>
                              ) : (
                                <button onClick={() => handleAddExercise(ex)} aria-label={`Add ${ex.name} to ${activeDay}`} className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg bg-brand-gold px-3 text-sm font-medium text-brand-dark shadow-sm transition-all hover:bg-brand-gold-500 active:scale-95">
                                  <FiPlus size={15} aria-hidden="true" /> Add
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <Pagination
                        currentPage={exercisePage}
                        totalPages={totalExercisePages}
                        onPageChange={setExercisePage}
                        totalItems={matchingExercises.length}
                        itemsPerPage={exercisesPerPage}
                        itemsLabel="exercises"
                        stacked
                      />
                    </div>

                    {/* Selected Routine */}
                    <div className={`w-full sm:w-1/2 min-h-[14rem] min-w-0 flex flex-col bg-panel sm:min-h-0 ${mobileCoachView === 'routine' ? 'flex flex-1' : 'hidden sm:flex'}`}>
                      <div className="grid w-full flex-shrink-0 grid-cols-7 gap-1 border-b border-line bg-field p-1.5 dark:border-line dark:bg-field">
                        {planDaysFromToday().map(day => {
                          const dayIndex = daysOfWeek.indexOf(day);
                          const date = getPlanDate(dayIndex);
                          const isToday = dayIndex === todayPlanIndex();
                          const count = weeklyRoutine[day].length;
                          const dateLabel = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                          return (
                            <button
                              key={day}
                              aria-pressed={activeDay === day}
                              aria-label={`${day}, ${dateLabel}${isToday ? ' (today)' : ''}, ${count} exercise${count === 1 ? '' : 's'}`}
                              title={`${day}, ${dateLabel}`}
                              onClick={() => { setActiveDay(day); setIsCopyOpen(false); }}
                              className={`flex w-full min-w-0 flex-col items-center justify-center rounded-lg px-1 py-1.5 transition-colors ${activeDay === day ? 'bg-panel text-ink shadow-sm ring-1 ring-brand-gold' : 'text-muted hover:bg-hover hover:text-ink'}`}
                            >
                              <span className="text-sm font-semibold leading-tight">{day.slice(0, 3)}</span>
                              <span className={`text-[11px] leading-tight ${isToday ? 'font-medium text-brand-gold-700 dark:text-brand-gold' : 'opacity-80'}`}>{isToday ? 'Today' : dateLabel}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="p-3 flex-1 overflow-y-auto space-y-2 bg-field dark:bg-black/10">
                        {/* The day and the copy button share one line (shorter date on a phone). */}
                        <div className="flex items-center justify-between gap-2 px-1">
                          <h4 className="min-w-0 truncate text-sm font-semibold text-ink">
                            <span className="sm:hidden">{activeDay.slice(0, 3)}, {getPlanDate(daysOfWeek.indexOf(activeDay)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                            <span className="hidden sm:inline">{activeDay}, {getPlanDate(daysOfWeek.indexOf(activeDay)).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}</span>
                          </h4>
                          {weeklyRoutine[activeDay].length > 0 && (
                            <button
                              type="button"
                              onClick={() => setIsCopyOpen(open => !open)}
                              aria-expanded={isCopyOpen}
                              className="ml-auto inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-panel px-2.5 text-xs font-medium normal-case text-ink-2 transition-colors hover:border-line-strong hover:text-ink sm:min-h-9 sm:px-3 sm:text-sm"
                            >
                              <FiCopy size={13} aria-hidden="true" /> Copy to other days
                            </button>
                          )}
                        </div>
                        {isCopyOpen && weeklyRoutine[activeDay].length > 0 && (
                          <div role="group" aria-label={`Copy ${activeDay}'s exercises to`} className="rounded-xl border border-line bg-panel p-3">
                            <p className="mb-2 text-sm text-ink-2">Copy all {weeklyRoutine[activeDay].length} exercise{weeklyRoutine[activeDay].length === 1 ? '' : 's'} from {activeDay} to:</p>
                            <div className="flex flex-wrap gap-2">
                              {daysOfWeek.filter(day => day !== activeDay).map(day => (
                                <button
                                  key={day}
                                  type="button"
                                  onClick={() => copyDayTo(day)}
                                  className="min-h-9 rounded-lg border border-line bg-field px-3 text-sm font-medium text-ink transition-colors hover:border-brand-gold hover:bg-warn-soft"
                                >
                                  {day}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        {weeklyRoutine[activeDay].length === 0
                          ? <p className="mt-4 text-center text-sm font-medium text-muted">Nothing planned for {activeDay} yet. Press “Add” next to an exercise on the left.</p>
                          : weeklyRoutine[activeDay].map((ex, i) => (
                            <div key={i} className="flex flex-col bg-panel p-2.5 sm:p-3 rounded-xl border border-line shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md animate-in fade-in zoom-in-95 duration-200">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-3 min-w-0">
                                  <ExerciseThumb exercise={ex} cameraChecks={Boolean(getGestureClass(ex))} className="h-11 w-11 sm:h-12 sm:w-12" iconSize={18} />
                                  <div className="min-w-0">
                                    <span className="block text-sm font-medium leading-snug text-ink">{formatExerciseName(ex.name)}</span>
                                    <span className={`mt-0.5 flex items-center gap-1 text-xs font-medium ${getGestureClass(ex) ? 'text-positive' : 'text-warn'}`}>
                                      {getGestureClass(ex)
                                        ? <><FiCamera size={12} aria-hidden="true" /> Camera checks this</>
                                        : 'Coach confirms it by hand'}
                                    </span>
                                    {uncountedNote(ex) && <span className="mt-0.5 block text-xs font-medium text-warn">{uncountedNote(ex)}</span>}
                                  </div>
                                </div>
                                <button onClick={() => { const arr = [...weeklyRoutine[activeDay]]; arr.splice(i, 1); setWeeklyRoutine({ ...weeklyRoutine, [activeDay]: arr }); }} aria-label={`Remove ${ex.name}`} title="Remove" className="inline-flex h-8 min-w-8 shrink-0 sm:h-9 sm:min-w-9 items-center justify-center gap-1 rounded-lg bg-negative-soft px-2 text-xs font-medium text-negative transition-colors hover:bg-brand-red hover:text-white">
                                  <FiTrash2 size={15} aria-hidden="true" /> <span className="hidden xl:inline">Remove</span>
                                </button>
                              </div>

                              {/* --- REPS & SETS INPUTS --- */}
                              {/* Phone: small boxes on one line under the name. Wider: each box half the card. */}
                              <div className="mt-2 flex items-center gap-4 pl-14 sm:mt-3 sm:grid sm:grid-cols-2 sm:gap-3 sm:border-t sm:border-line sm:pl-0 sm:pt-3">
                                <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted sm:flex-col sm:items-stretch sm:gap-1">
                                  Sets
                                  <input
                                    type="number"
                                    min="1"
                                    value={ex.sets || ''}
                                    onChange={(e) => updateExerciseDetail(i, 'sets', e.target.value)}
                                    className="h-9 w-14 rounded-lg border border-line bg-field px-1 text-center text-base font-medium sm:h-10 sm:w-full sm:px-2 text-ink shadow-sm focus:border-focus focus:outline-none focus:ring-1 focus:ring-focus/25"
                                  />
                                </label>
                                <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted sm:flex-col sm:items-stretch sm:gap-1">
                                  <span className="whitespace-nowrap"><span className="sm:hidden">Reps</span><span className="hidden sm:inline">Reps per set</span></span>
                                  <input
                                    type="number" 
                                    min="1" 
                                    value={ex.reps || ''} 
                                    onChange={(e) => updateExerciseDetail(i, 'reps', e.target.value)}
                                    className="h-9 w-14 rounded-lg border border-line bg-field px-1 text-center text-base font-medium sm:h-10 sm:w-full sm:px-2 text-ink shadow-sm focus:border-focus focus:outline-none focus:ring-1 focus:ring-focus/25"
                                  />
                                </label>
                              </div>
                            </div>
                          ))
                        }
                      </div>

                      <div className="hidden shrink-0 border-t border-line bg-field p-3 sm:block">
                        {planSaveBar}
                      </div>
                    </div>
                  </div>
                  </div>
                  {/* Phone: Save plan always shows, in both views. */}
                  <div className="mt-2 flex shrink-0 items-center gap-2 rounded-xl border border-line bg-field p-2 sm:hidden">
                    <p aria-live="polite" className={`min-w-0 flex-1 truncate pl-1 text-[13px] font-medium ${isPlanDirty ? 'text-warn' : 'text-muted'}`}>
                      {isPlanDirty ? 'Not saved yet' : <><FiCheck size={13} className="mr-1 inline" aria-hidden="true" />All saved</>}
                    </p>
                    {canPrintWorkouts && (
                      <button
                        type="button"
                        onClick={handlePrintWorkoutPlan}
                        disabled={isPlanDirty || plannedExerciseCount === 0}
                        aria-label="Print workout plan"
                        title={isPlanDirty ? 'Save the plan first, so the printed copy matches it.' : plannedExerciseCount === 0 ? 'Nothing planned yet.' : 'Print workout plan'}
                        className="press flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-panel text-ink-2 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <FiPrinter size={16} aria-hidden="true" />
                      </button>
                    )}
                    <button onClick={handleAssignWeeklyPlan} disabled={isSavingPlan || !isPlanDirty} className="press h-10 shrink-0 rounded-lg bg-brand-gold px-4 text-sm font-semibold normal-case text-brand-dark shadow-sm hover:bg-brand-gold-500 disabled:cursor-not-allowed disabled:opacity-60">
                      {isSavingPlan ? 'Saving…' : 'Save plan'}
                    </button>
                  </div>
                </div>
              )}
            </div>
            )}
          </div>
        </div>
      </div>
    </div>
    {unsavedChangesGuard.dialog}
    </>
  );
}