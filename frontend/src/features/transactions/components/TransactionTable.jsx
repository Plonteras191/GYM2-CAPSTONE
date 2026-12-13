import React, { useState, useEffect } from 'react';
import { FiDownload, FiList, FiPrinter, FiUser, FiCreditCard, FiSearch, FiX, FiSlash } from 'react-icons/fi';
import Pagination from '../../../components/ui/Pagination';
import { getMediaUrl } from '../../../utils/mediaUrl';
import { getPaymentMethodLabel } from '../../../utils/paymentMethod';
import { useNavigate } from 'react-router-dom';
import { getPackageDetails } from '../../../utils/packageDisplay';
import { formatNumber } from '../../../utils/numberFormat';
import SegmentedFilter from '../../../components/ui/SegmentedFilter';
import SearchInput from '../../../components/ui/SearchInput';
import Button from '../../../components/ui/Button';
import Badge from '../../../components/ui/Badge';
import Avatar from '../../../components/ui/Avatar';
import IconButton from '../../../components/ui/IconButton';
import TableShell, { CARD_GRID, Toolbar, TableLoading, CardListLoading, MobileCard } from '../../../components/ui/TableShell';
import { thClass, tdClass, fieldClass } from '../../../components/ui/field';
import StyledSelect from '../../../components/ui/StyledSelect';
import DatePicker from '../../../components/ui/DatePicker';
import { DATE_PRESETS } from '../hooks/useTransactions';

const statusVariant = (status) => {
  switch (status) {
    case 'Complete': return 'success';
    case 'Pending': return 'warning';
    case 'Failed': return 'danger';
    case 'Voided': return 'danger';
    default: return 'default';
  }
};

const methodVariant = (method) => {
  const key = (method || '').toLowerCase();
  if (key === 'gcash') return 'info';
  if (key === 'cash') return 'success';
  return 'default';
};

const amountText = (txn) => (Number(txn.amount) > 0
  ? `₱ ${formatNumber(Number(txn.amount))}`
  : `-₱ ${formatNumber(Math.abs(Number(txn.amount)))}`);
// The database keeps 'Voided'; people see "Mistake" (a payment recorded by mistake, not a refund).
const statusLabel = (status) => (status === 'Voided' ? 'Mistake' : status);
const isNegative = (txn) => Number(txn.amount) < 0;
// A voided payment is crossed out: it is not income.
const amountClass = (txn) => (txn.status === 'Voided' ? 'text-muted line-through' : isNegative(txn) ? 'text-negative' : 'text-ink');

