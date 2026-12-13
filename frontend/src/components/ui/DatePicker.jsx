import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiCalendar, FiChevronLeft, FiChevronRight } from 'react-icons/fi';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const YEARS_PER_PAGE = 12;
const POPUP_WIDTH = 280;
// Height of the tallest step (the days: 6 weeks) and of the Today / Clear row
// under it. The calendar opens above the field when this does not fit below,
// so it never flips side between steps.
const DAYS_HEIGHT = 300;
const FOOTER_HEIGHT = 44;
const ERROR_RING = '!border-negative !ring-2 !ring-negative/20';

const pad = number => String(number).padStart(2, '0');
const dateKey = (year, month, day) => `${year}-${pad(month)}-${pad(day)}`;
/** Months counted from year 0, so two months compare with < and >. */
const monthNumber = (year, month) => year * 12 + month - 1;
const fromMonthNumber = number => ({ year: Math.floor(number / 12), month: (number % 12) + 1 });

/** { year, month, day } from 'YYYY-MM-DD', or null. */
function splitDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null;
}

/** "Sep 14, 1998" (month 'short') or "September 14, 1998" (month 'long'). */
const formatDate = (date, month) => new Date(date.year, date.month - 1, date.day)
  .toLocaleDateString('en-US', { month, day: 'numeric', year: 'numeric' });

function today() {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

/** The 6 weeks shown for a month, Sunday first, with the days around it. */
function sixWeeks(year, month) {
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(year, month - 1, 1 - firstWeekday + index);
    return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
  });
}

/**
 * One year, month or day. The chosen one is filled black (cyan in dark mode);
 * today has a thin ring; days of the month before and after are light grey.
 */
function Cell({ selected = false, outside = false, current = false, className = '', ...props }) {
  const tone = selected
    ? 'bg-brand-dark font-semibold text-brand-white dark:bg-brand-gold dark:text-brand-dark'
    : `${outside ? 'text-muted' : 'font-medium text-ink'} enabled:hover:bg-hover ${current ? 'ring-1 ring-inset ring-line-strong' : ''}`;
  return (
    <button
      type="button"
      data-cell=""
      data-main={outside ? undefined : ''}
      data-today={current ? '' : undefined}
      aria-pressed={selected}
      className={`rounded-lg tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-35 ${tone} ${className}`}
      {...props}
    />
  );
}

/**
 * The ‹ › buttons: the field border, field fill and full-strength ink with a
 * thicker arrow, so they stand out in light and dark mode. When there is
 * nowhere to go they stay visible as a faded outline.
 */
function NavButton({ label, direction, ...props }) {
  const Arrow = direction === 'left' ? FiChevronLeft : FiChevronRight;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-field text-ink transition-colors enabled:hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:border-line disabled:bg-transparent disabled:text-muted disabled:opacity-60"
      {...props}
    >
      <Arrow aria-hidden="true" size={18} strokeWidth={2.5} />
    </button>
  );
}

/**
 * A date field in the app's own style, in place of the browser's grey
 * calendar: one field that opens a small calendar card, after a Dribbble
 * picker the owner liked (Dec 2026). The card has three steps: days, months
 * and years. The title goes up a step, choosing comes back down, and a day
 * closes it. value and onChange use 'YYYY-MM-DD'; Clear sends ''.
 *
 * startView 'day' opens on the month of the date (or this month); 'year'
 * opens on the years, newest first, for a date of birth. Dates outside min
 * and max are greyed out. label names the field for screen readers and the
 * messages ("Start date"). A hidden select keeps the form's own check: an
 * empty required date, or a saved one outside min and max, blocks saving.
 * A form with its own messages (the member form) shows them; in other forms
 * the message appears under the field.
 */
