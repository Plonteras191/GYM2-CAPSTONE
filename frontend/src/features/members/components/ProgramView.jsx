import { useEffect, useState } from 'react';
import { FiArrowLeft, FiCheck, FiInfo, FiLock } from 'react-icons/fi';
import api from '../../../api';
import gymPhoto from '../../../assets/overview-band.jpg';
import Button from '../../../components/ui/Button';
import { formatShortDay, getLocalDateString, parseDay } from '../../../utils/dateFormat';
import { daysPerWeekLabel, newPlanMessage, planDayLabel } from '../../subscriptions/trainingGoals';
import { PLAN_WEEKS, currentDayOf, planKey, weekIndexOf } from '../trainingProgram';
import ChangePlanModal from './ChangePlanModal';
import ExerciseLibrary from './ExerciseLibrary';
import ProgramDay from './ProgramDay';

/** The goal, the length and the progress of a plan, on a photo of a gym. */
function PlanCard({ program, label }) {
  const { workouts_done: done, workouts_total: total } = program;
  const length = program.days.length;

  return (
    <div className="relative flex min-h-52 shrink-0 flex-col justify-end overflow-hidden rounded-2xl bg-brand-dark p-4 text-white">
      <img src={gymPhoto} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <div className="absolute inset-0 bg-linear-to-t from-brand-dark via-brand-dark/55 to-brand-dark/10" />
      <p className="absolute left-3 top-3 rounded-full bg-brand-dark/70 px-3 py-1 text-xs font-semibold">{label}</p>
      <div className="relative">
        <h3 className="font-display text-2xl font-bold uppercase leading-tight">{program.goal_label}</h3>
        <p className="text-lg font-semibold leading-tight text-white/70"><span className="font-bold text-white">{length}</span> {length === 1 ? 'Day' : 'Days'}</p>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/25">
          <div className="h-full rounded-full bg-brand-gold" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
        </div>
        <p className="mt-1.5 flex justify-between gap-3 text-xs font-medium text-white/85">
          <span>{daysPerWeekLabel(program.days_per_week)}</span>
          <span>{done} of {total} workout{total === 1 ? '' : 's'} done</span>
        </p>
      </div>
    </div>
  );
}

/** The right side of a day card: Open, how it went, or a lock on a day still to come. */
function DayState({ day, isSelected }) {
  const textClass = `shrink-0 text-sm font-semibold ${day.is_today ? '' : day.status === 'done' ? 'text-positive' : 'text-muted'}`;

  if (day.status === 'today') {
    return <span className={`shrink-0 rounded-xl bg-white px-5 py-2 text-sm font-bold text-brand-dark ${isSelected ? 'lg:hidden' : ''}`}>Open</span>;
  }
  if (day.status === 'done') return <span className={`inline-flex items-center gap-1 ${textClass}`}><FiCheck size={16} aria-hidden="true" /> Done</span>;
  if (day.status === 'partly_done') return <span className={textClass}>{day.done} of {day.exercises.length} done</span>;
  if (day.status === 'missed') return <span className={textClass}>Missed</span>;
  const isToCome = !day.is_today && (day.date === null || day.date > getLocalDateString());
  return isToCome ? <FiLock size={18} className="shrink-0 text-muted" role="img" aria-label="Still to come" /> : null;
}

function DayCard({ day, isSelected, onOpen }) {
  const isRest = day.exercises.length === 0;
  const when = day.is_today
    ? 'Today'
    : parseDay(day.date)?.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const details = isRest ? `Day ${day.day}`
    : day.status === 'today' ? `${day.title} · ${day.done} of ${day.exercises.length} done`
      : day.title;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={day.is_today ? 'date' : undefined}
      className={`press flex w-full items-center gap-3 rounded-2xl border px-4 py-3.5 text-left normal-case transition-colors ${day.is_today
        ? 'border-brand-gold bg-brand-gold text-brand-dark hover:bg-brand-gold-500'
        : 'border-line bg-panel text-ink hover:border-line-strong'} ${isSelected ? 'lg:ring-2 lg:ring-ink' : ''}`}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="shrink-0 text-lg font-semibold leading-tight">{isRest ? 'Rest Day' : `Day ${day.day}`}</span>
          {when && <span className={`truncate text-xs ${day.is_today ? 'font-semibold' : 'text-muted'}`}>{when}</span>}
        </span>
        <span className={`mt-0.5 block truncate text-sm ${day.is_today ? '' : 'text-ink-2'}`}>{details}</span>
      </span>
      <DayState day={day} isSelected={isSelected} />
    </button>
  );
}

