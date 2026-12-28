// Phase 6 pure finance helpers: booking pricing, invoice tax display, CSV, date buckets.
// No database access here so the logic is easy to unit test.
import { minutesOf, offsetMinutes } from '../utils/time.js';

export const round1 = (n) => Math.round((Number(n) + Number.EPSILON) * 10) / 10;
export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const PAYMENT_STATUSES = ['created', 'succeeded', 'failed', 'refunded'];
export const PAYMENT_STATUS_LABELS = { created: 'Pending', succeeded: 'Successful', failed: 'Failed', refunded: 'Refunded' };
export const paymentStatusLabel = (s) => PAYMENT_STATUS_LABELS[s] || String(s || '');
export const providerLabel = (p) => (p === 'simulation' ? 'Test mode' : p === 'razorpay_test' ? 'Razorpay (test)' : p === 'razorpay' ? 'Razorpay' : (p || '—'));

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_RE = /^\d{4}-\d{2}$/;

/** True only for real calendar dates in YYYY-MM-DD format (rejects 2026-02-31 etc.). */
export const isDateStr = (s) => {
  if (!DATE_RE.test(String(s || ''))) return false;
  const [y, m, d] = String(s).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

/** Billable hours between HH:MM times (exact; round only for display). Throws a plain Error for invalid input. */
export function billableHours(startTime, endTime) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(startTime || ''));
  const n = /^(\d{2}):(\d{2})$/.exec(String(endTime || ''));
  if (!m || !n) throw new Error('Time must use HH:MM format');
  const start = minutesOf(startTime), end = minutesOf(endTime);
  if (start < 0 || start > 1439 || end < 0 || end > 1439 || end <= start) throw new Error('End time must be after start time');
  return (end - start) / 60;
}

/** Single source of truth for booking totals: hourlyRate × hours × computers, rounded to paise. */
export function calculateBookingAmount({ hourlyRate, startTime, endTime, quantity }) {
  const rate = Number(hourlyRate), qty = Number(quantity);
  if (!Number.isFinite(rate) || rate < 0) throw new Error('Hourly rate must be a non-negative number');
  if (!Number.isInteger(qty) || qty < 1 || qty > 100) throw new Error('Invalid computer quantity');
  const hours = billableHours(startTime, endTime);
  return round2(rate * hours * qty);
}

/** Tax display configuration. No rate is invented: default is 0 / not configured. */
export function invoiceTaxConfig(env = process.env) {
  const rawRate = String(env.INVOICE_TAX_RATE ?? '').trim();
  const rawLabel = String(env.INVOICE_TAX_LABEL ?? '').trim();
  const rate = rawRate === '' ? 0 : Number(rawRate);
  const validRate = Number.isFinite(rate) && rate > 0 && rate <= 100 ? rate : 0;
  return { configured: validRate > 0, rate: validRate, label: rawLabel || 'Tax' };
}

/**
 * Compute invoice totals from the amount actually paid. When a tax rate is configured it is treated as
 * INCLUSIVE of the booking amount, so the customer is never charged more than the confirmed booking total.
 */
export function computeInvoiceTax(grossAmount, config = invoiceTaxConfig()) {
  const gross = round2(Math.max(0, Number(grossAmount) || 0));
  if (!config?.configured || !config.rate) {
    return { configured: false, subtotal: gross, taxLabel: config?.label || 'Tax', taxRate: 0, taxAmount: 0, totalAmount: gross };
  }
  const net = gross / (1 + config.rate / 100);
  const taxAmount = round2(gross - net);
  const subtotal = round2(gross - taxAmount);
  return { configured: true, subtotal, taxLabel: config.label, taxRate: config.rate, taxAmount, totalAmount: gross };
}

export const localDateKey = (date) => new Date(new Date(date).getTime() + offsetMinutes() * 60000).toISOString().slice(0, 10);
export const localMonthKey = (date) => localDateKey(date).slice(0, 7);
export const localDateTime = (date) => {
  if (!date) return '';
  const iso = new Date(new Date(date).getTime() + offsetMinutes() * 60000).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
};

/** Mongo filter for `createdAt` (or any Date field) covering local calendar days from..to inclusive. */
export function createdAtRange(from, to, field = 'createdAt') {
  const start = new Date(Date.UTC(...from.split('-').map((n, i) => (i === 1 ? Number(n) - 1 : Number(n)))) - offsetMinutes() * 60000);
  const [y, m, d] = to.split('-').map(Number);
  const end = new Date(Date.UTC(y, m - 1, d + 1) - offsetMinutes() * 60000);
  return { [field]: { $gte: start, $lt: end } };
}

export const monthKeyOf = (dateStr) => String(dateStr || '').slice(0, 7);

export function addMonths(monthKey, delta) {
  const [y, m] = monthKey.split('-').map(Number);
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12), nm = (total % 12 + 12) % 12 + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

export function monthBounds(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${monthKey}-01`, to: `${monthKey}-${String(last).padStart(2, '0')}` };
}

export function addDays(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * 86400000).toISOString().slice(0, 10);
}

export const weekStartStr = (dateStr) => {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sun
  return addDays(dateStr, -((dow + 6) % 7)); // Monday
};

export function dateList(from, to, max = 400) {
  if (!isDateStr(from) || !isDateStr(to) || from > to) return [];
  const out = [];
  for (let cur = from; cur <= to && out.length < max; cur = addDays(cur, 1)) out.push(cur);
  return out;
}

export const percentageChange = (current, previous) => {
  const c = Number(current) || 0, p = Number(previous) || 0;
  if (p === 0) return c === 0 ? 0 : null;
  return round1(((c - p) / p) * 100);
};

export function formatMoneyText(n) {
  return `INR ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function csvEscape(value) {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'number' ? String(value) : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // guard against spreadsheet formula injection
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV from report columns ([{key,label}]) and row objects. Amounts stay numeric for spreadsheets. */
export function toCsv(columns, rows) {
  const lines = [columns.map((c) => csvEscape(c.label)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvEscape(row[c.key])).join(','));
  return lines.join('\r\n') + '\r\n';
}
