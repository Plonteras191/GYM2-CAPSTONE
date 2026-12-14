import { fieldClass, labelClass } from '../../../components/ui/field';
import StyledSelect from '../../../components/ui/StyledSelect';
import { BODY_GOALS, DEFAULT_DAYS_PER_WEEK, daysPerWeekLabel } from '../trainingGoals';

/**
 * Body goal and days per week: the choices that pick a With Coach member's
 * 30-day plan. Two fields for the form's own grid, shown when With Coach is
 * chosen. onChange gets only what changed, e.g. { body_goal: 'gain_muscle' }.
 */
export default function TrainingGoalFields({ bodyGoal, daysPerWeek, onChange, disabled = false }) {
  return (
    <>
      <label className="animate-in fade-in slide-in-from-top-2 block min-w-0">
        <span className={labelClass}>Body goal</span>
        <StyledSelect
          required
          disabled={disabled}
          value={bodyGoal || ''}
          onChange={event => onChange({ body_goal: event.target.value })}
          aria-label="Body goal"
          className={`${fieldClass} ${bodyGoal ? '' : '!text-muted'}`}
        >
          <option value="" disabled>Choose a goal</option>
          {BODY_GOALS.map(goal => <option key={goal.value} value={goal.value}>{goal.label}</option>)}
        </StyledSelect>
      </label>
      <label className="animate-in fade-in slide-in-from-top-2 block min-w-0">
        <span className={labelClass}>Days per week</span>
        <StyledSelect
          required
          disabled={disabled}
          value={String(daysPerWeek || DEFAULT_DAYS_PER_WEEK)}
          onChange={event => onChange({ days_per_week: Number(event.target.value) })}
          aria-label="Days per week"
          className={fieldClass}
        >
          {[1, 2, 3, 4, 5, 6, 7].map(days => (
            <option key={days} value={days} data-short={daysPerWeekLabel(days)}>
              {daysPerWeekLabel(days)}{days === DEFAULT_DAYS_PER_WEEK ? ' (recommended)' : ''}
            </option>
          ))}
        </StyledSelect>
      </label>
    </>
  );
}
