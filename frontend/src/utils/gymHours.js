// The gym's opening hours, in one place for the whole frontend.
// Keep these the same as GYM_OPEN_TIME / GYM_CLOSE_TIME in backend/.env,
// which decide when check-ins are accepted.
export const GYM_OPEN_TIME = '07:00';
export const GYM_CLOSE_TIME = '21:00';

// Shown on receipts.
export const GYM_HOURS = '7:00 AM - 9:00 PM';

const minutesOf = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

// True once the gym has closed for the day.
export const isAfterClosing = (now = new Date()) =>
  now.getHours() * 60 + now.getMinutes() >= minutesOf(GYM_CLOSE_TIME);
