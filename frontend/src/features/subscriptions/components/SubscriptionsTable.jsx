import React, { useState, useEffect } from 'react';
import { FiPlus, FiEdit2, FiTrash2, FiList, FiLoader, FiAlertCircle, FiSearch, FiX, FiCheckSquare, FiRefreshCw, FiArrowRight, FiPause, FiPlay, FiChevronDown } from 'react-icons/fi';
import Pagination from '../../../components/ui/Pagination';
import StyledSelect from '../../../components/ui/StyledSelect';
import SearchInput from '../../../components/ui/SearchInput';
import SegmentedFilter from '../../../components/ui/SegmentedFilter';
import Button from '../../../components/ui/Button';
import Badge from '../../../components/ui/Badge';
import Avatar from '../../../components/ui/Avatar';
import MoreMenu from '../../../components/ui/MoreMenu';
import TableShell, { CARD_GRID, Toolbar, TableLoading, CardListLoading, MobileCard } from '../../../components/ui/TableShell';
import { fieldClass, thClass, tdClass } from '../../../components/ui/field';
import { getPackageFilterGroups, getSubscriptionFilterGroup } from '../packageCategories';
import { getPackageCategoryLabel } from '../packageCategories';
import { pausedDaysLeft } from '../subscriptionPause';
import { isRunningSubscription } from '../subscriptionStatus';
import { formatShortDay as shortDay, parseDay } from '../../../utils/dateFormat';
import { getMediaUrl } from '../../../utils/mediaUrl';
import { useNavigate } from 'react-router-dom';

const getDaysRemaining = (endDate) => {
  if (!endDate) return null;
  const [year, month, day] = String(endDate).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return null;
  const end = Date.UTC(year, month - 1, day);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.ceil((end - today) / 86400000);
};

/* ── Display-only helpers ── */
const formatDay = (value) => parseDay(value)?.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) || value || '—';

/** Share of the membership already used, 0 to 1 (measured up to `at`, or today). */
const progressOf = (start, end, at = null) => {
  const a = parseDay(start);
  const b = parseDay(end);
  if (!a || !b || b <= a) return null;
  const now = new Date();
  const today = parseDay(at) || new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.min(1, Math.max(0, (today - a) / (b - a)));
};

/** The status in plain words. */
function StatusBadge({ sub }) {
  if (sub.status === 'Paused') {
    return <Badge variant="warning"><FiPause size={11} aria-hidden="true" />Paused</Badge>;
  }
  if (sub.status === 'Active') {
    const today = new Date();
    const start = parseDay(sub.start_date);
    if (start && start > new Date(today.getFullYear(), today.getMonth(), today.getDate())) {
      return <Badge variant="info" dot>Starts {shortDay(sub.start_date)}</Badge>;
    }
    const days = getDaysRemaining(sub.end_date);
    if (days !== null && days <= 7) {
      return <Badge variant="danger" dot>{days <= 0 ? 'Ends today' : days === 1 ? 'Ends tomorrow' : `Ends in ${days} days`}</Badge>;
    }
    return <Badge variant="success" dot>Running</Badge>;
  }
  if (sub.status === 'Expired') return <Badge variant="danger" dot>Expired</Badge>;
  return <Badge variant="default" dot>{sub.status || 'Unknown'}</Badge>;
}

const memberNameOf = (sub) => (sub.member ? `${sub.member.first_name} ${sub.member.last_name}` : sub.member_name_snapshot || 'Unknown Member');

function Remaining({ endDate }) {
  const daysRemaining = getDaysRemaining(endDate);
  if (daysRemaining === null) return null;
  if (daysRemaining < 0) {
    return <span className="text-[13px] text-muted">Ended {Math.abs(daysRemaining)} day{Math.abs(daysRemaining) === 1 ? '' : 's'} ago</span>;
  }
  const urgent = daysRemaining <= 7;
  return (
    <span className={`inline-flex items-center gap-1 text-[13px] ${urgent ? 'font-medium text-negative' : 'text-muted'}`}>
      {urgent && <FiAlertCircle aria-label="Ends within 7 days" size={13} />}
      {daysRemaining === 0 ? 'Ends today' : daysRemaining === 1 ? 'Ends tomorrow' : `${daysRemaining} days left`}
    </span>
  );
}

