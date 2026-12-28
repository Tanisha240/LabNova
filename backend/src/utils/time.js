// Shared helpers for the local booking timezone (BOOKING_UTC_OFFSET, default IST +05:30).
export const offsetMinutes = () => {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(process.env.BOOKING_UTC_OFFSET || '+05:30');
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 330;
};

/** Current local date (YYYY-MM-DD) and time (HH:MM) for booking comparisons. */
export const localNow = (now = new Date()) => {
  const iso = new Date(now.getTime() + offsetMinutes() * 60000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
};

export const addDaysStr = (date, days) => {
  const [y, m, d] = String(date).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * 86400000).toISOString().slice(0, 10);
};

export const daysBetween = (from, to) => {
  const toUtc = (s) => { const [y, m, d] = String(s).split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((toUtc(to) - toUtc(from)) / 86400000) + 1;
};

export const minutesOf = (t) => { const [h, m] = String(t || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); };

/** UTC epoch milliseconds for a local booking date/time. */
export const dateTimeMs = (date, time) => {
  const [y, m, d] = String(date).split('-').map(Number);
  const [h, mi] = String(time).split(':').map(Number);
  return Date.UTC(y, m - 1, d, h || 0, mi || 0) - offsetMinutes() * 60000;
};

export const isFutureSlot = (date, startTime, now = new Date()) => dateTimeMs(date, startTime) > now.getTime();
