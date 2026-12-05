import { Component } from 'react';
import { FiAlertTriangle, FiRefreshCw } from 'react-icons/fi';
import Button from './Button';

/**
 * Catches a crash in the part of the screen it wraps and shows
 * "Something went wrong" with a Reload button, instead of a blank page.
 *
 * - `resetKey`: when it changes (e.g. the page address), the crash screen is
 *   cleared, so moving to another page from the menu works again.
 * - `fullScreen`: fills the whole window (used around the entire app).
 */
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Page crashed:', error, info?.componentStack);
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div
        role="alert"
        className={`flex flex-col items-center justify-center gap-4 p-8 text-center ${this.props.fullScreen ? 'min-h-dvh bg-canvas' : 'min-h-[60vh]'}`}
      >
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-warn-soft text-warn">
          <FiAlertTriangle size={26} aria-hidden="true" />
        </span>
        <div className="max-w-sm space-y-1.5">
          <h2 className="text-xl font-semibold text-ink">Something went wrong</h2>
          <p className="text-sm text-muted">
            This page stopped working. Reload to try again. Your saved records are not affected.
          </p>
        </div>
        <Button onClick={() => window.location.reload()} icon={<FiRefreshCw size={16} />}>
          Reload
        </Button>
      </div>
    );
  }
}
