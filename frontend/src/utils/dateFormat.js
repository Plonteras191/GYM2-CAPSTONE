export const getLocalDateString = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/** A YYYY-MM-DD value as a local date, or null. */
export const parseDay = (value) => {
  const [year, month, day] = String(value || '').slice(0, 10).split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : null;
};

/** "07:42:00" -> "7:42 AM" */
/** A short day like "Dec 20" (the year is added when it is not this year). */
export const formatShortDay = (value) => {
  const date = parseDay(value);
  if (!date) return '';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  });
};

export const formatTime12h = (time) => {
  if (!time) return '';
  const [hours, minutes] = String(time).split(':');
  const h = Number(hours);
  if (Number.isNaN(h)) return String(time);
  return `${h % 12 || 12}:${minutes} ${h >= 12 ? 'PM' : 'AM'}`;
};