/** Dates in words plus a thin bar showing how much of the membership is used up. */
function Duration({ sub }) {
  if (sub.status === 'Paused') {
    // The clock is stopped: the bar and the days left stay where they were on the pause day.
    const progress = progressOf(sub.start_date, sub.end_date, sub.paused_at);
    const left = pausedDaysLeft(sub);
    return (
      <div className="min-w-0">
        <div className="truncate text-sm text-ink">{formatDay(sub.start_date)} <span className="text-muted">→</span> {formatDay(sub.end_date)}</div>
        {progress !== null && (
          <div className="mt-2 h-1.5 w-full max-w-48 overflow-hidden rounded-full bg-hover" role="img" aria-label={`Paused at ${Math.round(progress * 100)}% of the membership`}>
            <div className="h-full rounded-full bg-line-strong" style={{ width: `${progress * 100}%` }} />
          </div>
        )}
        <div className="mt-1.5 truncate text-[13px] text-muted" title={`Paused on ${formatDay(sub.paused_at)}. Resuming adds the paused days to the end date.`}>
          {left !== null ? `${left} day${left === 1 ? '' : 's'} kept` : 'Paused'} · since {parseDay(sub.paused_at)?.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) || '—'}
        </div>
      </div>
    );
  }
  const progress = progressOf(sub.start_date, sub.end_date);
  const days = getDaysRemaining(sub.end_date);
  const barColor = days !== null && days < 0 ? 'bg-line-strong' : days !== null && days <= 7 ? 'bg-negative' : 'bg-brand-gold';
  return (
    <div className="min-w-0">
      <div className="truncate text-sm text-ink">{formatDay(sub.start_date)} <span className="text-muted">→</span> {formatDay(sub.end_date)}</div>
      {progress !== null && (
        <div className="mt-2 h-1.5 w-full max-w-48 overflow-hidden rounded-full bg-hover" role="img" aria-label={`${Math.round(progress * 100)}% of the membership used`}>
          <div className={`grow-bar h-full rounded-full ${barColor}`} style={{ '--w': progress }} />
        </div>
      )}
      <div className="mt-1.5"><Remaining endDate={sub.end_date} /></div>
    </div>
  );
}

function NoResults({ isFiltered, searchTerm, onClear, onAdd }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-hover text-muted">
        {isFiltered ? <FiSearch size={20} aria-hidden="true" /> : <FiCheckSquare size={20} aria-hidden="true" />}
      </span>
      <div>
        <p className="text-[15px] font-medium text-ink">
          {isFiltered ? (searchTerm.trim() ? `No members match “${searchTerm.trim()}”` : 'No members with these filters') : 'No subscriptions yet'}
        </p>
        <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted">
          {isFiltered ? 'Try another name or member ID, or clear the filters.' : 'Members you subscribe to a package will be listed here.'}
        </p>
      </div>
      {isFiltered
        ? <Button size="sm" variant="outline" icon={<FiX size={14} />} onClick={onClear}>Clear search and filters</Button>
        : <Button size="sm" icon={<FiPlus size={14} />} onClick={onAdd}>New sale</Button>}
    </div>
  );
}

