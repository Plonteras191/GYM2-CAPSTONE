import React from 'react';
import { FiX, FiRefreshCw, FiLoader } from 'react-icons/fi';
import api from '../../../api';
import { fieldClass, labelClass } from '../../../components/ui/field';
import StyledSelect from '../../../components/ui/StyledSelect';
import { formatNumber } from '../../../utils/numberFormat';
import { getLocalDateString } from '../../../utils/dateFormat';
import { isAfterClosing } from '../../../utils/gymHours';
import { addDaysToDateString, formatDateString, getSubscriptionPrice, loyaltyCountOf } from '../pricing';
import { isCurrentSubscription } from '../subscriptionStatus';
import { isWalkInPackage, isWithCoachPackage } from '../packageCategories';
import { DEFAULT_DAYS_PER_WEEK, bodyGoalLabel, daysPerWeekLabel } from '../trainingGoals';
import TrainingGoalFields from './TrainingGoalFields';



/**
 * Renew a subscription in one step. A running subscription is extended from
 * its end date (the member keeps every day they paid for); one that has ended
 * starts again today. The summary shows the new dates and the amount before
 * anything is saved.
 */
export default function RenewSubscriptionModal({ subscription, subscriptions, plans, isSaving, onClose, onConfirm }) {
  // The package defaults to the subscription's own; choosing another one overrides it.
  const [chosenPlanId, setChosenPlanId] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState('');
  const [referenceNumber, setReferenceNumber] = React.useState('');
  // With Coach: which 30-day training plan comes with the new month.
  const [trainingGoal, setTrainingGoal] = React.useState({ body_goal: '', days_per_week: DEFAULT_DAYS_PER_WEEK });

  const memberId = subscription?.member_id;
  React.useEffect(() => {
    setChosenPlanId('');
    setPaymentMethod('');
    setReferenceNumber('');
    setTrainingGoal({ body_goal: '', days_per_week: DEFAULT_DAYS_PER_WEEK });
    if (!memberId) return undefined;
    // Filled in with the member's last choice, unless staff already picked one.
    let isCurrent = true;
    api.get(`/members/${memberId}/workout-program`)
      .then(res => {
        const last = res.data?.last_choice;
        if (isCurrent && last) setTrainingGoal(chosen => (chosen.body_goal ? chosen : last));
      })
      .catch(() => {});
    return () => { isCurrent = false; };
  }, [subscription, memberId]);

  if (!subscription) return null;

  const currentPlan = plans.find(plan => String(plan.id) === String(subscription.plan_id))
    || plans.find(plan => plan.name === subscription.plan_type);
  const planId = chosenPlanId || (currentPlan ? String(currentPlan.id) : '');

  const memberName = subscription.member
    ? `${subscription.member.first_name} ${subscription.member.last_name}`
    : subscription.member_name_snapshot || 'this member';
  const isRunning = isCurrentSubscription(subscription);
  const selectablePlans = plans.filter(plan => !isWalkInPackage(plan));
  const selectedPlan = plans.find(plan => String(plan.id) === String(planId));
  const duration = Number(selectedPlan?.duration_days) || 30;

  const today = getLocalDateString();
  const periodStart = isRunning ? String(subscription.end_date).slice(0, 10) : today;
  const periodEnd = addDaysToDateString(periodStart, duration);

  // Same rule as everywhere: the package price, plus the entrance fee only on
  // a member's very first month. The server charges the same amount.
  const { price, entranceFee } = selectedPlan
    ? getSubscriptionPrice(selectedPlan, loyaltyCountOf(subscriptions, subscription.member_id))
    : { price: 0, entranceFee: 0 };

  const picksTrainingPlan = isWithCoachPackage(selectedPlan);
  const canSave = Boolean(selectedPlan) && Boolean(paymentMethod) && (!picksTrainingPlan || Boolean(trainingGoal.body_goal)) && !isSaving;
  const submit = (event) => {
    event.preventDefault();
    if (!canSave) return;
    onConfirm({
      plan_id: selectedPlan.id,
      payment_method: paymentMethod,
      reference_number: referenceNumber,
      amount: price,
      ...(picksTrainingPlan ? trainingGoal : {}),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-dark/60 p-0 backdrop-blur-sm animate-fade-in sm:p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="renew-title" className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 flex w-full max-w-lg flex-col overflow-hidden border-line sm:max-h-[90vh] h-dvh max-h-none rounded-none border-0 sm:h-auto sm:rounded-2xl sm:border bg-panel shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-line bg-field py-3.5 pl-6 pr-4">
          <h3 id="renew-title" className="flex items-center gap-2.5 text-[18px] font-semibold tracking-[-0.01em] text-ink">
            <span className="flex shrink-0 items-center"><FiRefreshCw size={18} /></span> Renew subscription
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close renew subscription"
            className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-panel text-muted hover:bg-negative-soft hover:text-negative disabled:opacity-50"
          >
            <FiX size={18} />
          </button>
        </div>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-hover p-4 sm:p-5">
            {/* Who and what, in one small card. */}
            <div className="rounded-xl border border-line bg-panel px-4 py-3">
              <p className="truncate text-[15px] font-semibold text-ink">{memberName}</p>
              <p className="mt-0.5 text-[13px] text-muted">
                {currentPlan?.name || subscription.plan_type}
                {' · '}
                {isRunning
                  ? `runs until ${formatDateString(subscription.end_date)}`
                  : `ended ${formatDateString(subscription.end_date) || 'earlier'}`}
              </p>
            </div>

            {/* A running subscription keeps its package (use Edit to change it), so the box shows only for an ended one. */}
            {!isRunning && (
              <label className="block">
                <span className={labelClass}>Package</span>
                <StyledSelect
                  value={planId}
                  onChange={event => setChosenPlanId(event.target.value)}
                  aria-label="Package"
                  className={fieldClass}
                >
                  {!selectedPlan && <option value="" disabled>Choose a package</option>}
                  {selectablePlans.map(plan => (
                    <option key={plan.id} value={plan.id} data-short={plan.name}>{plan.name} (₱{formatNumber(plan.price)})</option>
                  ))}
                </StyledSelect>
                {!selectedPlan && (
                  <span role="alert" className="mt-1.5 block text-xs font-medium text-warn">
                    The old package no longer exists. Choose one to continue.
                  </span>
                )}
              </label>
            )}

            {picksTrainingPlan && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <TrainingGoalFields
                  bodyGoal={trainingGoal.body_goal}
                  daysPerWeek={trainingGoal.days_per_week}
                  onChange={choice => setTrainingGoal({ ...trainingGoal, ...choice })}
                />
              </div>
            )}

            {/* Payment method and reference side by side. */}
            <div className="grid grid-cols-2 gap-3">
              <label className="block min-w-0">
                <span className={labelClass}>Payment method</span>
                <StyledSelect
                  required
                  value={paymentMethod}
                  onChange={event => setPaymentMethod(event.target.value)}
                  aria-label="Payment method"
                  className={`${fieldClass} ${paymentMethod ? '' : '!text-muted'}`}
                >
                  <option value="" disabled>Choose method</option>
                  <option value="Cash">Cash</option>
                  <option value="Gcash">GCash</option>
                  <option value="Maya">Maya</option>
                </StyledSelect>
              </label>
              <label className="block min-w-0">
                <span className={labelClass}>Reference no. <span className="font-normal normal-case text-muted">(optional)</span></span>
                <input
                  type="text"
                  value={referenceNumber}
                  onChange={event => setReferenceNumber(event.target.value)}
                  maxLength={100}
                  className={fieldClass}
                  placeholder="Receipt no."
                />
              </label>
            </div>

            {/* The summary, like a receipt (same look as Subscribe a member). */}
            <div className="rounded-xl border border-line bg-panel p-4">
              <p className="mb-2 text-xs font-medium text-muted">Summary</p>
              <div className="space-y-1.5 text-sm normal-case">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="shrink-0 text-muted">New period</span>
                  <span className="text-right">
                    <span className="font-medium text-ink">
                      <span className="whitespace-nowrap">{formatDateString(periodStart)}</span> → <span className="whitespace-nowrap">{selectedPlan ? formatDateString(periodEnd) : '—'}</span>
                    </span>
                    <span className="block text-xs text-muted">
                      {isRunning ? `+${duration} days after the current end, no days lost` : `${duration} days, starting today`}
                    </span>
                  </span>
                </div>
                {picksTrainingPlan && trainingGoal.body_goal && (
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="shrink-0 text-muted">Training plan</span>
                    <span className="text-right">
                      <span className="text-ink">30 days, {bodyGoalLabel(trainingGoal.body_goal)}, {daysPerWeekLabel(trainingGoal.days_per_week).toLowerCase()}</span>
                      <span className="block text-xs text-muted">{isRunning ? 'Starts when the current plan is finished' : isAfterClosing() ? 'Starts tomorrow' : 'Starts today'}</span>
                    </span>
                  </div>
                )}
                <div className="!mt-3 border-t border-dashed border-line" />
                <div className="flex items-baseline justify-between gap-4 pt-1.5">
                  <span className="text-ink-2">{selectedPlan ? `${selectedPlan.name} package` : 'Package'}</span>
                  <span className="tabular-nums text-ink">{selectedPlan ? `₱${formatNumber(selectedPlan.price)}` : '—'}</span>
                </div>
                {entranceFee > 0 && (
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="text-ink-2">
                      Entrance fee
                      <span className="block text-xs text-muted">One-time, first month only</span>
                    </span>
                    <span className="tabular-nums text-ink">+₱{formatNumber(entranceFee)}</span>
                  </div>
                )}
                <div className="!mt-3 border-t border-line" />
                <div className="flex items-center justify-between gap-4 pt-1.5">
                  <span className="font-semibold text-ink">Amount to receive</span>
                  <span className="font-display text-xl font-semibold tabular-nums text-ink">{selectedPlan ? `₱${formatNumber(price)}` : '—'}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3 border-t border-line bg-field p-4 sm:p-5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="press btn-step inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-panel px-5 text-sm font-semibold text-ink-2 hover:border-line-strong hover:bg-field hover:text-ink disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSave}
              className="press btn-step inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-gold px-5 text-sm font-semibold text-brand-dark shadow-[inset_0_-1px_0_rgb(13_13_13/0.15)] hover:bg-brand-gold-500 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {isSaving ? <FiLoader className="animate-spin" size={18} /> : <FiRefreshCw size={18} />}
              {isSaving ? 'Renewing…' : selectedPlan ? `Renew · ₱${formatNumber(price)}` : 'Renew'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
