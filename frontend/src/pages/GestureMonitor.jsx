import { useState, useEffect } from 'react';
import { FiActivity } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import { poll, useMonitorCamera } from '../hooks/useMonitorCamera';
import { MonitorCamera, MonitorStatus } from '../components/ui/MonitorCamera';
import AlertDialog from '../components/ui/AlertDialog';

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

        <div className="flex min-h-[380px] w-full flex-shrink-0 flex-col lg:h-full lg:w-1/4">
          <section className="rise flex h-full flex-col overflow-hidden rounded-2xl border border-edge bg-panel" style={{ '--i': 1 }}>
            <header className="flex flex-shrink-0 items-center justify-between border-b border-line bg-field px-4 py-3">
              <h3 className="flex min-w-0 items-center gap-2.5 text-[15px] font-semibold leading-tight text-ink">
                <FiActivity className="shrink-0 text-muted" size={16} />
                <span className="min-w-0">Workout Queue & Gesture Logs</span>
              </h3>
            </header>

            <div className="hidden-scrollbar flex-1 divide-y divide-line overflow-y-auto px-4">
              {recentLogs.length === 0 ? (
                <div className="mt-8 flex flex-col items-center gap-3 px-2 text-center">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-hover text-muted"><FiActivity size={20} /></span>
                  <p className="text-sm font-medium text-muted">No scheduled workouts or AI detections yet.</p>
                </div>
              ) : (
                recentLogs.map((log, index) => (
                  <div key={log.id} className="animate-in fade-in slide-in-from-right-4 flex items-start gap-3 py-3" style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}>
                    <div className="mt-0.5 w-[68px] flex-shrink-0 font-display text-sm font-semibold tabular-nums text-muted">{log.time}</div>
                    <div className="min-w-0">
                      <button type="button" onClick={() => log.member_id && navigate('/members', { state: { memberId: log.member_id } })} className={`block max-w-full truncate text-left text-sm font-semibold leading-tight text-ink${log.member_id ? ' link-draw' : ''}`}>{log.name}</button>
                      <p className={`mt-1 text-xs font-medium ${log.event.includes('Pending') ? 'text-warn' : 'text-positive'}`}>
                        {log.event}
                      </p>
                    </div>
                  </div>
                ))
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