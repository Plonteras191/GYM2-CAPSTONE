import { PLAN_WEEKS, restDayTip, restTip, weekIndexOf } from './trainingProgram';

/**
 * Printable copies of a member's workout log, weekly workout plan and 30-day
 * plan, so the member can take them home instead of asking the coach again.
 * Each opens in its own window and prints on A4 paper.
 */

const GYM_NAME = 'MUSCLE BROS.PH FITNESS GYM';
const GYM_ADDRESS = 'Zone 2a Baluarte, Tagoloan, Misamis Oriental';
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const titleCase = (name) => String(name || '').toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());

/** "Dec 9, 2026" for a YYYY-MM-DD string. */
const formatDay = (day, options = { month: 'short', day: 'numeric', year: 'numeric' }) => {
  const [year, month, date] = String(day || '').slice(0, 10).split('-').map(Number);
  if (!year || !month || !date) return '';
  return new Date(year, month - 1, date).toLocaleDateString('en-US', options);
};

/** The YYYY-MM-DD day a workout log belongs to (local calendar). */
export const logDay = (log) => {
  if (log?.date) return String(log.date).slice(0, 10);
  const made = new Date(log?.created_at);
  if (Number.isNaN(made.getTime())) return '';
  return [made.getFullYear(), String(made.getMonth() + 1).padStart(2, '0'), String(made.getDate()).padStart(2, '0')].join('-');
};

/** The member's workout logs from `from` to `to` (YYYY-MM-DD, both included), oldest first. */
export const logsBetween = (logs, from, to) => (logs || [])
  .filter(log => {
    const day = logDay(log);
    return day && (!from || day >= from) && (!to || day <= to);
  })
  .sort((a, b) => logDay(a).localeCompare(logDay(b)) || String(a.created_at || '').localeCompare(String(b.created_at || '')));

// PENDING: today's workout, still to be done.
const STATUS_WORDS = { VERIFIED: 'Done', PENDING: 'To do', SCHEDULED: 'Scheduled', MISSED: 'Missed' };

const page = (title, body) => `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${esc(title)}</title>
    <style>
      @page { size: A4 portrait; margin: 14mm; }
      * { box-sizing: border-box; }
      body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; line-height: 1.4; margin: 0; }
      header { display: flex; align-items: center; gap: 12px; border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 14px; }
      header img { width: 52px; height: 52px; filter: grayscale(100%); }
      .gym { font-size: 16px; font-weight: bold; letter-spacing: 0.5px; }
      .muted { color: #555; }
      h1 { font-size: 18px; margin: 0 0 4px; }
      .facts { display: flex; flex-wrap: wrap; gap: 4px 24px; margin-bottom: 14px; }
      .facts b { font-weight: bold; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
      th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; vertical-align: top; }
      th { background: #eee; font-size: 11px; text-transform: uppercase; letter-spacing: 0.3px; }
      td.num, th.num { text-align: center; white-space: nowrap; }
      tr { page-break-inside: avoid; }
      .day { margin-bottom: 12px; page-break-inside: avoid; }
      .day h2 { font-size: 14px; margin: 0 0 6px; padding: 4px 8px; background: #111; color: #fff; }
      .rest { padding: 6px 8px; border: 1px dashed #999; color: #555; }
      .box { display: inline-block; width: 14px; height: 14px; border: 1px solid #111; }
      td .box { vertical-align: -2px; }
      .notes { margin: 0 0 14px; padding-left: 18px; }
      footer { margin-top: 18px; border-top: 1px solid #999; padding-top: 8px; font-size: 11px; color: #555; display: flex; justify-content: space-between; }
    </style>
  </head>
  <body>
    <header>
      <img src="${esc(`${window.location.origin}/logo.png`)}" alt="" onerror="this.style.display='none'" />
      <div>
        <div class="gym">${GYM_NAME}</div>
        <div class="muted">${GYM_ADDRESS}</div>
      </div>
    </header>
    ${body}
    <footer>
      <span>Printed ${esc(new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))}</span>
      <span>"Be the best version of yourself."</span>
    </footer>
    <script>window.onload = function () { setTimeout(function () { window.print(); }, 300); };</script>
  </body>
</html>`;

/**
 * The printable workout log: every exercise from `from` to `to`, with its sets
 * and reps, the reps the camera counted, and whether it was done.
 * statusOf(log) gives 'VERIFIED', 'PENDING', 'SCHEDULED' or 'MISSED'.
 */
