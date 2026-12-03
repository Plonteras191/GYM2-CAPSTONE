import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiChevronDown, FiMoreHorizontal } from 'react-icons/fi';

const MENU_WIDTH = 264;

/**
 * A "⋯" button (or "More ▾" with buttonLabel) that opens a short list of
 * less common actions.
 * items: [{ label, hint, icon: Icon, onClick, tone: 'danger' | undefined, disabled }]
 * The list is placed on the page itself (a portal), so a table cannot cut it
 * off or pass on its text styles.
 */
export default function MoreMenu({ label, items, buttonLabel = '' }) {
  const [position, setPosition] = useState(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const isOpen = position !== null;

  const open = () => {
    const box = buttonRef.current.getBoundingClientRect();
    const height = items.length * 64 + 12;
    const below = box.bottom + 6 + height <= window.innerHeight - 8;
    setPosition({
      left: Math.max(8, Math.min(box.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)),
      ...(below ? { top: box.bottom + 6 } : { bottom: window.innerHeight - box.top + 6 }),
    });
  };
  const close = () => setPosition(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    menuRef.current?.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    // Close when the page scrolls the button away (not for tiny shifts).
    const startTop = buttonRef.current?.getBoundingClientRect().top ?? 0;
    const onScroll = () => {
      if (Math.abs((buttonRef.current?.getBoundingClientRect().top ?? 0) - startTop) > 4) close();
    };
    const onPointerDown = (event) => {
      if (!menuRef.current?.contains(event.target) && !buttonRef.current?.contains(event.target)) close();
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        close();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [isOpen]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        onClick={() => (isOpen ? close() : open())}
        className="press btn-step inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-panel px-2.5 text-sm font-semibold text-ink-2 hover:text-ink"
      >
        {buttonLabel ? (
          <>
            {buttonLabel}
            <FiChevronDown size={15} aria-hidden="true" className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
          </>
        ) : <FiMoreHorizontal size={17} aria-hidden="true" />}
      </button>
      {isOpen && createPortal(
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          className="animate-in fade-in zoom-in-95 fixed z-[90] rounded-xl border border-line bg-panel p-1.5 text-left shadow-[0_16px_40px_-12px_rgb(13_13_13/0.35)]"
          style={{ width: MENU_WIDTH, ...position }}
        >
          {items.map(({ label: itemLabel, hint, icon: Icon, onClick, tone, disabled }) => (
            <button
              key={itemLabel}
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => { close(); onClick(); }}
              className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-50 ${tone === 'danger' ? 'hover:bg-negative-soft focus-visible:bg-negative-soft' : 'hover:bg-hover focus-visible:bg-hover'} focus-visible:outline-none`}
            >
              {Icon && <Icon size={16} aria-hidden="true" className={`mt-0.5 shrink-0 ${tone === 'danger' ? 'text-negative' : 'text-ink-2'}`} />}
              <span className="min-w-0">
                <span className={`block text-sm font-semibold ${tone === 'danger' ? 'text-negative' : 'text-ink'}`}>{itemLabel}</span>
                {hint && <span className="mt-0.5 block text-[12.5px] normal-case leading-snug text-muted">{hint}</span>}
              </span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
