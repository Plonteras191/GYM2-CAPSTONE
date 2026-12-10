import { Link } from 'react-router-dom';
import { FiArrowUpRight } from 'react-icons/fi';
import { useCountUp } from '../../hooks/useCountUp';

/** Marker colours, one per brand hue. */
const MARKERS = {
  gold: 'bg-brand-gold',
  red: 'bg-brand-red dark:bg-brand-red-300',
  crimson: 'bg-brand-crimson dark:bg-brand-crimson-300',
  orange: 'bg-brand-orange dark:bg-brand-orange-300',
  slate: 'bg-brand-slate dark:bg-night-muted',
};

/**
 * A row of key figures, each in its own bordered card. Cells with `to` are
 * links and answer the pointer.
 */
export function StatStrip({ children, columns = 'lg:grid-cols-4', index = 0, className = '' }) {
  return (
    <div
      className={`rise grid grid-cols-2 gap-2 sm:gap-3 ${columns} ${className}`}
      style={{ '--i': index }}
    >
      {children}
    </div>
  );
}

/**
 * `hint` is a plain-language line under the figure ("All payments, all time")
 * so the number reads without a manual.
 */
export function StatCell({ label, value, format = (v) => v, hint, to, state, tone = 'slate', isLoading = false, className = '', compact = false, shortLabel }) {
  // A preformatted string (e.g. "₱ 12,000" from the reports API) is shown as is.
  const numeric = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));
  const counted = useCountUp(numeric ? Number(value) : 0, { enabled: !isLoading && numeric });
  const shown = numeric ? format(counted) : value;

  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-start gap-2 text-[13px] font-medium text-ink-2">
          <span aria-hidden="true" className={`mt-1 h-2 w-2 shrink-0 rounded-xs ${MARKERS[tone] || MARKERS.slate}`} />
          {shortLabel ? (
            // Phone: a shorter name, so the card stays one line high.
            <>
              <span className="capitalize leading-tight max-sm:text-[12.5px] sm:hidden">{shortLabel}</span>
              <span className="hidden capitalize leading-tight sm:inline">{label}</span>
            </>
          ) : (
            <span className="capitalize leading-tight max-sm:text-[12.5px]">{label}</span>
          )}
        </span>
        {to && (
          <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted sm:h-7 sm:w-7 transition-colors duration-150 group-hover:bg-panel group-hover:text-ink">
            <FiArrowUpRight size={16} className="transition-transform duration-150 ease-out-quint group-hover:-translate-y-[3px] group-hover:translate-x-[3px]" />
          </span>
        )}
      </div>
      <div className="min-w-0">
        {isLoading ? (
          <span className="skeleton h-10 w-3/4 max-w-40" aria-label="Loading" />
        ) : (
          // `compact` is for a word value (e.g. a package name): smaller text, up to two lines.
          <span
            title={compact ? String(shown) : undefined}
            className={compact
              ? 'line-clamp-2 block font-display text-[clamp(1.1rem,1.5vw,1.5rem)] font-medium leading-tight tracking-[-0.02em] text-ink'
              : `block font-display text-[1.35rem] font-medium leading-none tracking-[-0.03em] text-ink wrap-anywhere sm:text-[clamp(1.35rem,2.4vw,2.5rem)]`}
          >
            {shown}
          </span>
        )}
        {/* Phone: the label is enough; the hint shows from tablet width. */}
        {hint && <span className="mt-2 hidden text-[13px] text-muted sm:block">{hint}</span>}
      </div>
    </>
  );

  // Phones get a smaller card (less padding, smaller figure), so the page below shows sooner.
  const base = `flex min-w-0 flex-col justify-between gap-2 rounded-xl p-3 border border-edge bg-panel sm:rounded-2xl sm:min-h-32 sm:gap-5 sm:p-4 shadow-[0_1px_2px_rgb(13_13_13/0.06),0_4px_12px_rgb(13_13_13/0.05)] dark:shadow-none sm:p-5 min-[360px]:max-lg:[&:last-child:nth-child(odd)]:col-span-2 ${className}`;

  if (!to) return <div className={base}>{body}</div>;

  return (
    <Link to={to} state={state} className={`group press ${base} hover:bg-hover `}>
      {body}
    </Link>
  );
}
