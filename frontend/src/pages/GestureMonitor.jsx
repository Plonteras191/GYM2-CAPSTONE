import { useState, useEffect } from 'react';
import { FiActivity, FiCheck, FiClock } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import { poll, useMonitorCamera } from '../hooks/useMonitorCamera';
import { MonitorCamera, MonitorStatus } from '../components/ui/MonitorCamera';
import AlertDialog from '../components/ui/AlertDialog';

// The engine's status words, said simply (phone view).
const STATUS_LABELS = {
  'Pending AI verification': ['Waiting for camera', false],
  'Pending manual verification': ['Coach to confirm', false],
  'Coach verified': ['Confirmed', true],
  'AI detected': ['Done', true],
};

const titleCase = (text) => text.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());

/** "Pending AI verification · INCLINE PRESS · 3 sets x 10 reps" in parts, for the phone row. */
function readLog(log) {
  const [status = '', exercise = '', ...rest] = String(log.event || '').split(' · ');
  const [label, done] = STATUS_LABELS[status] || [status, !status.startsWith('Pending')];
  const details = rest.map((part) => part.replace(/^(\d+) sets x (\d+) reps$/, '$1 × $2'));
  const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  // A planned task shows its date only when it is not today.
  const when = log.time === today ? '' : log.time;
  return { label, done, exercise: titleCase(exercise), details: [...details, when].filter(Boolean).join(' · ') };
}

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

        <div className="flex w-full flex-shrink-0 flex-col sm:min-h-[380px] lg:h-full lg:w-1/4">
          <section className="rise flex h-full flex-col overflow-hidden rounded-2xl border border-edge bg-panel" style={{ '--i': 1 }}>
            <header className="flex flex-shrink-0 items-center justify-between border-b border-line bg-field px-4 py-3">
              <h3 className="flex min-w-0 items-center gap-2.5 text-[15px] font-semibold leading-tight text-ink">
                <FiActivity className="shrink-0 text-muted" size={16} />
                <span className="min-w-0 sm:hidden">Workout queue</span>
                <span className="hidden min-w-0 sm:inline">Workout Queue & Gesture Logs</span>
              </h3>
            </header>
            {/* Phone: the footer note, said once under the title. */}
            <p className={`border-b border-line px-4 py-2 text-xs sm:hidden ${camera.gestureEnabled ? 'text-muted' : 'font-semibold text-warn'}`}>
              {camera.gestureEnabled
                ? 'The camera checks one member at a time.'
                : 'Gesture checking is off in the engine settings. Attendance still works.'}
            </p>

            <div className="hidden-scrollbar flex-1 divide-y divide-line overflow-y-auto px-4">
              {recentLogs.length === 0 ? (
                <div className="flex items-center gap-3 py-3 text-left sm:mt-8 sm:flex-col sm:px-2 sm:py-0 sm:text-center">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-hover text-muted sm:h-11 sm:w-11"><FiActivity size={18} /></span>
                  <p className="text-sm font-medium text-muted">No scheduled workouts or AI detections yet.</p>
                </div>
              ) : (
                recentLogs.map((log, index) => {
                  const row = readLog(log);
                  return (
                  <div key={log.id}>
                  {/* Phone: name and a short status on top, the exercise under it. */}
                  <div className="animate-in fade-in py-3 sm:hidden">
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" onClick={() => log.member_id && navigate('/members', { state: { memberId: log.member_id } })} className={`min-w-0 truncate text-left text-sm font-semibold leading-tight text-ink${log.member_id ? ' link-draw' : ''}`}>{log.name}</button>
                      <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${row.done ? 'bg-positive-soft text-positive' : 'bg-warn-soft text-warn'}`}>
                        {row.done ? <FiCheck size={11} aria-hidden="true" /> : <FiClock size={11} aria-hidden="true" />} {row.label}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      <span className="font-medium text-ink-2">{row.exercise}</span>
                      {row.details && <> · {row.details}</>}
                    </p>
                  </div>
                  <div className="animate-in fade-in slide-in-from-right-4 hidden items-start gap-3 py-3 sm:flex" style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}>
                    <div className="mt-0.5 w-[68px] flex-shrink-0 font-display text-sm font-semibold tabular-nums text-muted">{log.time}</div>
                    <div className="min-w-0">
                      <button type="button" onClick={() => log.member_id && navigate('/members', { state: { memberId: log.member_id } })} className={`block max-w-full truncate text-left text-sm font-semibold leading-tight text-ink${log.member_id ? ' link-draw' : ''}`}>{log.name}</button>
                      <p className={`mt-1 text-xs font-medium ${log.event.includes('Pending') ? 'text-warn' : 'text-positive'}`}>
                        {log.event}
                      </p>
                    </div>
                  </div>
                  </div>
                  );
                })
              )}
            </div>

            <MonitorStatus camera={camera}>
              <p className={`mt-2 text-xs ${camera.gestureEnabled ? 'text-muted' : 'font-semibold text-warn'}`}>
                {camera.gestureEnabled
                  ? 'Checks one coach member at a time. Others in view wait for their turn.'
                  : 'Gesture monitoring is turned off in the engine settings. Attendance still works.'}
              </p>
            </MonitorStatus>
          </section>
        </div>

      </div>

      <AlertDialog
        {...camera.alertDialog}
        onClose={camera.closeAlert}
      />

    </div>
  );
}