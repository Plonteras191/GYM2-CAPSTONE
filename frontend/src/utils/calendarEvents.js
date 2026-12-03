/** Helpers shared by the calendar's hover preview and its day sheet. */

/** 'coach', 'sub' or 'attendance'. */
export const typeOf = (event) => event.type
  || (event.detail?.toLowerCase().includes('attendance') ? 'attendance' : event.detail?.toLowerCase().includes('coach') ? 'coach' : 'sub');

/** "Dec 1 – Dec 5", or with the year. */
export function formatDateRange(startDate, endDate, { withYear = false } = {}) {
  const formatDate = value => new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  });
  return `${formatDate(startDate)} – ${formatDate(endDate)}`;
}
