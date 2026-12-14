import React from 'react';
import { fieldClass, labelClass as sharedLabelClass } from '../../../components/ui/field';
import { FiX, FiSave, FiLoader, FiPlus, FiEdit2, FiInfo, FiRefreshCw, FiAlertTriangle } from 'react-icons/fi';
import useUnsavedChangesGuard from '../../../components/ui/useUnsavedChangesGuard.jsx';
import SearchableMemberSelect from '../../../components/ui/SearchableMemberSelect.jsx';
import StyledSelect from '../../../components/ui/StyledSelect';
import DatePicker from '../../../components/ui/DatePicker';
import { formatNumber } from '../../../utils/numberFormat';
import { formatShortDay, getLocalDateString } from '../../../utils/dateFormat';
import { isWalkInPackage, isWithCoachPackage } from '../packageCategories';
import { addDaysToDateString, getUpgradeAmountDue } from '../pricing';
import { describeOngoingSubscription, findOngoingSubscription, isRunningSubscription } from '../subscriptionStatus';
import { daysLeftToday, pausedDaysLeft } from '../subscriptionPause';
import { bodyGoalLabel, daysPerWeekLabel } from '../trainingGoals';
import TrainingGoalFields from './TrainingGoalFields';

export default function SubscriptionFormModal({
  isOpen,
  isEditing,
  isSaving,
  formData,
  setFormData,
  membersList,
  subscriptions,
  plans,
  entranceFee,
  calculatedPrice,
  onClose,
  onSave,
  onRenew
}) {
  // What staff typed or chose. The expiry date is left out: the page works it
  // out by itself (and rewrites it as the form opens), so it is not a change
  // anyone made. Dates are compared as YYYY-MM-DD.
  const typedFields = (data) => JSON.stringify({
    member_id: String(data.member_id ?? ''),
    plan_type: data.plan_type || '',
    body_goal: data.body_goal || '',
    days_per_week: data.days_per_week || '',
    start_date: String(data.start_date || '').slice(0, 10),
    payment_method: data.payment_method || '',
    reference_number: data.reference_number || '',
    notes: data.notes || '',
  });
  const initialSnapshotRef = React.useRef(null);
  React.useEffect(() => {
    if (isOpen) initialSnapshotRef.current = typedFields(formData);
    // The snapshot is taken once, when the form opens.
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const unsavedChangesGuard = useUnsavedChangesGuard(
    isOpen && initialSnapshotRef.current !== null && typedFields(formData) !== initialSnapshotRef.current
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
  // An upgrade costs the full price of the new package; the old one's days left end today.
  const amountDue = isUpgrade
    ? getUpgradeAmountDue(selectedPlan)
    : calculatedPrice;
  const upgradeDaysLeft = isUpgrade ? daysLeftToday(upgradeFrom) : null;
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
      text: `${daysLeftToday(ongoing)} days left. To add more days, use Renew. Best is to let them finish it first. To upgrade now anyway, choose the new package under Package: its full price is charged.`,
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

  // Short notes shown under a field (desktop) or under its row (phone).
  const prettyDate = (value) => (value
    ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : 'the current period');
  // A new sale or an upgrade is paid now; a plain edit charges nothing.
  const isCharged = !isEditing || isUpgrade;
  // Paying for With Coach also picks the member's ready-made 30-day training plan.
  const picksTrainingPlan = isWithCoachPackage(selectedPlan) && isCharged && !blocksSale && !isLocked;
  const showEntranceFee = isCharged && !isUpgrade && entranceFee > 0;
  const dateNote = isUpgrade
    ? 'An upgrade starts today and runs the full length of the new package.'
    : hasStarted ? 'Already started, so the dates cannot be moved. Use Renew to add days.' : '';

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-brand-dark/60 backdrop-blur-sm animate-fade-in">
      <div className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 flex w-full max-w-2xl flex-col overflow-hidden border-line sm:max-h-[90vh] h-dvh max-h-none rounded-none border-0 sm:h-auto sm:rounded-2xl sm:border bg-panel shadow-2xl dark:border-line dark:bg-panel">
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
              {/* Desktop rows: Member | Package, Body goal | Days per week (With Coach
                  only), Start | Expiry, Payment method | Reference. Phone and tablet: one field per row, but the two dates
                  side by side. */}
              <label className="block min-w-0">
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
                  {filteredDropdownPlans.map(p => <option className="bg-panel text-ink dark:bg-field dark:text-ink" key={p.id} value={p.name} data-short={p.name}>{p.name} (₱{formatNumber(p.price)})</option>)}
                </StyledSelect>
              </label>
              {picksTrainingPlan && (
                <TrainingGoalFields
                  bodyGoal={formData.body_goal}
                  daysPerWeek={formData.days_per_week}
                  onChange={choice => setFormData({ ...formData, ...choice })}
                />
              )}
              {/* Desktop: "contents" drops this wrapper, so the dates are one row of the form. */}
              <div className="grid grid-cols-2 gap-3 md:contents">
              <label className="block min-w-0">
                <span className={labelClass}>Start date</span>
                <DatePicker
                  label="Start date"
                  required
                  disabled={isLocked || hasStarted || isUpgrade}
                  // A new sale may start up to 30 days back (a late entry) or 60 days ahead, as the server allows.
                  min={isEditing ? (!isLocked && !hasStarted ? getLocalDateString() : undefined) : addDaysToDateString(getLocalDateString(), -30)}
                  max={isLocked || hasStarted ? undefined : addDaysToDateString(getLocalDateString(), 60)}
                  value={isUpgrade ? getLocalDateString() : formData.start_date}
                  onChange={startDate => setFormData({ ...formData, start_date: startDate })}
                  className={inputClass}
                />
                {dateNote && <span className="mt-1 hidden text-xs font-medium text-muted md:block">{dateNote}</span>}
              </label>
              <label className="block min-w-0">
                <span className={labelClass}>Expiry date <span className="hidden normal-case md:inline">(worked out for you)</span></span>
                <DatePicker
                  label="Expiry date"
                  placeholder="—"
                  value={formData.end_date}
                  disabled
                  className={`${inputClass} cursor-not-allowed`}
                />
              </label>
              </div>
              {dateNote && <p className="-mt-2 text-xs font-medium text-muted md:hidden">{dateNote}</p>}
              <label className="block min-w-0">
                <span className={labelClass}>Payment method</span>
                <StyledSelect
                  required
                  value={formData.payment_method || ''}
                  onChange={(e) => setFormData({ ...formData, payment_method: e.target.value })}
                  aria-label="Payment Method"
                  className={`${inputClass} ${formData.payment_method ? '' : '!text-muted dark:!text-muted'}`}
                >
                  <option className="bg-panel text-ink dark:bg-field dark:text-ink" value="" disabled>Choose method</option>
                  <option className="bg-panel text-ink dark:bg-field dark:text-ink" value="Cash">Cash</option>
                  <option className="bg-panel text-ink dark:bg-field dark:text-ink" value="Gcash">Gcash</option>
                  <option className="bg-panel text-ink dark:bg-field dark:text-ink" value="Maya">Maya</option>
                </StyledSelect>
              </label>
              <label className="block min-w-0">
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
                    ? 'This subscription is paused, so its package and dates cannot be changed here. Resume it first. To upgrade after that, edit it again and the full price of the new package is charged.'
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

            {isUpgrade && (
              <div role="alert" className="md:col-span-2 flex items-start gap-3 rounded-xl border border-warn/40 bg-warn-soft p-3 text-sm text-ink">
                <FiAlertTriangle size={18} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
                <p>
                  <span className="font-semibold">
                    {memberName} still has {upgradeFrom.plan_type}
                    {upgradeDaysLeft != null ? ` with ${upgradeDaysLeft} day${upgradeDaysLeft === 1 ? '' : 's'} left` : ''}
                    {upgradeFrom.end_date ? ` (until ${formatShortDay(upgradeFrom.end_date)})` : ''}.
                  </span>{' '}
                  Best is to let them finish it, then sell {selectedPlan.name}. Upgrading now charges the full &#8369;{formatNumber(amountDue)}, and the days left on {upgradeFrom.plan_type} end today.
                </p>
              </div>
            )}

            {selectedPlan && formData.member_id && !blocksSale && (
              <div className="md:col-span-2 rounded-xl border border-line bg-panel p-4" aria-live="polite">
                <p className="mb-2 text-xs font-medium text-muted">Summary</p>
                {/* Like a receipt: one row per line, full-width dividers, each part of the price shown. */}
                <div className="space-y-1.5 text-sm normal-case">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="text-muted">Package</span>
                    <span className="text-right font-medium text-ink">{selectedPlan.name}</span>
                  </div>
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="shrink-0 text-muted">Valid</span>
                    <span className="text-right text-ink">
                      {formData.start_date && formData.end_date
                        ? <><span className="whitespace-nowrap">{prettyDate(isUpgrade ? getLocalDateString() : formData.start_date)}</span> – <span className="whitespace-nowrap">{prettyDate(formData.end_date)}</span></>
                        : '—'}
                    </span>
                  </div>
                  {picksTrainingPlan && formData.body_goal && (
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="shrink-0 text-muted">Training plan</span>
                      <span className="text-right text-ink">30 days, {bodyGoalLabel(formData.body_goal)}, {daysPerWeekLabel(formData.days_per_week).toLowerCase()}</span>
                    </div>
                  )}
                  {isCharged && (
                    <>
                      <div className="!mt-3 border-t border-dashed border-line" />
                      <div className="flex items-baseline justify-between gap-4 pt-1.5">
                        <span className="text-ink-2">{selectedPlan.name} package{isUpgrade ? ' (upgrade)' : ''}</span>
                        <span className="tabular-nums text-ink">&#8369;{formatNumber(selectedPlan.price)}</span>
                      </div>
                      {showEntranceFee && (
                        <div className="flex items-baseline justify-between gap-4">
                          <span className="text-ink-2">
                            Entrance fee
                            <span className="block text-xs text-muted">One-time, first month only</span>
                          </span>
                          <span className="tabular-nums text-ink">+&#8369;{formatNumber(entranceFee)}</span>
                        </div>
                      )}
                    </>
                  )}
                  <div className="!mt-3 border-t border-line" />
                  <div className="flex items-center justify-between gap-4 pt-1.5">
                    <span className="font-semibold text-ink">Amount to receive</span>
                    <span className="font-display text-xl font-semibold tabular-nums text-ink">
                      {/* Only an upgrade is charged when editing. */}
                      &#8369;{formatNumber(isCharged ? amountDue : 0)}
                    </span>
                  </div>
                </div>
                {showEntranceFee && (
                  <p className="mt-3 rounded-lg bg-field px-3 py-2 text-xs normal-case text-ink-2">
                    Next month onwards: {selectedPlan.name} is &#8369;{formatNumber(selectedPlan.price)} a month (no entrance fee).
                  </p>
                )}
              </div>
            )}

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
