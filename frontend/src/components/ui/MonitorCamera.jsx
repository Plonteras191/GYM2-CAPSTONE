import { FiCamera, FiLoader, FiMaximize, FiRefreshCw, FiWifiOff } from 'react-icons/fi';
import { getCameraSourceLabel } from '../../utils/cameraSourceLabel';
import { formatNumber } from '../../utils/numberFormat';

/** A round-cornered button on top of the video. */
export function CameraButton({ label, children, ...props }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="rounded-lg border border-white/10 bg-white/10 p-2 text-white backdrop-blur-md transition-colors hover:bg-white/20 active:scale-95 md:rounded-xl md:p-3"
      {...props}
    >
      {children}
    </button>
  );
}

function ConnectionBadge({ state }) {
  if (state === 'CONNECTING') {
    return (
      <div className="flex items-center gap-1.5 md:gap-2">
        <FiLoader className="size-3 animate-spin text-brand-gold md:size-4" />
        <span className="hidden text-[10px] font-bold uppercase tracking-widest text-brand-gold sm:block md:text-xs">RECONNECTING...</span>
      </div>
    );
  }
  if (state === 'LIVE') {
    return (
      <div className="flex items-center gap-1.5 md:gap-2">
        <span className="relative flex h-2 w-2 md:h-2.5 md:w-2.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-red-300 opacity-75"></span>
          <span className="relative inline-flex h-2 w-2 rounded-full bg-brand-red-300 md:h-2.5 md:w-2.5"></span>
        </span>
        <span className="text-[10px] font-bold uppercase tracking-widest text-brand-red-300 md:text-xs">LIVE</span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1.5 md:gap-2">
      <div className="h-2 w-2 rounded-full bg-neutral-500 md:h-2.5 md:w-2.5"></div>
      <span className="text-[10px] font-bold uppercase tracking-widest text-muted md:text-xs">DISCONNECTED</span>
    </div>
  );
}

/** The live video with its status and controls. `children` adds buttons next to the camera choice. */
export function MonitorCamera({ camera, alt, children }) {
  return (
    <div ref={camera.containerRef} className="group relative flex aspect-video w-full flex-shrink-0 flex-col overflow-hidden rounded-2xl border border-line bg-black shadow-xl lg:aspect-auto lg:h-full lg:w-auto lg:min-w-0 lg:flex-1">
      <div className="pointer-events-none absolute left-0 right-0 top-0 z-10 flex items-start justify-end bg-gradient-to-b from-black/40 to-transparent p-3 md:p-5">
        <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/50 px-2 py-1 backdrop-blur-md md:gap-4 md:px-3 md:py-1.5">
          <ConnectionBadge state={camera.connectionState} />
        </div>
      </div>

      <div className="relative flex h-full w-full flex-1 items-center justify-center overflow-hidden bg-[#0a0a0a]">
        <img
          ref={camera.feedRef}
          src={camera.streamUrl}
          alt={alt}
          onLoad={camera.onFeedLoad}
          onError={camera.onFeedError}
          className={`absolute inset-0 z-0 h-full w-full object-cover transition-opacity duration-500 ${camera.connectionState === 'LIVE' ? 'opacity-100' : 'opacity-0'}`}
        />

        {camera.connectionState === 'CONNECTING' && (
          <div className="z-10 flex flex-col items-center justify-center gap-4 text-muted">
            <FiLoader size={48} className="animate-spin text-brand-gold" />
            <p className="text-xs font-bold uppercase tracking-widest">Connecting to camera...</p>
          </div>
        )}
        {camera.connectionState === 'DISCONNECTED' && (
          <div className="z-10 rounded-2xl border border-white/5 bg-black/40 p-4 text-center text-muted md:p-8">
            <FiWifiOff size={40} className="mx-auto mb-2 text-ink-2 opacity-90 md:mb-4" />
            <p className="text-sm font-bold text-neutral-200 md:text-lg">
              {camera.engineOnline === false ? 'Python Engine Offline' : 'Camera Not Connected'}
            </p>
            <p className="mt-1 text-xs font-medium">
              {camera.engineOnline === false
                ? 'Start gesture_engine.py and wait for it to finish loading.'
                : 'Check the camera stream URL, credentials, and network.'}
            </p>
            <button type="button" onClick={camera.reconnect} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/20">
              <FiRefreshCw size={14} /> Retry now
            </button>
          </div>
        )}
      </div>

      <div className="absolute bottom-0 left-0 right-0 z-10 flex items-end justify-end bg-gradient-to-t from-black/90 via-black/60 to-transparent p-3 md:p-5">
        <div className="flex items-center gap-2 md:gap-3">
          <label className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/10 px-2.5 py-2 text-[10px] font-bold uppercase tracking-wider text-white shadow-sm backdrop-blur-md md:rounded-xl md:px-3.5 md:py-2.5 md:text-xs" title="Select video source">
            <FiCamera className="size-4 text-brand-gold md:size-5" />
            <select value={camera.source} onChange={camera.changeSource} disabled={camera.sources.length === 0} aria-label="Video source" className="camera-source-select bg-transparent font-bold text-white focus:outline-none disabled:opacity-60">
              {camera.sources.length === 0 && <option value="" className="bg-neutral-900 text-white">No camera yet</option>}
              {camera.sources.map((source) => (
                <option key={source} value={source} className="bg-neutral-900 text-white">{getCameraSourceLabel(source, camera.sourceLabels)}</option>
              ))}
            </select>
          </label>
          {children}
          <CameraButton label="Force AI Memory Sync" onClick={camera.syncAI} disabled={camera.isSyncing}>
            <FiRefreshCw className={`size-4 md:size-5 ${camera.isSyncing ? 'animate-spin' : ''}`} />
          </CameraButton>
          <CameraButton label="Full screen" onClick={camera.toggleFullScreen}>
            <FiMaximize className="size-4 md:size-5" />
          </CameraButton>
        </div>
      </div>
    </div>
  );
}

/** Camera speed, engine and source, at the bottom of the side panel. */
export function MonitorStatus({ camera, children }) {
  const isLive = camera.connectionState === 'LIVE';
  const online = camera.engineOnline;

  return (
    <footer className="flex-shrink-0 border-t border-line bg-field p-3">
      <div className="flex items-center justify-between text-xs text-muted">
        <span>Camera FPS <span className={`font-semibold tabular-nums ${isLive ? 'text-ink-2' : 'text-muted'}`}>{isLive && camera.fps !== null ? formatNumber(camera.fps, { maximumFractionDigits: 1 }) : '--'}</span></span>
        <span className={`flex items-center gap-2 font-semibold ${online ? 'text-positive' : online === null ? 'text-muted' : 'text-negative'}`}>
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${online ? 'bg-positive' : online === null ? 'bg-line-strong' : 'bg-negative'}`} />
          API {online === null ? 'checking' : online ? 'online' : 'offline'}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-1 text-xs text-muted">
        <span>Source <span className="font-semibold text-ink-2">{camera.source ? getCameraSourceLabel(camera.source, camera.sourceLabels) : '—'}</span></span>
        <span>
          {camera.statusError ? 'Camera status unavailable' : camera.isConnected ? 'Camera connected' : 'Camera connecting / unavailable'}
        </span>
      </div>
      {children}
    </footer>
  );
}
