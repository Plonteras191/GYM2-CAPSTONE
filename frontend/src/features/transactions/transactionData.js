/**
 * The /transactions list as the Transactions page shows it: a payment for a
 * daily plan is listed as a walk-in. Shared with the background prefetcher.
 */
export function normalizeTransactions(data) {
  const responseTransactions = Array.isArray(data) ? data : (data?.data || []);
  return responseTransactions.map(transaction => {
    // Very old payments for a walk-in package were saved as a subscription
    // payment. The package kind saved with the payment decides; only payments
    // saved without one are judged by the name.
    const dailyPlanPayment = transaction.type === 'Subscription Payment'
      && (transaction.package_category_snapshot
        ? transaction.package_category_snapshot === 'walk_in'
        : /daily/i.test(`${transaction.membership?.plan_type || ''} ${transaction.description || ''}`));
    return dailyPlanPayment
      ? { ...transaction, type: 'Walk-in Guest', description: 'Walk-in Guest' }
      : transaction;
  });
}
