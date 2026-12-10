import { parseDay } from '../../utils/dateFormat';
import { GYM_HOURS } from '../../utils/gymHours';

/**
 * What a receipt says. It is read from what was saved with the payment, so
 * printing the same receipt again later always gives the same receipt.
 */

/** Opening hours printed on receipts (set in utils/gymHours.js). */
export { GYM_HOURS };

const formatDay = (date) => date.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });

const isSameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function getReceiptDetails(txn) {
  const isSubscription = String(txn.type || '').startsWith('Subscription');
  const isUpgrade = txn.type === 'Subscription Upgrade';
  const packageName = txn.package_name_snapshot || txn.membership?.plan_type || 'Subscription';
  const amount = Number(txn.amount);

  // The day it was paid. The time is only known for a payment recorded that same day.
  const paidOn = parseDay(txn.transaction_date);
  const recordedAt = txn.created_at ? new Date(txn.created_at) : null;
  const hasTime = paidOn && recordedAt && !Number.isNaN(recordedAt.getTime()) && isSameDay(paidOn, recordedAt);

  // Only shown when the package price at the time was saved. Paid above it:
  // the one-time entrance fee of a first month. Paid below it: the loyalty
  // discount that older payments (before December 2026) had.
  const listPrice = Number(txn.list_price);
  const hasListPrice = isSubscription && !isUpgrade && listPrice > 0;
  const discount = hasListPrice && listPrice > amount ? listPrice - amount : 0;
  const entranceFee = hasListPrice && amount > listPrice ? amount - listPrice : 0;

  let validThru = 'N/A';
  if (!isSubscription) {
    if (paidOn) validThru = `${formatDay(paidOn)} (${GYM_HOURS})`;
  } else {
    // Only very old payments have no saved days: those show the subscription's dates.
    const start = parseDay(txn.period_start || txn.membership?.start_date);
    const end = parseDay(txn.period_end || txn.membership?.end_date);
    if (start && end) validThru = `${formatDay(start)} - ${formatDay(end)} (${GYM_HOURS})`;
  }

  let itemName = 'Walk-In Access';
  if (isUpgrade) itemName = `${packageName} Upgrade (full price)`;
  else if (isSubscription) itemName = `${packageName} Bill`;

  return {
    date: paidOn ? formatDay(paidOn) : 'N/A',
    time: hasTime ? recordedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }) : null,
    memberName: txn.member ? `${txn.member.first_name} ${txn.member.last_name}` : txn.member_name_snapshot || 'Walk-In Guest',
    memberId: txn.member?.id ? String(txn.member.id).padStart(4, '0') : 'N/A',
    membership: isSubscription ? `${packageName}${isUpgrade ? ' + Upgraded' : ''}` : 'Walk-In',
    itemName,
    basePrice: amount + discount - entranceFee,
    discount,
    entranceFee,
    amount,
    validThru,
  };
}