/* ── Display-only helpers ── */
const formatTxnDate = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const date = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return raw;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  const hasTime = /\d{1,2}:\d{2}/.test(raw);
  return hasTime ? `${day} · ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : day;
};

const TYPE_OPTIONS = [
  { value: 'All', label: 'All' },
  { value: 'Subscription', label: 'Subscriptions' },
  { value: 'Walk-In', label: 'Walk-ins' },
];

function NoResults({ isFiltered, searchTerm, onClear }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-hover text-muted">
        {isFiltered ? <FiSearch size={20} aria-hidden="true" /> : <FiCreditCard size={20} aria-hidden="true" />}
      </span>
      <div>
        <p className="text-[15px] font-medium text-ink">
          {isFiltered ? (searchTerm.trim() ? `No transactions match “${searchTerm.trim()}”` : 'No transactions of this type') : 'No transactions yet'}
        </p>
        <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted">
          {isFiltered ? 'Search by transaction ID or member name, or clear the filters.' : 'Payments recorded from the Packages page will be listed here.'}
        </p>
      </div>
      {isFiltered && <Button size="sm" variant="outline" icon={<FiX size={14} />} onClick={onClear}>Clear search and filters</Button>}
    </div>
  );
}

function MemberDetails({ member, snapshot, profilePicSnapshot, emailSnapshot }) {
  const navigate = useNavigate();
  const memberName = member ? `${member.first_name} ${member.last_name}` : snapshot;
  const profilePic = member?.profile_pic || profilePicSnapshot;
  const linked = Boolean(member?.id);
  const content = (
    <>
      <Avatar src={profilePic ? getMediaUrl(profilePic) : null} name={memberName} fallback={<FiUser size={15} />} />
      <div className="min-w-0">
        <span className={`block truncate font-medium ${memberName ? `text-ink${linked ? ' link-draw' : ''}` : 'italic text-warn'}`}>
          {memberName || 'Walk-in Guest'}
        </span>
        {(member?.email || emailSnapshot) && <span className="mt-0.5 block truncate text-[13px] normal-case text-muted">{member?.email || emailSnapshot}</span>}
      </div>
    </>
  );
  return linked
    ? <button type="button" onClick={() => navigate('/members', { state: { memberId: member.id } })} className="flex min-w-0 max-w-full items-center gap-3 rounded-lg text-left">{content}</button>
    : <div className="flex min-w-0 items-center gap-3">{content}</div>;
}

export default function TransactionTable({
  transactions,
  totalCount = transactions.length,
  isLoading,
  searchTerm,
  setSearchTerm,
  filterType,
  setFilterType,
  datePreset = 'all',
  setDatePreset = () => {},
  customStart = '',
  setCustomStart = () => {},
  customEnd = '',
  setCustomEnd = () => {},
  dateRange = { label: 'All dates' },
  isExporting,
  onExportCSV,
  onPrintReceipt,
  onVoidTransaction
}) {
  const navigate = useNavigate();
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterType, datePreset, customStart, customEnd]);

  const totalPages = Math.ceil(transactions.length / itemsPerPage);
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentTxns = transactions.slice(indexOfFirstItem, indexOfLastItem);
  useEffect(() => {
    setCurrentPage(page => Math.max(1, Math.min(page, totalPages || 1)));
  }, [totalPages]);

  const isFiltered = searchTerm.trim() !== '' || filterType !== 'All' || datePreset !== 'all';
  const clearFilters = () => {
    setSearchTerm('');
    setFilterType('All');
    setDatePreset('all');
    setCustomStart('');
    setCustomEnd('');
  };

  const rowActions = (txn, withLabels = false) => (
    <div className="inline-flex items-center gap-1.5">
      <IconButton label="Print receipt" icon={<FiPrinter size={15} />} onClick={() => onPrintReceipt(txn)}>{withLabels && 'Receipt'}</IconButton>
      {/* A walk-in recorded by mistake. A subscription payment is voided by deleting the subscription in Packages. */}
      {onVoidTransaction && txn.status === 'Complete' && !txn.membership_id && (
        <IconButton tone="danger" label="Mark as mistake (not a refund)" icon={<FiSlash size={15} />} onClick={() => onVoidTransaction(txn)}>{withLabels && 'Mark as mistake'}</IconButton>
      )}
    </div>
  );

  // A voided payment shows why, under its status.
  const statusCell = (txn) => (
    <span className="inline-flex flex-col items-center gap-1">
      <Badge variant={statusVariant(txn.status)}>{statusLabel(txn.status)}</Badge>
      {txn.status === 'Voided' && txn.void_reason && (
        <span className="max-w-40 truncate text-[12px] normal-case text-muted" title={txn.void_reason}>{txn.void_reason}</span>
      )}
    </span>
  );

  return (
    <div className="space-y-5 lg:space-y-6">
      {/* One row on wide screens: find and narrow on the left, take the result out on the right. */}
      <Toolbar index={1}>
        <div className="flex flex-wrap items-center gap-3">
          <SearchInput
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onClear={() => setSearchTerm('')}
            placeholder="Search ID or name"
            containerClassName="relative w-full min-w-0 xl:w-auto xl:flex-1"
            className="min-h-11 text-sm"
          />
          <SegmentedFilter
            label="Filter transactions by type"
            value={filterType}
            onChange={setFilterType}
            options={TYPE_OPTIONS}
            className="w-full sm:w-auto"
          />
          {/* Date: narrows the list, the CSV export and the printout. */}
          <div className="w-full min-w-0 sm:w-40 sm:flex-auto xl:flex-none">
            <StyledSelect value={datePreset} onChange={(e) => setDatePreset(e.target.value)} aria-label="Filter transactions by date" className={fieldClass}>
              {DATE_PRESETS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </StyledSelect>
          </div>
          <div className="grid w-full flex-auto grid-cols-2 gap-2 sm:w-auto xl:flex xl:flex-none">
            <Button variant="outline" onClick={onExportCSV} disabled={isExporting} isLoading={isExporting} icon={<FiDownload size={17} />} className="min-w-0 whitespace-nowrap px-3" title="Download filtered transactions as a spreadsheet">
              {isExporting ? 'Exporting…' : 'Export CSV'}
            </Button>
            <Button onClick={() => window.print()} icon={<FiPrinter size={17} />} className="min-w-0 whitespace-nowrap px-3">Print All</Button>
          </div>
        </div>

        {datePreset === 'custom' && (
          <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 min-[480px]:grid-cols-2 sm:flex sm:justify-end">
            <label className="flex min-w-0 items-center gap-2.5 text-[13px] font-medium text-ink-2">
              <span className="w-9 shrink-0 sm:w-auto">From</span>
              {/* Either date may be left empty (Clear): "From Dec 1" or "Up to Dec 12". */}
              <DatePicker label="From date" value={customStart} max={customEnd || undefined} onChange={setCustomStart} className={fieldClass} containerClassName="min-w-0 flex-1 sm:w-44 sm:flex-none" />
            </label>
            <label className="flex min-w-0 items-center gap-2.5 text-[13px] font-medium text-ink-2">
              <span className="w-9 shrink-0 sm:w-auto">To</span>
              <DatePicker label="To date" value={customEnd} min={customStart || undefined} onChange={setCustomEnd} className={fieldClass} containerClassName="min-w-0 flex-1 sm:w-44 sm:flex-none" />
            </label>
          </div>
        )}
      </Toolbar>

      <TableShell
        index={2}
        title={isFiltered ? 'Matching transactions' : 'All transactions'}
        icon={FiList}
        count={transactions.length}
        action={isFiltered && !isLoading && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
            {datePreset !== 'all' && <span className="text-ink-2" aria-live="polite">{dateRange.label}</span>}
            <span className="text-muted">Showing {transactions.length.toLocaleString()} of {totalCount.toLocaleString()}</span>
            <button type="button" onClick={clearFilters} className="press inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 font-semibold text-ink-2 hover:bg-hover hover:text-ink">
              <FiX size={14} aria-hidden="true" /> Clear filters
            </button>
          </div>
        )}
      >
        <div className="hidden overflow-hidden xl:block">
          <table className="w-full min-w-0 table-fixed border-collapse text-left align-middle">
            <colgroup>
              <col className="w-[14%]" />
              <col className="w-[21%]" />
              <col className="w-[20%]" />
              <col className="w-[9%]" />
              <col className="w-[12%]" />
              <col className="w-[11%]" />
              <col className="w-[13%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-line">
                <th className={`${thClass} whitespace-nowrap`}>Txn ID & Date</th>
                <th className={thClass}>Member Details</th>
                <th className={thClass}>Details</th>
                <th className={thClass}>Method</th>
                <th className={`${thClass} text-right`}>Amount</th>
                <th className={`${thClass} text-center`}>Status</th>
                <th className={`${thClass} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {isLoading ? (
                <TableLoading colSpan={7} />
              ) : currentTxns.length === 0 ? (
                <tr><td colSpan={7}><NoResults isFiltered={isFiltered} searchTerm={searchTerm} onClear={clearFilters} /></td></tr>
              ) : (
                currentTxns.map((txn, i) => (
                  <tr key={txn.id} className="rise transition-colors hover:bg-hover" style={{ '--i': Math.min(i, 8) * 0.5 + 2 }}>
                    <td className={`${tdClass} overflow-hidden whitespace-nowrap`}>
                      <div className="truncate tabular-nums text-[13px] text-ink">{txn.transaction_id}</div>
                      <div className="mt-0.5 truncate text-[13px] text-muted">{formatTxnDate(txn.transaction_date)}</div>
                    </td>
                    <td className={`${tdClass} overflow-hidden whitespace-nowrap`}>
                      <MemberDetails
                        member={txn.member}
                        snapshot={txn.member_name_snapshot}
                        profilePicSnapshot={txn.member_profile_pic_snapshot}
                        emailSnapshot={txn.member_email_snapshot}
                      />
                    </td>
                    <td className={`${tdClass} overflow-hidden whitespace-nowrap`}>
                      <div className="truncate font-medium text-ink">{getPackageDetails(txn).title}</div>
                      <div className="mt-0.5 truncate text-[13px] text-muted">{getPackageDetails(txn).category}</div>
                    </td>
                    <td className={`${tdClass} whitespace-nowrap`}>
                      <Badge variant={methodVariant(txn.payment_method)}>{getPaymentMethodLabel(txn.payment_method)}</Badge>
                    </td>
                    <td className={`${tdClass} whitespace-nowrap text-right font-display text-lg font-medium tabular-nums ${amountClass(txn)}`}>
                      {amountText(txn)}
                    </td>
                    <td className={`${tdClass} whitespace-nowrap text-center`}>{statusCell(txn)}</td>
                    <td className={`${tdClass} whitespace-nowrap text-right`}>{rowActions(txn)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className={CARD_GRID}>
          {isLoading ? (
            <CardListLoading />
          ) : currentTxns.length === 0 ? (
            <NoResults isFiltered={isFiltered} searchTerm={searchTerm} onClear={clearFilters} />
          ) : currentTxns.map((txn, i) => {
            const memberName = txn.member_name_snapshot || (txn.member ? `${txn.member.first_name} ${txn.member.last_name}` : '');
            const profilePic = txn.member?.profile_pic || txn.member_profile_pic_snapshot;
            return (
              <MobileCard key={txn.id} index={i}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar src={profilePic ? getMediaUrl(profilePic) : null} name={memberName} fallback={<FiUser size={16} />} />
                    <div className="min-w-0">
                      {txn.member?.id ? (
                        <button type="button" onClick={() => navigate('/members', { state: { memberId: txn.member.id } })} className="link-draw block max-w-full truncate text-left font-medium text-ink">
                          {txn.member.first_name} {txn.member.last_name}
                        </button>
                      ) : (
                        <p className={`truncate font-medium ${memberName ? 'text-ink' : 'italic text-warn'}`}>{memberName || 'Walk-in Guest'}</p>
                      )}
                      {(txn.member?.email || txn.member_email_snapshot) && <p className="truncate text-[13px] text-muted">{txn.member?.email || txn.member_email_snapshot}</p>}
                    </div>
                  </div>
                  <span className={`shrink-0 font-display text-lg font-medium tabular-nums ${amountClass(txn)}`}>
                    {amountText(txn)}
                  </span>
                </div>
                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-sm font-medium text-ink">{getPackageDetails(txn).title}</p>
                  <p className="mt-0.5 text-[13px] text-muted">{getPackageDetails(txn).category}</p>
                  <p className="mt-2 text-[13px] text-muted"><span className="tabular-nums text-ink-2">{txn.transaction_id}</span> · {formatTxnDate(txn.transaction_date)}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge variant={methodVariant(txn.payment_method)}>{getPaymentMethodLabel(txn.payment_method)}</Badge>
                    <Badge variant={statusVariant(txn.status)}>{statusLabel(txn.status)}</Badge>
                    {txn.status === 'Voided' && txn.void_reason && <span className="text-[12px] normal-case text-muted">{txn.void_reason}</span>}
                  </div>
                </div>
                <div className="mt-3 flex justify-end border-t border-line pt-3">{rowActions(txn, true)}</div>
              </MobileCard>
            );
          })}
        </div>

        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          onPageChange={setCurrentPage}
          totalItems={transactions.length}
          itemsPerPage={itemsPerPage}
          itemsLabel="transactions"
        />
      </TableShell>
    </div>
  );
}
