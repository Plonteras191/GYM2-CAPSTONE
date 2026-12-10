/**
 * A short list of filter choices shown as one row of buttons, so every option
 * and its count is visible without opening a dropdown.
 * `compact` fits three choices into a narrow side panel.
 * On a phone, four or more choices sit in an even two-column grid (instead of
 * one choice left alone on a second line); three or fewer stay one row. From
 * tablet width they are always one row.
 * options: [{ value, label, count?, dot? }]  (dot = a Tailwind bg class)
 */
export default function SegmentedFilter({ label, options, value, onChange, compact = false, className = '' }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`rounded-xl border border-line bg-field p-1 ${
        options.length > 3 ? 'grid grid-cols-2 gap-1 sm:inline-flex sm:gap-0' : 'inline-flex'
      } ${className}`}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`press flex min-h-9 items-center justify-center gap-2 whitespace-nowrap rounded-lg font-semibold ${
              compact ? 'flex-auto px-1 text-xs min-[400px]:text-[13px]' : 'flex-1 px-3.5 text-sm'
            } ${
              active
                ? 'bg-panel text-ink shadow-[0_1px_2px_rgb(13_13_13/0.08),0_0_0_1px_var(--ui-line)]'
                : 'text-muted hover:bg-hover hover:text-ink'
            }`}
          >
            {option.dot && <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${option.dot}`} />}
            {option.label}
            {option.count != null && (
              <span className={`rounded-full px-1.5 text-xs tabular-nums transition-colors ${active ? 'bg-hover text-ink-2' : 'text-muted'}`}>
                {Number(option.count).toLocaleString()}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
