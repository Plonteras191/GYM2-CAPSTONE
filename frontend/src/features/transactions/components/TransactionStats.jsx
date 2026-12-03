import React from 'react';
import { formatNumber } from '../../../utils/numberFormat';
import { StatStrip, StatCell } from '../../../components/ui/StatStrip';

const peso = (v) => `₱ ${formatNumber(v, Number.isInteger(Number(v)) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2 })}`;

const shortDay = (key) => {
  const [y, m, d] = String(key || '').split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
};

// Muscle Bros.ph does not refund, so total income is the revenue.
// These always cover every payment: the search and filters below do not change them.
export default function TransactionStats({ todayIncome, monthIncome, monthStart, totalIncome, paymentCount, isLoading = false }) {
  return (
    <StatStrip>
      <StatCell label="Today" hint="Collected today" tone="orange" isLoading={isLoading} value={todayIncome} format={peso} />
      <StatCell label="This month" hint={`Collected since ${shortDay(monthStart)}`} tone="red" isLoading={isLoading} value={monthIncome} format={peso} />
      <StatCell label="Total income" hint="Completed payments, all time" tone="gold" isLoading={isLoading} value={totalIncome} format={peso} />
      <StatCell label="Payments" hint="Completed payments, all time" tone="slate" isLoading={isLoading} value={paymentCount} format={formatNumber} />
    </StatStrip>
  );
}
