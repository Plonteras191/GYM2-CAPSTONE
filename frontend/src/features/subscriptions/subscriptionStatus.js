import { formatShortDay, getLocalDateString } from '../../utils/dateFormat';

/*
 * The one place that decides whether a subscription is running, so every page
 * counts the same way (and the same way as the server).
 */

const day = (value) => String(value || '').slice(0, 10);

/** Active and not past its end date. It may not have started yet. */
export const isCurrentSubscription = (sub, today = getLocalDateString()) =>
  sub?.status === 'Active' && (!sub.end_date || day(sub.end_date) >= today);

/** Running today: active, already started and not yet ended. */
export const isRunningSubscription = (sub, today = getLocalDateString()) =>
  isCurrentSubscription(sub, today) && (!sub.start_date || day(sub.start_date) <= today);

/** Still the member's subscription: paused, running or about to start. */
export const isOngoingSubscription = (sub, today = getLocalDateString()) =>
  sub?.status === 'Paused' || isCurrentSubscription(sub, today);

/** The member's ongoing subscription, or null when they have none. */
export const findOngoingSubscription = (subscriptions, memberId, today = getLocalDateString()) =>
  memberId
    ? subscriptions.find(sub => String(sub.member_id) === String(memberId) && isOngoingSubscription(sub, today)) || null
    : null;

/** A few words about an ongoing subscription: "Until Dec 20", "Paused", "Starts Dec 10". */
export const describeOngoingSubscription = (sub, today = getLocalDateString()) => {
  if (!sub) return '';
  if (sub.status === 'Paused') return 'Paused';
  if (sub.start_date && day(sub.start_date) > today) return `Starts ${formatShortDay(sub.start_date)}`;
  return `Until ${formatShortDay(sub.end_date)}`;
};
