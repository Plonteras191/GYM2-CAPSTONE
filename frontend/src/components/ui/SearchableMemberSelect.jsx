import React from 'react';
import { FiCheck, FiChevronDown } from 'react-icons/fi';

export default function SearchableMemberSelect({
  members = [],
  value,
  onChange,
  placeholder = 'Type member name',
  required = false,
  fallbackMember = null,
  selectedLabel = '',
  // Optional: a short tag beside a name, e.g. "Until Dec 20".
  describeMember = null,
  disabled = false,
}) {
  const [query, setQuery] = React.useState('');
  const [isOpen, setIsOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const listboxId = `member-search-options-${React.useId()}`;
  const skipSyncRef = React.useRef(false);
  const lastValueRef = React.useRef(value);

  const memberOptions = React.useMemo(() => {
    if (!fallbackMember || members.some(member => String(member.id) === String(fallbackMember.id))) {
      return members;
    }
    return [...members, fallbackMember];
  }, [fallbackMember, members]);

  React.useEffect(() => {
    if (skipSyncRef.current) {
      skipSyncRef.current = false;
      lastValueRef.current = value;
      return;
    }

    const selectedMember = memberOptions.find(member => String(member.id) === String(value));
    if (selectedMember) {
      setQuery(`${selectedMember.first_name} ${selectedMember.last_name}`.trim());
    } else if (selectedLabel && lastValueRef.current === value) {
      setQuery(selectedLabel);
    } else if (lastValueRef.current) {
      setQuery('');
    }
    lastValueRef.current = value;
  }, [memberOptions, selectedLabel, value]);

  const fullName = member => `${member.first_name} ${member.last_name}`.trim();
  // A name, or a member ID ("12" or "#12").
  const normalizedQuery = query.trim().toLowerCase();
  const idQuery = normalizedQuery.replace(/^#/, '');
  const matchingMembers = memberOptions
    .filter(member => fullName(member).toLowerCase().includes(normalizedQuery)
      || (/^\d+$/.test(idQuery) && String(member.id) === idQuery))
    .slice(0, 8);
  // Names that more than one member has: staff must pick by ID.
  const sharedNames = React.useMemo(() => {
    const seen = new Map();
    memberOptions.forEach(member => {
      const key = fullName(member).toLowerCase();
      seen.set(key, (seen.get(key) || 0) + 1);
    });
    return new Set([...seen].filter(([, count]) => count > 1).map(([key]) => key));
  }, [memberOptions]);

  const chooseMember = member => {
    skipSyncRef.current = true;
    lastValueRef.current = member.id;
    setQuery(`${member.first_name} ${member.last_name}`.trim());
    setIsOpen(false);
    onChange(String(member.id));
  };

  const handleChange = event => {
    const nextQuery = event.target.value;
    setQuery(nextQuery);
    setActiveIndex(0);
    setIsOpen(true);
    // Typing a full name picks that member only when no one else has it.
    const exactMatches = memberOptions.filter(member =>
      `${member.first_name} ${member.last_name}`.trim().toLowerCase() === nextQuery.trim().toLowerCase()
    );
    if (exactMatches.length === 1) {
      chooseMember(exactMatches[0]);
    } else {
      skipSyncRef.current = true;
      lastValueRef.current = '';
      onChange('');
    }
  };

  const handleKeyDown = event => {
    if (event.key === 'ArrowDown' && matchingMembers.length) {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex(index => (index + 1) % matchingMembers.length);
    } else if (event.key === 'ArrowUp' && matchingMembers.length) {
      event.preventDefault();
      setActiveIndex(index => (index - 1 + matchingMembers.length) % matchingMembers.length);
    } else if (event.key === 'Enter' && isOpen && matchingMembers[activeIndex]) {
      event.preventDefault();
      chooseMember(matchingMembers[activeIndex]);
    } else if (event.key === 'Escape') {
      setIsOpen(false);
    }
  };

  return (
    <div className="relative">
      <div className="relative">
        <input
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          autoComplete="off"
          required={required}
          disabled={disabled}
          value={query}
          onFocus={() => setIsOpen(true)}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={() => window.setTimeout(() => setIsOpen(false), 120)}
          placeholder={placeholder}
          className="w-full rounded-xl border border-line bg-panel py-2.5 pl-4 pr-10 font-medium text-ink shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-focus/25 focus:border-focus disabled:cursor-not-allowed disabled:bg-hover disabled:text-ink-2 dark:border-line dark:bg-field dark:text-ink"
        />
        <FiChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" size={16} />
      </div>
      {isOpen && !disabled && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-40 mt-2 max-h-60 w-full overflow-y-auto rounded-xl border border-line bg-hover p-1.5 shadow-xl shadow-neutral-900/10 dark:border-line dark:bg-field dark:shadow-black/40"
        >
          {matchingMembers.length ? matchingMembers.map((member, index) => {
            const name = `${member.first_name} ${member.last_name}`.trim();
            const tag = describeMember?.(member);
            const isShared = sharedNames.has(name.toLowerCase());
            return (
              <button
                key={member.id}
                type="button"
                role="option"
                aria-selected={String(member.id) === String(value)}
                onMouseDown={event => event.preventDefault()}
                onClick={() => chooseMember(member)}
                onMouseEnter={() => setActiveIndex(index)}
                className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                  String(member.id) === String(value)
                    ? 'bg-line font-semibold text-ink dark:bg-hover dark:text-ink'
                    : index === activeIndex
                      ? 'bg-hover font-medium text-ink dark:bg-hover dark:text-ink'
                      : 'font-medium text-ink-2 hover:bg-hover dark:text-ink-2 dark:hover:bg-hover'
                }`}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {name}
                    <span className={`ml-2 tabular-nums text-xs ${isShared ? 'font-semibold text-ink' : 'text-muted'}`}>#{member.id}</span>
                    {isShared && <span className="ml-1.5 text-xs font-normal normal-case text-muted">same name, check the ID</span>}
                  </span>
                  {tag && (
                    <span className="shrink-0 rounded-full bg-panel px-2 py-0.5 text-xs font-medium text-muted dark:bg-hover">{tag}</span>
                  )}
                  {String(member.id) === String(value) && (
                    <FiCheck aria-hidden="true" size={16} className="shrink-0 text-ink dark:text-muted" />
                  )}
                </button>
            );
          }) : (
            <p className="px-3 py-2 text-sm text-muted">
              {query.trim() ? 'No matching members found.' : 'No members available.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
