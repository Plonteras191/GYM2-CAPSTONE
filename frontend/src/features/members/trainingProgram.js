/**
 * Words and small rules of the 30-day plan (Training plan tab and its print).
 * The advice comes from Workout_Presets_30_Days.md.
 */

/** Days 1 to 7 are Week 1, and so on. Days 29 and 30 are the easy finish. */
export const PLAN_WEEKS = [
  { name: 'Week 1', tip: 'Learn the correct form with light weights.' },
  { name: 'Week 2', tip: 'More sets or reps, same weight.' },
  { name: 'Week 3', tip: 'More reps. Add weight if the form is good.' },
  { name: 'Week 4', tip: 'The hardest week. Use a heavier dumbbell where the form is good.' },
  { name: 'Last 2 days', tip: 'Easy finish. Check the weight and measurements, and compare with Day 1.' },
];

/** 0 for Days 1 to 7, 1 for Days 8 to 14, ... */
export const weekIndexOf = (dayNumber) => Math.floor((dayNumber - 1) / 7);

const LONG_REST = /PRESS|ROW|SQUAT|DEADLIFT|LUNGE|STEP UP/;

/** Seconds of rest between sets of an exercise on that day. */
export const restSeconds = (goal, dayNumber, exerciseName) => {
  if (goal === 'gain_muscle') return LONG_REST.test(exerciseName) ? 90 : 60;
  return [2, 3].includes(weekIndexOf(dayNumber)) ? 45 : 60;
};

/** The same rule in words, for the printed plan. */
export const restTip = (goal) => (goal === 'gain_muscle'
  ? 'Rest 90 seconds between sets of presses, rows, squats, deadlifts, lunges and step ups, and 60 seconds for the others.'
  : 'Rest 60 seconds between sets in Weeks 1 and 2, and 45 seconds in Weeks 3 and 4.');

export const restDayTip = (goal) => (goal === 'gain_muscle'
  ? 'No weights. Rest, or take an easy 20-minute walk.'
  : 'No weights. Walk for 30 minutes.');

/** "Goblet Squat" for "GOBLET SQUAT". */
export const exerciseTitle = (name) => String(name || '').toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());

/** "10 each side" for an exercise done one side at a time (its reps are both sides together). */
export const eachSide = (exercise) => (exercise.both_sides && Number(exercise.reps) % 2 === 0
  ? `${Number(exercise.reps) / 2} each side`
  : exercise.both_sides ? 'both sides together' : '');

/** Sets x reps of a day as one text, to see if an edit changed anything. */
export const planKey = (exercises) => JSON.stringify(
  exercises.map(({ exercise, sets, reps }) => [exercise, Number(sets), Number(reps)])
);

/** The exercise library's muscle names, as shown and as drawn (muscleShapes.js). */
const MUSCLES = {
  pectorals: { label: 'Chest', shapes: ['chest'] },
  delts: { label: 'Shoulders', shapes: ['front-deltoids', 'back-deltoids'] },
  'upper back': { label: 'Upper back', shapes: ['upper-back'] },
  'lower back': { label: 'Lower back', shapes: ['lower-back'] },
  traps: { label: 'Traps', shapes: ['trapezius'] },
  biceps: { label: 'Biceps', shapes: ['biceps'] },
  triceps: { label: 'Triceps', shapes: ['triceps'] },
  quads: { label: 'Thighs', shapes: ['quadriceps'] },
  glutes: { label: 'Glutes', shapes: ['gluteal'] },
  calves: { label: 'Calves', shapes: ['calves'] },
};

/** The library entry (picture, muscles, steps) of a planned exercise, or undefined. */
export const findExercise = (library, name) => library.find(item => item.name.toUpperCase() === String(name).toUpperCase());

/** The main muscles of a day's exercises, in the order they are trained: { labels, shapes }. */
export const musclesOf = (exercises, library) => {
  const muscles = [...new Set(exercises.map(exercise => findExercise(library, exercise.exercise)?.target))]
    .map(target => MUSCLES[target])
    .filter(Boolean);
  return { labels: muscles.map(muscle => muscle.label), shapes: muscles.flatMap(muscle => muscle.shapes) };
};

/** The same day of the later weeks: [8, 15, 22, 29] for Day 1. */
export const laterDaysOf = (program, dayNumber) => program.days
  .map(day => day.day)
  .filter(number => number > dayNumber && (number - dayNumber) % 7 === 0);

/** "Days 8, 15 and 22" or "Day 29". */
export const dayListLabel = (numbers) => (numbers.length === 1
  ? `Day ${numbers[0]}`
  : `Days ${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`);

/** The day to open first: today, or the next one to come, or the last one of a finished plan. */
export const currentDayOf = (program) => program.days.find(day => day.is_today)
  || program.days.find(day => day.date === null || day.status === 'upcoming')
  || program.days[program.days.length - 1];
