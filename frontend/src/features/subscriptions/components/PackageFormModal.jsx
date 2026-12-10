import React from 'react';
import { FiX, FiSave, FiLoader, FiPlus, FiEdit2, FiLock } from 'react-icons/fi';
import { fieldClass, labelClass } from '../../../components/ui/field';
import StyledSelect from '../../../components/ui/StyledSelect';
import useUnsavedChangesGuard from '../../../components/ui/useUnsavedChangesGuard.jsx';
import { sanitizePackagePrice } from '../../../utils/priceInput';
import { formatNumber } from '../../../utils/numberFormat';
import { getPackageColor } from '../packageCategories';
import ShadePicker from '../../../components/ui/ShadePicker.jsx';

const CATEGORY_HELP = {
  normal: 'A regular gym subscription.',
  with_coach: 'Members on this package get a training plan, and the camera tracks and counts their workouts.',
  walk_in: 'A one-time visit. Not offered when subscribing a member.',
};

/**
 * One form to create a package or change one. Saving is always the same single
 * button, so staff never wonder which "Save" applies to what.
 */
export default function PackageFormModal({
  isOpen,
  mode, // 'add' | 'edit'
  plan,
  setPlan,
  isSaving,
  onSave,
  onClose,
  inUseCount = 0, // subscriptions that still use this package (edit only)
}) {
  const [priceFocused, setPriceFocused] = React.useState(false);
  const initialRef = React.useRef('');
  React.useEffect(() => {
    if (isOpen) initialRef.current = JSON.stringify(plan);
    // The snapshot is taken once, when the form opens.
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const guard = useUnsavedChangesGuard(isOpen && JSON.stringify(plan) !== initialRef.current);
  const requestClose = () => guard.requestClose(onClose);

  if (!isOpen || !plan) return null;

  const isEditing = mode === 'edit';
  const color = getPackageColor(plan);
  const priceText = (() => {
    const raw = String(plan.price ?? '');
    if (priceFocused || raw === '' || raw.endsWith('.')) return raw;
    return formatNumber(raw, { maximumFractionDigits: 2 });
  })();
  const setPrice = (value) => {
    const sanitized = sanitizePackagePrice(value.replace(/,/g, ''));
    if (sanitized !== null) setPlan({ ...plan, price: sanitized });
  };

  const submit = (event) => {
    event.preventDefault();
    onSave();
  };

  return (
    <>
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-brand-dark/60 p-4 backdrop-blur-sm animate-fade-in" onMouseDown={event => {
        if (event.target === event.currentTarget) requestClose();
      }}>
        <section role="dialog" aria-modal="true" aria-labelledby="package-form-title" className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
          <div className="h-1.5 shrink-0" style={{ backgroundColor: color }} />
          <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line bg-field py-3.5 pl-6 pr-4">
            <h3 id="package-form-title" className="flex items-center gap-2.5 text-[18px] font-semibold tracking-[-0.01em] text-ink">
              <span className="flex shrink-0 items-center">{isEditing ? <FiEdit2 size={17} aria-hidden="true" /> : <FiPlus size={18} aria-hidden="true" />}</span>
              {isEditing ? 'Edit package' : 'New package'}
            </h3>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close package form"
              className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-panel text-muted hover:bg-negative-soft hover:text-negative"
            >
              <FiX size={18} />
            </button>
          </div>

          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
              <label className="block">
                <span className={labelClass}>Package name</span>
                <input
                  type="text"
                  required
                  value={plan.name}
                  onChange={event => setPlan({ ...plan, name: event.target.value })}
                  placeholder="e.g. Student Promo"
                  className={fieldClass}
                />
              </label>

              {/* Category and its calendar shade in one row. */}
              <div className="grid grid-cols-2 items-start gap-3">
                <label className="block min-w-0">
                  <span className={labelClass}>Category</span>
                  <StyledSelect
                    required
                    value={plan.category || ''}
                    // The kind decides what members get, so it is fixed while any member uses the package.
                    disabled={mode === 'edit' && inUseCount > 0}
                    onChange={event => setPlan({ ...plan, category: event.target.value })}
                    aria-label="Package category"
                    className={`${fieldClass} ${plan.category ? '' : '!text-muted'}`}
                  >
                    <option value="" disabled>Select</option>
                    <option value="normal" data-short="Normal">Normal Subscription</option>
                    <option value="with_coach" data-short="With Coach">With Coach Subscription</option>
                    <option value="walk_in">Walk-In</option>
                  </StyledSelect>
                  {mode === 'edit' && inUseCount > 0 && (
                    <span
                      className="mt-1.5 flex items-center gap-1 text-xs text-muted"
                      title="Members use this package, so its category cannot change. To sell another kind, add a new package."
                    >
                      <FiLock size={11} aria-hidden="true" className="shrink-0" />
                      Locked: {inUseCount === 1 ? '1 member uses it' : `${inUseCount} members use it`}
                    </span>
                  )}
                </label>
                <div className="min-w-0">
                  <span className={labelClass}>Shade</span>
                  <div className="flex min-h-11 items-center rounded-xl border border-line-strong bg-field px-2.5 py-1.5">
                    <ShadePicker
                      size="fit"
                      label="Package shade on the calendar"
                      value={color}
                      onChange={shade => setPlan({ ...plan, color: shade })}
                    />
                  </div>
                </div>
              </div>
              {!(mode === 'edit' && inUseCount > 0) && CATEGORY_HELP[plan.category] && <p className="!-mt-2.5 text-xs text-muted">{CATEGORY_HELP[plan.category]}</p>}

              {/* How long and price in one row. */}
              <div className="grid grid-cols-2 gap-3">
                <label className="block min-w-0">
                  <span className={labelClass}>Lasts <span className="normal-case">(days)</span></span>
                  <input
                    type="number"
                    required
                    min="1"
                    max="3650"
                    value={plan.duration_days}
                    onChange={event => setPlan({ ...plan, duration_days: event.target.value })}
                    className={fieldClass}
                    placeholder="30"
                  />
                </label>
                <label className="block min-w-0">
                  <span className={labelClass}>Price (₱)</span>
                  <input
                    type="text"
                    required
                    inputMode="decimal"
                    value={priceText}
                    onChange={event => setPrice(event.target.value)}
                    onFocus={() => setPriceFocused(true)}
                    onBlur={() => setPriceFocused(false)}
                    aria-label="Package price"
                    className={fieldClass}
                    placeholder="0.00"
                  />
                </label>
              </div>
            </div>

            <div className="flex shrink-0 justify-end gap-3 border-t border-line bg-field p-4">
              <button
                type="button"
                onClick={requestClose}
                disabled={isSaving}
                className="press btn-step inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-panel px-5 text-sm font-semibold text-ink-2 hover:border-line-strong hover:bg-field hover:text-ink disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="press btn-step inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-gold px-5 text-sm font-semibold text-brand-dark shadow-[inset_0_-1px_0_rgb(13_13_13/0.15)] hover:bg-brand-gold-500 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isSaving ? <FiLoader className="animate-spin" size={18} /> : <FiSave size={18} />}
                {isSaving ? 'Saving…' : isEditing ? 'Save changes' : 'Create package'}
              </button>
            </div>
          </form>
        </section>
      </div>
      {guard.dialog}
    </>
  );
}
