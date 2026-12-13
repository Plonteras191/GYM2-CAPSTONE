import { useState, useEffect, useCallback, useRef } from 'react';
import { FiDownload, FiPrinter, FiRefreshCw, FiFileText, FiCreditCard, FiCheckSquare, FiActivity, FiSearch, FiX, FiCalendar, FiTarget } from 'react-icons/fi';
import api from '../api';
import Button from '../components/ui/Button';
import PrintPortal from '../components/ui/PrintPortal';
import Badge from '../components/ui/Badge';
import Avatar from '../components/ui/Avatar';
import SearchInput from '../components/ui/SearchInput';
import TableShell, { CARD_GRID, Toolbar, MobileCard } from '../components/ui/TableShell';
import { StatStrip, StatCell } from '../components/ui/StatStrip';
import StyledSelect from '../components/ui/StyledSelect';
import DatePicker from '../components/ui/DatePicker';
import { fieldClass, thClass, tdClass } from '../components/ui/field';
import { useLocation } from 'react-router-dom';
import { useDataCache } from '../context/DataCacheContext';
import Pagination from '../components/ui/Pagination';
import { downloadCsv } from '../utils/csvExport';
import { getMediaUrl } from '../utils/mediaUrl';
import { getPaymentMethodLabel } from '../utils/paymentMethod';
import { useNavigate } from 'react-router-dom';
import { formatNumber } from '../utils/numberFormat';
import { getLocalDateString } from '../utils/dateFormat';

const reportTypeOptions = [
  { value: 'Payments', label: 'Payments', title: 'Payment transactions', icon: FiCreditCard },
  { value: 'Memberships', label: 'Memberships', title: 'Membership status', icon: FiCheckSquare },
  { value: 'Attendance', label: 'Attendance', title: 'Attendance', icon: FiActivity },
  { value: 'Workouts', label: 'Program Monitoring', title: 'Program monitoring', icon: FiTarget },
];

/** What each figure covers, shown under it. Keys are the labels sent by the API. */
const KPI_HINTS = {
  'Total Income': 'Completed payments',
  'Subscription Income': 'New, renewed and upgraded',
  'Walk-in Income': 'One-time visits',
  'Payments': 'Completed in this period',
  'New Signups': 'Joined in this period',
  'Total Active': 'Right now',
  'Total Paused': 'Right now',
  'Total Expired': 'Right now',
  'Total Check-ins': 'In this period',
  'Unique Members': 'Checked in at least once',
  'Avg. Daily Visits': 'Check-ins per day',
  'Busiest Hour': 'Most check-ins',
  'Assigned Tasks': 'In this period',
  'Verified by Camera': 'Counted by the AI camera',
  'Verified by Coach': 'Confirmed by the coach',
  'Completion Rate': 'Verified out of tasks due',
};

/** One card per figure, in a single full row on wide screens. */
const KPI_COLUMNS = { 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5' };

/* ── Display-only helpers ── */
// Labels arrive from the API in Title Case ("Total Income"); show them like the rest of the app.
const sentenceCase = (text = '') => text.charAt(0) + text.slice(1).toLowerCase();
const toDateKey = getLocalDateString;
const formatDateKey = (value, withYear = false) => {
  const [y, m, d] = String(value || '').split('-').map(Number);
  if (!y || !m || !d) return value;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}) });
};