export function workoutLogHtml({ memberName, packageName, logs, from, to, statusOf }) {
  const rows = logsBetween(logs, from, to);
  const done = rows.filter(log => statusOf(log) === 'VERIFIED').length;
  const days = new Set(rows.filter(log => statusOf(log) === 'VERIFIED').map(logDay)).size;
  const table = rows.length === 0
    ? '<p class="rest">No workouts in these dates.</p>'
    : `<table>
        <thead><tr><th>Date</th><th>Exercise</th><th class="num">Sets x Reps</th><th class="num">Reps counted</th><th class="num">Status</th></tr></thead>
        <tbody>
          ${rows.map(log => {
            const status = statusOf(log);
            const checkedBy = status === 'VERIFIED' && log.verified_by ? ` (${log.verified_by === 'coach' ? 'coach' : 'camera'})` : '';
            return `<tr>
              <td style="white-space: nowrap;">${esc(formatDay(logDay(log), { weekday: 'short', month: 'short', day: 'numeric' }))}</td>
              <td>${esc(titleCase(String(log.exercise || '').replace('ASSIGNED: ', '')))}</td>
              <td class="num">${log.sets && log.reps ? `${esc(log.sets)} x ${esc(log.reps)}` : '-'}</td>
              <td class="num">${log.counted_reps != null ? esc(log.counted_reps) : '-'}</td>
              <td class="num">${esc(STATUS_WORDS[status] || status)}${esc(checkedBy)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>`;

  return page(`Workout Log - ${memberName}`, `
    <h1>Workout Log</h1>
    <div class="facts">
      <span><b>Member:</b> ${esc(memberName)}</span>
      ${packageName ? `<span><b>Package:</b> ${esc(packageName)}</span>` : ''}
      <span><b>Dates:</b> ${esc(formatDay(from))} to ${esc(formatDay(to))}</span>
      <span><b>Done:</b> ${done} of ${rows.length} exercises, on ${days} day${days === 1 ? '' : 's'}</span>
    </div>
    ${table}
  `);
}

/**
 * The printable weekly plan: each day's exercises with sets and reps, and a
 * box to tick when done. routine is { Monday: [{ name, sets, reps, ... }], ... }.
 */
export function workoutPlanHtml({ memberName, packageName, routine, cameraChecks = () => false }) {
  const total = DAYS.reduce((sum, day) => sum + (routine?.[day]?.length || 0), 0);
  const days = DAYS.map(day => {
    const exercises = routine?.[day] || [];
    if (exercises.length === 0) {
      return `<div class="day"><h2>${day}</h2><div class="rest">Rest day</div></div>`;
    }
    return `<div class="day">
      <h2>${day}</h2>
      <table>
        <thead><tr><th style="width: 34px;" class="num">Done</th><th>Exercise</th><th>Body part / equipment</th><th class="num">Sets</th><th class="num">Reps</th></tr></thead>
        <tbody>
          ${exercises.map(ex => `<tr>
            <td class="num"><span class="box"></span></td>
            <td>${esc(titleCase(ex.name))}${cameraChecks(ex) ? ' <span class="muted">(camera checks)</span>' : ''}</td>
            <td>${esc([ex.body_part, ex.equipment].filter(Boolean).map(titleCase).join(' / ') || '-')}</td>
            <td class="num">${esc(ex.sets ?? '-')}</td>
            <td class="num">${esc(ex.reps ?? '-')}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
  }).join('');

  return page(`Workout Plan - ${memberName}`, `
    <h1>Weekly Workout Plan</h1>
    <div class="facts">
      <span><b>Member:</b> ${esc(memberName)}</span>
      ${packageName ? `<span><b>Package:</b> ${esc(packageName)}</span>` : ''}
      <span><b>Exercises:</b> ${total} a week</span>
      <span class="muted">The plan repeats every week until the coach changes it.</span>
    </div>
    ${days}
  `);
}

/**
 * The printable 30-day plan: a table for each workout of the week, with a
 * column for each day it is done and a box to tick. `program` is one of the
 * programs of /members/{id}/workout-program.
 */
export function programPlanHtml({ memberName, program }) {
  const workouts = [0, 1, 2, 3, 4, 5, 6].map(position => {
    const days = program.days.filter(day => (day.day - 1) % 7 === position);
    const exercises = new Map(days.flatMap(day => day.exercises).map(exercise => [exercise.exercise, exercise]));
    if (exercises.size === 0) return '';
    return `<div class="day">
      <h2>${esc(days.find(day => day.exercises.length > 0).title)}</h2>
      <table>
        <thead><tr>
          <th>Exercise</th>
          ${days.map(day => `<th class="num">Day ${day.day}${day.date ? `<br>${esc(formatDay(day.date, { month: 'short', day: 'numeric' }))}` : ''}</th>`).join('')}
        </tr></thead>
        <tbody>
          ${[...exercises.values()].map(({ exercise: name, both_sides: bothSides }) => `<tr>
            <td>${esc(titleCase(name))}${bothSides ? ' <span class="muted">(both sides together)</span>' : ''}</td>
            ${days.map(day => {
              const planned = day.exercises.find(exercise => exercise.exercise === name);
              if (!planned) return '<td class="num">-</td>';
              return `<td class="num">${planned.status === 'done' ? '&#10003;' : '<span class="box"></span>'} ${esc(planned.sets)} x ${esc(planned.reps)}</td>`;
            }).join('')}
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
  }).join('');
  const weeks = PLAN_WEEKS.slice(0, weekIndexOf(program.days.length) + 1);

  return page(`30-Day Plan - ${memberName}`, `
    <h1>${program.days.length}-Day Training Plan: ${esc(program.goal_label)}</h1>
    <div class="facts">
      <span><b>Member:</b> ${esc(memberName)}</span>
      <span><b>Workouts:</b> ${program.workouts_total}</span>
      ${program.days.every(day => day.date) ? `<span><b>Dates:</b> ${esc(formatDay(program.start_date))} to ${esc(formatDay(program.end_date))}</span>` : ''}
    </div>
    <ul class="notes">
      ${weeks.map(week => `<li><b>${esc(week.name)}:</b> ${esc(week.tip)}</li>`).join('')}
      <li>${esc(restTip(program.goal))}</li>
      <li><b>Rest days:</b> ${esc(restDayTip(program.goal))}</li>
    </ul>
    ${workouts}
  `);
}

/** Opens the page in a new window, which prints itself. False when the browser blocked the window. */
export function openPrintWindow(html) {
  const printWindow = window.open('', '', 'width=900,height=1000');
  if (!printWindow) return false;
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  return true;
}
