import React from 'react';
import { FiTag, FiPlus, FiEdit2, FiTrash2, FiLoader } from 'react-icons/fi';
import Button from '../../../components/ui/Button';
import IconButton from '../../../components/ui/IconButton';
import Badge from '../../../components/ui/Badge';
import TableShell, { CARD_GRID, MobileCard } from '../../../components/ui/TableShell';
import { StatStrip, StatCell } from '../../../components/ui/StatStrip';
import { thClass, tdClass } from '../../../components/ui/field';
import { formatNumber } from '../../../utils/numberFormat';
import { getLocalDateString } from '../../../utils/dateFormat';
import { getPackageColor, isWalkInPackage } from '../packageCategories';
import { countRunningSubscriptions } from '../pricing';

/** The kinds of package, in the order they are listed. */
const KINDS = {
  normal: { order: 0, label: 'Regular', badge: 'default' },
  with_coach: { order: 1, label: 'With coach', badge: 'success' },
  walk_in: { order: 2, label: 'Walk-in', badge: 'warning' },
};
const kindOf = (plan) => {
  if (isWalkInPackage(plan)) return KINDS.walk_in;
  return plan.category === 'with_coach' ? KINDS.with_coach : KINDS.normal;
};

const formatDuration = (days) => {
  const value = Number(days);
  if (!Number.isFinite(value) || value <= 0) return '—';
  return `${formatNumber(value)} day${value === 1 ? '' : 's'}`;
};

const isWalkInSale = (txn) => txn.status === 'Complete' && ['Walk-In', 'Walk-in Guest'].includes(txn.type);

function Usage({ plan, running, soldToday }) {
  if (isWalkInPackage(plan)) {
    return soldToday > 0
      ? <span className="font-medium text-ink">{soldToday} sold today</span>
      : <span className="text-muted">0 sold today</span>;
  }
  return running > 0
    ? <span className="font-medium text-ink">{running} {running === 1 ? 'member' : 'members'}</span>
    : <span className="text-muted">No members</span>;
}

/**
 * Every package with its price, one row each. Each package says how many
 * members are on it (or, for walk-ins, how many were sold today), so staff know
 * what a change affects before they make it.
 */
