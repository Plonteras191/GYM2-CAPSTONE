import React from 'react';
import { FiX, FiSave, FiLoader, FiCreditCard, FiAlertTriangle } from 'react-icons/fi';
import useUnsavedChangesGuard from '../../../components/ui/useUnsavedChangesGuard.jsx';
import SearchableMemberSelect from '../../../components/ui/SearchableMemberSelect.jsx';
import StyledSelect from '../../../components/ui/StyledSelect';
import { formatNumber } from '../../../utils/numberFormat';
import Button from '../../../components/ui/Button';
import { fieldClass, labelClass } from '../../../components/ui/field';

// Values match what the form saved before (option text "Gcash"); labels are for display.
const PAYMENT_METHODS = [
  { value: 'Cash', label: 'Cash' },
  { value: 'Gcash', label: 'GCash' },
  { value: 'Maya', label: 'Maya' },
];
const missingClass = 'mt-1 text-xs font-semibold text-negative';

/** The member's running subscription (not a paused one), or null: they need no walk-in. */
const runningSubscription = (member) => {
  const membership = member?.activeMembership || member?.active_membership;
  return membership && membership.status !== 'Paused' ? membership : null;
};

const formatEndDate = (value) => {
  const date = value ? new Date(String(value).slice(0, 10) + 'T00:00:00') : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : null;
};

