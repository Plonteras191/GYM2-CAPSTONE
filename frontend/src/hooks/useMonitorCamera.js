import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api';
import { AI_BASE, ON_TOUCH_DEVICE, aiEngineFetch } from '../utils/aiEngine';
import { getCameraSourceLabel } from '../utils/cameraSourceLabel';

/**
 * Runs `task` now and again `delay` ms after it finishes, so a slow server
 * never gets a pile of queued requests. Waits while the tab is hidden and runs
 * at once when it is visible again. Returns a function that stops it.
 */
export function poll(task, delay) {
  let stopped = false;
  let timer;
  const run = async () => {
    if (stopped) return;
    if (!document.hidden) await task();
    if (!stopped) timer = setTimeout(run, delay);
  };
  const onVisible = () => {
    if (!document.hidden) task();
  };
  run();
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

// How often to look for the Gesture Engine again while it is off.
const ENGINE_OFFLINE_RETRY_MS = 15000;
// The engine says the camera is connected but no picture has arrived for this
// long: the video request is stuck, so it is opened again.
const FEED_STUCK_MS = 8000;
// Two status checks this far apart mean the computer slept or the tab was in
// the background: the old video connection is likely dead, so it is reopened.
const WAKE_GAP_MS = 20000;
// How long to wait for the engine's camera status: on this computer, and
// over the internet (the tunnel is slower, most of all the first time).
const LOCAL_STATUS_TIMEOUT_MS = 3000;
const REMOTE_STATUS_TIMEOUT_MS = 8000;

/** The engine's camera status at `base`; throws when it does not answer. */
async function cameraStatusAt(base, ticket, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const query = ticket ? `?ticket=${encodeURIComponent(ticket)}` : '';
    const response = await fetch(`${base}/camera_status${query}`, { signal: controller.signal });
    if (!response.ok) throw new Error('Camera status request failed.');
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Finds the engine (2026-12-11). First on this computer (the gym laptop:
 * unchanged); else, on a phone or another computer, at the internet address
 * the backend gives a logged-in admin when the engine has REMOTE_VIEW on.
 * `remote` is the address in use, or null. Returns { status, remote }.
 */
async function findEngine(remote) {
  if (!remote && !ON_TOUCH_DEVICE) {
    try {
      return { status: await cameraStatusAt(AI_BASE, null, LOCAL_STATUS_TIMEOUT_MS), remote: null };
    } catch {
      // Not on this computer: try the internet address.
    }
  }
  if (remote) {
    try {
      return { status: await cameraStatusAt(remote.url, remote.ticket, REMOTE_STATUS_TIMEOUT_MS), remote };
    } catch {
      // The ticket ran out or the address changed: ask the backend again.
    }
  }
  const { data } = await api.get('/engine-status');
  const offer = data?.remote_view;
  if (typeof offer?.url !== 'string' || !offer.url.startsWith('https://') || !offer.ticket) {
    throw new Error('The engine cannot be reached from this device.');
  }
  const next = { url: offer.url.replace(/\/+$/, ''), ticket: offer.ticket };
  return { status: await cameraStatusAt(next.url, next.ticket, REMOTE_STATUS_TIMEOUT_MS), remote: next };
}

// The gym's cameras, shown until the engine has sent its own list once.
const GYM_CAMERAS = {
  source: 'cctv_2',
  sources: ['cctv_2', 'webcam'],
  labels: { cctv_2: 'Reolink CCTV', webcam: 'Laptop Webcam' },
};
const CAMERAS_KEY = 'monitor_cameras';

function rememberedCameras() {
  try {
    const saved = JSON.parse(localStorage.getItem(CAMERAS_KEY) || 'null');
    if (saved && Array.isArray(saved.sources) && saved.sources.length > 0) {
      return { source: saved.source || saved.sources[0], sources: saved.sources, labels: saved.labels || {} };
    }
  } catch {
    // A broken saved value: use the gym's cameras.
  }
  return GYM_CAMERAS;
}

function rememberCameras(status) {
  if (!Array.isArray(status.available_sources) || status.available_sources.length === 0) return;
  try {
    localStorage.setItem(CAMERAS_KEY, JSON.stringify({
      source: status.source,
      sources: status.available_sources,
      labels: status.source_labels || {},
    }));
  } catch {
    // Storage full or blocked: the list is just not remembered.
  }
}

/** The camera part the Attendance Monitor and the Gesture Monitor share. `feed` is the engine's video path. */
export function useMonitorCamera(feed) {
  // The engine's internet address and viewing ticket while watching from
  // another device ({ url, ticket }), or null on the gym laptop itself.
  const remoteRef = useRef(null);
  const [viaInternet, setViaInternet] = useState(false);
  const engineBase = () => remoteRef.current?.url || AI_BASE;
  // No address yet on a phone (it cannot reach 127.0.0.1): no picture is asked for.
  const newFeedUrl = useCallback(() => {
    const remote = remoteRef.current;
    if (remote) return `${remote.url}/${feed}?t=${Date.now()}&ticket=${encodeURIComponent(remote.ticket)}`;
    return ON_TOUCH_DEVICE ? null : `${AI_BASE}/${feed}?t=${Date.now()}`;
  }, [feed]);

  const [connectionState, setConnectionState] = useState('CONNECTING'); // 'CONNECTING' | 'LIVE' | 'DISCONNECTED'
  const [streamUrl, setStreamUrl] = useState(newFeedUrl);
  // The camera list stays visible while the engine is off: the list it last
  // sent (remembered in this browser), or else the gym's cameras.
  const [source, setSource] = useState(() => rememberedCameras().source);
  const [sources, setSources] = useState(() => rememberedCameras().sources);
  const [sourceLabels, setSourceLabels] = useState(() => rememberedCameras().labels);
  const [fps, setFps] = useState(null);
  const [isConnected, setIsConnected] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const [engineOnline, setEngineOnline] = useState(null); // null until the first answer
  // False when the engine runs with GESTURE_ENABLED=false (attendance only).
  const [gestureEnabled, setGestureEnabled] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [alertDialog, setAlertDialog] = useState({ isOpen: false, title: '', message: '', type: 'success' });
  const containerRef = useRef(null);
  const connectedRef = useRef(false);
  const retryTimer = useRef(null);
  const engineOfflineRef = useRef(false);
  const nextOfflineTryRef = useRef(0);
  // The video <img>, and when it was last opened.
  const feedRef = useRef(null);
  const feedOpenedAtRef = useRef(Date.now());
  // True once the camera was seen off (or the engine unreachable) since the video was opened.
  const seenOffRef = useRef(false);
  // When the camera status was last asked for (to notice sleep and wake).
  const lastCheckRef = useRef(Date.now());

  const showAlert = useCallback((title, message, type = 'success') => {
    setAlertDialog({ isOpen: true, title, message, type });
  }, []);
  const closeAlert = () => setAlertDialog((previous) => ({ ...previous, isOpen: false }));

  const reloadFeed = useCallback(() => {
    setConnectionState('CONNECTING');
    feedOpenedAtRef.current = Date.now();
    seenOffRef.current = false;
    setStreamUrl(newFeedUrl());
  }, [newFeedUrl]);

  // The Reconnect button: also ask for the camera status at the next tick,
  // instead of waiting out the 15 s pause used while the engine is off.
  const reconnect = useCallback(() => {
    nextOfflineTryRef.current = 0;
    reloadFeed();
  }, [reloadFeed]);

  const onFeedLoad = () => setConnectionState(connectedRef.current ? 'LIVE' : 'DISCONNECTED');
  const onFeedError = () => {
    setConnectionState('DISCONNECTED');
    clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => {
      if (navigator.onLine) reloadFeed();
    }, engineOfflineRef.current ? ENGINE_OFFLINE_RETRY_MS : 5000);
  };
  useEffect(() => () => clearTimeout(retryTimer.current), []);

  // While the engine is off, ask again only every 15 s (each failed request
  // also adds a browser "Failed to load resource" line that code cannot hide),
  // and write one note to the console instead of an error every 3 s.
  useEffect(() => poll(async () => {
    const sinceLastCheck = Date.now() - lastCheckRef.current;
    lastCheckRef.current = Date.now();
    if (sinceLastCheck > WAKE_GAP_MS) seenOffRef.current = true;
    if (engineOfflineRef.current && Date.now() < nextOfflineTryRef.current) return;
    try {
      const { status, remote } = await findEngine(remoteRef.current);
      // Another address than the video uses (this computer or the internet):
      // the video is opened again at the new one.
      if ((remote?.url || null) !== (remoteRef.current?.url || null)) seenOffRef.current = true;
      remoteRef.current = remote;
      setViaInternet(Boolean(remote));
      // The video is opened again when the engine comes back or the camera
      // connects, and when it has shown nothing for a while although the
      // camera is connected (a page opened while the engine was starting
      // stayed black until it was reloaded).
      const cameraCameBack = Boolean(status.connected) && seenOffRef.current;
      const feedStuck = Boolean(status.connected) && feedRef.current && !feedRef.current.naturalWidth
        && Date.now() - feedOpenedAtRef.current > FEED_STUCK_MS;
      if (!status.connected) seenOffRef.current = true;
      if (cameraCameBack || feedStuck) {
        clearTimeout(retryTimer.current);
        reloadFeed();
      }
      if (status.source) setSource(status.source);
      if (Array.isArray(status.available_sources)) setSources(status.available_sources);
      if (status.source_labels && typeof status.source_labels === 'object') setSourceLabels(status.source_labels);
      rememberCameras(status);
      setFps(Number.isFinite(status.fps) ? status.fps : null);
      setGestureEnabled(status.gesture_enabled !== false);
      connectedRef.current = Boolean(status.connected);
      setIsConnected(connectedRef.current);
      setEngineOnline(true);
      setConnectionState(status.connected ? 'LIVE' : 'DISCONNECTED');
      setStatusError(false);
      if (engineOfflineRef.current) console.info('Gesture Engine is reachable again.');
      engineOfflineRef.current = false;
    } catch {
      seenOffRef.current = true;
      remoteRef.current = null; // next time, this computer is tried first again
      setViaInternet(false);
      connectedRef.current = false;
      setIsConnected(false);
      setEngineOnline(false);
      setFps(null);
      setStatusError(true);
      setConnectionState('DISCONNECTED');
      if (!engineOfflineRef.current) {
        console.info(`Gesture Engine is not reachable from this device. Is it running? Checking again every ${ENGINE_OFFLINE_RETRY_MS / 1000} seconds.`);
      }
      engineOfflineRef.current = true;
      nextOfflineTryRef.current = Date.now() + ENGINE_OFFLINE_RETRY_MS;
    }
  }, 3000), [reloadFeed]);

  const changeSource = async (event) => {
    const nextSource = event.target.value;
    try {
      const response = await aiEngineFetch('/switch_camera', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: nextSource }),
      }, engineBase());
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Camera source could not be switched.');
      setSource(data.mode);
      reloadFeed();
      showAlert('Camera Switched', `Now showing: ${getCameraSourceLabel(data.mode, sourceLabels)}.`);
    } catch (error) {
      showAlert('Switch Failed', error.message || 'Could not reach Python engine to switch camera.', 'error');
    }
  };

  const syncAI = async () => {
    setIsSyncing(true);
    try {
      const response = await aiEngineFetch('/refresh_ai', { method: 'POST' }, engineBase());
      if (response.ok) showAlert('Sync Complete', 'The AI memory now matches the database.');
      else showAlert('Sync Failed', "The camera engine couldn't finish. Try again.", 'error');
    } catch {
      showAlert('Engine Offline', 'Could not connect to the Python AI Engine.', 'error');
    } finally {
      setIsSyncing(false);
    }
  };

  const toggleFullScreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen();
      return;
    }
    containerRef.current.requestFullscreen().catch((error) => showAlert('Fullscreen Error', error.message, 'error'));
  };

  return {
    connectionState, streamUrl, source, sources, sourceLabels, fps, isConnected, statusError, engineOnline, gestureEnabled,
    viaInternet, isSyncing, alertDialog, containerRef, feedRef,
    reconnect, onFeedLoad, onFeedError, changeSource, syncAI, toggleFullScreen, showAlert, closeAlert,
  };
}
