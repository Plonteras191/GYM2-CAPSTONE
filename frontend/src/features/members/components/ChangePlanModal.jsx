import { useId, useState } from 'react';
import { FiX } from 'react-icons/fi';
import api from '../../../api';
import Button from '../../../components/ui/Button';
import useDialogAccessibility from '../../../components/ui/useDialogAccessibility';
import TrainingGoalFields from '../../subscriptions/components/TrainingGoalFields';
import { DEFAULT_DAYS_PER_WEEK, planDayLabel } from '../../subscriptions/trainingGoals';

/**
 * Picks another ready-made 30-day plan for a With Coach member. `data` is the
 * answer of /members/{id}/workout-program; `replaces` says in one line what
 * happens to the plan they have now. Mounted only while it is open.
 */
export default function ChangePlanModal({ memberId, title, data, replaces, onClose, onSaved }) {
  const titleId = useId();
  const [choice, setChoice] = useState({
    body_goal: data.last_choice?.body_goal || '',
    days_per_week: data.last_choice?.days_per_week || DEFAULT_DAYS_PER_WEEK,
  });
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!isSaving) onClose(); };
  const dialogRef = useDialogAccessibility(true, close);

  const save = async (event) => {
    event.preventDefault();
    if (isSaving || !choice.body_goal) return;
    setIsSaving(true);
    setError('');
    try {
      const res = await api.post(`/members/${memberId}/workout-program`, choice);
      onSaved(res.data);
    } catch (err) {
      setError(Object.values(err.response?.data?.errors || {}).flat()[0]
        || err.response?.data?.message
        || 'Could not save the plan. Check your connection and try again.');
      setIsSaving(false);
    }
  };

  return (
    <div className="animate-fade-in fixed inset-0 z-[100] flex items-center justify-center bg-brand-dark/60 p-4 backdrop-blur-sm">
      <form
        ref={dialogRef}
        onSubmit={save}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl outline-none"
      >
        <div className="flex items-center justify-between gap-4 border-b border-line bg-field py-3.5 pl-6 pr-4">
          <h3 id={titleId} className="text-[18px] font-semibold tracking-[-0.01em] text-ink">{title}</h3>
          <button
            type="button"
            onClick={close}
            disabled={isSaving}
            aria-label="Close"
            className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-panel text-muted hover:bg-negative-soft hover:text-negative disabled:opacity-50"
          >
            <FiX size={18} />
          </button>
        </div>
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TrainingGoalFields
              bodyGoal={choice.body_goal}
              daysPerWeek={choice.days_per_week}
              disabled={isSaving}
              onChange={changed => setChoice({ ...choice, ...changed })}
            />
          </div>
          <p className="text-sm text-ink-2">
            {data.new_plan_starts && `Day 1 is ${planDayLabel(data.new_plan_starts)}.`} {replaces}
          </p>
          {error && <p role="alert" className="rounded-lg border border-negative/40 bg-negative-soft px-3 py-2 text-sm font-medium text-negative">{error}</p>}
        </div>
        <div className="flex justify-end gap-3 border-t border-line bg-field p-4">
          <Button variant="outline" onClick={close} disabled={isSaving}>Cancel</Button>
          <Button type="submit" isLoading={isSaving} disabled={!choice.body_goal}>Save plan</Button>
        </div>
      </form>
    </div>
  );
}
