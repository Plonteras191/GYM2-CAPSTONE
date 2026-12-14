import { useState } from 'react';
import { FiCamera, FiCheck, FiPlus, FiSearch, FiX } from 'react-icons/fi';
import Pagination from '../../../components/ui/Pagination';
import StyledSelect from '../../../components/ui/StyledSelect';
import { exerciseTitle } from '../trainingProgram';
import ExerciseThumb from './ExerciseThumb';

const EXERCISES_PER_PAGE = 50;

/**
 * The exercises a coach can add to a day, with search and filters. Used by the
 * weekly plan and by Edit in the 30-day plan. `children` goes on top and says
 * which day the exercises are added to; `className` sets its width and whether
 * it shows (flex or hidden).
 */
export default function ExerciseLibrary({ exercises, isAdded, onAdd, dayName, uncountedNote, children, className = '' }) {
  const [search, setSearch] = useState('');
  const [bodyPart, setBodyPart] = useState('all');
  const [cameraOnly, setCameraOnly] = useState(false);
  const [page, setPage] = useState(1);

  const bodyPartOptions = [...new Set(exercises.map(ex => ex.body_part).filter(Boolean))].sort();
  const matching = exercises.filter(ex =>
    (bodyPart === 'all' || ex.body_part === bodyPart) &&
    (!cameraOnly || ex.gesture_class) &&
    [ex.name, ex.target, ex.body_part, ex.equipment]
      .some(value => value?.toLowerCase().includes(search.trim().toLowerCase()))
  );
  const shown = matching.slice((page - 1) * EXERCISES_PER_PAGE, page * EXERCISES_PER_PAGE);

  return (
    <div className={`min-h-0 min-w-0 flex-col overflow-y-auto border-line bg-field sm:overflow-hidden ${className}`}>
      <div className="shrink-0 space-y-2 border-b border-line bg-panel p-3">
        {/* 1. Which day the exercises go to. */}
        {children}

        {/* 2. Find an exercise. */}
        <div className="relative">
          <FiSearch size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            placeholder="Search name, muscle or equipment"
            aria-label="Search exercises"
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }}
            className="h-10 w-full rounded-lg border border-line bg-field pl-9 pr-9 text-sm text-ink outline-none placeholder:text-muted focus:border-focus focus:ring-2 focus:ring-focus/25"
          />
          {search && (
            <button type="button" onClick={() => { setSearch(''); setPage(1); }} aria-label="Clear search" className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:text-ink">
              <FiX size={14} />
            </button>
          )}
        </div>

        {/* 3. Narrow it down: body part, and camera-checked only. */}
        <div className="flex items-center gap-2">
          <StyledSelect
            value={bodyPart}
            onChange={e => { setBodyPart(e.target.value); setPage(1); }}
            aria-label="Filter exercises by body part"
            className="h-10 w-full min-w-0 rounded-lg border border-line bg-panel px-3 text-sm font-medium text-ink outline-none focus:border-focus focus:ring-2 focus:ring-focus/25"
          >
            <option value="all">All body parts</option>
            {bodyPartOptions.map(part => <option key={part} value={part}>{exerciseTitle(part)}</option>)}
          </StyledSelect>
          <button
            type="button"
            aria-pressed={cameraOnly}
            title="Show only exercises the camera can check"
            onClick={() => { setCameraOnly(on => !on); setPage(1); }}
            className={`press inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-sm font-medium normal-case transition-colors ${cameraOnly ? 'border-positive/50 bg-positive-soft text-positive' : 'border-line bg-panel text-ink-2 hover:border-line-strong hover:text-ink'}`}
          >
            {cameraOnly ? <FiCheck size={14} aria-hidden="true" /> : <FiCamera size={14} aria-hidden="true" />} Camera only
          </button>
        </div>
      </div>
      <div className="space-y-2 p-3 sm:flex-1 sm:overflow-y-auto">
        {shown.length === 0 ? (
          <p className="py-8 text-center text-xs font-medium text-muted">No matching exercises</p>
        ) : shown.map(ex => {
          const note = uncountedNote(ex);
          return (
            <div key={ex.id} className="flex items-center bg-panel p-2 rounded-lg border border-line shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md group">
              <ExerciseThumb exercise={ex} cameraChecks={Boolean(ex.gesture_class)} className="h-16 w-16" />
              <div className="flex-1 min-w-0 px-3">
                <span className="font-medium text-sm text-ink truncate block">{exerciseTitle(ex.name)}</span>
                <span className="text-xs text-muted capitalize truncate block mt-0.5">{ex.target || ex.body_part} · {ex.equipment}</span>
                {ex.gesture_class && (
                  <span className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-positive">
                    <FiCamera size={12} aria-hidden="true" /> Camera checks this
                  </span>
                )}
                {note && <span className="mt-0.5 block text-xs font-medium text-warn">{note}</span>}
              </div>
              {isAdded(ex) ? (
                <span className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-positive/40 bg-positive-soft px-3 text-sm font-medium text-positive">
                  <FiCheck size={15} aria-hidden="true" /> Added
                </span>
              ) : (
                <button type="button" onClick={() => onAdd(ex)} aria-label={`Add ${ex.name} to ${dayName}`} className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg bg-brand-gold px-3 text-sm font-medium text-brand-dark shadow-sm transition-all hover:bg-brand-gold-500 active:scale-95">
                  <FiPlus size={15} aria-hidden="true" /> Add
                </button>
              )}
            </div>
          );
        })}
      </div>
      <Pagination
        currentPage={page}
        totalPages={Math.ceil(matching.length / EXERCISES_PER_PAGE)}
        onPageChange={setPage}
        totalItems={matching.length}
        itemsPerPage={EXERCISES_PER_PAGE}
        itemsLabel="exercises"
        stacked
      />
    </div>
  );
}
