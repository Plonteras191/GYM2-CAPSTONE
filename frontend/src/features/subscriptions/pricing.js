import { isCurrentSubscription, isRunningSubscription } from './subscriptionStatus';

/**
 * Price rules shared by the "Subscribe a member" form and the Renew dialog.
 * The server decides the price (backend/app/Services/SubscriptionPricing.php);
 * these show the same number before anything is saved.
 *
 * Loyalty discount: PHP 20 off for every month the member already bought (each
 * paid sale or renewal), on packages above PHP 300, never below PHP 300. It
 * applies to a new sale, a renewal (early or late) and an upgrade alike.
 */
export const LOYALTY_DISCOUNT_STEP = 20;
export const LOYALTY_PRICE_FLOOR = 300;

/**
 * How many months the member already bought, as the server counted it.
 * beforePeriod: only those bought before their current period began (what an
 * upgrade of this period is priced with). 0 for a member who never subscribed.
 */
export function loyaltyCountOf(subscriptions, memberId, { beforePeriod = false } = {}) {
  const sub = subscriptions.find(item => String(item.member_id) === String(memberId));
  if (!sub) return 0;
  return Number(beforePeriod ? sub.loyalty_count_before_period : sub.loyalty_count) || 0;
}

/** { price, discount } for a package, given how many months the member already bought. */
export function getLoyaltyPrice(plan, monthsBought) {
  const listPrice = Number(plan?.price) || 0;
  if (listPrice <= LOYALTY_PRICE_FLOOR) return { price: listPrice, discount: 0 };

  let discount = monthsBought * LOYALTY_DISCOUNT_STEP;
  let price = listPrice - discount;
  if (price < LOYALTY_PRICE_FLOOR) {
    price = LOYALTY_PRICE_FLOOR;
    discount = listPrice - LOYALTY_PRICE_FLOOR;
  }
  return { price, discount };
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
