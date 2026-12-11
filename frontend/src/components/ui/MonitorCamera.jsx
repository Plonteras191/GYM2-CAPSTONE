import { FiCamera, FiLoader, FiMaximize, FiRefreshCw, FiWifiOff } from 'react-icons/fi';
import { getCameraSourceLabel } from '../../utils/cameraSourceLabel';
import StyledSelect from './StyledSelect';
import { formatNumber } from '../../utils/numberFormat';
import { ON_TOUCH_DEVICE } from '../../utils/aiEngine';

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
  const isLive = camera.connectionState === 'LIVE';
  const online = camera.engineOnline;
  return (
    <>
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
              {camera.engineOnline !== false ? 'Camera Not Connected'
                : ON_TOUCH_DEVICE ? 'Live video unavailable' : 'Python Engine Offline'}
            </p>
            <p className="mt-1 text-xs font-medium">
              {camera.engineOnline !== false ? 'Check the camera stream URL, credentials, and network.'
                : ON_TOUCH_DEVICE ? 'The engine on the gym laptop is off, or remote viewing is not turned on. The list on this page still updates.'
                  : 'Start the engine on the gym laptop and wait for it to finish loading.'}
            </p>
            <button type="button" onClick={camera.reconnect} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/20">
              <FiRefreshCw size={14} /> Retry now
            </button>
          </div>
        )}
      </div>

      {/* Tablet and desktop: the controls on the video. A phone has them under it. */}
      <div className="absolute bottom-0 left-0 right-0 z-10 hidden items-end justify-end bg-gradient-to-t from-black/90 via-black/60 to-transparent p-3 sm:flex md:p-5">
        <div className="flex items-center gap-2 md:gap-3">
          <div className="flex min-w-40 items-center gap-1.5 rounded-lg border border-white/10 bg-white/10 pl-2.5 text-white shadow-sm backdrop-blur-md md:min-w-48 md:rounded-xl md:pl-3.5" title="Select video source">
            <FiCamera className="size-4 shrink-0 text-brand-gold md:size-5" aria-hidden="true" />
            {/* Same dropdown as the rest of the app (not the browser's own list). */}
            <StyledSelect value={camera.source} onChange={camera.changeSource} disabled={camera.sources.length === 0} aria-label="Video source" className="min-h-9 w-full bg-transparent pr-2.5 text-xs font-bold text-white focus:outline-none disabled:opacity-60 md:min-h-11 md:pr-3.5 md:text-sm">
              {camera.sources.length === 0 && <option value="">No camera yet</option>}
              {camera.sources.map((source) => (
                <option key={source} value={source}>{getCameraSourceLabel(source, camera.sourceLabels)}</option>
              ))}
            </StyledSelect>
          </div>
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

    {/* Phone: camera choice and buttons under the video, so nothing covers the
        picture, and the engine status in one line. */}
    <div className="-mt-1 space-y-1.5 sm:hidden">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line-strong bg-panel pl-3" title="Select video source">
          <FiCamera className="size-4 shrink-0 text-accent" aria-hidden="true" />
          <StyledSelect value={camera.source} onChange={camera.changeSource} disabled={camera.sources.length === 0} aria-label="Video source" className="min-h-10 w-full bg-transparent pr-3 text-sm font-semibold text-ink focus:outline-none disabled:opacity-60">
            {camera.sources.length === 0 && <option value="">No camera yet</option>}
            {camera.sources.map((source) => (
              <option key={source} value={source}>{getCameraSourceLabel(source, camera.sourceLabels)}</option>
            ))}
          </StyledSelect>
        </div>
        <button type="button" onClick={camera.syncAI} disabled={camera.isSyncing} title="Force AI Memory Sync" aria-label="Force AI Memory Sync" className="press flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-panel text-ink-2 hover:text-ink disabled:opacity-60">
          <FiRefreshCw size={17} className={camera.isSyncing ? 'animate-spin' : ''} />
        </button>
        <button type="button" onClick={camera.toggleFullScreen} title="Full screen" aria-label="Full screen" className="press flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-panel text-ink-2 hover:text-ink">
          <FiMaximize size={17} />
        </button>
      </div>
      <p className="flex items-center gap-2 px-1 text-xs text-muted">
        <span aria-hidden="true" className={`h-2 w-2 rounded-full ${online ? 'bg-positive' : online === null ? 'bg-line-strong' : 'bg-negative'}`} />
        <span className={`font-semibold ${online ? 'text-positive' : online === null ? 'text-muted' : 'text-negative'}`}>
          Engine {online === null ? 'checking' : online ? 'online' : 'offline'}
        </span>
        {isLive && camera.fps !== null && <span className="tabular-nums">· {formatNumber(camera.fps, { maximumFractionDigits: 1 })} fps</span>}
        {online && camera.viaInternet && <span>· over the internet</span>}
      </p>
    </div>
    </>
  );
}

/** Camera speed, engine and source, at the bottom of the side panel. */
export function MonitorStatus({ camera, children }) {
  const isLive = camera.connectionState === 'LIVE';
  const online = camera.engineOnline;

  return (
    // Phone: hidden (the status is under the video instead).
    <footer className="hidden flex-shrink-0 border-t border-line bg-field p-3 sm:block">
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
          {!camera.statusError && camera.viaInternet && ' · over the internet'}
        </span>
      </div>
      {children}
    </footer>
  );
}
