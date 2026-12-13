import React, { useState } from 'react';
import { fieldClass } from '../../../components/ui/field';
import { FiX, FiSave, FiCalendar, FiChevronDown, FiEdit2, FiTrash2, FiCheck } from 'react-icons/fi';
import useUnsavedChangesGuard from '../../../components/ui/useUnsavedChangesGuard.jsx';
import ShadePicker from '../../../components/ui/ShadePicker.jsx';
import DatePicker from '../../../components/ui/DatePicker';
import { toBrandColor } from '../../../utils/brandColor';

export default function CoachEventModal({
  isOpen,
  onClose,
  eventForm,
  setEventForm,
  eventCategories = [],
  coachEvents = [],
  isSaving = false,
  isSavingCategory = false,
  onUpdateCategory,
  onDeleteCategory,
  onSave
}) {
  const [isCategoryMenuOpen, setIsCategoryMenuOpen] = useState(false);
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState(null);
  const [categoryRequired, setCategoryRequired] = useState(false);
  const [categoryDraft, setCategoryDraft] = useState({ name: '', color: '#22D3EE' });
  const initialSnapshotRef = React.useRef('');
  const categorySnapshotRef = React.useRef('');
  const currentFormRef = React.useRef({ eventForm, categoryDraft });
  currentFormRef.current = { eventForm, categoryDraft };
  React.useEffect(() => {
    if (isOpen) {
      initialSnapshotRef.current = JSON.stringify(currentFormRef.current.eventForm);
      categorySnapshotRef.current = JSON.stringify(currentFormRef.current.categoryDraft);
      setIsCategoryMenuOpen(false);
      setIsCreatingCategory(false);
      setEditingCategoryId(null);
      setCategoryRequired(false);
    } else {
      setIsCategoryMenuOpen(false);
      setIsCreatingCategory(false);
      setEditingCategoryId(null);
      setCategoryRequired(false);
    }
  }, [isOpen]);
  const unsavedChangesGuard = useUnsavedChangesGuard(
    isOpen && (
      JSON.stringify(eventForm) !== initialSnapshotRef.current
      || (Boolean(editingCategoryId) && JSON.stringify(categoryDraft) !== categorySnapshotRef.current)
    )
  );
  const requestClose = () => unsavedChangesGuard.requestClose(onClose);
  const handleSubmit = event => {
    if (!eventForm.category?.trim()) {
      event.preventDefault();
      setCategoryRequired(true);
      setIsCategoryMenuOpen(true);
      return;
    }
    onSave(event);
  };

  if (!isOpen) return null;

  const inputClass = fieldClass;
  const labelClass = "mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-ink-2";
  const primaryButtonClass = "press btn-step inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-gold px-5 text-sm font-semibold text-brand-dark shadow-[inset_0_-1px_0_rgb(13_13_13/0.15)] hover:bg-brand-gold-500 disabled:cursor-not-allowed disabled:opacity-55";
  const existingCategory = eventCategories.find(category =>
    category.name.toLowerCase() === (eventForm.category || '').trim().toLowerCase()
  );
  // Events take their shade from their category, so a new shade changes the
  // category's other events too. Staff are told before they save.
  const shadeChangesOthers = existingCategory
    && toBrandColor(eventForm.color || '').toLowerCase() !== toBrandColor(existingCategory.color || '').toLowerCase()
    ? coachEvents.filter(event => String(event.category_id ?? event.category?.id) === String(existingCategory.id)
      && String(event.id) !== String(eventForm.id || '')).length
    : 0;

  return (
    <>
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-0 animate-fade-in sm:p-4">
      <button 
        type="button"
        onClick={requestClose}
        aria-label="Close modal" 
        className="absolute inset-0 bg-brand-dark/60 backdrop-blur-sm transition-opacity"
      />

      <div className="relative flex w-full max-w-lg flex-col overflow-hidden border-line sm:max-h-[90vh] h-dvh max-h-none rounded-none border-0 sm:h-auto sm:rounded-2xl sm:border bg-panel text-ink shadow-2xl dark:border-line dark:bg-panel dark:text-ink animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between gap-4 border-b border-line bg-field py-3.5 pl-6 pr-4 dark:border-line dark:bg-hover">
          <div className="flex items-center gap-2.5">
            {eventForm.id ? <FiEdit2 size={17} /> : <FiCalendar size={18} />}
            <h3 className="text-[18px] font-semibold tracking-[-0.01em] text-ink">
              {eventForm.id ? 'Edit class or event' : 'Add a class or event'}
            </h3>
          </div>
          <button 
            type="button"
            onClick={requestClose}
            aria-label="Close event form"
            className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-panel text-muted hover:bg-negative-soft hover:text-negative"
          >
            <FiX size={18} />
          </button>
        </div>
        
        {/* Form */}
        <form onSubmit={handleSubmit} className="min-h-0 flex flex-1 flex-col bg-field">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <label className="block">
            <span className={labelClass}>Event title</span>
            <input 
              type="text" 
              required 
              value={eventForm.title} 
              onChange={e => setEventForm({ ...eventForm, title: e.target.value })} 
              placeholder="e.g. CrossFit WOD, Conditioning Session" 
              className={inputClass} 
            />
          </label>

          {/* Category and its shade in one row. */}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
          <label className="block min-w-0">
            <span className={labelClass}>Category</span>
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsCategoryMenuOpen(open => !open)}
                aria-label="Choose an event category"
                aria-expanded={isCategoryMenuOpen}
                className={`${inputClass} flex items-center justify-between gap-3 text-left ${!isCreatingCategory && !existingCategory ? '!text-muted dark:!text-muted' : ''}`}
              >
                <span className="min-w-0 truncate">
                  {isCreatingCategory ? 'New category' : existingCategory?.name || 'Choose category'}
                </span>
                <FiChevronDown className={`shrink-0 text-muted transition-transform dark:text-muted ${isCategoryMenuOpen ? 'rotate-180' : ''}`} size={16} />
              </button>
              {isCategoryMenuOpen && (
                <div className="absolute z-30 mt-1 max-h-48 w-[max(100%,18rem)] overflow-y-auto rounded-xl border border-line bg-panel p-1 shadow-sm dark:border-line dark:bg-field">
                  <button
                    type="button"
                    onClick={() => {
                      setEventForm({ ...eventForm, category: '' });
                      setIsCreatingCategory(true);
                      setIsCategoryMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-ink hover:bg-hover dark:text-ink-2 dark:hover:bg-white/[.06]"
                  >
                    <span className="h-3 w-3 shrink-0 rounded-full border border-black/10 bg-transparent dark:border-white/20" />
                    Create New Category
                  </button>
                  {eventCategories.map(category => (
                    <div key={category.id} className="flex flex-wrap items-center gap-1 rounded-lg px-2 py-1 hover:bg-hover dark:hover:bg-white/[.06]">
                      {editingCategoryId === category.id ? (
                        <>
                          <input
                            type="text"
                            value={categoryDraft.name}
                            onChange={event => setCategoryDraft({ ...categoryDraft, name: event.target.value })}
                            aria-label="Category name"
                            maxLength={80}
                            className="min-w-0 flex-1 rounded-md border border-line bg-panel px-2 py-1 text-sm text-ink dark:border-line dark:bg-panel dark:text-ink-2"
                          />
                          <ShadePicker
                            size="sm"
                            label="Category shade"
                            value={categoryDraft.color}
                            onChange={shade => setCategoryDraft({ ...categoryDraft, color: shade })}
                          />
                          <button
                            type="button"
                            disabled={isSavingCategory || !categoryDraft.name.trim()}
                            onClick={async () => {
                              const saved = await onUpdateCategory?.(category, {
                                name: categoryDraft.name.trim(),
                                color: categoryDraft.color,
                              });
                              if (saved) setEditingCategoryId(null);
                            }}
                            aria-label={`Save ${category.name}`}
                            className="rounded-md p-1.5 text-positive hover:bg-positive-soft disabled:opacity-50 dark:text-positive dark:hover:bg-positive/10"
                          >
                            <FiCheck size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => unsavedChangesGuard.requestClose(() => setEditingCategoryId(null))}
                            aria-label={`Cancel editing ${category.name}`}
                            className="rounded-md p-1.5 text-ink-2 hover:bg-hover dark:text-ink-2 dark:hover:bg-hover"
                          >
                            <FiX size={16} />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEventForm({ ...eventForm, category: category.name, color: category.color });
                              setIsCreatingCategory(false);
                              setIsCategoryMenuOpen(false);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left text-sm text-ink"
                          >
                            <span className="h-3 w-3 shrink-0 rounded-full border border-black/10 dark:border-white/20" style={{ backgroundColor: toBrandColor(category.color || '#22D3EE') }} />
                            <span className="truncate">{category.name}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCategoryId(category.id);
                              const draft = { name: category.name, color: toBrandColor(category.color || '#22D3EE') };
                              setCategoryDraft(draft);
                              categorySnapshotRef.current = JSON.stringify(draft);
                            }}
                            aria-label={`Edit ${category.name}`}
                            title="Edit category"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-panel text-warn shadow-sm transition-all hover:-translate-y-0.5 hover:border-warn/40 hover:bg-warn-soft dark:border-line dark:bg-field dark:text-warn dark:hover:bg-warn-soft"
                          >
                            <FiEdit2 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteCategory?.(category)}
                            aria-label={`Delete ${category.name}`}
                            title="Delete category"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-panel text-negative shadow-sm transition-all hover:-translate-y-0.5 hover:border-negative/40 hover:bg-negative-soft dark:border-line dark:bg-field dark:text-negative dark:hover:bg-negative-soft"
                          >
                            <FiTrash2 size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {isCreatingCategory && (
              <input
                type="text"
                required
                maxLength={80}
                value={eventForm.category || ''}
                onChange={e => {
                  const category = eventCategories.find(item => item.name.toLowerCase() === e.target.value.trim().toLowerCase());
                  setEventForm({
                    ...eventForm,
                    category: e.target.value,
                    ...(category ? { color: category.color } : {}),
                  });
                  if (category) setIsCreatingCategory(false);
                }}
                placeholder="Enter a new category name"
                className={`${inputClass} mt-2`}
              />
            )}
            {categoryRequired && !eventForm.category?.trim() && (
              <span role="alert" className="mt-1 block text-xs font-semibold text-warn dark:text-warn">Select or create a category before saving.</span>
            )}
          </label>
          <div className="block shrink-0">
            <span className={labelClass}>Shade</span>
            <div className="flex min-h-11 items-center rounded-xl border border-line-strong bg-field px-2 py-1.5">
              <ShadePicker
                size="auto"
                label="Banner shade"
                value={eventForm.color}
                onChange={shade => setEventForm({ ...eventForm, color: shade })}
              />
            </div>
          </div>
          </div>
          {shadeChangesOthers > 0 && (
            <p role="note" className="!-mt-2 text-xs font-medium text-warn">
              The shade belongs to the “{existingCategory.name}” category: {shadeChangesOthers === 1 ? '1 other class or event' : `${shadeChangesOthers} other classes and events`} will change to it too.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block min-w-0">
              <span className={labelClass}>Start date</span>
              <DatePicker
                label="Start date"
                required
                value={eventForm.start_date}
                onChange={startDate => setEventForm({
                  ...eventForm,
                  start_date: startDate,
                  end_date: eventForm.end_date < startDate ? startDate : eventForm.end_date,
                })}
                className={inputClass}
              />
            </label>
            <label className="block min-w-0">
              <span className={labelClass}>End date</span>
              <DatePicker
                label="End date"
                required
                min={eventForm.start_date}
                value={eventForm.end_date}
                onChange={endDate => setEventForm({ ...eventForm, end_date: endDate })}
                className={inputClass}
              />
            </label>
          </div>
          {eventForm.start_date && eventForm.end_date && eventForm.end_date < eventForm.start_date && (
            <p role="alert" className="text-sm font-semibold text-negative dark:text-negative">
              End date must be on or after the start date.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className={labelClass}>Start time</span>
              <input 
                type="time" 
                required 
                value={eventForm.start_time} 
                onChange={e => setEventForm({ ...eventForm, start_time: e.target.value })} 
                className={inputClass} 
              />
            </label>
            <label className="block">
              <span className={labelClass}>End time</span>
              <input 
                type="time" 
                required 
                value={eventForm.end_time} 
                onChange={e => setEventForm({ ...eventForm, end_time: e.target.value })} 
                className={inputClass} 
              />
            </label>
          </div>

          <div>
            <label className="block">
              <span className={labelClass}>Location</span>
              <input 
                type="text" 
                required 
                value={eventForm.location} 
                onChange={e => setEventForm({ ...eventForm, location: e.target.value })} 
                placeholder="e.g. Boxing Ring, Turf Area"
                className={inputClass} 
              />
            </label>
            
          </div>

          <label className="block">
            <span className={labelClass}>Description</span>
            <textarea
              rows={3}
              maxLength={5000}
              value={eventForm.description || ''}
              onChange={e => setEventForm({ ...eventForm, description: e.target.value })}
              placeholder="Add event details"
              className={inputClass}
            />
          </label>
          </div>

          <div className="sticky bottom-0 flex shrink-0 items-center justify-end gap-3 border-t border-line bg-panel p-3 dark:border-line dark:bg-panel">
            <button 
              type="button" 
              onClick={requestClose}
              className="press btn-step inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-panel px-5 text-sm font-semibold text-ink-2 hover:border-line-strong hover:bg-field hover:text-ink disabled:opacity-50"
            >
              Cancel
            </button>
            <button type="submit" disabled={isSaving} className={primaryButtonClass}>
              <FiSave size={15} /> {isSaving ? 'Saving...' : eventForm.id ? 'Update event' : 'Save event'}
            </button>
          </div>
        </form>
      </div>
    </div>
    {unsavedChangesGuard.dialog}
    </>
  );
}
