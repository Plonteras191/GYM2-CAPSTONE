import { FiArrowLeft, FiCamera, FiCheck, FiEdit2, FiPlus, FiPrinter, FiRefreshCw, FiTrash2 } from 'react-icons/fi';
import Button from '../../../components/ui/Button';
import { parseDay } from '../../../utils/dateFormat';
import {
  PLAN_WEEKS, dayListLabel, eachSide, exerciseTitle, findExercise, laterDaysOf, musclesOf, restDayTip, restSeconds, weekIndexOf,
} from '../trainingProgram';
import ExerciseThumb from './ExerciseThumb';
import MuscleMap from './MuscleMap';

const numberInputClass = 'h-9 w-14 sm:w-16 rounded-lg border border-line bg-field px-1 text-center text-base font-medium text-ink shadow-sm focus:border-focus focus:outline-none focus:ring-1 focus:ring-focus/25';

/** What happened with an exercise, at the end of its row. */
function ExerciseState({ exercise }) {
  if (exercise.status === 'done') {
    return (
      <span className="shrink-0 text-right text-positive">
        <span className="inline-flex items-center gap-1 text-sm font-semibold"><FiCheck size={15} aria-hidden="true" /> Done</span>
        <span className="block text-xs">{exercise.verified_by === 'coach' ? 'by coach' : 'by camera'}</span>
      </span>
    );
  }
  if (exercise.counted_reps) {
    return (
      <span className="shrink-0 text-right text-xs text-muted">
        <span className="block text-sm font-semibold tabular-nums text-ink">{exercise.counted_reps} of {exercise.sets * exercise.reps}</span>
        reps counted
      </span>
    );
  }
  return exercise.status === 'missed' ? <span className="shrink-0 text-sm font-medium text-muted">Missed</span> : null;
}

function ExerciseRow({ exercise, entry, rest, cameraNote }) {
  const side = eachSide(exercise);

  return (
    <li className="flex items-center gap-3.5 rounded-2xl border border-line bg-panel p-3">
      <ExerciseThumb exercise={entry} cameraChecks={Boolean(entry?.gesture_class)} alt="" className="h-16 w-16" />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold leading-snug text-ink">{exerciseTitle(exercise.exercise)}</p>
        <p className="mt-0.5 text-sm text-ink-2">
          {exercise.sets} Sets x {exercise.reps} reps
          {side && <span className="text-muted"> ({side})</span>}
        </p>
        <p className="mt-0.5 text-xs text-muted">Rest {rest} seconds between sets</p>
        {cameraNote && <p className="mt-0.5 text-xs font-medium text-warn">{cameraNote}</p>}
      </div>
      <ExerciseState exercise={exercise} />
    </li>
  );
}

