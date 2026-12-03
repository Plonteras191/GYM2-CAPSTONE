import React from 'react';
import { FiAlertTriangle, FiRefreshCw } from 'react-icons/fi';

/**
 * Shown when a page could not load its data (for example the backend is off),
 * so staff do not read empty lists or ₱0 as real numbers.
 * hasOldData: the page still shows what it loaded earlier.
 */
export default function LoadErrorBanner({ show, hasOldData = false, onRetry, isRetrying = false }) {
  if (!show) return null;

  return (
    <div role="alert" className="flex flex-col gap-3 rounded-xl border border-negative/40 bg-negative-soft p-4 text-sm text-ink sm:flex-row sm:items-center sm:justify-between">
      <span className="flex items-start gap-3">
        <FiAlertTriangle size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-negative" />
        <span>
          <span className="block font-semibold">The latest data could not be loaded.</span>
          <span className="mt-0.5 block text-ink-2">
            {hasOldData
              ? 'What you see was loaded earlier and may be out of date.'
              : 'Nothing could be shown, so zeros and empty lists on this page are not real.'}
            {' '}Check that the system is running (the backend), then press Retry.
          </span>
        </span>
      </span>
      <button
        type="button"
        onClick={onRetry}
        disabled={isRetrying}
        className="press btn-step inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-line-strong bg-panel px-4 text-sm font-semibold text-ink hover:bg-field disabled:opacity-60"
      >
        <FiRefreshCw size={15} aria-hidden="true" className={isRetrying ? 'animate-spin' : ''} />
        {isRetrying ? 'Retrying…' : 'Retry'}
      </button>
    </div>
  );
}