export default function SubscriptionsTable({
  subscriptions,
  isLoading,
  plans,
  searchTerm,
  setSearchTerm,
  filterStatus,
  setFilterStatus,
  filterPlan: chosenPlan,
  setFilterPlan,
  deletingId,
  onAddSubscription,
  onEditSubscription,
  onDeleteSubscription,
  onRenewSubscription,
  onPauseSubscription,
  onResumeSubscription,
  pausingId,
  onOpenTrainingPlan
}) {
  const navigate = useNavigate();
  const packageGroups = getPackageFilterGroups(plans, subscriptions);
  // A choice that is gone (its package was deleted) falls back to all packages.
  const filterPlan = packageGroups.includes(chosenPlan) ? chosenPlan : 'All';
  // A member has one subscription record; its ended periods are its history.
  const groups = subscriptions.map(sub => ({ current: sub, earlier: sub.periods || [] }));
  const filteredGroups = groups.filter(({ current: sub }) => {
    const memberName = memberNameOf(sub).toLowerCase();
    const memberId = String(sub.member?.id ?? sub.member_id ?? '');
    const normalizedSearch = searchTerm.trim().toLowerCase();
    const matchesSearch = memberName.includes(normalizedSearch) || memberId.includes(normalizedSearch);
    const matchesStatus = filterStatus === 'All' || sub.status === filterStatus;
    const matchesPlan = filterPlan === 'All' || getSubscriptionFilterGroup(sub, plans) === filterPlan;
    return matchesSearch && matchesStatus && matchesPlan;
  });
  const [openHistory, setOpenHistory] = useState({});
  const toggleHistory = (id) => setOpenHistory(previous => ({ ...previous, [id]: !previous[id] }));

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;
  useEffect(() => { setCurrentPage(1); }, [searchTerm, filterStatus, filterPlan]);
  const totalPages = Math.ceil(filteredGroups.length / itemsPerPage);
  const indexOfFirstItem = (currentPage - 1) * itemsPerPage;
  const pageGroups = filteredGroups.slice(indexOfFirstItem, indexOfFirstItem + itemsPerPage);
  useEffect(() => {
    setCurrentPage(page => Math.max(1, Math.min(page, totalPages || 1)));
  }, [totalPages]);

  /* ── Display-only ── */
  const currents = groups.map(group => group.current);
  const counts = {
    All: currents.length,
    Active: currents.filter(sub => sub.status === 'Active').length,
    Paused: currents.filter(sub => sub.status === 'Paused').length,
    Expired: currents.filter(sub => sub.status === 'Expired').length,
    Cancelled: currents.filter(sub => sub.status === 'Cancelled').length,
  };
  const statusOptions = [
    { value: 'All', label: 'All', count: counts.All },
    { value: 'Active', label: 'Active', count: counts.Active, dot: 'bg-positive' },
    { value: 'Paused', label: 'Paused', count: counts.Paused, dot: 'bg-warn' },
    { value: 'Expired', label: 'Expired', count: counts.Expired, dot: 'bg-negative' },
    // Only shown when there is one, so it does not add noise.
    ...(counts.Cancelled > 0 ? [{ value: 'Cancelled', label: 'Cancelled', count: counts.Cancelled, dot: 'bg-line-strong' }] : []),
  ];
  const isFiltered = searchTerm.trim() !== '' || filterStatus !== 'All' || filterPlan !== 'All';
  const clearFilters = () => { setSearchTerm(''); setFilterStatus('All'); setFilterPlan('All'); };

  // Renew is the main action once a subscription has ended or is about to.
  const isDue = (sub) => {
    const days = getDaysRemaining(sub.end_date);
    return sub.status !== 'Active' || (days !== null && days <= 7);
  };

  const renewHint = (sub) => {
    if (sub.status !== 'Active') return 'Start a new period from today. Any package can be chosen. The one that ended is kept in History.';
    const plan = plans.find(item => String(item.id) === String(sub.plan_id));
    return `Add ${Number(plan?.duration_days) || 30} more days after ${shortDay(sub.end_date)}.`;
  };

  /** One main button (the next step), Pause beside it, and "More" for Edit and Delete. */
  const rowActions = (sub) => {
    const name = memberNameOf(sub);
    const busy = pausingId === sub.id;
    const hasHistory = (sub.periods || []).length > 0;
    const menu = [
      sub.status !== 'Paused' && sub.status !== 'Cancelled' && {
        label: 'Edit',
        hint: 'Fix the payment method or reference number, or upgrade to a higher package.',
        icon: FiEdit2,
        onClick: () => onEditSubscription(sub),
      },
      {
        label: 'Delete',
        hint: hasHistory
          ? 'Only for a sale recorded by mistake. Goes back to the previous period, and this payment is marked as a mistake. Not a refund.'
          : 'Only for a sale recorded by mistake. Its payment is marked as a mistake. Not a refund.',
        icon: deletingId === sub.id ? FiLoader : FiTrash2,
        tone: 'danger',
        disabled: deletingId === sub.id,
        onClick: () => onDeleteSubscription(sub.id),
      },
    ].filter(Boolean);

    return (
      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
        {sub.member && sub.status === 'Paused' && (
          <Button
            size="sm"
            icon={busy ? <FiLoader size={14} className="animate-spin" /> : <FiPlay size={14} />}
            onClick={() => onResumeSubscription(sub)}
            disabled={busy}
            aria-label={`Resume subscription of ${name}`}
            title="Continue the subscription. The days it was paused are added to the end date."
          >
            Resume
          </Button>
        )}
        {sub.member && (sub.status === 'Active' || sub.status === 'Expired') && (
          <Button
            size="sm"
            variant={isDue(sub) ? 'primary' : 'outline'}
            icon={<FiRefreshCw size={14} />}
            onClick={() => onRenewSubscription(sub)}
            aria-label={`Renew subscription of ${name}`}
            title={renewHint(sub)}
          >
            Renew
          </Button>
        )}
        {sub.member && isRunningSubscription(sub) && (
          <Button
            size="sm"
            variant="outline"
            icon={busy ? <FiLoader size={14} className="animate-spin" /> : <FiPause size={14} />}
            onClick={() => onPauseSubscription(sub)}
            disabled={busy}
            aria-label={`Pause subscription of ${name}`}
            title="Stop the days while the member is away. The days are kept."
          >
            Pause
          </Button>
        )}
        <MoreMenu label={`More actions for ${name}`} buttonLabel="More" items={menu} />
      </div>
    );
  };

  /** "History (2) ▾": opens the periods of this subscription that already ended. */  /** "2 earlier ▾": opens the member's older subscriptions. */
  const historyToggle = ({ current, earlier }) => earlier.length > 0 && (
    <button
      type="button"
      onClick={() => toggleHistory(current.id)}
      aria-expanded={Boolean(openHistory[current.id])}
      className="press mt-1 inline-flex items-center gap-1 rounded-md text-[13px] font-medium text-muted hover:text-ink"
    >
      History ({earlier.length})
      <FiChevronDown size={14} aria-hidden="true" className={`transition-transform duration-200 ${openHistory[current.id] ? 'rotate-180' : ''}`} />
    </button>
  );

  const earlierLine = (period) => `${period.plan_type} · ${formatDay(period.start_date)} → ${formatDay(period.end_date)}`;
  const periodBadges = (period) => (
    <span className="inline-flex items-center gap-1.5">
      <Badge variant={period.status === 'Cancelled' ? 'default' : 'danger'} dot>{period.status}</Badge>
      {period.was_upgraded && <Badge variant="info" size="sm">Upgraded</Badge>}
    </span>
  );

  const memberCell = (sub, size = 'md') => (
    <button type="button" onClick={() => sub.member && navigate('/members', { state: { memberId: sub.member.id } })} className="flex min-w-0 max-w-full items-center gap-3 rounded-lg text-left">
      <Avatar size={size} src={(sub.member?.profile_pic || sub.member_profile_pic_snapshot) ? getMediaUrl(sub.member?.profile_pic || sub.member_profile_pic_snapshot) : null} name={memberNameOf(sub)} />
      <div className="min-w-0">
        <span className={`block truncate text-[15px] font-medium text-ink${sub.member ? ' link-draw' : ''}`}>{memberNameOf(sub)}</span>
        <span className="mt-0.5 block truncate text-[13px] normal-case text-muted">
          <span className="tabular-nums text-ink-2">#{sub.member?.id ?? sub.member_id ?? '-'}</span>
          {sub.member?.email && <> · {sub.member.email}</>}
        </span>
      </div>
    </button>
  );

  const canOpenTrainingPlan = (sub) => Boolean(sub.member && sub.status === 'Active' && getSubscriptionFilterGroup(sub, plans) === 'With Coach');
  const trainingPlanLink = (sub, className = '') => (
    <button
      type="button"
      onClick={() => onOpenTrainingPlan(sub.member)}
      className={`link-draw inline-flex items-center gap-1 text-[13px] font-medium text-ink-2 hover:text-ink ${className}`}
    >
      Training plan <FiArrowRight size={13} aria-hidden="true" />
    </button>
  );

  // The phone card shows "Training plan" above its buttons instead (same as Members).
  const packageCell = (sub, withTrainingPlan = true) => (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="truncate font-medium text-ink">{sub.plan_type}</span>
        {sub.has_upgraded && <Badge variant="info" size="sm">Upgraded</Badge>}
      </div>
      <span className="mt-0.5 block truncate text-[13px] text-muted">{getPackageCategoryLabel(plans.find(item => item.name === sub.plan_type))}</span>
      {withTrainingPlan && canOpenTrainingPlan(sub) && trainingPlanLink(sub, 'mt-1')}
    </div>
  );

  return (
    <div className="space-y-5 lg:space-y-6">
      <Toolbar index={2} className="md:flex-row md:flex-wrap md:items-center lg:flex-nowrap">
        <SearchInput
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          onClear={() => setSearchTerm('')}
          placeholder="Search by member name or ID"
          containerClassName="relative w-full min-w-0 md:basis-full lg:basis-0 lg:flex-1"
        />
        <SegmentedFilter
          label="Filter subscriptions by status"
          value={filterStatus}
          onChange={setFilterStatus}
          className="w-full md:w-auto md:flex-1 lg:flex-none"
          options={statusOptions}
        />
        <div className="w-full min-w-0 md:w-44 lg:w-48">
          <StyledSelect value={filterPlan} onChange={(e) => setFilterPlan(e.target.value)} aria-label="Filter subscriptions by package" className={fieldClass}>
            <option value="All">All packages</option>
            {packageGroups.map(group => <option key={group} value={group}>{group}</option>)}
          </StyledSelect>
        </div>
        <Button onClick={onAddSubscription} icon={<FiPlus size={18} strokeWidth={2.5} />} className="w-full shrink-0 whitespace-nowrap md:w-auto">
          New sale
        </Button>
      </Toolbar>

      <TableShell
        index={3}
        title={isFiltered ? 'Matching members' : 'Members with a subscription'}
        icon={FiList}
        count={filteredGroups.length}
        action={isFiltered && !isLoading && (
          <div className="flex items-center gap-3 text-[13px]">
            <span className="text-muted">Showing {filteredGroups.length.toLocaleString()} of {groups.length.toLocaleString()}</span>
            <button type="button" onClick={clearFilters} className="press inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 font-semibold text-ink-2 hover:bg-hover hover:text-ink">
              <FiX size={14} aria-hidden="true" /> Clear filters
            </button>
          </div>
        )}
      >
        <div className="hidden overflow-hidden xl:block">
          <table className="w-full min-w-0 table-fixed border-collapse text-left align-middle">
            <colgroup>
              <col className="w-[22%]" />
              <col className="w-[16%]" />
              <col className="w-[20%]" />
              <col className="w-[13%]" />
              <col className="w-[29%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-line">
                <th className={thClass}>Member</th>
                <th className={thClass}>Package</th>
                <th className={thClass}>Duration</th>
                <th className={thClass}>Status</th>
                <th className={`${thClass} text-right`}>Next step</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {isLoading ? (
                <TableLoading colSpan={5} />
              ) : pageGroups.length === 0 ? (
                <tr><td colSpan={5}><NoResults isFiltered={isFiltered} searchTerm={searchTerm} onClear={clearFilters} onAdd={onAddSubscription} /></td></tr>
              ) : (
                pageGroups.map((group, i) => {
                  const sub = group.current;
                  return (
                    <React.Fragment key={sub.id}>
                      <tr className="rise transition-colors duration-150 hover:bg-hover" style={{ '--i': Math.min(i, 8) * 0.5 + 3 }}>
                        <td className={`${tdClass} overflow-hidden`}>{memberCell(sub)}{historyToggle(group)}</td>
                        <td className={`${tdClass} overflow-hidden`}>{packageCell(sub)}</td>
                        <td className={`${tdClass} overflow-hidden`}><Duration sub={sub} /></td>
                        <td className={`${tdClass} whitespace-nowrap`}><StatusBadge sub={sub} /></td>
                        <td className={`${tdClass} whitespace-nowrap text-right`}>{rowActions(sub)}</td>
                      </tr>
                      {openHistory[sub.id] && group.earlier.map(period => (
                        <tr key={`period-${period.id}`} className="bg-field text-[13px]">
                          <td className="px-4 py-2 pl-[4.25rem] text-muted">Past period</td>
                          <td colSpan={2} className="px-4 py-2 text-ink-2">{earlierLine(period)}</td>
                          <td colSpan={2} className="px-4 py-2">{periodBadges(period)}</td>
                        </tr>
                      ))}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className={CARD_GRID}>
          {isLoading ? (
            <CardListLoading />
          ) : pageGroups.length === 0 ? (
            <NoResults isFiltered={isFiltered} searchTerm={searchTerm} onClear={clearFilters} onAdd={onAddSubscription} />
          ) : pageGroups.map((group, i) => {
            const sub = group.current;
            return (
              <MobileCard key={sub.id} index={i}>
                <div className="flex items-start justify-between gap-3">
                  {memberCell(sub, 'lg')}
                  <StatusBadge sub={sub} />
                </div>
                <div className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
                  {packageCell(sub, false)}
                  <Duration sub={sub} />
                </div>
                {/* Phone: "Training plan" on its own line above the buttons. Tablet: one row. */}
                <div className="mt-3 flex flex-col items-stretch gap-3 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
                  {canOpenTrainingPlan(sub)
                    ? trainingPlanLink(sub, 'self-start sm:self-auto')
                    : <span className="hidden sm:block" />}
                  <div className="flex flex-wrap items-center justify-end gap-3">
                    {rowActions(sub)}
                  </div>
                </div>
                {group.earlier.length > 0 && (
                  <div className="mt-2 border-t border-line pt-2">
                    {historyToggle(group)}
                    {openHistory[sub.id] && (
                      <ul className="mt-2 space-y-2">
                        {group.earlier.map(period => (
                          <li key={`period-${period.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-field px-3 py-2 text-[13px] text-ink-2">
                            <span className="min-w-0">{earlierLine(period)}</span>
                            {periodBadges(period)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </MobileCard>
            );
          })}
        </div>

        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          onPageChange={setCurrentPage}
          totalItems={filteredGroups.length}
          itemsPerPage={itemsPerPage}
          itemsLabel="members"
        />
      </TableShell>
    </div>
  );
}