export default function Reports() {
  const { getCache, setCache } = useDataCache();
  const location = useLocation();
  const navigate = useNavigate();
  const [reportType, setReportType] = useState(location.state?.defaultTab || 'Payments');

  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentMonthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

  const [startDate, setStartDate] = useState(currentMonthStart);
  const [endDate, setEndDate] = useState(today);
  // The chosen date preset, or 'custom' for staff's own dates.
  const [range, setRange] = useState('thisMonth');
  const isTodaySelected = startDate === today && endDate === today;
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const cacheKey = `reports_v3_${startDate}_${endDate}`;
  const [isLoading, setIsLoading] = useState(() => !getCache(cacheKey));
  const [loadError, setLoadError] = useState('');
  const requestId = useRef(0);

  // Cache key includes date range so changing dates correctly re-fetches
  const [reportData, setReportData] = useState(() => getCache(cacheKey));

  const fetchReports = useCallback(async () => {
    // A date box that was just cleared: wait for the new date.
    if (!startDate || !endDate) {
      setLoadError('Choose both a start and an end date.');
      setIsLoading(false);
      return;
    }
    const currentRequestId = ++requestId.current;
    setIsLoading(true);
    setLoadError('');
    try {
      const res = await api.get(`/reports?start=${startDate}&end=${endDate}`);
      if (currentRequestId === requestId.current) {
        setReportData(res.data);
        setCache(cacheKey, res.data);
      }
    } catch (error) {
      console.error("Failed to load reports:", error);
      if (currentRequestId === requestId.current) {
        const dateProblem = error.response?.status === 422 && Object.values(error.response.data?.errors || {}).flat()[0];
        setLoadError(dateProblem || 'Reports could not be loaded. Check your connection and try again.');
      }
    } finally {
      if (currentRequestId === requestId.current) setIsLoading(false);
    }
  }, [startDate, endDate, cacheKey, setCache]);

  useEffect(() => {
    const cached = getCache(cacheKey);
    // Without new data yet, the last report stays on screen (marked as updating).
    if (cached) setReportData(cached);
    fetchReports();
    return () => {
      requestId.current += 1;
    };
  }, [fetchReports, cacheKey, getCache]);

  const handleExportCSV = async () => {
    if (!reportData) return;
    setIsExporting(true);
    setExportError('');
    try {
      const currentData = reportData[reportType];
      downloadCsv(
        `${reportType}_Report_${startDate}_to_${endDate}.csv`,
        [currentData.columns, ...filteredRows.map(row => row.map(getReportCellText))]
      );
    } catch (error) {
      console.error('Failed to export report CSV:', error);
      setExportError("Couldn't create the file. Try again.");
    } finally {
      setIsExporting(false);
    }
  };

  const handlePrint = () => window.print();

  const currentData = reportData?.[reportType];
  const getReportCellText = cell => {
    if (cell && typeof cell === 'object' && !Array.isArray(cell)) {
      if ('title' in cell || 'category' in cell) {
        return [cell.title, cell.category].filter(Boolean).join(' — ');
      }
      return [cell.name, cell.email].filter(Boolean).join(' — ');
    }
    return String(cell ?? '');
  };
  const isPaymentTransactionReport = reportType === 'Payments'
    && currentData?.columns[0] === 'Txn ID'
    && currentData?.columns[1] === 'Date';
  const reportDisplayColumns = currentData
    ? isPaymentTransactionReport
      ? ['Txn ID & Date', ...currentData.columns.slice(2)]
      : currentData.columns
    : [];
  const getDisplayRow = row => isPaymentTransactionReport
    ? [[row[0], row[1]], ...row.slice(2).map(value => [value])]
    : row.map(value => [value]);
  const reportColumnWeights = reportDisplayColumns.map(column => {
    const name = column.toLowerCase();
    if (name.includes('detail') || name.includes('description') || name.includes('plan')) return 2;
    if (name.includes('member') || name.includes('name')) return 1.5;
    if (name.includes('date') || name.includes('amount') || name.includes('revenue')) return 1.1;
    return 1;
  }) || [];
  const reportColumnWeightTotal = reportColumnWeights.reduce((total, weight) => total + weight, 0);
  const filteredRows = currentData?.rows.filter(row =>
    row.some(cell => getReportCellText(cell).toLowerCase().includes(searchTerm.toLowerCase()))
  ) || [];
  const totalPages = Math.ceil(filteredRows.length / itemsPerPage);
  const pageRows = filteredRows.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  useEffect(() => {
    setCurrentPage(1);
  }, [reportType, searchTerm, startDate, endDate]);

  useEffect(() => {
    if (totalPages > 0 && currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  if (!reportData) {
    return (
      <div className="animate-fade-in flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6">
        {isLoading ? (
          <>
            <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-line border-t-brand-gold" role="status" aria-label="Loading" />
            <p className="text-sm font-medium text-muted">Loading reports…</p>
          </>
        ) : (
          <>
            <p role="alert" className="text-center text-sm font-semibold text-negative">{loadError || 'Reports are unavailable.'}</p>
            <Button onClick={fetchReports} icon={<FiRefreshCw size={16} />}>Retry</Button>
          </>
        )}
      </div>
    );
  }

  const statusVariant = (val) => {
    const key = String(val ?? '').toLowerCase();
    if (key === 'active' || key === 'checked in' || key === 'complete' || key === 'cash' || key === 'verified') return 'success';
    if (key === 'expired' || key === 'failed' || key === 'missed' || key === 'mistake') return 'danger';
    if (key === 'gcash' || key === 'detected') return 'info';
    if (key === 'pending') return 'warning';
    if (key === 'maya' || key === 'other') return 'default';
    return null;
  };

  const renderCellContent = (cell, column) => {
    if (cell && typeof cell === 'object' && !Array.isArray(cell)) {
      if ('title' in cell || 'category' in cell) {
        return (
          <div className="min-w-0">
            <span className="block truncate text-sm font-semibold text-ink">{cell.title}</span>
            <span className="mt-0.5 block truncate text-xs text-muted">{cell.category || 'No additional details'}</span>
          </div>
        );
      }
      return (
        <button type="button" onClick={() => cell.id && navigate('/members', { state: { memberId: cell.id } })} className="flex min-w-0 max-w-full items-center gap-3 rounded-lg text-left">
          <Avatar src={cell.profile_pic ? getMediaUrl(cell.profile_pic) : null} name={cell.name} />
          <div className="min-w-0">
            <span className={`block truncate font-semibold text-ink${cell.id ? ' link-draw' : ''}`}>{cell.name}</span>
            {cell.email && <span className="mt-0.5 block truncate text-xs normal-case text-muted">{cell.email}</span>}
          </div>
        </button>
      );
    }
    if (column?.toLowerCase().includes('amount') && typeof cell === 'number') {
      return <span className={`font-display text-lg font-semibold tabular-nums ${cell < 0 ? 'text-negative' : 'text-ink'}`}>{cell < 0 ? '-' : ''}₱ {formatNumber(Math.abs(cell))}</span>;
    }
    const val = getPaymentMethodLabel(cell);
    const variant = statusVariant(val);
    return variant ? <Badge variant={variant}>{val}</Badge> : val;
  };

  const shiftDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return toDateKey(d); };
  const datePresets = [
    { value: 'today', label: 'Today', start: today, end: today },
    { value: 'last7', label: 'Last 7 days', start: shiftDays(-6), end: today },
    { value: 'thisMonth', label: 'This month', start: currentMonthStart, end: today },
    {
      value: 'lastMonth',
      label: 'Last month',
      start: toDateKey(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      end: toDateKey(new Date(now.getFullYear(), now.getMonth(), 0)),
    },
  ];
  const chooseRange = (value) => {
    const preset = datePresets.find(option => option.value === value);
    setRange(value);
    if (preset) {
      setStartDate(preset.start);
      setEndDate(preset.end);
    }
  };
  const rangeLabel = isTodaySelected
    ? `Today, ${formatDateKey(today, true)}`
    : startDate === endDate ? formatDateKey(startDate, true) : `${formatDateKey(startDate)} – ${formatDateKey(endDate, true)}`;
  const reportLabel = (reportTypeOptions.find(option => option.value === reportType)?.label || reportType).toLowerCase();
  const reportTitle = reportTypeOptions.find(option => option.value === reportType)?.title || reportType;
  const emptyState = (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-hover text-muted">
        {searchTerm.trim() ? <FiSearch size={20} aria-hidden="true" /> : <FiFileText size={20} aria-hidden="true" />}
      </span>
      <div>
        <p className="text-[15px] font-medium text-ink">
          {searchTerm.trim() ? `No records match “${searchTerm.trim()}”` : 'No records in this period'}
        </p>
        <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted">
          {searchTerm.trim() ? 'Check the spelling or clear the search.' : 'Try a wider date range.'}
        </p>
      </div>
      {searchTerm.trim()
        ? <Button size="sm" variant="outline" icon={<FiX size={14} />} onClick={() => setSearchTerm('')}>Clear search</Button>
        : !(startDate === currentMonthStart && endDate === today) && (
          <Button size="sm" variant="outline" icon={<FiCalendar size={14} />} onClick={() => chooseRange('thisMonth')}>Show this month</Button>
        )}
    </div>
  );

  const kpiTone = (label) => {
    const key = label.toLowerCase();
    if (key === 'payments') return 'slate';
    if (key.includes('subscription')) return 'orange';
    if (key.includes('walk-in')) return 'crimson';
    if (key.includes('expire') || key.includes('missed')) return 'crimson';
    if (key.includes('transaction') || key.includes('signup') || key.includes('visits') || key.includes('camera')) return 'orange';
    if (key.includes('time') || key.includes('pending') || key.includes('paused')) return 'slate';
    return 'gold';
  };

  return (
    <>
      <PrintPortal>
      <style type="text/css" media="print">
        {`
          @page { size: A4 landscape; margin: 12mm; }
          html, body { background: white !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          #printable-report { width: 100%; padding: 0; margin: 0; background: white; color: #000000; font-family: 'Arial', sans-serif; }
          #printable-report thead { display: table-header-group; }
          #printable-report tr { break-inside: avoid; }
        `}
      </style>

      {/* ── PRINTABLE REPORT (only visible during window.print()) ── */}
      <div id="printable-report" className="bg-white text-black w-full text-sm">

        {/* Header / Letterhead */}
        <div style={{ borderBottom: '2px solid #000000', paddingBottom: '8px', marginBottom: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <div>
              <div style={{ fontSize: '18px', fontWeight: '900', letterSpacing: '1px', textTransform: 'uppercase' }}>
                Muscle Bros.ph Fitness Gym
              </div>
              <div style={{ fontSize: '11px', color: '#555555', marginTop: '2px' }}>
                Zone 2a Baluarte, Tagoloan, Misamis Oriental &nbsp;|&nbsp; 0991 448 9942
              </div>
              <div style={{ fontSize: '10px', color: '#555555', marginTop: '3px' }}>
                Summary covers the selected date range; rows include all matches for the current search.
              </div>
            </div>
            <div style={{ textAlign: 'right', fontSize: '11px', color: '#555555' }}>
              <div style={{ fontWeight: 'bold', fontSize: '13px', color: '#000000', textTransform: 'uppercase' }}>
                {reportTitle} Report
              </div>
              <div>Period: {startDate} &mdash; {endDate}</div>
              {searchTerm && <div>Search: {searchTerm}</div>}
              <div>Matching records: {filteredRows.length.toLocaleString()}</div>
              <div>Printed: {new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</div>
            </div>
          </div>
        </div>

        {/* KPI Summary Row */}
        <div style={{ display: 'flex', gap: '0', border: '1px solid #cccccc', borderRadius: '4px', marginBottom: '14px', overflow: 'hidden' }}>
          {currentData.kpis.map((kpi, idx) => (
            <div
              key={idx}
              style={{
                flex: 1,
                padding: '8px 12px',
                borderRight: idx !== currentData.kpis.length - 1 ? '1px solid #cccccc' : 'none',
                backgroundColor: idx % 2 === 0 ? '#f9f9f9' : '#ffffff'
              }}
            >
              <div style={{ fontSize: '9px', fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: '0.5px', color: '#666666' }}>
                {kpi.label}
              </div>
              <div style={{ fontSize: '16px', fontWeight: '800', marginTop: '2px', color: '#000000' }}>
                {kpi.value}
              </div>
            </div>
          ))}
        </div>

        {/* Data Table */}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px', tableLayout: 'fixed' }}>
          <thead>
            <tr style={{ borderTop: '2px solid #000000', borderBottom: '1px solid #000000', backgroundColor: '#f3f3f3', breakInside: 'avoid' }}>
              {currentData.columns.map((col, idx) => (
                <th key={idx} style={{ padding: '6px 10px', textAlign: 'left', fontWeight: 'bold', textTransform: 'uppercase', fontSize: '9px', letterSpacing: '1px', color: '#333333' }}>
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((row, rowIndex) => (
              <tr key={rowIndex} style={{ borderBottom: '1px solid #e0e0e0', backgroundColor: rowIndex % 2 === 0 ? '#ffffff' : '#fafafa' }}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} style={{ padding: '5px 10px', color: '#111111' }}>
                    {cell && typeof cell === 'object' && !Array.isArray(cell) && ('title' in cell || 'category' in cell) ? (
                      <>
                        <div style={{ fontWeight: 'bold' }}>{cell.title}</div>
                        <div style={{ marginTop: '2px', fontWeight: '600', color: '#666666' }}>{cell.category || 'No additional details'}</div>
                      </>
                    ) : cell && typeof cell === 'object' && !Array.isArray(cell) ? (
                      <>
                        <div style={{ fontWeight: '600' }}>{cell.name}</div>
                        {cell.email && <div style={{ marginTop: '2px', fontSize: '9px', color: '#666666' }}>{cell.email}</div>}
                      </>
                    ) : currentData.columns[cellIndex] === 'Amount' && typeof cell === 'number'
                      ? `${cell < 0 ? '-' : ''}₱ ${formatNumber(Math.abs(cell))}`
                      : String(cell)}
                  </td>
                ))}
              </tr>
            ))}
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={currentData.columns.length} style={{ padding: '20px', textAlign: 'center', color: '#888888' }}>
                  No records found for this period.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={currentData.columns.length} style={{ borderTop: '2px solid #000000', paddingTop: '6px', fontSize: '9px', color: '#888888', textAlign: 'right' }}>
                Total records: {filteredRows.length} &nbsp;&nbsp; Generated by Muscle Bros.ph Fitness Gym Management System
              </td>
            </tr>
          </tfoot>
        </table>

      </div>
      </PrintPortal>

      {/* Regular UI (hidden during print) */}
      <div className="mx-auto max-w-7xl space-y-5 p-6 lg:space-y-6">
        <div className="flex flex-col gap-5 print:hidden lg:gap-6">
          {loadError && (
            <div role="alert" className="flex flex-col gap-3 rounded-xl border border-negative/30 bg-negative-soft p-4 text-sm text-negative sm:flex-row sm:items-center sm:justify-between">
              <span>{loadError} Showing the last available data.</span>
              <button type="button" onClick={fetchReports} disabled={isLoading} className="link-draw font-semibold disabled:opacity-50">
                {isLoading ? 'Retrying...' : 'Retry'}
              </button>
            </div>
          )}

          {/* Which report: changes the totals, the rows and the printout. */}
          <div className="rise flex w-full justify-end" style={{ '--i': 0 }}>
            <div role="tablist" aria-label="Report type" className="grid w-full grid-cols-2 gap-1 rounded-xl border border-line-strong bg-field p-1 sm:inline-flex sm:w-auto sm:gap-0">
              {reportTypeOptions.map(({ value, label, icon: Icon }) => {
                const active = reportType === value;
                return (
                  <button
                    key={value}
                    role="tab"
                    aria-selected={active}
                    onClick={() => setReportType(value)}
                    className={`press flex min-h-9 min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2 text-[13px] font-semibold sm:px-3 sm:text-sm md:px-4 ${active ? 'bg-panel text-ink shadow-[0_1px_2px_rgb(13_13_13/0.08)]' : 'text-muted hover:text-ink'}`}
                  >
                    <Icon size={15} aria-hidden="true" className={`hidden shrink-0 md:block ${active ? 'text-accent' : ''}`} /> {label}
                  </button>
                );
              })}
            </div>
          </div>

          <StatStrip index={1} columns={KPI_COLUMNS[currentData.kpis.length] || 'lg:grid-cols-4'}>
            {currentData.kpis.map((kpi, index) => (
              <StatCell key={index} label={sentenceCase(kpi.label)} hint={KPI_HINTS[kpi.label]} value={typeof kpi.value === 'string' ? kpi.value.replace('₱ ', '₱ ') : kpi.value} tone={kpiTone(kpi.label)} />
            ))}
          </StatStrip>

          {/* Find and choose the dates, then take the report out. */}
          <Toolbar index={2}>
            <div className="flex flex-wrap items-center gap-3">
              <SearchInput
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onClear={() => setSearchTerm('')}
                placeholder={`Search ${reportLabel}…`}
                containerClassName="relative w-full min-w-0 lg:w-auto lg:min-w-60 lg:flex-1"
                className="min-h-11 text-sm"
              />
              <div className="flex w-full flex-wrap items-center justify-end gap-3 lg:w-auto">
                <div className="w-full min-w-0 sm:w-40 sm:flex-auto lg:flex-none">
                  <StyledSelect value={range} onChange={(e) => chooseRange(e.target.value)} aria-label="Report dates" className={fieldClass}>
                    {datePresets.map(preset => <option key={preset.value} value={preset.value}>{preset.label}</option>)}
                    <option value="custom">Custom range</option>
                  </StyledSelect>
                </div>
                <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
                  <Button variant="outline" onClick={handleExportCSV} disabled={isExporting || !reportData} isLoading={isExporting} icon={<FiDownload size={16} />} className="min-w-0 whitespace-nowrap">
                    {isExporting ? 'Exporting…' : 'Export CSV'}
                  </Button>
                  <Button onClick={handlePrint} icon={<FiPrinter size={16} />} className="min-w-0 whitespace-nowrap">
                    Print All
                  </Button>
                </div>
              </div>
            </div>

            {range === 'custom' && (
              <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 min-[480px]:grid-cols-2 sm:flex sm:justify-end">
                <label className="flex min-w-0 items-center gap-2.5 text-[13px] font-medium text-ink-2">
                  <span className="w-9 shrink-0 sm:w-auto">From</span>
                  {/* A report needs both dates, so there is no Clear. */}
                  <DatePicker label="From date" clearable={false} value={startDate} max={endDate || undefined} onChange={setStartDate} className={fieldClass} containerClassName="min-w-0 flex-1 sm:w-44 sm:flex-none" />
                </label>
                <label className="flex min-w-0 items-center gap-2.5 text-[13px] font-medium text-ink-2">
                  <span className="w-9 shrink-0 sm:w-auto">To</span>
                  <DatePicker label="To date" clearable={false} value={endDate} min={startDate || undefined} onChange={setEndDate} className={fieldClass} containerClassName="min-w-0 flex-1 sm:w-44 sm:flex-none" />
                </label>
              </div>
            )}
            {exportError && <p role="alert" className="text-sm font-medium text-negative">{exportError}</p>}
          </Toolbar>

          <TableShell
            index={3}
            title={reportTitle}
            icon={FiFileText}
            count={filteredRows.length}
            action={
              <p className="flex items-center gap-2 text-[13px] text-muted" aria-live="polite">
                {isLoading
                  ? <><FiRefreshCw size={13} className="animate-spin" aria-hidden="true" /> Updating…</>
                  : <><FiCalendar size={13} aria-hidden="true" /> {rangeLabel}</>}
              </p>
            }
          >
            <div className="hidden overflow-hidden xl:block">
              <table className="w-full min-w-0 table-fixed border-collapse text-left align-middle">
                <colgroup>
                  {reportColumnWeights.map((weight, index) => (
                    <col key={reportDisplayColumns[index]} style={{ width: `${(weight / reportColumnWeightTotal) * 100}%` }} />
                  ))}
                </colgroup>
                <thead>
                  <tr className="border-b border-line">
                    {reportDisplayColumns.map((col, i) => (
                      <th key={i} className={`${thClass} overflow-hidden${col.toLowerCase().includes('status') ? ' text-center' : col.toLowerCase().includes('amount') ? ' text-right' : ' text-left'}`}>
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pageRows.map((row, rowIndex) => (
                    <tr key={rowIndex} className="rise transition-colors hover:bg-hover" style={{ '--i': Math.min(rowIndex, 8) * 0.5 + 2 }}>
                      {getDisplayRow(row).map((values, cellIndex) => {
                        const column = reportDisplayColumns[cellIndex].toLowerCase();
                        return (
                          <td key={cellIndex} className={`${tdClass} overflow-hidden${column.includes('status') ? ' text-center' : column.includes('amount') ? ' text-right' : ' text-left'}`}>
                            {values.length === 2 ? (
                              <>
                                <div className="truncate font-semibold text-ink">{values[0]}</div>
                                <div className="mt-0.5 truncate text-xs text-muted">{values[1]}</div>
                              </>
                            ) : (
                              <div className="min-w-0">{renderCellContent(values[0], reportDisplayColumns[cellIndex])}</div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {filteredRows.length === 0 && (
                    <tr><td colSpan={reportDisplayColumns.length}>{emptyState}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className={CARD_GRID}>
              {pageRows.map((row, rowIndex) => (
                isPaymentTransactionReport ? (
                  // Payment rows: [Txn ID, Date, Member, Details, Method, Amount, Status].
                  // A short card like the Transactions page, not one line per column.
                  <MobileCard key={rowIndex} index={rowIndex}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">{renderCellContent(row[2], 'Member Details')}</div>
                      <div className="shrink-0 text-right">{renderCellContent(row[5], 'Amount')}</div>
                    </div>
                    <div className="mt-3 border-t border-line pt-3">
                      {renderCellContent(row[3], 'Details')}
                      <p className="mt-1 truncate tabular-nums text-xs text-muted">{row[0]} · {row[1]}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {renderCellContent(row[4], 'Method')}
                        {renderCellContent(row[6], 'Payment Status')}
                      </div>
                    </div>
                  </MobileCard>
                ) : (
                <MobileCard key={rowIndex} index={rowIndex}>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                    {getDisplayRow(row).map((values, cellIndex) => {
                      const column = reportDisplayColumns[cellIndex];
                      const isStatus = column.toLowerCase().includes('status');
                      return (
                        <div key={column} className={`min-w-0${values[0] && typeof values[0] === 'object' ? ' col-span-2' : ''}`}>
                          <dt className="mb-1 text-[13px] text-muted">{column}</dt>
                          <dd className={`break-words text-sm text-ink-2${isStatus ? ' flex justify-start' : ''}`}>
                            {values.length === 2 ? (
                              <>
                                <span className="block font-semibold text-ink">{values[0]}</span>
                                <span className="mt-0.5 block text-xs text-muted">{values[1]}</span>
                              </>
                            ) : renderCellContent(values[0], column)}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                </MobileCard>
                )
              ))}
              {filteredRows.length === 0 && emptyState}
            </div>
            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              onPageChange={setCurrentPage}
              totalItems={filteredRows.length}
              itemsPerPage={itemsPerPage}
            />
          </TableShell>
        </div>
      </div>
    </>
  );
}