/** A line above the plan that staff should know about, with an optional button. */
export function PlanNotice({ children, action }) {
  return (
    <div role="note" className="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/40 bg-warn-soft px-4 py-2.5 text-sm text-ink">
      <p className="flex min-w-40 flex-1 items-start gap-2.5">
        <FiInfo size={17} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
        <span>{children}</span>
      </p>
      {action}
    </div>
  );
}

/**
 * The Training plan tab of a member with a 30-day plan: the plan and its days
 * on the left, the chosen day on the right. On a phone one covers the other.
 *
 * `data` is the answer of /members/{id}/workout-program. Mount it with the
 * member's id as key, so nothing of one member is kept for the next.
 */
export default function ProgramView({
  member, data, library, uncountedNote, onSeeWeeklyPlan, onChanged, onDirtyChange, onMoveToTop, onPrint, onShowAlert,
}) {
  const { programs, is_paused: isPaused, subscription_ends: subscriptionEnds } = data;
  const [planIndex, setPlanIndex] = useState(0);
  const [pickedDay, setPickedDay] = useState(null); // null = the plan's current day
  const [isDayOpen, setIsDayOpen] = useState(false); // phone: the day covers the list
  const [showEarlier, setShowEarlier] = useState(false);
  const [isChanging, setIsChanging] = useState(false);
  const [draft, setDraft] = useState(null); // Edit: { exercises, applyToLater }
  const [isPicking, setIsPicking] = useState(false); // phone: the exercise list covers the day
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const program = programs[Math.min(planIndex, programs.length - 1)];
  const currentDay = currentDayOf(program);
  const day = program.days.find(item => item.day === pickedDay) || currentDay;
  const today = getLocalDateString();

  const isDirty = Boolean(draft) && planKey(draft.exercises) !== planKey(day.exercises);
  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  // Weeks that are over are folded, so the list starts at the current week.
  const isFinished = !isPaused && program.end_date < today;
  const foldedDays = showEarlier || isFinished ? 0 : weekIndexOf(currentDay.day) * 7;
  const unpaidDays = subscriptionEnds ? program.days.filter(item => item.date > subscriptionEnds) : [];

  const planLabel = isFinished ? 'Finished'
    : isPaused ? 'Paused'
      : program.start_date <= today ? 'Current plan'
        : `${planIndex > 0 ? 'Next plan, starts' : 'Starts'} ${planDayLabel(program.start_date)}`;

  const openDay = (number) => { setPickedDay(number); setIsDayOpen(true); onMoveToTop(); };
  const choosePlan = (index) => { setPlanIndex(index); setPickedDay(null); setShowEarlier(false); };
  const startEdit = () => { setSaveError(''); setPickedDay(day.day); setDraft({ exercises: day.exercises, applyToLater: false }); };
  const stopEdit = () => { setDraft(null); setIsPicking(false); };
  const addExercise = (entry) => {
    const name = entry.name.toUpperCase();
    // Its reps are both sides together, so it starts with 10 on each side.
    const bothSides = data.one_side_at_a_time.includes(name);
    setDraft({ ...draft, exercises: [...draft.exercises, { exercise: name, sets: 3, reps: bothSides ? 20 : 10, both_sides: bothSides }] });
  };

  const saveDay = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setSaveError('');
    try {
      const res = await api.put(`/members/${member.id}/workout-program/${program.id}/days/${day.day}`, {
        exercises: draft.exercises.map(({ exercise, sets, reps }) => ({ exercise, sets: Number(sets), reps: Number(reps) })),
        apply_to_later: draft.applyToLater,
      });
      stopEdit();
      onChanged(res.data);
    } catch (error) {
      setSaveError(Object.values(error.response?.data?.errors || {}).flat()[0]
        || error.response?.data?.message
        || 'Could not save this day. Check your connection and try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="animate-in fade-in slide-in-from-bottom-2 relative flex h-full min-h-0 flex-col">
      {!draft && (
        <div className={`shrink-0 ${isDayOpen ? 'hidden lg:block' : ''}`}>
          {onSeeWeeklyPlan && (
            <PlanNotice action={<Button size="sm" variant="outline" onClick={onSeeWeeklyPlan}>See the weekly plan</Button>}>
              The weekly plan is used until this one starts.
            </PlanNotice>
          )}
          {isPaused && (
            <PlanNotice>The With Coach package is paused. The plan goes on when it is resumed, and no day is lost.</PlanNotice>
          )}
          {isFinished && (subscriptionEnds > today ? (
            <PlanNotice action={<Button size="sm" onClick={() => setIsChanging(true)}>New plan</Button>}>
              This plan is finished. Choose the next one.
            </PlanNotice>
          ) : (
            <PlanNotice>This plan is finished and With Coach ends today. Choose the next plan when the member renews.</PlanNotice>
          ))}
          {unpaidDays.length > 0 && (
            <PlanNotice>
              With Coach ends {formatShortDay(subscriptionEnds)}. {unpaidDays.length === 1
                ? `Day ${unpaidDays[0].day} needs`
                : `Days ${unpaidDays[0].day} to ${unpaidDays[unpaidDays.length - 1].day} need`} a renewal.
            </PlanNotice>
          )}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-sm lg:absolute lg:inset-0 lg:flex-row">
          {/* Left: the plan and its days, or the exercises to add while editing. */}
          {draft ? (
            <ExerciseLibrary
              exercises={library}
              uncountedNote={uncountedNote}
              dayName={`Day ${day.day}`}
              isAdded={entry => draft.exercises.some(item => item.exercise === entry.name.toUpperCase())}
              onAdd={addExercise}
              className={`w-full flex-1 lg:flex lg:w-[42%] lg:flex-none lg:border-r ${isPicking ? 'flex' : 'hidden'}`}
            >
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-ink-2">Adding to <span className="font-semibold text-ink">Day {day.day}</span></p>
                <Button size="sm" variant="outline" className="lg:hidden" icon={<FiArrowLeft size={14} />} onClick={() => { setIsPicking(false); onMoveToTop(); }}>
                  Back to the day ({draft.exercises.length})
                </Button>
              </div>
            </ExerciseLibrary>
          ) : (
            <div className={`min-h-0 w-full flex-1 overflow-y-auto border-line bg-field p-3 lg:block lg:w-[42%] lg:flex-none lg:border-r ${isDayOpen ? 'hidden' : ''}`}>
              <PlanCard program={program} label={planLabel} />
              {programs.length > 1 && (
                <div className="mt-1 flex justify-center" role="group" aria-label="Plans">
                  {programs.map((item, index) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => choosePlan(index)}
                      aria-pressed={item.id === program.id}
                      aria-label={index === 0 ? 'Show the current plan' : 'Show the next plan'}
                      title={`${item.goal_label}, from ${formatShortDay(item.start_date)}`}
                      className="group flex h-8 w-8 items-center justify-center rounded-full"
                    >
                      <span className={`h-2.5 rounded-full transition-all ${item.id === program.id ? 'w-6 bg-brand-gold-500' : 'w-2.5 bg-line-strong group-hover:bg-ink-2'}`} />
                    </button>
                  ))}
                </div>
              )}

              <div className="mt-3 space-y-2.5">
                {foldedDays > 0 && (
                  <button type="button" onClick={() => setShowEarlier(true)} className="press flex min-h-10 w-full items-center justify-center rounded-xl border border-line bg-panel px-3 text-sm font-medium normal-case text-ink-2 hover:border-line-strong hover:text-ink">
                    Show Days 1 to {foldedDays}
                  </button>
                )}
                {program.days.slice(foldedDays).map(item => {
                  const week = PLAN_WEEKS[weekIndexOf(item.day)];
                  return (
                    <div key={item.day}>
                      {(item.day - 1) % 7 === 0 && (
                        <p className="px-1 pb-2 pt-1 text-xs text-muted"><span className="font-semibold text-ink">{week.name}.</span> {week.tip}</p>
                      )}
                      <DayCard day={item} isSelected={item.day === day.day} onOpen={() => openDay(item.day)} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <ProgramDay
            key={`${program.id}-${day.day}`}
            program={program}
            day={day}
            library={library}
            uncountedNote={uncountedNote}
            isPaused={isPaused}
            draft={draft}
            canSave={isDirty}
            onDraftChange={setDraft}
            onEdit={startEdit}
            onCancelEdit={stopEdit}
            onSave={saveDay}
            isSaving={isSaving}
            saveError={saveError}
            onBack={() => { setIsDayOpen(false); onMoveToTop(); }}
            onAddExercise={() => { setIsPicking(true); onMoveToTop(); }}
            onChangePlan={() => setIsChanging(true)}
            onPrint={() => onPrint(program)}
            className={`w-full flex-1 lg:flex ${isDayOpen && !isPicking ? 'flex' : 'hidden'}`}
          />
        </div>
      </div>

      {isChanging && (
        <ChangePlanModal
          memberId={member.id}
          title={isFinished ? 'New plan' : 'Change plan'}
          data={data}
          replaces={isFinished ? '' : `The new plan replaces the days that are left${programs.length > 1 ? ' and the next plan' : ''}. Finished workouts stay in the logs.`}
          onClose={() => setIsChanging(false)}
          onSaved={next => {
            setIsChanging(false);
            setIsDayOpen(false);
            choosePlan(next.programs.length - 1);
            onChanged(next);
            onShowAlert('New plan ready', newPlanMessage(next.programs[next.programs.length - 1]), 'success');
          }}
        />
      )}
    </div>
  );
}