export default function DatePicker({
  value = '',
  onChange,
  min = '',
  max = '',
  name,
  required = false,
  disabled = false,
  label = 'Date',
  placeholder = 'Choose a date',
  startView = 'day',
  yearNote = '',
  invalidText = '',
  clearable = !required,
  showToday = startView === 'day',
  className = '',
  containerClassName = '',
  ...props
}) {
  const now = today();
  const todayKey = dateKey(now.year, now.month, now.day);
  const savedDate = String(value || '').slice(0, 10);
  const selected = splitDate(savedDate);
  const minKey = splitDate(min) ? String(min).slice(0, 10) : '';
  const maxKey = splitDate(max) ? String(max).slice(0, 10) : '';
  // With no min or max the calendar still ends somewhere: 100 years back and
  // 10 ahead (further if the saved date is further).
  const lowest = splitDate(minKey) ?? { year: Math.min(now.year - 100, selected?.year ?? now.year), month: 1, day: 1 };
  const highest = splitDate(maxKey) ?? { year: Math.max(now.year + 10, selected?.year ?? now.year), month: 12, day: 31 };
  const firstMonth = monthNumber(lowest.year, lowest.month);
  const lastMonth = monthNumber(highest.year, highest.month);
  // The years run newest first, from this year (or the newest allowed one)
  // back to the oldest allowed one (owner's request).
  const newestShown = Math.max(now.year, highest.year);
  const lastPage = Math.max(0, Math.floor((newestShown - lowest.year) / YEARS_PER_PAGE));
  const pageOf = year => Math.min(lastPage, Math.max(0, Math.floor((newestShown - year) / YEARS_PER_PAGE)));
  const isOutside = key => Boolean((minKey && key < minKey) || (maxKey && key > maxKey));
  const outOfRange = Boolean(selected) && isOutside(savedDate);
  const rangeText = minKey && maxKey ? `from ${formatDate(lowest, 'long')} to ${formatDate(highest, 'long')}`
    : minKey ? `on or after ${formatDate(lowest, 'long')}` : `on or before ${formatDate(highest, 'long')}`;
  const problem = outOfRange ? (invalidText || `Choose a date ${rangeText}.`)
    : required && !selected ? `Choose the ${label.toLowerCase()}.` : '';
  const canClear = clearable && Boolean(savedDate);

  const [isOpen, setIsOpen] = useState(false);
  const [view, setView] = useState(startView); // 'year', 'month' or 'day'
  const [page, setPage] = useState(0); // 0 = the newest 12 years
  const [shown, setShown] = useState(() => ({ year: now.year, month: now.month }));
  const [position, setPosition] = useState(null);
  const [ownMessage, setOwnMessage] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const popupRef = useRef(null);
  const hiddenRef = useRef(null);
  const errorId = useId();
  const open = isOpen && !disabled;
  // The message under the field, after a save was blocked, until the date is fixed.
  const errorText = ownMessage && !disabled ? problem : '';

  useEffect(() => {
    hiddenRef.current?.setCustomValidity(outOfRange ? problem : '');
  }, [outOfRange, problem]);

  // Each time it opens: on the saved date, or this month (inside min and max).
  const openPicker = () => {
    const startMonth = startView === 'year'
      ? { year: highest.year, month: highest.month }
      : fromMonthNumber(Math.min(lastMonth, Math.max(firstMonth, monthNumber(now.year, now.month))));
    setView(startView);
    setPage(selected ? pageOf(selected.year) : 0);
    setShown(selected ? { year: selected.year, month: selected.month } : startMonth);
    setIsOpen(true);
  };
  const closePicker = () => {
    setIsOpen(false);
    triggerRef.current?.focus();
  };
  const choose = key => {
    onChange?.(key);
    closePicker();
  };

  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = event => {
      if (!rootRef.current?.contains(event.target) && !popupRef.current?.contains(event.target)) setIsOpen(false);
    };
    const handleKeyDown = event => {
      if (event.key !== 'Escape') return;
      setIsOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  // The calendar floats above the page (a portal, so a scroll box cannot cut
  // it off) and opens upward when there is no room below.
  const tallest = DAYS_HEIGHT + (showToday || clearable ? FOOTER_HEIGHT : 0);
  useLayoutEffect(() => {
    if (!open) { setPosition(null); return undefined; }
    const place = () => {
      const box = triggerRef.current?.getBoundingClientRect();
      if (!box) return;
      const gap = 6;
      const edge = 8;
      const width = Math.min(POPUP_WIDTH, window.innerWidth - edge * 2);
      const roomBelow = window.innerHeight - box.bottom - gap - edge;
      const roomAbove = box.top - gap - edge;
      const openUp = roomBelow < tallest && roomAbove > roomBelow;
      // Lined up with the field's left edge, or its right edge when the field
      // is on the right half of the screen, so the card stays over the form.
      const alignRight = box.left + box.width / 2 > window.innerWidth / 2;
      setPosition({
        left: Math.min(Math.max(edge, alignRight ? box.right - width : box.left), window.innerWidth - edge - width),
        width,
        maxHeight: openUp ? roomAbove : roomBelow,
        ...(openUp ? { bottom: window.innerHeight - box.top + gap } : { top: box.bottom + gap }),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, tallest]);

  // The chosen item (or today, or the first one) gets the focus when the
  // calendar opens and at each step, so the arrow keys work straight away.
  const placed = Boolean(position);
  useEffect(() => {
    if (!open || !placed) return;
    const popup = popupRef.current;
    const target = popup?.querySelector('[data-cell][aria-pressed="true"]:not(:disabled)')
      ?? popup?.querySelector('[data-cell][data-today]:not(:disabled)')
      ?? popup?.querySelector('[data-cell][data-main]:not(:disabled)');
    target?.focus({ preventScroll: true });
  }, [open, placed, view]);

  const moveFocus = (event, columns) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
    if (!step) return;
    const cells = [...event.currentTarget.querySelectorAll('[data-cell]')];
    let index = cells.indexOf(document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    for (index += step; index >= 0 && index < cells.length; index += step) {
      if (!cells[index].disabled) {
        cells[index].focus();
        return;
      }
    }
  };

  const shiftMonth = delta => setShown(fromMonthNumber(monthNumber(shown.year, shown.month) + delta));
  const titleClass = 'rounded-md px-2 py-1 text-sm font-semibold tabular-nums text-ink';
  const titleButtonClass = `${titleClass} transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus`;
  const footerButtonClass = 'h-8 rounded-lg px-3 text-[13px] font-semibold text-ink-2 transition-colors enabled:hover:bg-hover enabled:hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-40';
  const bigGrid = 'grid grid-cols-3 gap-1.5';

  let header;
  let body;
  if (view === 'year') {
    // Newest first, so › (like the reading order) goes to older years.
    const years = Array.from({ length: YEARS_PER_PAGE }, (_, index) => newestShown - page * YEARS_PER_PAGE - index);
    header = (
      <>
        <NavButton label="Newer years" direction="left" disabled={page <= 0} onClick={() => setPage(page - 1)} />
        <span className={titleClass}>{years[0]} – {years.at(-1)}</span>
        <NavButton label="Older years" direction="right" disabled={page >= lastPage} onClick={() => setPage(page + 1)} />
      </>
    );
    body = (
      <div onKeyDown={event => moveFocus(event, 3)} className={bigGrid}>
        {years.map(year => (
          <Cell
            key={year}
            selected={selected?.year === year}
            disabled={year < lowest.year || year > highest.year}
            onClick={() => { setShown({ ...shown, year }); setView('month'); }}
            className="h-10 text-sm"
          >
            {year}
          </Cell>
        ))}
      </div>
    );
  } else if (view === 'month') {
    header = (
      <>
        <NavButton label="Previous year" direction="left" disabled={shown.year - 1 < lowest.year} onClick={() => setShown({ ...shown, year: shown.year - 1 })} />
        <button type="button" title="Choose another year" onClick={() => { setPage(pageOf(shown.year)); setView('year'); }} className={titleButtonClass}>{shown.year}</button>
        <NavButton label="Next year" direction="right" disabled={shown.year + 1 > highest.year} onClick={() => setShown({ ...shown, year: shown.year + 1 })} />
      </>
    );
    body = (
      <div onKeyDown={event => moveFocus(event, 3)} className={bigGrid}>
        {MONTHS.map((monthName, index) => {
          const month = index + 1;
          const number = monthNumber(shown.year, month);
          return (
            <Cell
              key={monthName}
              aria-label={`${monthName} ${shown.year}`}
              selected={selected?.year === shown.year && selected?.month === month}
              disabled={number < firstMonth || number > lastMonth}
              onClick={() => { setShown({ ...shown, month }); setView('day'); }}
              className="h-10 text-sm"
            >
              {monthName.slice(0, 3)}
            </Cell>
          );
        })}
      </div>
    );
  } else {
    const number = monthNumber(shown.year, shown.month);
    header = (
      <>
        <NavButton label="Previous month" direction="left" disabled={number - 1 < firstMonth} onClick={() => shiftMonth(-1)} />
        <button type="button" title="Choose another month" onClick={() => setView('month')} className={titleButtonClass}>{MONTHS[shown.month - 1]} {shown.year}</button>
        <NavButton label="Next month" direction="right" disabled={number + 1 > lastMonth} onClick={() => shiftMonth(1)} />
      </>
    );
    body = (
      <div onKeyDown={event => moveFocus(event, 7)} className="grid grid-cols-7 gap-0.5 text-center">
        {WEEKDAYS.map(weekday => (
          <span key={weekday} aria-hidden="true" className="flex h-7 items-center justify-center text-xs font-medium text-muted">{weekday}</span>
        ))}
        {sixWeeks(shown.year, shown.month).map(date => {
          const key = dateKey(date.year, date.month, date.day);
          return (
            <Cell
              key={key}
              outside={date.month !== shown.month}
              current={key === todayKey}
              aria-label={formatDate(date, 'long')}
              aria-current={key === todayKey ? 'date' : undefined}
              selected={savedDate === key}
              disabled={isOutside(key)}
              onClick={() => choose(key)}
              className="h-8 text-[13px]"
            >
              {date.day}
            </Cell>
          );
        })}
      </div>
    );
  }
  const hasFooter = view === 'day' && (showToday || canClear);

  return (
    <div className={containerClassName || undefined}>
      <div ref={rootRef} className="relative">
        <button
          {...props}
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${label}: ${selected ? formatDate(selected, 'long') : 'not chosen'}`}
          aria-invalid={errorText ? true : props['aria-invalid']}
          aria-describedby={errorText ? errorId : props['aria-describedby']}
          onClick={() => (open ? closePicker() : openPicker())}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' && !open) {
              event.preventDefault();
              openPicker();
            }
          }}
          className={`${className} flex items-center justify-between gap-1.5 text-left normal-case ${errorText ? ERROR_RING : ''}`}
        >
          {/* In a narrow field (about 92px of text) the small gap and icon
              keep "Choose a date" and any date whole. */}
          <span className={`min-w-0 flex-1 truncate ${selected ? '' : 'text-muted'}`}>{selected ? formatDate(selected, 'short') : placeholder}</span>
          <FiCalendar aria-hidden="true" size={15} className="shrink-0 text-muted" />
        </button>
        <select
          ref={hiddenRef}
          tabIndex={-1}
          aria-hidden="true"
          name={name}
          required={required}
          disabled={disabled}
          value={savedDate}
          onChange={() => {}}
          onFocus={() => triggerRef.current?.focus()}
          onInvalid={event => {
            // The member form shows its own messages and has handled it.
            if (event.nativeEvent.defaultPrevented) return;
            // No browser bubble on a hidden box: the message goes under the
            // field, and the field gets the focus unless the browser (or an
            // earlier date field) already points at another box with a problem.
            event.preventDefault();
            setOwnMessage(true);
            setTimeout(() => {
              if (!document.activeElement?.matches?.(':invalid, [aria-invalid="true"]')) triggerRef.current?.focus();
            });
          }}
          className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        >
          <option value="" />
          {savedDate && <option value={savedDate}>{savedDate}</option>}
        </select>
      </div>
      {errorText && (
        <p id={errorId} role="alert" className="mt-1 text-xs font-semibold text-negative">{errorText}</p>
      )}
      {open && createPortal(
        <div
          ref={popupRef}
          role="dialog"
          aria-label={`${label}: choose a date`}
          style={position || { top: -9999, left: -9999, width: POPUP_WIDTH }}
          className={`animate-in fade-in zoom-in-95 fixed z-200 overflow-y-auto rounded-2xl border border-line bg-panel shadow-[0_12px_32px_rgb(13_13_13/0.14)] dark:shadow-[0_12px_32px_rgb(0_0_0/0.5)] ${position?.bottom != null ? 'origin-bottom slide-in-from-bottom-2' : 'origin-top slide-in-from-top-2'}`}
        >
          <div className="flex items-center justify-between gap-1 border-b border-line p-2">{header}</div>
          <div className="p-2">{body}</div>
          {view === 'year' && yearNote && (
            <p className="px-3 pb-2.5 text-center text-xs text-muted">{yearNote}</p>
          )}
          {hasFooter && (
            <div className="flex items-center justify-between gap-2 border-t border-line px-2 py-1.5">
              {canClear
                ? <button type="button" onClick={() => choose('')} className={footerButtonClass}>Clear</button>
                : <span aria-hidden="true" />}
              {showToday && (
                <button type="button" disabled={isOutside(todayKey)} onClick={() => choose(todayKey)} className={footerButtonClass}>Today</button>
              )}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
