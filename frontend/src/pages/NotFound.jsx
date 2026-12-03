import { Link } from 'react-router-dom';
import { FiArrowLeft, FiCompass } from 'react-icons/fi';

/** Shown for a web address that does not exist. */
export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-hover text-muted">
        <FiCompass size={26} aria-hidden="true" />
      </span>
      <div>
        <h2 className="text-xl font-semibold text-ink">Page not found</h2>
        <p className="mt-1.5 text-sm text-muted">There is no page at this address. It may have been typed wrong or moved.</p>
      </div>
      <Link
        to="/overview"
        className="press btn-step inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-gold px-5 text-sm font-semibold text-brand-dark hover:bg-brand-gold-500"
      >
        <FiArrowLeft size={16} aria-hidden="true" /> Back to Overview
      </Link>
    </div>
  );
}