export default function PriceListView({ plans, subscriptions, transactions = [], isLoading, deletingPlanId, onAdd, onEdit, onDelete }) {
  const todayStr = getLocalDateString();

  const soldTodayByName = React.useMemo(() => {
    const counts = new Map();
    transactions
      .filter(txn => isWalkInSale(txn) && String(txn.transaction_date || '').slice(0, 10) === todayStr)
      .forEach(txn => {
        const name = String(txn.package_name_snapshot || '').trim().toLowerCase();
        if (name) counts.set(name, (counts.get(name) || 0) + 1);
      });
    return counts;
  }, [transactions, todayStr]);

  const rows = plans
    .map(plan => ({
      plan,
      running: countRunningSubscriptions(plan, subscriptions),
      soldToday: soldTodayByName.get(String(plan.name || '').trim().toLowerCase()) || 0,
    }))
    .sort((a, b) => kindOf(a.plan).order - kindOf(b.plan).order
      || Number(a.plan.price) - Number(b.plan.price)
      || String(a.plan.name).localeCompare(String(b.plan.name)));

  /* ── Summary ── */
  const membersOnPackages = rows.reduce((total, row) => total + (isWalkInPackage(row.plan) ? 0 : row.running), 0);
  const walkInsSoldToday = transactions.filter(txn => isWalkInSale(txn) && String(txn.transaction_date || '').slice(0, 10) === todayStr).length;
  const mostPopular = rows
    .filter(row => !isWalkInPackage(row.plan) && row.running > 0)
    .sort((a, b) => b.running - a.running)[0];

  const actions = (plan, running, withLabels = false) => (
    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
      <IconButton tone="warn" label={`Edit ${plan.name}`} icon={<FiEdit2 size={15} />} onClick={() => onEdit(plan)}>{withLabels && 'Edit'}</IconButton>
      <IconButton
        tone="danger"
        label={running > 0 ? `Delete ${plan.name} (${running} still subscribed)` : `Delete ${plan.name}`}
        icon={deletingPlanId === plan.id ? <FiLoader size={15} className="animate-spin" /> : <FiTrash2 size={15} />}
        onClick={() => onDelete(plan)}
        disabled={deletingPlanId === plan.id}
      >
        {withLabels && 'Delete'}
      </IconButton>
    </div>
  );

  // The dot is the package's shade on the calendar.
  const nameCell = (plan) => (
    <div className="flex min-w-0 items-center gap-3">
      <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full border border-black/15 dark:border-white/25" style={{ backgroundColor: getPackageColor(plan) }} />
      <span className="truncate text-[15px] font-medium text-ink" title={plan.name}>{plan.name}</span>
    </div>
  );

  const kindBadge = (plan) => <Badge variant={kindOf(plan).badge} className="shrink-0 capitalize ring-1 ring-inset ring-line">{kindOf(plan).label}</Badge>;

  return (
    <div className="space-y-5 lg:space-y-6">
      <StatStrip index={1}>
        <StatCell label="Packages" hint="Offered right now" tone="slate" isLoading={isLoading && plans.length === 0} value={plans.length} />
        {/* A package name, not a number: shown smaller so it fits like the other cards. */}
        <StatCell
          label="Most popular"
          hint={mostPopular ? `${mostPopular.running} ${mostPopular.running === 1 ? 'member' : 'members'} on it now` : 'No running subscriptions yet'}
          tone="gold"
          isLoading={isLoading && plans.length === 0}
          value={mostPopular ? mostPopular.plan.name : '—'}
          compact
        />
        <StatCell shortLabel="On a package" label="Members on a package" hint="Running subscriptions" tone="orange" isLoading={isLoading && plans.length === 0} value={membersOnPackages} />
        <StatCell shortLabel="Walk-ins today" label="Walk-ins sold today" hint="One-time visits paid today" tone="red" isLoading={isLoading && plans.length === 0} value={walkInsSoldToday} />
      </StatStrip>

      <TableShell
        index={2}
        title="Packages and prices"
        icon={FiTag}
        count={rows.length}
        action={<Button size="sm" icon={<FiPlus size={15} />} onClick={onAdd}>New package</Button>}
      >
        {isLoading && plans.length === 0 ? (
          <div className="px-6 py-14 text-center text-sm text-muted" role="status">Loading packages…</div>
        ) : plans.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-hover text-muted"><FiTag size={20} aria-hidden="true" /></span>
            <div>
              <p className="text-[15px] font-medium text-ink">No packages yet</p>
              <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted">Create the packages you sell, such as Monthly or With Coach, with their price and length.</p>
            </div>
            <Button size="sm" icon={<FiPlus size={14} />} onClick={onAdd}>New package</Button>
          </div>
        ) : (
          <>
            <div className="hidden overflow-hidden lg:block">
              <table className="w-full min-w-0 table-fixed border-collapse text-left align-middle">
                <colgroup>
                  <col className="w-[28%]" />
                  <col className="w-[16%]" />
                  <col className="w-[14%]" />
                  <col className="w-[14%]" />
                  <col className="w-[16%]" />
                  <col className="w-[12%]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-line">
                    <th className={thClass}>Package</th>
                    <th className={thClass}>Type</th>
                    <th className={thClass}>Lasts</th>
                    <th className={thClass}>Price</th>
                    <th className={thClass}>In use</th>
                    <th className={`${thClass} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map(({ plan, running, soldToday }) => (
                    <tr key={plan.id} className="transition-colors duration-150 hover:bg-hover">
                      <td className={`${tdClass} overflow-hidden`}>{nameCell(plan)}</td>
                      <td className={`${tdClass} whitespace-nowrap`}>{kindBadge(plan)}</td>
                      <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{formatDuration(plan.duration_days)}</td>
                      <td className={`${tdClass} whitespace-nowrap font-display text-base font-semibold tabular-nums text-ink`}>₱{formatNumber(plan.price)}</td>
                      <td className={tdClass}><Usage plan={plan} running={running} soldToday={soldToday} /></td>
                      <td className={`${tdClass} whitespace-nowrap text-right`}>{actions(plan, running)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className={`${CARD_GRID} lg:hidden`}>
              {rows.map(({ plan, running, soldToday }, index) => (
                <MobileCard key={plan.id} index={index}>
                  <div className="flex items-center justify-between gap-3">
                    {nameCell(plan)}
                    {kindBadge(plan)}
                  </div>
                  <dl className="mt-3 grid grid-cols-3 gap-3 border-t border-line pt-3 text-sm">
                    <div><dt className="text-[13px] text-muted">Lasts</dt><dd className="text-ink-2">{formatDuration(plan.duration_days)}</dd></div>
                    <div><dt className="text-[13px] text-muted">Price</dt><dd className="font-semibold tabular-nums text-ink">₱{formatNumber(plan.price)}</dd></div>
                    <div><dt className="text-[13px] text-muted">In use</dt><dd><Usage plan={plan} running={running} soldToday={soldToday} /></dd></div>
                  </dl>
                  <div className="mt-3 flex justify-end border-t border-line pt-3">{actions(plan, running, true)}</div>
                </MobileCard>
              ))}
            </div>
          </>
        )}
      </TableShell>
    </div>
  );
}