function EditRow({ exercise, entry, onChange, onRemove }) {
  const title = exerciseTitle(exercise.exercise);
  const isDone = exercise.status === 'done';

  return (
    <li className="rounded-2xl border border-line bg-panel p-3">
      <div className="flex items-center gap-3">
        <ExerciseThumb exercise={entry} cameraChecks={Boolean(entry?.gesture_class)} alt="" className="h-12 w-12" iconSize={18} />
        <p className="min-w-0 flex-1 text-sm font-semibold leading-snug text-ink">{title}</p>
        {isDone ? (
          <ExerciseState exercise={exercise} />
        ) : (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${title}`}
            title="Remove"
            className="press inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-negative-soft text-negative hover:bg-ink hover:text-canvas"
          >
            <FiTrash2 size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      {!isDone && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 pl-[3.75rem]">
          {[['sets', 'Sets', 99], ['reps', 'Reps', 999]].map(([field, label, max]) => (
            <label key={field} className="flex items-center gap-2 text-xs font-medium text-muted">
              {label}
              <input
                type="number"
                min="1"
                max={max}
                required
                value={exercise[field]}
                onChange={event => onChange({ [field]: event.target.value })}
                aria-label={`${label} of ${title}`}
                className={numberInputClass}
              />
            </label>
          ))}
          {exercise.both_sides && <span className="text-xs text-muted">{eachSide(exercise)}</span>}
        </div>
      )}
    </li>
  );
}

/**
 * One day of a 30-day plan: its muscles and exercises, or Edit when `draft` is
 * set ({ exercises, applyToLater }). On a phone it covers the list of days, so
 * it has its own way back. `className` sets its width and whether it shows.
 */
export default function ProgramDay({
  program, day, library, uncountedNote, isPaused,
  draft, canSave, onDraftChange, onEdit, onCancelEdit, onSave, isSaving, saveError,
  onBack, onAddExercise, onChangePlan, onPrint, className = '',
}) {
  const exercises = draft ? draft.exercises : day.exercises;
  const muscles = musclesOf(exercises, library);
  const isRest = exercises.length === 0;
  const week = PLAN_WEEKS[weekIndexOf(day.day)];
  const laterDays = laterDaysOf(program, day.day);
  const when = day.is_today
    ? 'Today'
    : parseDay(day.date)?.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  const changeExercise = (index, changes) => onDraftChange({
    ...draft, exercises: exercises.map((exercise, i) => (i === index ? { ...exercise, ...changes } : exercise)),
  });

  return (
    <form
      onSubmit={event => { event.preventDefault(); if (draft && canSave) onSave(); }}
      aria-label={`Day ${day.day}`}
      className={`min-h-0 min-w-0 flex-col ${className}`}
    >
      <div className="min-h-0 flex-1 overflow-y-auto bg-field dark:bg-black/10">
        <div className="border-b border-line bg-panel px-4 pb-4 pt-2 lg:px-6 lg:pt-5">
          {!draft && (
            <button type="button" onClick={onBack} className="press -ml-2 mb-1 inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-ink-2 hover:bg-hover hover:text-ink lg:hidden">
              <FiArrowLeft size={20} aria-hidden="true" /> All days
            </button>
          )}
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 className="font-display text-4xl font-bold uppercase leading-none tracking-tight text-ink">Day {day.day}</h3>
              <p className="mt-2 text-sm text-muted">{[when, week.name].filter(Boolean).join(' · ')}</p>
              <p className="mt-3 inline-flex max-w-full rounded-full bg-accent-soft px-3.5 py-1.5 text-[15px] font-semibold leading-tight text-accent">
                {isRest ? 'Rest Day' : day.title || 'Extra workout'}
              </p>
              {!isRest && <p className="mt-3 max-w-md text-sm text-ink-2">{day.note || week.tip}</p>}
            </div>
            {muscles.shapes.length > 0 && <MuscleMap shapes={muscles.shapes} labels={muscles.labels} className="h-32 sm:h-40" />}
          </div>
        </div>

        <div className="p-4 lg:px-6">
          {isRest ? (
            <p className="py-6 text-center text-sm text-ink-2">
              {draft ? 'No exercises. Saved like this, it is a rest day.' : restDayTip(program.goal)}
            </p>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                <h4 className="text-lg font-semibold text-ink">{exercises.length} exercise{exercises.length === 1 ? '' : 's'}</h4>
                <p className="text-xs text-muted">{muscles.labels.join(', ')}</p>
              </div>
              <ul className="space-y-2.5">
                {exercises.map((exercise, index) => {
                  const entry = findExercise(library, exercise.exercise);
                  return draft ? (
                    <EditRow
                      key={exercise.exercise}
                      exercise={exercise}
                      entry={entry}
                      onChange={changes => changeExercise(index, changes)}
                      onRemove={() => onDraftChange({ ...draft, exercises: exercises.filter((_, i) => i !== index) })}
                    />
                  ) : (
                    <ExerciseRow
                      key={exercise.exercise}
                      exercise={exercise}
                      entry={entry}
                      rest={restSeconds(program.goal, day.day, exercise.exercise)}
                      cameraNote={uncountedNote(entry)}
                    />
                  );
                })}
              </ul>
              {!draft && day.status === 'today' && (
                <p className="mt-3 flex items-center justify-center gap-2 text-sm text-muted">
                  <FiCamera size={15} aria-hidden="true" className="shrink-0" /> No need to press start. The camera checks each exercise by itself.
                </p>
              )}
            </>
          )}
          {draft && (
            <button type="button" onClick={onAddExercise} className="press mt-2.5 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong text-sm font-semibold text-ink-2 hover:bg-hover hover:text-ink lg:hidden">
              <FiPlus size={16} aria-hidden="true" /> Add exercise
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-line bg-panel p-3 lg:px-6">
        {draft ? (
          <>
            {laterDays.length > 0 && (
              <label className="mb-3 flex cursor-pointer items-start gap-2.5 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={draft.applyToLater}
                  onChange={event => onDraftChange({ ...draft, applyToLater: event.target.checked })}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-brand-gold-500"
                />
                <span>Make the same change on {dayListLabel(laterDays)}</span>
              </label>
            )}
            {saveError && <p role="alert" className="mb-3 text-sm font-medium text-negative">{saveError}</p>}
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={onCancelEdit} disabled={isSaving}>Cancel</Button>
              <Button type="submit" className="flex-1" isLoading={isSaving} disabled={!canSave}>Save day</Button>
            </div>
          </>
        ) : (
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-auto whitespace-nowrap !px-3"
              icon={<FiRefreshCw size={15} />}
              onClick={onChangePlan}
              disabled={isPaused}
              title={isPaused ? 'Resume the package first.' : undefined}
            >
              Change plan
            </Button>
            <Button
              variant="outline"
              className="flex-auto whitespace-nowrap !px-3"
              icon={<FiEdit2 size={15} />}
              onClick={onEdit}
              disabled={!day.can_edit}
              title={day.can_edit ? undefined : isPaused ? 'Resume the package first.' : 'This day is over.'}
            >
              Edit
            </Button>
            <Button variant="outline" className="shrink-0 !px-3.5" onClick={onPrint} aria-label="Print the plan" title="Print the plan">
              <FiPrinter size={17} aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
    </form>
  );
}
