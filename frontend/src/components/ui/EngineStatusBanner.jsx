import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { FiAlertTriangle } from 'react-icons/fi';
import api from '../../api';

// The camera engine records check-ins and workouts on the gym laptop with
// nobody watching it, and reports to the backend every 30 s. When it stops
// reporting, or its camera gives no picture, every page says so during gym
// hours; nothing is shown while all is well or the gym is closed.
const POLL_MS = 60 * 1000;
// The camera reconnects by itself after a short drop: warn after this long.
const CAMERA_GRACE_MS = 2 * 60 * 1000;

function since(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const sameDay = date.toDateString() === new Date().toDateString();
  return `Since ${date.toLocaleString([], sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`;
}

/** { title, detail } for a problem worth showing, or null. */
function engineProblem(status, now = Date.now()) {
  // Closed: the laptop may be off for the night.
  if (!status?.known || status.gym_open === false) return null;
  if (!status.online) {
    return {
      title: 'Camera engine offline',
      detail: `${since(status.seen_at)} Check that the gym laptop is on, awake and online.`,
    };
  }
  if (!status.camera_connected) {
    const lastPicture = status.camera_seen_at ? new Date(status.camera_seen_at).getTime() : null;
    if (lastPicture && now - lastPicture < CAMERA_GRACE_MS) return null;
    return {
      title: `${status.camera_label || 'Camera'} not connected`,
      detail: `${lastPicture ? `${since(status.camera_seen_at)} ` : ''}Check the camera and its cable.`,
    };
  }
  return null;
}

export default function EngineStatusBanner() {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const check = () => {
      if (document.hidden) return;
      api.get('/engine-status')
        .then((response) => { if (!cancelled) setStatus(response.data); })
        .catch(() => {}); // backend unreachable: the pages show their own errors
    };
    check();
    const timer = setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  const problem = engineProblem(status);
  if (!problem) return null;

  return (
    <div role="alert" className="flex shrink-0 items-center gap-2.5 border-b border-warn/30 bg-warn-soft px-3 py-2 text-sm text-ink sm:px-5 lg:px-8">
      <FiAlertTriangle size={16} aria-hidden="true" className="shrink-0 text-warn" />
      <p className="min-w-0 flex-1 leading-snug">
        <span className="font-semibold">{problem.title}.</span>{' '}
        <span className="text-ink-2">{problem.detail}</span>
      </p>
      <NavLink to="/security" className="press shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-ink underline-offset-2 hover:underline normal-case">
        View camera
      </NavLink>
    </div>
  );
}
