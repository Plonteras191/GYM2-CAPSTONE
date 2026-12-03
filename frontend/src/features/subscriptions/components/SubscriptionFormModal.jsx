import React from 'react';
import { fieldClass, labelClass as sharedLabelClass } from '../../../components/ui/field';
import { FiX, FiCheckCircle, FiSave, FiLoader, FiPlus, FiEdit2, FiInfo, FiRefreshCw } from 'react-icons/fi';
import useUnsavedChangesGuard from '../../../components/ui/useUnsavedChangesGuard.jsx';
import SearchableMemberSelect from '../../../components/ui/SearchableMemberSelect.jsx';
import StyledSelect from '../../../components/ui/StyledSelect';
import { formatNumber } from '../../../utils/numberFormat';
import { formatShortDay, getLocalDateString } from '../../../utils/dateFormat';
import { isWalkInPackage } from '../packageCategories';
import { addDaysToDateString, getLoyaltyPrice } from '../pricing';
import { describeOngoingSubscription, findOngoingSubscription, isRunningSubscription } from '../subscriptionStatus';
import { daysLeftToday, pausedDaysLeft } from '../subscriptionPause';

export default function SubscriptionFormModal({
  isOpen,
  isEditing,
  isSaving,
  formData,
  setFormData,
  membersList,
  subscriptions,
  plans,
  loyalDiscount,
  calculatedPrice,
  onClose,
  onSave,
  onRenew
}) {
  const initialSnapshotRef = React.useRef('');
  React.useEffect(() => {
    if (isOpen) initialSnapshotRef.current = JSON.stringify(formData);
    // The snapshot is taken once, when the form opens.
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const unsavedChangesGuard = useUnsavedChangesGuard(
    isOpen && JSON.stringify(formData) !== initialSnapshotRef.current
  );
  const requestClose = () => unsavedChangesGuard.requestClose(onClose);

  if (!isOpen) return null;

  const filteredDropdownPlans = plans.filter(p => !isWalkInPackage(p));
  // A paused or ended subscription keeps its package and dates here: it goes
  // on with Resume, or with Renew, which records the payment.
  const editedSubscription = isEditing
    ? subscriptions.find(subscription => String(subscription.id) === String(formData.id || ''))
    : null;
  // New sale: the chosen member may still have a subscription (paused,
  // running or about to start). Then the form says so instead of selling again.
  const ongoing = isEditing ? null : findOngoingSubscription(subscriptions, formData.member_id);
  const activeMembership = isEditing
    ? (isRunningSubscription(editedSubscription) ? editedSubscription : null)
    : (isRunningSubscription(ongoing) ? ongoing : null);
  const isPaused = editedSubscription?.status === 'Paused';
  const isEnded = Boolean(editedSubscription) && !isPaused && editedSubscription.status !== 'Active';
  const isLocked = isPaused || isEnded;
  // Once a subscription has started, its dates stay as they are.
  const hasStarted = editedSubscription?.status === 'Active'
    && String(editedSubscription.start_date || '').slice(0, 10) <= getLocalDateString();
  const fallbackMember = isEditing
    ? subscriptions.find(subscription => String(subscription.id) === String(formData.id || ''))?.member
    : null;
  const selectedMemberLabel = fallbackMember
    ? `${fallbackMember.first_name || ''} ${fallbackMember.last_name || ''}`.trim()
    : isEditing
      ? subscriptions.find(subscription => String(subscription.id) === String(formData.id || ''))?.member_name_snapshot || ''
      : '';
  const selectedPlan = plans.find(plan => plan.name === formData.plan_type);
  // Editing can also upgrade a subscription that has not started yet.
  const upgradeFrom = activeMembership || (editedSubscription?.status === 'Active' ? editedSubscription : null);
  const isUpgrade = upgradeFrom
    && selectedPlan
    && String(upgradeFrom.plan_id) !== String(selectedPlan.id);
  // The new package at this member's price (the loyalty discount this period was bought with).
  const upgradePrice = isUpgrade
    ? getLoyaltyPrice(selectedPlan, Number(upgradeFrom.loyalty_count_before_period) || 0)
    : { price: 0, discount: 0 };
  const amountDue = isUpgrade
    ? Math.max(0, upgradePrice.price - Number(upgradeFrom.amount_paid || 0))
    : calculatedPrice;
  const memberName = (() => {
    const member = membersList.find(item => String(item.id) === String(formData.member_id));
    return member ? `${member.first_name || ''} ${member.last_name || ''}`.trim() : 'This member';
  })();
  const ongoingNotice = !ongoing ? null
    : ongoing.status === 'Paused' ? {
      title: `${memberName} already has a paused ${ongoing.plan_type} subscription`,
      text: `${pausedDaysLeft(ongoing)} days are kept for them. No new sale is needed: press Resume on their row in the list when they come back.`,
    }
    : !activeMembership ? {
      title: `${memberName} already has a ${ongoing.plan_type} subscription`,
      text: `It starts ${formatShortDay(ongoing.start_date)}, so no new sale is needed. To add more days, use Renew.`,
    }
    : {
      title: `${memberName} already has a ${ongoing.plan_type} subscription until ${formatShortDay(ongoing.end_date)}`,
      text: `${daysLeftToday(ongoing)} days left. To add more days, use Renew. To move to another package, choose it under Package: only the difference is charged.`,
    };
  // The tag beside each name in the member list: their subscription, if any.
  // An expired one is shown too, so staff see the member is already on record.
  const describeMember = (member) => {
    const ongoingSub = findOngoingSubscription(subscriptions, member.id);
    if (ongoingSub) return describeOngoingSubscription(ongoingSub);
    const ended = subscriptions.find(sub => String(sub.member_id) === String(member.id));
    return ended ? `Expired ${formatShortDay(ended.end_date)}` : '';
  };
  // Selling again is only allowed as an upgrade of the running subscription.
  const blocksSale = Boolean(ongoing) && !isUpgrade;
  const inputClass = fieldClass;
  const labelClass = sharedLabelClass;
  const primaryButtonClass = "press btn-step inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-gold px-5 text-sm font-semibold text-brand-dark shadow-[inset_0_-1px_0_rgb(13_13_13/0.15)] hover:bg-brand-gold-500 disabled:cursor-not-allowed disabled:opacity-55";

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-brand-dark/60 backdrop-blur-sm animate-fade-in">
      <div className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl dark:border-line dark:bg-panel">
        <div className="flex items-center justify-between gap-4 border-b border-line bg-field py-3.5 pl-6 pr-4 dark:border-line dark:bg-hover">
          <h3 className="flex items-center gap-2.5 text-[18px] font-semibold tracking-[-0.01em] text-ink">
            <span className="flex shrink-0 items-center">{isEditing ? <FiEdit2 size={17} /> : <FiPlus size={18} />}</span>
            {isEditing ? 'Edit subscription' : 'Subscribe a member'}
          </h3>
          <button
            type="button"
            onClick={requestClose}
            disabled={isSaving}
            aria-label="Close subscription form"
            className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-panel text-muted hover:bg-negative-soft hover:text-negative disabled:opacity-50"
          >
            <FiX size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto bg-hover p-4 dark:bg-field sm:p-5">
          <form id="subForm" className="grid grid-cols-1 gap-4 md:grid-cols-2" onSubmit={onSave}>
              <label className="block">
                <span className={labelClass}>Member</span>
                <SearchableMemberSelect
                  required
                  members={membersList}
                  fallbackMember={fallbackMember}
                  selectedLabel={selectedMemberLabel}
                  value={formData.member_id}
                  describeMember={isEditing ? null : describeMember}
                  // A subscription belongs to one member for good (a wrong one is deleted and sold again).
                  disabled={isEditing}
                  placeholder="Search Member Name"
                  onChange={memberId => setFormData({ ...formData, member_id: memberId })}
                />
              </label>
              <label className="block">
                <span className={labelClass}>Package</span>
                <StyledSelect
                  required
                  disabled={isLocked}
                  value={formData.plan_type}
                  onChange={(e) => setFormData({ ...formData, plan_type: e.target.value })}
                  aria-label="Package"
                  className={`${inputClass} ${formData.plan_type ? '' : '!text-muted dark:!text-muted'}`}
                >
                  <option className="bg-panel text-ink dark:bg-field dark:text-ink" value="" disabled>Choose a package</option>
                  {filteredDropdownPlans.map(p => <option className="bg-panel text-ink dark:bg-field dark:text-ink" key={p.id} value={p.name}>{p.name} (₱{formatNumber(p.price)})</option>)}
                </StyledSelect>
                {isEditing && activeMembership && !isUpgrade && (
                  <span className="mt-1 block text-xs font-medium text-muted">
                    Active subscription through {activeMembership.end_date || 'the current period'}.
                  </span>
                )}
              </label>
              <label className="block">
                <span className={labelClass}>Payment method</span>
                <StyledSelect
                  required
                  value={formData.payment_method || ''}
                  onChange={(e) => setFormData({ ...formData, payment_method: e.target.value })} 
                  aria-label="Payment Method"
                  className={`${inputClass} ${formData.payment_method ? '' : '!text-muted dark:!text-muted'}`}
                >
                  <option className="bg-panel text-ink dark:bg-field dark:text-ink" value="" disabled>Choose a payment method</option>
                  <option className="bg-panel text-ink dark:bg-field dark:text-ink" value="Cash">Cash</option>
                  <option className="bg-panel text-ink dark:bg-field dark:text-ink" value="Gcash">Gcash</option>
                  <option className="bg-panel text-ink dark:bg-field dark:text-ink" value="Maya">Maya</option>
                </StyledSelect>
              </label>
              <label className="block">
              <span className={labelClass}>Reference number <span className="font-normal text-muted">(optional)</span></span>
              <input
                type="text" 
                value={formData.reference_number} 
                onChange={(e) => setFormData({ ...formData, reference_number: e.target.value })} 
                className={inputClass} 
                placeholder="Receipt or Transaction #" 
              />
            </label>

            {ongoing && (
              <div role="status" className="flex flex-col gap-3 rounded-xl border border-brand-navy/30 bg-brand-navy-50 p-3 text-sm text-ink-2 sm:flex-row sm:items-start sm:justify-between md:col-span-2 dark:border-brand-navy-200/30 dark:bg-brand-navy-200/10">
                <span className="flex items-start gap-2.5">
                  <FiInfo size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-brand-navy dark:text-brand-navy-200" />
                  <span>
                    <span className="block font-semibold text-ink">{ongoingNotice.title}</span>
                    <span className="mt-0.5 block">{ongoingNotice.text}</span>
                  </span>
                </span>
                {ongoing.status !== 'Paused' && onRenew && (
                  <button
                    type="button"
                    onClick={() => onRenew(ongoing)}
                    className="press btn-step inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-line-strong bg-panel px-4 text-sm font-semibold text-ink hover:bg-field"
                  >
                    <FiRefreshCw size={15} aria-hidden="true" /> Renew instead
                  </button>
                )}
              </div>
            )}

            {isLocked && (
              <div role="note" className="flex flex-col gap-3 rounded-xl border border-line-strong bg-panel p-3 text-sm text-ink-2 sm:flex-row sm:items-center sm:justify-between md:col-span-2">
                <span>
                  {isPaused
                    ? 'This subscription is paused, so its package and dates cannot be changed here. Resume it first. To upgrade after that, edit it again and the balance is charged.'
                    : 'This subscription has ended, so its package and dates cannot be changed here. Use Renew to choose a package and record the payment.'}
                </span>
                {isEnded && onRenew && (
                  <button
                    type="button"
                    onClick={() => onRenew(editedSubscription)}
                    className="press btn-step inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-line bg-panel px-4 text-sm font-semibold text-ink-2 hover:border-line-strong hover:bg-field hover:text-ink"
                  >
                    Renew
                  </button>
                )}
              </div>
            )}

            {!isEditing && !ongoing && loyalDiscount > 0 && (
              <div className="md:col-span-2 flex items-center gap-2 rounded-lg border border-positive/40 bg-positive-soft p-3 text-sm font-medium text-positive dark:border-positive/40 dark:bg-positive-soft dark:text-positive">
                <FiCheckCircle size={18} />
                Loyal member discount: &#8369;{formatNumber(loyalDiscount)} off, applied automatically.
              </div>
            )}
            {isUpgrade && (
              <div className="md:col-span-2 rounded-xl border border-brand-navy/30 bg-brand-navy-50 p-3 text-sm font-semibold text-brand-navy dark:border-brand-navy-200/30 dark:bg-brand-navy-200/10 dark:text-brand-navy-200">
                Upgrade price: &#8369;{formatNumber(selectedPlan.price)}
                {upgradePrice.discount > 0 && <> minus &#8369;{formatNumber(upgradePrice.discount)} loyal member discount</>}
                {' '}minus &#8369;{formatNumber(upgradeFrom.amount_paid || 0)} already paid = &#8369;{formatNumber(amountDue)} due.
              </div>
            )}

            {selectedPlan && formData.member_id && !blocksSale && (
              <div className="md:col-span-2 rounded-xl border border-line bg-panel p-4" aria-live="polite">
                <p className="mb-2 text-xs font-medium text-muted">Summary</p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                  <dt className="text-muted">Package</dt>
                  <dd className="text-right font-medium text-ink">{selectedPlan.name}</dd>
                  <dt className="text-muted">Valid</dt>
                  <dd className="text-right text-ink">{formData.start_date && formData.end_date ? `${isUpgrade ? getLocalDateString() : formData.start_date} to ${formData.end_date}` : '—'}</dd>
                  <dt className="border-t border-line pt-2 font-medium text-ink">Amount to receive</dt>
                  <dd className="border-t border-line pt-2 text-right font-display text-lg font-semibold tabular-nums text-ink">
                    {/* Only an upgrade is charged when editing. */}
                    &#8369;{formatNumber(isEditing && !isUpgrade ? 0 : amountDue)}
                  </dd>
                </dl>
              </div>
            )}

              <label className="block">
                <span className={labelClass}>Start date</span>
                <input 
                  type="date" 
                  required 
                  disabled={isLocked || hasStarted || isUpgrade}
                  // A new sale may start up to 30 days back (a late entry) or 60 days ahead, as the server allows.
                  min={isEditing ? (!isLocked && !hasStarted ? getLocalDateString() : undefined) : addDaysToDateString(getLocalDateString(), -30)}
                  max={isLocked || hasStarted ? undefined : addDaysToDateString(getLocalDateString(), 60)}
                  value={isUpgrade ? getLocalDateString() : formData.start_date}  
                  onChange={(e) => setFormData({ ...formData, start_date: e.target.value })}
                  className={inputClass}
                />
                {isUpgrade
                  ? <span className="mt-1 block text-xs font-medium text-muted">An upgrade starts today and runs the full length of the new package.</span>
                  : hasStarted && <span className="mt-1 block text-xs font-medium text-muted">Already started, so the dates cannot be moved. Use Renew to add days.</span>}
              </label>
              <label className="block">
                <span className={labelClass}>Expiry date (worked out for you)</span>
                <input 
                  type="date" 
                  value={formData.end_date} 
                  disabled 
                  className="mt-1 w-full p-2.5 bg-hover dark:bg-hover border border-line dark:border-line rounded-xl text-muted cursor-not-allowed font-medium" 
                />
              </label>
          </form>
        </div>
        <div className="flex justify-end gap-3 border-t border-line bg-field p-4 dark:border-line dark:bg-hover sm:p-5">
          <button 
            type="button" 
            onClick={requestClose}
            disabled={isSaving} 
            className="press btn-step inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-panel px-5 text-sm font-semibold text-ink-2 hover:border-line-strong hover:bg-field hover:text-ink disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            form="subForm"
            type="submit"
            disabled={isSaving || blocksSale}
            title={blocksSale ? 'This member already has a subscription. Use Renew, or choose another package to upgrade.' : undefined}
            className={primaryButtonClass}
          >
            {isSaving ? <FiLoader className="animate-spin" size={18} /> : <FiSave size={18} />} {isSaving ? 'Processing...' : (isEditing ? 'Save changes' : 'Save subscription')}
          </button>
        </div>
      </div>
    </div>
    {unsavedChangesGuard.dialog}
    </>
  );
}
