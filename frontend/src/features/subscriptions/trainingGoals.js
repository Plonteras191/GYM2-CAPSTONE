import { formatShortDay, getLocalDateString } from '../../utils/dateFormat';
import { addDaysToDateString } from './pricing';

/**
 * The two choices that pick the ready-made 30-day plan of a With Coach member.
 * The server accepts the same values (backend/app/Services/WorkoutProgramService.php).
 */
export const BODY_GOALS = [
  { value: 'reduce_weight', label: 'Reduce Body Weight' },
  { value: 'gain_muscle', label: 'Gain Muscle' },
];

/** What the presets advise when the coach is not sure. */
export const DEFAULT_DAYS_PER_WEEK = 3;

export const bodyGoalLabel = (value) => BODY_GOALS.find(goal => goal.value === value)?.label || '';

/** "1 day a week", "3 days a week" or "Every day". */
export const daysPerWeekLabel = (days) => {
  const count = Number(days);
  if (count === 7) return 'Every day';
  return `${count} day${count === 1 ? '' : 's'} a week`;
};

/** "today", "tomorrow" or "Jan 13". */
export const planDayLabel = (date) => {
  const today = getLocalDateString();
  if (date === today) return 'today';
  return date === addDaysToDateString(today, 1) ? 'tomorrow' : formatShortDay(date);
};

/** "Gain Muscle, 3 days a week. Day 1 is today." after Change plan. */
export const newPlanMessage = (program) =>
  `${program.goal_label}, ${daysPerWeekLabel(program.days_per_week).toLowerCase()}. Day 1 is ${planDayLabel(program.start_date)}.`;

/** The line about the new 30-day plan after a sale, an upgrade or a renewal ('' when there is none). */
export const trainingPlanMessage = (plan) => (plan
  ? `\nThe 30-day ${plan.goal} plan is ready in the member's Training Plan. Day 1 is ${planDayLabel(plan.start_date)}.`
  : '');
