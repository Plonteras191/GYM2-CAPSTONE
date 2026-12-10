import { isCurrentSubscription, isRunningSubscription } from './subscriptionStatus';

/**
 * Price rules shared by the "Subscribe a member" form and the Renew dialog.
 * The server decides the price (backend/app/Services/SubscriptionPricing.php);
 * these show the same number before anything is saved.
 *
 * Entrance fee: a member's first month on a normal (Monthly) package costs the
 * package price plus a one-time PHP 200 entrance fee (PHP 500 + 200 = PHP 700).
 * Every month after that is the package price, for good, even after a break.
 * With Coach packages never have the fee.
 */
export const ENTRANCE_FEE = 200;
const ENTRANCE_FEE_CATEGORIES = ['normal'];

/**
 * How many months the member already bought, as the server counted it.
 * beforePeriod: only those bought before their current period began (what an
 * upgrade of this period is priced with). 0 for a member who never subscribed
 * (a new member, who pays the entrance fee).
 */
export function loyaltyCountOf(subscriptions, memberId, { beforePeriod = false } = {}) {
  const sub = subscriptions.find(item => String(item.member_id) === String(memberId));
  if (!sub) return 0;
  return Number(beforePeriod ? sub.loyalty_count_before_period : sub.loyalty_count) || 0;
}

/**
 * { price, entranceFee } for a package, given how many months the member
 * already bought. price includes the entrance fee.
 */
export function getSubscriptionPrice(plan, monthsBought) {
  const listPrice = Number(plan?.price) || 0;
  const entranceFee = Number(monthsBought) === 0 && ENTRANCE_FEE_CATEGORIES.includes(plan?.category || 'normal')
    ? ENTRANCE_FEE
    : 0;
  return { price: listPrice + entranceFee, entranceFee };
}

/**
 * The package money a running subscription's current period has paid: what
 * was paid, minus an entrance fee paid with the first month (as the server
 * counted it).
 */
export function getPackageMoneyPaid(subscription) {
  return Math.max(0, (Number(subscription?.amount_paid) || 0) - (Number(subscription?.entrance_fee_paid) || 0));
}

/**
 * What an upgrade of a running subscription to newPlan costs, as the server
 * charges it. The gym's rule: the full price of the new package (never an
 * entrance fee: the member has already joined). Nothing paid for the old
 * package is credited, and its days left end on the day of the upgrade.
 */
export function getUpgradeAmountDue(newPlan) {
  return Math.max(0, Number(newPlan?.price) || 0);
}

/** A YYYY-MM-DD date string moved by `days` days (local calendar, no time zone surprises). */
export function addDaysToDateString(dateString, days) {
  const [year, month, day] = String(dateString || '').slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return '';
  const moved = new Date(year, month - 1, day + (Number(days) || 0));
  return [moved.getFullYear(), String(moved.getMonth() + 1).padStart(2, '0'), String(moved.getDate()).padStart(2, '0')].join('-');
}

/** "Nov 17, 2026" for a YYYY-MM-DD date string. */
export function formatDateString(dateString) {
  const [year, month, day] = String(dateString || '').slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return '';
  return new Date(year, month - 1, day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Whole days from one YYYY-MM-DD date to another (0 when either is missing). */
export function daysBetweenDateStrings(from, to) {
  const toUtc = (value) => {
    const [year, month, day] = String(value || '').slice(0, 10).split('-').map(Number);
    return year && month && day ? Date.UTC(year, month - 1, day) : null;
  };
  const start = toUtc(from);
  const end = toUtc(to);
  return start === null || end === null ? 0 : Math.round((end - start) / 86400000);
}

/** True when a subscription belongs to a package (by id, or by name for older records without one). */
export function isSubscriptionOfPackage(subscription, plan) {
  return String(subscription.plan_id) === String(plan.id) || (!subscription.plan_id && subscription.plan_type === plan.name);
}

/** How many subscriptions to this package are running today. */
export function countRunningSubscriptions(plan, subscriptions) {
  return subscriptions.filter(sub => isRunningSubscription(sub) && isSubscriptionOfPackage(sub, plan)).length;
}

/** How many subscriptions still need this package: running, not started yet, or paused. */
export function countSubscriptionsInUse(plan, subscriptions) {
  return subscriptions.filter(sub => (isCurrentSubscription(sub) || sub.status === 'Paused') && isSubscriptionOfPackage(sub, plan)).length;
}
