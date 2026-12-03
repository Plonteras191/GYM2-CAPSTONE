import { formatNumber } from './numberFormat';

/** Body mass index: value to show, its label and the badge colors. */
export const getBmiInfo = (height, weight) => {
  if (!height || !weight) return { value: 'N/A', label: 'Need Data', color: 'bg-hover text-ink-2 border-line-strong' };
  const bmi = formatNumber(weight / Math.pow(height / 100, 2), { maximumFractionDigits: 1 });
  const n = parseFloat(bmi);
  if (n < 16) return { value: bmi, label: 'Severe Thinness', color: 'bg-negative-soft text-negative border-negative/40' };
  if (n < 17) return { value: bmi, label: 'Moderate Thinness', color: 'bg-warn-soft text-warn border-warn/40' };
  if (n < 18.5) return { value: bmi, label: 'Mild Thinness', color: 'bg-warn-soft text-warn border-warn/40' };
  if (n < 25) return { value: bmi, label: 'Normal', color: 'bg-positive-soft text-positive border-positive/40' };
  if (n < 30) return { value: bmi, label: 'Overweight', color: 'bg-warn-soft text-warn border-warn/40' };
  if (n < 35) return { value: bmi, label: 'Obese Class I', color: 'bg-warn-soft text-warn border-warn/40' };
  if (n < 40) return { value: bmi, label: 'Obese Class II', color: 'bg-negative-soft text-negative border-negative/40' };
  return { value: bmi, label: 'Obese Class III', color: 'bg-negative-soft text-negative border-negative/40' };
};
