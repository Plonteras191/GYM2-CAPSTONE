import { Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiCheck, FiChevronDown } from 'react-icons/fi';

// The open list shows every option without a scrollbar when they fit on the
// screen (about 8 options); it scrolls only when more options are hidden below.
const LIST_MAX_HEIGHT = 420;

export default function StyledSelect({
  value = '',
  onChange,
  children,
  className = '',
  required = false,
  disabled = false,
  name,
  ...props
}) {
  const [isOpen, setIsOpen] = useState(false);
  const generatedId = useId();
  const listboxId = `styled-select-options-${generatedId}`;
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const optionRefs = useRef([]);
  const listRef = useRef(null);
  // Where the open list sits on screen. It floats above everything (a portal),
  // so a form's scroll box can never cut it off, and it opens upward when
  // there is no room below the box.
  const [listPosition, setListPosition] = useState(null);
  const options = Children.toArray(children)
    .filter(option => isValidElement(option) && option.type === 'option')
    .map(option => ({
      value: String(option.props.value ?? option.props.children ?? ''),
      label: option.props.children,
      // <option data-short="..."> shows a shorter text in the closed box (the list keeps the full text).
      shortLabel: option.props['data-short'],
      disabled: Boolean(option.props.disabled),
    }));
  const selectedIndex = options.findIndex(option => option.value === String(value));
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  useEffect(() => {
    if (!isOpen) return undefined;
    const handlePointerDown = event => {
      if (!rootRef.current?.contains(event.target) && !listRef.current?.contains(event.target)) setIsOpen(false);
    };
    const handleKeyDown = event => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) { setListPosition(null); return undefined; }
    const place = () => {
      const box = triggerRef.current?.getBoundingClientRect();
      if (!box) return;
      const gap = 6;
      const edge = 8;
      const roomBelow = window.innerHeight - box.bottom - gap - edge;
      const roomAbove = box.top - gap - edge;
      const wanted = Math.min(LIST_MAX_HEIGHT, (listRef.current?.scrollHeight || LIST_MAX_HEIGHT));
      const openUp = roomBelow < wanted && roomAbove > roomBelow;
      setListPosition({
        left: Math.max(edge, box.left),
        minWidth: box.width,
        maxWidth: window.innerWidth - Math.max(edge, box.left) - edge,
        maxHeight: Math.max(120, Math.min(LIST_MAX_HEIGHT, openUp ? roomAbove : roomBelow)),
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
  }, [isOpen]);

  // Focus moves once the list is placed, not each time it moves (scrolling).
  const listPlaced = Boolean(listPosition);
  useEffect(() => {
    if (isOpen && listPlaced) optionRefs.current[selectedIndex >= 0 ? selectedIndex : 0]?.focus({ preventScroll: true });
  }, [isOpen, selectedIndex, listPlaced]);

  const chooseOption = option => {
    if (option.disabled) return;
    onChange?.({ target: { value: option.value } });
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const moveFocus = (event, currentIndex) => {
    const enabledIndexes = options.reduce((indexes, option, index) => {
      if (!option.disabled) indexes.push(index);
      return indexes;
    }, []);
    if (enabledIndexes.length === 0) return;
    let position = enabledIndexes.indexOf(currentIndex);
    if (event.key === 'ArrowDown') position = (position + 1 + enabledIndexes.length) % enabledIndexes.length;
    else if (event.key === 'ArrowUp') position = (position - 1 + enabledIndexes.length) % enabledIndexes.length;
    else if (event.key === 'Home') position = 0;
    else if (event.key === 'End') position = enabledIndexes.length - 1;
    else return;
    event.preventDefault();
    optionRefs.current[enabledIndexes[position]]?.focus();
  };

  return (
    <div ref={rootRef} onClick={event => event.preventDefault()} className="relative w-full min-w-0">
      {required && (
        <select
          tabIndex={-1}
          aria-hidden="true"
          name={name}
          required
          value={String(value ?? '')}
          onChange={() => {}}
          onClick={event => event.preventDefault()}
          onFocus={() => triggerRef.current?.focus()}
          onInvalid={event => {
            event.preventDefault();
            triggerRef.current?.focus();
          }}
          className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        >
          {options.map(option => (
            <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>
          ))}
        </select>
      )}
      <button
        {...props}
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-required={required || undefined}
        disabled={disabled}
        onClick={() => setIsOpen(open => !open)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!isOpen) setIsOpen(true);
            else moveFocus(event, selectedIndex);
          }
        }}
        className={`${className} flex items-center justify-between gap-3 text-left normal-case`}
      >
        <span className="min-w-0 flex-1 truncate">{selectedOption?.shortLabel ?? selectedOption?.label}</span>
        <FiChevronDown aria-hidden="true" size={17} className={`shrink-0 text-muted transition-transform duration-300 ease-out-quint ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {isOpen && createPortal(
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          style={listPosition || { top: -9999, left: -9999 }}
          className={`animate-in fade-in zoom-in-95 fixed z-[200] w-max overflow-y-auto rounded-xl border border-line bg-panel p-1.5 shadow-[0_12px_32px_rgb(13_13_13/0.14)] dark:shadow-[0_12px_32px_rgb(0_0_0/0.5)] ${listPosition?.bottom != null ? 'origin-bottom slide-in-from-bottom-2' : 'origin-top slide-in-from-top-2'}`}
        >
          {options.map((option, index) => {
            const isSelected = option.value === String(value);
            return (
              <button
                key={`${option.value}-${index}`}
                ref={element => { optionRefs.current[index] = element; }}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={option.disabled}
                onClick={() => chooseOption(option)}
                onKeyDown={event => moveFocus(event, index)}
                className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm normal-case transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50 ${
                  isSelected
                    ? 'bg-accent-soft font-semibold text-ink'
                    : 'font-medium text-ink-2 hover:bg-hover hover:text-ink'
                }`}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {isSelected && <FiCheck aria-hidden="true" size={16} className="shrink-0 text-accent" />}
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </div>
  );
}