export default function TransactionFormModal({
  isOpen,
  isSaving,
  formData,
  setFormData,
  onAmountChange,
  membersList,
  plansList,
  onClose,
  onSave,
  onPlanSelection,
  title = 'Record a payment',
  intro = 'Choose the package and the price fills in for you. You can still change the amount.',
  submitLabel = 'Record payment'
}) {
  const initialSnapshotRef = React.useRef('');
  // Package or Payment method left empty on Save. These dropdowns block the
  // save but the browser shows no message for them, so the form says it.
  const [missing, setMissing] = React.useState({});
  React.useEffect(() => {
    if (isOpen) {
      initialSnapshotRef.current = JSON.stringify(formData);
      setMissing({});
    }
    // The snapshot is taken once, when the form opens.
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const unsavedChangesGuard = useUnsavedChangesGuard(
    isOpen && JSON.stringify(formData) !== initialSnapshotRef.current
  );
  const requestClose = () => unsavedChangesGuard.requestClose(onClose);

  if (!isOpen) return null;

  const inputClass = fieldClass;
  const memberRequired = formData.type !== 'Walk-In';
  const amountValue = Number(formData.amount);
  // A member who already has a running subscription would pay twice.
  const selectedMember = formData.member_id
    ? membersList.find(member => String(member.id) === String(formData.member_id))
    : null;
  const alreadySubscribed = runningSubscription(selectedMember);
  const alreadySubscribedEnd = formatEndDate(alreadySubscribed?.end_date);

  return (
    <>
    <div className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-brand-dark/60 p-0 backdrop-blur-sm sm:p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="txn-form-title" className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 flex w-full max-w-2xl flex-col overflow-hidden border-line sm:max-h-[92vh] h-dvh max-h-none rounded-none border-0 sm:h-auto sm:rounded-2xl sm:border bg-panel shadow-2xl">

        <div className="flex items-start justify-between gap-4 border-b border-line py-3.5 pl-6 pr-4">
          <div className="min-w-0">
            <h3 id="txn-form-title" className="flex items-center gap-2.5 text-[18px] font-semibold tracking-[-0.01em] text-ink">
              <span className="flex shrink-0 items-center text-warn"><FiCreditCard size={18} /></span>
              {title}
            </h3>
            <p className="mt-1 text-[13px] text-muted">{intro}</p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={isSaving}
            aria-label="Close transaction form"
            className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-hover text-muted hover:bg-negative-soft hover:text-negative disabled:opacity-50"
          >
            <FiX size={18} />
          </button>
        </div>

        <form
          onSubmit={onSave}
          onInvalidCapture={event => {
            const { name } = event.target;
            if (name === 'package_id' || name === 'payment_method') setMissing(previous => ({ ...previous, [name]: true }));
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-canvas p-4 sm:p-6">
            {/* From a tablet up: Member and Package on one row, Payment method
                and Amount on the next. A phone keeps one field per row. */}
            <div className="grid grid-cols-1 gap-4 rounded-2xl border border-line bg-panel p-4 sm:p-5 md:grid-cols-2">
              <div className="min-w-0">
                <label className={labelClass}>
                  Member {memberRequired ? <span aria-hidden="true" className="text-negative">*</span> : <span className="font-normal text-muted">(optional for walk-ins)</span>}
                </label>
                <SearchableMemberSelect
                  required={memberRequired}
                  members={membersList}
                  value={formData.member_id}
                  placeholder="Search by member name"
                  onChange={memberId => setFormData({ ...formData, member_id: memberId })}
                />
              </div>

              <div className="min-w-0">
                <label className={labelClass}>Package <span aria-hidden="true" className="text-negative">*</span></label>
                <StyledSelect
                  required
                  name="package_id"
                  value={formData.package_id || ''}
                  className={`${inputClass} ${formData.package_name ? '' : '!text-muted'}`}
                  onChange={event => onPlanSelection(event.target.value)}
                  aria-label="Package"
                >
                  <option value="" disabled>Choose a package</option>
                  {plansList.map(plan => <option key={plan.id} value={plan.id}>{plan.name} (&#8369;{formatNumber(plan.price)})</option>)}
                </StyledSelect>
                {missing.package_id && !formData.package_id && <p role="alert" className={missingClass}>Choose a package.</p>}
              </div>

              {/* Under the Member and Package row, across the full width. */}
              {!memberRequired && !formData.member_id && (
                <div className="md:col-span-2">
                  <label className={labelClass}>Guest name <span className="font-normal text-muted">(optional, for someone without an account)</span></label>
                  <input
                    type="text"
                    maxLength={100}
                    placeholder="e.g. Juan Dela Cruz"
                    value={formData.guest_name || ''}
                    onChange={(e) => setFormData({ ...formData, guest_name: e.target.value })}
                    className={inputClass}
                  />
                </div>
              )}
              {alreadySubscribed && (
                <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-warn/40 bg-warn-soft px-3.5 py-2.5 text-sm text-ink md:col-span-2">
                  <FiAlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
                  <p>
                    <span className="font-semibold">
                      {selectedMember.first_name || selectedMember.firstName} already has {alreadySubscribed.plan_type || 'a subscription'}
                      {alreadySubscribedEnd ? ` until ${alreadySubscribedEnd}` : ''}.
                    </span>{' '}
                    They do not need to pay for a walk-in. Record it only if you are sure.
                  </p>
                </div>
              )}

              <div className="min-w-0">
                <label className={labelClass}>Payment method <span aria-hidden="true" className="text-negative">*</span></label>
                <StyledSelect
                  required
                  name="payment_method"
                  value={formData.payment_method || ''}
                  className={`${inputClass} ${formData.payment_method ? '' : '!text-muted'}`}
                  onChange={event => setFormData({ ...formData, payment_method: event.target.value })}
                  aria-label="Payment method"
                >
                  <option value="" disabled>Choose a method</option>
                  {PAYMENT_METHODS.map(method => <option key={method.value} value={method.value}>{method.label}</option>)}
                </StyledSelect>
                {missing.payment_method && !formData.payment_method && <p role="alert" className={missingClass}>Choose the payment method.</p>}
              </div>

              <div className="min-w-0">
                <label className={labelClass}>Amount <span aria-hidden="true" className="text-negative">*</span></label>
                <div className="relative">
                  <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-muted">&#8369;</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    maxLength={10}
                    required
                    aria-label="Amount in pesos"
                    placeholder="0.00"
                    value={formData.amount}
                    onChange={(e) => onAmountChange(e.target.value)}
                    className={`${inputClass} pl-8 tabular-nums`}
                  />
                </div>
              </div>

              <div className="md:col-span-2">
                <label className={labelClass}>Reference number <span className="font-normal text-muted">(optional)</span></label>
                <input
                  type="text"
                  placeholder="GCash or Maya reference, or receipt number"
                  value={formData.reference_number}
                  onChange={(e) => setFormData({ ...formData, reference_number: e.target.value })}
                  className={inputClass}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-panel px-5 py-4" aria-live="polite">
              <div className="min-w-0">
                <p className="text-[13px] text-muted">Amount to collect</p>
                <p className="truncate text-sm text-ink-2">{formData.package_name || 'No package chosen yet'}</p>
              </div>
              <p className="shrink-0 text-3xl font-medium tracking-[-0.03em] text-ink tabular-nums">
                &#8369;{Number.isFinite(amountValue) && formData.amount !== '' ? formatNumber(amountValue) : '0'}
              </p>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-line px-4 py-3.5 sm:flex-row sm:items-center sm:justify-end sm:px-6">
            <Button variant="outline" onClick={requestClose} disabled={isSaving} className="w-full sm:w-auto">Cancel</Button>
            <Button
              type="submit"
              size="lg"
              disabled={isSaving}
              icon={isSaving ? <FiLoader className="animate-spin" size={18} /> : <FiSave size={18} />}
              className="w-full sm:w-auto"
            >
              {isSaving ? 'Saving…' : alreadySubscribed ? 'Record anyway' : submitLabel}
            </Button>
          </div>
        </form>
      </div>
    </div>
    {unsavedChangesGuard.dialog}
    </>
  );
}
