import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../../../api';
import logo from '../../../assets/logo.png';
import { useDataCache } from '../../../context/DataCacheContext';
import { downloadCsv } from '../../../utils/csvExport';
import { getPaymentMethodLabel } from '../../../utils/paymentMethod';
import { getPackageDetails } from '../../../utils/packageDisplay';
import { isValidPackagePrice, sanitizePackagePrice } from '../../../utils/priceInput';
import { formatNumber } from '../../../utils/numberFormat';
import { normalizeTransactions } from '../transactionData';
import { GYM_HOURS, getReceiptDetails } from '../receipt';
import { getLocalDateString } from '../../../utils/dateFormat';

/** Date choices for the Transactions list. Dates are local (YYYY-MM-DD). */
export const DATE_PRESETS = [
  { value: 'all', label: 'All time' },
  { value: 'today', label: 'Today' },
  { value: 'last7', label: 'Last 7 days' },
  { value: 'thisMonth', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
  { value: 'custom', label: 'Custom range' },
];

const formatDay = (key) => {
  const [y, m, d] = String(key || '').split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
};

/** { start, end, label } for a preset; start/end are '' when open-ended. */
export function getDateRange(preset, customStart = '', customEnd = '', now = new Date()) {
  const day = (offset = 0) => getLocalDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  const today = day();
  switch (preset) {
    case 'today': return { start: today, end: today, label: `Today, ${formatDay(today)}` };
    case 'last7': return { start: day(-6), end: today, label: `${formatDay(day(-6))} – ${formatDay(today)}` };
    case 'thisMonth': {
      const start = getLocalDateString(new Date(now.getFullYear(), now.getMonth(), 1));
      return { start, end: today, label: `${formatDay(start)} – ${formatDay(today)}` };
    }
    case 'lastMonth': {
      const start = getLocalDateString(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      const end = getLocalDateString(new Date(now.getFullYear(), now.getMonth(), 0));
      return { start, end, label: `${formatDay(start)} – ${formatDay(end)}` };
    }
    case 'custom': {
      const [start, end] = customStart && customEnd && customStart > customEnd ? [customEnd, customStart] : [customStart, customEnd];
      const label = start && end ? `${formatDay(start)} – ${formatDay(end)}`
        : start ? `From ${formatDay(start)}`
          : end ? `Up to ${formatDay(end)}`
            : 'All dates';
      return { start, end, label };
    }
    default: return { start: '', end: '', label: 'All dates' };
  }
}

export function useTransactions() {
  const { getCache, setCache, invalidateCache, invalidateCachePrefix } = useDataCache();

  const cachedData = getCache('transactions_data');
  const [transactions, setTransactions] = useState(cachedData?.transactions || []);
  const [membersList, setMembersList] = useState(cachedData?.membersList || []);
  const [plansList, setPlansList] = useState(cachedData?.plansList || []);
  const [isLoading, setIsLoading] = useState(!cachedData);
  
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('All');
  const [datePreset, setDatePreset] = useState('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const dateRange = getDateRange(datePreset, customStart, customEnd);
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const defaultForm = {
    id: '', member_id: '', package_id: '', package_name: '', type: '',
    description: '', payment_method: '', amount: '', reference_number: '', guest_name: ''
  };
  const [formData, setFormData] = useState(defaultForm);
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  // Dialogs
  const [confirmDialog, setConfirmDialog] = useState({ isOpen: false, title: '', message: '', onConfirm: null });
  const [alertDialog, setAlertDialog] = useState({ isOpen: false, title: '', message: '', type: 'success' });

  // Voiding a payment recorded by mistake (not a refund).
  const [voidTarget, setVoidTarget] = useState(null);
  const [isVoiding, setIsVoiding] = useState(false);
  const [voidError, setVoidError] = useState('');
  const isVoidingRef = useRef(false);
  // Stops a double click before the button turns off (state updates a moment later).
  const isSavingRef = useRef(false);

  // True when the payments could not be loaded (the page shows a message and Retry).
  const [loadFailed, setLoadFailed] = useState(false);
  const fetchData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setIsLoading(true);
    try {
      const [txnResult, membersResult, plansResult] = await Promise.allSettled([
        api.get('/transactions'),
        api.get('/members'),
        api.get('/plans') 
      ]);
      const cachedData = getCache('transactions_data') || {};
      let nextCache = {
        transactions: cachedData.transactions || [],
        membersList: cachedData.membersList || [],
        plansList: cachedData.plansList || [],
      };

      if (txnResult.status === 'fulfilled') {
        nextCache.transactions = normalizeTransactions(txnResult.value.data);
        setTransactions(nextCache.transactions);
        setLoadFailed(false);
      } else {
        console.error('Failed to load transactions:', txnResult.reason);
        setLoadFailed(true);
      }

      if (membersResult.status === 'fulfilled') {
        nextCache.membersList = Array.isArray(membersResult.value.data) ? membersResult.value.data : [];
        setMembersList(nextCache.membersList);
      } else {
        console.error('Failed to load members for transaction form:', membersResult.reason);
      }

      if (plansResult.status === 'fulfilled') {
        nextCache.plansList = Array.isArray(plansResult.value.data) ? plansResult.value.data : [];
        setPlansList(nextCache.plansList);
      } else {
        console.error('Failed to load packages for transaction form:', plansResult.reason);
      }

      setCache('transactions_data', nextCache);
    } catch (error) {
      console.error("Failed to load data:", error);
    } finally {
      setIsLoading(false);
    }
  }, [getCache, setCache]);

  useEffect(() => {
    const hasCached = !!getCache('transactions_data');
    fetchData(!hasCached);
  }, [fetchData, getCache]);

  const handlePlanSelection = (planId) => {
    const selectedPlan = plansList.find(plan => String(plan.id) === String(planId));
    if (!selectedPlan) {
      setFormData(prev => ({ ...prev, package_id: '', package_name: '', type: '', amount: '', description: '' }));
      return;
    }
    // The package's kind decides, as on the server.
    const type = selectedPlan.category === 'walk_in' ? 'Walk-In' : 'Subscription';
    setFormData(prev => ({
      ...prev,
      package_id: selectedPlan.id,
      package_name: selectedPlan.name,
      type,
      amount: selectedPlan.price,
      description: `${selectedPlan.name} Package`
    }));
  };

  const handleAmountChange = (value) => {
    const amount = sanitizePackagePrice(value);
    if (amount !== null) setFormData(prev => ({ ...prev, amount }));
  };

  const handleOpenAddModal = () => {
    setFormData(defaultForm);
    setIsModalOpen(true);
  };

  const handleSaveTransaction = async (e) => {
    e.preventDefault();
    if (!formData.package_id || !formData.package_name || !formData.type) {
      setAlertDialog({ isOpen: true, title: 'Select a Package', message: 'Pick a package first.', type: 'error' });
      return;
    }
    if (!isValidPackagePrice(formData.amount)) {
      setAlertDialog({ isOpen: true, title: 'Check the amount', message: 'Enter at least ₱1.', type: 'error' });
      return;
    }
    if (isSavingRef.current) return;
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const transactionFields = Object.fromEntries(
        Object.entries(formData).filter(([key]) => !['package_id', 'package_name', 'type'].includes(key))
      );
      const payload = { 
        ...transactionFields,
        plan_id: parseInt(formData.package_id, 10),
        member_id: formData.member_id ? parseInt(formData.member_id, 10) : null,
        // A walk-in without an account can still be saved under a name.
        guest_name: formData.member_id ? null : (String(formData.guest_name || '').trim() || null),
        reference_number: formData.reference_number ? formData.reference_number : null,
        description: formData.description ? formData.description : null,
        amount: Number(formData.amount)
      };

      await api.post('/transactions', payload);
      invalidateCache('transactions_data');
      invalidateCache('dashboard');
      invalidateCachePrefix('reports_');
      await fetchData(false);
      setIsModalOpen(false);
      setAlertDialog({ isOpen: true, title: 'Payment recorded', message: 'It is now in Transactions.', type: 'success' });
    } catch (error) {
      console.error("Failed to save transaction:", error);
      setAlertDialog({ isOpen: true, title: "Couldn't save", message: error.response?.data?.message || 'Fill in all required fields and try again.', type: 'error' });
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const filteredTxns = transactions.filter(txn => {
    const memberName = txn.member
      ? `${txn.member.first_name} ${txn.member.last_name}`
      : txn.member_name_snapshot || 'Walk-in Guest';
    const matchesSearch = memberName.toLowerCase().includes(searchTerm.toLowerCase()) || (txn.transaction_id || '').toLowerCase().includes(searchTerm.toLowerCase());
    const type = (txn.type || '').trim().toLowerCase();
    const matchesWalkIn = ['walk-in', 'walk in', 'walk-in guest', 'walk in guest', 'fee', 'fee (walk-in)', 'fee(walk-in)'].includes(type);
    const matchesType = filterType === 'All'
      || (filterType === 'Walk-In' ? matchesWalkIn
        : filterType === 'Subscription' ? ['subscription', 'subscription payment', 'subscription upgrade', 'subscription renewal'].includes(type)
          : txn.type === filterType);
    const day = String(txn.transaction_date || '').slice(0, 10);
    const matchesDate = (!dateRange.start || day >= dateRange.start) && (!dateRange.end || day <= dateRange.end);
    return matchesSearch && matchesType && matchesDate;
  });

  const handleExportCSV = async () => {
    setIsExporting(true);
    try {
      const headers = ['Transaction ID', 'Date', 'Member', 'Type', 'Package / Details', 'Payment Method', 'Amount', 'Status', 'Reference'];
      const rows = filteredTxns.map(transaction => {
        const memberName = transaction.member
          ? `${transaction.member.first_name} ${transaction.member.last_name}`
          : transaction.member_name_snapshot || 'Walk-in Guest';
        return [
          transaction.transaction_id,
          transaction.transaction_date,
          memberName,
          transaction.type,
          `${getPackageDetails(transaction).title}${getPackageDetails(transaction).category ? ` — ${getPackageDetails(transaction).category}` : ''}`,
          getPaymentMethodLabel(transaction.payment_method),
          transaction.amount,
          transaction.status,
          transaction.reference_number,
        ];
      });

      downloadCsv(
        `Transactions_Export_${getLocalDateString()}.csv`,
        [headers, ...rows]
      );
    } catch (error) {
      console.error('Failed to export transactions:', error);
      setAlertDialog({
        isOpen: true,
        title: "Couldn't export",
        message: "Couldn't create the file. Try again.",
        type: 'error',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handlePrintReceipt = (txn) => {
    const receipt = getReceiptDetails(txn);
    const fullLogoUrl = window.location.origin + logo;

    // Escape every database value before writing it into the receipt HTML, so a
    // member name or reference number like "<img onerror=...>" cannot run script.
    const esc = (value) => String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const printWindow = window.open('', '', 'width=400,height=600');
    if (!printWindow) {
      setAlertDialog({ isOpen: true, title: 'Receipt blocked', message: 'Allow pop-ups for this site, then try again.', type: 'error' });
      return;
    }
    printWindow.document.write(`
      <html>
        <head>
          <title>Receipt - ${esc(txn.transaction_id)}</title>
          <style>
            @page { size: A6 portrait; margin: 10mm; }
            body { 
              font-family: 'Courier New', Courier, monospace; 
              width: 100%; 
              max-width: 100%;
              margin: 0 auto; 
              padding: 0; 
              font-size: 11px; 
              color: #000000; 
              line-height: 1.4;
            }
            .center { text-align: center; }
            .left { text-align: left; }
            .flex-between { display: flex; justify-content: space-between; margin-bottom: 2px; }
            .dashed-line { border-top: 1px dashed #000000; margin: 8px 0; }
            .bold { font-weight: bold; }
            .uppercase { text-transform: uppercase; }
          </style>
        </head>
        <body>
          <div class="center">
            <img src="${esc(fullLogoUrl)}" style="width: 45px; height: 45px; filter: grayscale(100%); margin-bottom: 5px;" onerror="this.style.display='none'" />
            <div class="bold" style="font-size: 14px;">MUSCLE BROS.PH FITNESS GYM</div>
            <div>Zone 2a Baluarte, Tagoloan, Misamis Oriental</div>
            <div>0991 448 9942</div>
            <div>Open Daily ${esc(GYM_HOURS)}</div>
          </div>
          <div class="dashed-line"></div>
          <div class="flex-between"><span>Date: ${esc(receipt.date)}</span>${receipt.time ? `<span>Time: ${esc(receipt.time)}</span>` : ''}</div>
          <div class="dashed-line"></div>
          <div class="left">
            <div>Name: <span class="bold">${esc(receipt.memberName)}</span></div>
            <div>Member ID: <span class="bold">${esc(receipt.memberId)}</span></div>
            <div>Membership: <span class="bold">${esc(receipt.membership)}</span></div>
          </div>
          <div class="dashed-line"></div>
          <div class="flex-between"><span>${esc(receipt.itemName)}:</span><span>&#8369;${formatNumber(receipt.basePrice)}</span></div>
          ${receipt.entranceFee > 0 ? `<div class="flex-between"><span>Entrance Fee (one-time, first month only):</span><span>&#8369;${formatNumber(receipt.entranceFee)}</span></div>` : ''}
          ${receipt.discount > 0 ? `<div class="flex-between" style="font-size: 10px;"><span>Loyalty Discount:</span><span>-&#8369;${formatNumber(receipt.discount)}</span></div>` : ''}
          <div class="dashed-line"></div>
          <div class="flex-between"><span>Sub Total:</span><span>&#8369;${formatNumber(txn.amount)}</span></div>
          <div class="dashed-line"></div>
          <div class="flex-between bold" style="font-size: 14px; margin-top: 4px;"><span>Total:</span><span>&#8369;${formatNumber(txn.amount)}</span></div>
          ${receipt.entranceFee > 0 ? `<div style="font-size: 10px; margin-top: 4px;">The entrance fee is paid once. Next month: &#8369;${formatNumber(receipt.basePrice)} only.</div>` : ''}
          <br/>
          <div class="flex-between"><span>Payment Method:</span><span class="uppercase">${esc(getPaymentMethodLabel(txn.payment_method))}</span></div>
          <div class="flex-between"><span>Receipt Number:</span><span>${esc(txn.transaction_id)}</span></div>
          ${txn.reference_number ? `<div class="flex-between"><span>Ref/Trace:</span><span>${esc(txn.reference_number)}</span></div>` : ''}
          ${txn.status === 'Voided' ? `<br/><div class="center bold" style="font-size: 14px; border: 2px solid #000; padding: 4px;">MARKED AS MISTAKE: NOT A VALID RECEIPT</div><div class="center" style="font-size: 10px;">${esc(txn.void_reason || '')}</div>` : ''}
          <br/>
          <div class="center"><div>Membership Valid Thru:</div><div class="bold">${esc(receipt.validThru)}</div></div>
          <br/>
          <div class="center" style="margin-top: 8px;">
            <div class="bold uppercase">"BE THE BEST VERSION OF YOURSELF."</div>
          </div>
          <script>setTimeout(function() { window.print(); window.close(); }, 300);</script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const incomeIn = ({ start, end }) => transactions
    .filter(t => {
      const day = String(t.transaction_date || '').slice(0, 10);
      return Number(t.amount) > 0 && t.status === 'Complete' && (!start || day >= start) && (!end || day <= end);
    })
    .reduce((sum, t) => sum + Number(t.amount), 0);
  // Same periods as the date filter, so the cards and the filtered list agree.
  const thisMonth = getDateRange('thisMonth');
  const todayIncome = incomeIn(getDateRange('today'));
  const monthIncome = incomeIn(thisMonth);
  const totalIncome = incomeIn({});
  const paymentCount = transactions.filter(t => t.status === 'Complete').length;

  const handleOpenVoid = (transaction) => { setVoidError(''); setVoidTarget(transaction); };
  const handleCloseVoid = () => { if (!isVoidingRef.current) setVoidTarget(null); };
  const handleVoid = async (reason) => {
    if (!voidTarget || isVoidingRef.current) return;
    isVoidingRef.current = true;
    setIsVoiding(true);
    setVoidError('');
    try {
      const response = await api.put(`/transactions/${voidTarget.id}/void`, { reason });
      invalidateCache('transactions_data');
      invalidateCache('dashboard');
      invalidateCachePrefix('reports_');
      await fetchData(false);
      setVoidTarget(null);
      setAlertDialog({ isOpen: true, title: 'Marked as mistake', message: response.data?.message || 'The payment was marked as a mistake.', type: 'success' });
    } catch (error) {
      setVoidError(Object.values(error.response?.data?.errors || {}).flat()[0]
        || error.response?.data?.message
        || 'The payment could not be marked as a mistake. Check your connection and try again.');
    } finally {
      isVoidingRef.current = false;
      setIsVoiding(false);
    }
  };

  return {
    transactions,
    loadFailed,
    fetchData,
    membersList,
    voidTarget,
    isVoiding,
    voidError,
    handleOpenVoid,
    handleCloseVoid,
    handleVoid,
    plansList,
    isLoading,
    searchTerm, setSearchTerm,
    filterType, setFilterType,
    datePreset, setDatePreset,
    customStart, setCustomStart,
    customEnd, setCustomEnd,
    dateRange,
    isModalOpen, setIsModalOpen,
    formData, setFormData,
    isSaving,
    isExporting,
    confirmDialog, setConfirmDialog,
    alertDialog, setAlertDialog,
    filteredTxns,
    todayIncome,
    monthIncome,
    monthStart: thisMonth.start,
    totalIncome,
    paymentCount,
    handlePlanSelection,
    handleAmountChange,
    handleOpenAddModal,
    handleSaveTransaction,
    handleExportCSV,
    handlePrintReceipt
  };
}