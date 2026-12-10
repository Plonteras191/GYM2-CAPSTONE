import React, { useEffect, useId, useState } from 'react';
import { FiSlash } from 'react-icons/fi';
import useDialogAccessibility from '../../../components/ui/useDialogAccessibility';
import Button from '../../../components/ui/Button';
import { formatNumber } from '../../../utils/numberFormat';

/**
 * Mark a payment as a mistake (recorded by mistake). It stays in the list
 * marked "Mistake" and no longer counts as income. Not a refund: the gym gives none.
 */
export default function VoidPaymentModal({ transaction, isSaving, error, onClose, onConfirm }) {
  const titleId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const isOpen = Boolean(transaction);
  const dialogRef = useDialogAccessibility(isOpen, isSaving ? () => {} : onClose);

  useEffect(() => { if (isOpen) setReason(''); }, [isOpen, transaction?.id]);
  if (!isOpen) return null;

  const tooShort = reason.trim().length < 3;

  return (
    <div className="animate-fade-in fixed inset-0 z-[120] flex items-center justify-center bg-brand-dark/60 p-4 backdrop-blur-sm">
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onSubmit={(event) => { event.preventDefault(); if (!tooShort) onConfirm(reason.trim()); }}
        className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 w-full max-w-md rounded-2xl border border-line bg-panel p-6 shadow-2xl"
      >
        <div className="flex items-start gap-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-negative-soft text-negative">
            <FiSlash size={20} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h4 id={titleId} className="font-display text-xl font-semibold leading-tight text-ink">Mark this payment as a mistake?</h4>
            <p className="mt-1.5 text-sm text-muted">
              {transaction.transaction_id} · ₱ {formatNumber(Number(transaction.amount))} · {transaction.package_details?.title || transaction.type}
            </p>
          </div>
        </div>

        <p className="mt-4 rounded-xl border border-line bg-field p-3 text-sm text-ink-2">
          Only for a payment <strong className="font-semibold text-ink">recorded by mistake</strong>, such as a wrong amount or one entered twice.
          It stays in the list marked "Mistake" and no longer counts as income. <strong className="font-semibold text-ink">This is not a refund.</strong>
        </p>

        <label htmlFor={reasonId} className="mt-4 block text-[13px] font-medium text-ink-2">What was the mistake?</label>
        <input
          id={reasonId}
          type="text"
          value={reason}
          maxLength={255}
          autoFocus
          onChange={(event) => setReason(event.target.value)}
          placeholder="e.g. Entered twice"
          className="mt-1.5 w-full rounded-xl border border-line-strong bg-field px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-focus focus:outline-none focus:ring-2 focus:ring-focus/25"
        />
        {error && <p role="alert" className="mt-2 text-sm font-medium text-negative">{error}</p>}

        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSaving}>Cancel</Button>
          <Button type="submit" variant="danger" disabled={tooShort || isSaving} isLoading={isSaving}>Mark as mistake</Button>
        </div>
      </form>
    </div>
  );
}
