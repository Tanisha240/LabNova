// Phase 6 report builders (pure data) + PDF renderer for user, owner and admin reports.
import { Booking } from '../models/Booking.js';
import { Payment } from '../models/Payment.js';
import { Invoice } from '../models/Invoice.js';
import { ComputerLab } from '../models/ComputerLab.js';
import { Computer } from '../models/Computer.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { daysBetween, localNow } from '../utils/time.js';
import { createPdf, drawTable, PAGE, PDF_COLORS } from '../utils/pdf.js';
import {
  isDateStr, paymentStatusLabel, providerLabel, billableHours,
  localDateKey, localDateTime, localMonthKey, addDays, addMonths,
  createdAtRange, round1, round2, formatMoneyText
} from './finance.js';

export const REPORT_TYPES = {
  user: ['bookings', 'payments', 'invoices'],
  owner: ['bookings', 'revenue', 'utilization', 'payments', 'monthly'],
  admin: ['bookings', 'users', 'labs', 'revenue', 'payments']
};

const BOOKING_STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'rejected'];
const PAYMENT_REPORT_STATUSES = ['created', 'succeeded', 'failed', 'refunded'];
const REVENUE_STATUSES = ['succeeded', 'refunded'];
const INVOICE_STATUSES = ['paid', 'refunded'];
const USER_REG_STATUSES = ['active', 'inactive'];
const LAB_REG_STATUSES = ['pending', 'approved', 'rejected'];

const paymentDate = (p) => new Date(p.paidAt || p.createdAt);
const dateKeyOf = (p) => localDateKey(paymentDate(p));
const inKeys = (key, from, to) => (!from || key >= from) && (!to || key <= to);
const sumOf = (rows, fn) => rows.reduce((acc, r) => acc + (Number(fn(r)) || 0), 0);
const money2 = (n) => round2(n);
const statusLabel = (s) => (s === 'refunded' ? 'Refunded' : 'Paid');

function parseFilters(query = {}) {
  const from = query.from ? String(query.from) : '';
  const to = query.to ? String(query.to) : '';
  if (from && !isDateStr(from)) throw new AppError('from must be a valid YYYY-MM-DD date');
  if (to && !isDateStr(to)) throw new AppError('to must be a valid YYYY-MM-DD date');
  if (from && to && from > to) throw new AppError('from must not be after to');
  return { from: from || null, to: to || null };
}

function parseStatus(status, allowed) {
  if (!status) return null;
  const value = String(status);
  if (!allowed.includes(value)) throw new AppError(`Invalid status filter. Allowed values: ${allowed.join(', ')}`);
  return value;
}

function createdAtBounds(from, to, field) {
  if (!from && !to) return {};
  const bounds = {};
  if (from) bounds.$gte = createdAtRange(from, from, field)[field].$gte;
  if (to) bounds.$lt = createdAtRange(to, to, field)[field].$lt;
  return { [field]: bounds };
}

function makeReport({ title, scope, type, filters, summary, columns, rows }) {
  return { title, scope, type, filters, summary, columns, rows, generatedAt: new Date().toISOString() };
}

const safeHours = (startTime, endTime) => {
  try { return billableHours(startTime, endTime); } catch { return 0; }
};

function userLabel(u) {
  if (!u) return '-';
  const name = u.name || 'Customer';
  return u.email ? `${name} (${u.email})` : name;
}

function paymentPopulate(includeOwner) {
  const nested = [
    { path: 'lab', select: 'name city' },
    { path: 'user', select: 'name email' }
  ];
  if (includeOwner) nested.push({ path: 'owner', select: 'name' });
  return { path: 'booking', select: 'date startTime endTime lab user owner', populate: nested };
}

function mapPaymentRow(p, opts = {}) {
  const b = p.booking && typeof p.booking === 'object' ? p.booking : null;
  const row = {
    date: localDateTime(paymentDate(p)),
    reference: p.transactionReference,
    bookingId: b?._id ? String(b._id) : String(p.booking || ''),
    lab: b?.lab?.name || '-',
    customer: b?.user ? userLabel(b.user) : '-',
    amount: p.amount,
    status: paymentStatusLabel(p.status),
    provider: providerLabel(p.provider)
  };
  if (opts.includeOwner) row.owner = b?.owner?.name || '-';
  if (opts.includeFailure) row.failureReason = p.failureReason || '';
  if (opts.includeRefundRef) row.refundReference = p.refundReference || '';
  return row;
}

function paymentColumns(includeOwner = false, includeFailure = false) {
  return [
    { key: 'date', label: 'Date', width: 1.6 },
    { key: 'reference', label: 'Reference', width: 2.1 },
    { key: 'bookingId', label: 'Booking ID', width: 2.8 },
    { key: 'lab', label: 'Computer lab', width: 1.7 },
    ...(includeOwner ? [{ key: 'owner', label: 'Owner', width: 1.4 }] : []),
    { key: 'customer', label: 'Customer', width: 2.1 },
    { key: 'amount', label: 'Amount', width: 1.1, format: 'money', align: 'right' },
    { key: 'status', label: 'Status', width: 1 },
    { key: 'provider', label: 'Provider', width: 1.2 },
    ...(includeFailure ? [{ key: 'failureReason', label: 'Failure reason', width: 2 }] : [])
  ];
}

function paymentSummary(payments) {
  const succeeded = payments.filter((p) => p.status === 'succeeded');
  const pending = payments.filter((p) => p.status === 'created');
  const failed = payments.filter((p) => p.status === 'failed');
  const refunded = payments.filter((p) => p.status === 'refunded');
  return {
    succeeded, pending, failed, refunded,
    summary: [
      { label: 'Transactions', value: payments.length },
      { label: 'Successful payments', value: succeeded.length },
      { label: 'Revenue (successful)', value: money2(sumOf(succeeded, (p) => p.amount)), format: 'money' },
      { label: 'Pending amount', value: money2(sumOf(pending, (p) => p.amount)), format: 'money' },
      { label: 'Refunded amount', value: money2(sumOf(refunded, (p) => p.amount)), format: 'money' },
      { label: 'Failed payments', value: failed.length }
    ]
  };
}

async function resolveOwnerLab(owner, labId) {
  if (!labId) return null;
  let lab = null;
  try {
    lab = await ComputerLab.findOne({ _id: labId, owner: owner._id }).select('_id name').lean();
  } catch { lab = null; }
  if (!lab) throw new AppError('Lab not found for this owner', 404);
  return lab;
}

// ---------------------------------------------------------------------------
// USER REPORTS
// ---------------------------------------------------------------------------
async function buildUserBookings(user, { from, to, status }) {
  const st = parseStatus(status, BOOKING_STATUSES);
  const filter = { user: user._id };
  if (st) filter.status = st;
  if (from || to) filter.date = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  const bookings = await Booking.find(filter)
    .populate('lab', 'name city')
    .populate('computers', 'computerNumber')
    .sort({ date: -1, startTime: -1 })
    .lean();
  const rows = bookings.map((b) => ({
    bookingId: String(b._id),
    lab: b.lab?.name || 'Computer lab',
    city: b.lab?.city || '',
    date: b.date,
    startTime: b.startTime,
    endTime: b.endTime,
    computers: (b.computers || []).map((c) => c.computerNumber).join(', '),
    amount: b.amount,
    status: b.status,
    paymentStatus: b.paymentStatus
  }));
  return makeReport({
    title: 'Booking history', scope: 'user', type: 'bookings',
    filters: { from, to, status: st },
    summary: [
      { label: 'Total bookings', value: rows.length },
      { label: 'Completed', value: rows.filter((r) => r.status === 'completed').length },
      { label: 'Cancelled / rejected', value: rows.filter((r) => ['cancelled', 'rejected'].includes(r.status)).length },
      { label: 'Total booking value', value: money2(sumOf(rows, (r) => r.amount)), format: 'money' }
    ],
    columns: [
      { key: 'bookingId', label: 'Booking ID', width: 3 },
      { key: 'lab', label: 'Computer lab', width: 2 },
      { key: 'date', label: 'Date', width: 1.1 },
      { key: 'startTime', label: 'Start', width: 0.8 },
      { key: 'endTime', label: 'End', width: 0.8 },
      { key: 'computers', label: 'Computers', width: 1.4 },
      { key: 'amount', label: 'Amount', width: 1.2, format: 'money', align: 'right' },
      { key: 'status', label: 'Status', width: 1 },
      { key: 'paymentStatus', label: 'Payment', width: 1 }
    ],
    rows
  });
}

async function buildUserPayments(user, { from, to, status }) {
  const st = parseStatus(status, PAYMENT_REPORT_STATUSES);
  const payments = await Payment.find({ user: user._id })
    .populate({ path: 'booking', select: 'date startTime endTime lab', populate: { path: 'lab', select: 'name' } })
    .sort({ createdAt: -1 })
    .lean();
  const filtered = payments.filter((p) => (!st || p.status === st) && inKeys(dateKeyOf(p), from, to));
  const rows = filtered.map((p) => ({
    date: localDateTime(paymentDate(p)),
    reference: p.transactionReference,
    bookingId: String(p.booking?._id || p.booking || ''),
    lab: p.booking?.lab?.name || '-',
    amount: p.amount,
    status: paymentStatusLabel(p.status),
    provider: providerLabel(p.provider)
  }));
  const { summary } = paymentSummary(filtered);
  return makeReport({
    title: 'Payment history', scope: 'user', type: 'payments',
    filters: { from, to, status: st },
    summary,
    columns: [
      { key: 'date', label: 'Date', width: 1.6 },
      { key: 'reference', label: 'Reference', width: 2.2 },
      { key: 'bookingId', label: 'Booking ID', width: 2.8 },
      { key: 'lab', label: 'Computer lab', width: 1.8 },
      { key: 'amount', label: 'Amount', width: 1.1, format: 'money', align: 'right' },
      { key: 'status', label: 'Status', width: 1 },
      { key: 'provider', label: 'Provider', width: 1.2 }
    ],
    rows
  });
}

async function buildUserInvoices(user, { from, to, status }) {
  const st = parseStatus(status, INVOICE_STATUSES);
  const filter = { user: user._id, ...createdAtBounds(from, to, 'issuedAt') };
  if (st) filter.paymentStatus = st;
  const invoices = await Invoice.find(filter).sort({ issuedAt: -1 }).lean();
  const rows = invoices.map((inv) => ({
    invoiceNumber: inv.invoiceNumber,
    issued: localDateKey(inv.issuedAt),
    lab: inv.labDetails?.name || '-',
    bookingDate: inv.bookingDetails?.date || '-',
    bookingId: String(inv.booking || ''),
    amount: inv.totalAmount,
    status: statusLabel(inv.paymentStatus),
    reference: inv.transactionReference
  }));
  return makeReport({
    title: 'Invoice history', scope: 'user', type: 'invoices',
    filters: { from, to, status: st },
    summary: [
      { label: 'Total invoices', value: rows.length },
      { label: 'Paid invoices', value: invoices.filter((i) => i.paymentStatus === 'paid').length },
      { label: 'Refunded invoices', value: invoices.filter((i) => i.paymentStatus === 'refunded').length },
      { label: 'Total invoiced amount', value: money2(sumOf(rows, (r) => r.amount)), format: 'money' }
    ],
    columns: [
      { key: 'invoiceNumber', label: 'Invoice number', width: 1.6 },
      { key: 'issued', label: 'Issued', width: 1.1 },
      { key: 'lab', label: 'Computer lab', width: 1.8 },
      { key: 'bookingDate', label: 'Booking date', width: 1.1 },
      { key: 'bookingId', label: 'Booking ID', width: 2.6 },
      { key: 'amount', label: 'Amount', width: 1.1, format: 'money', align: 'right' },
      { key: 'status', label: 'Status', width: 0.9 },
      { key: 'reference', label: 'Transaction ref.', width: 2 }
    ],
    rows
  });
}

// ---------------------------------------------------------------------------
// OWNER REPORTS
// ---------------------------------------------------------------------------
async function buildOwnerBookings(owner, { from, to, status, lab }) {
  const st = parseStatus(status, BOOKING_STATUSES);
  const ownedLab = await resolveOwnerLab(owner, lab);
  const filter = { owner: owner._id };
  if (st) filter.status = st;
  if (ownedLab) filter.lab = ownedLab._id;
  if (from || to) filter.date = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  const bookings = await Booking.find(filter)
    .populate('lab', 'name city')
    .populate('user', 'name email')
    .sort({ date: -1, startTime: -1 })
    .lean();
  const rows = bookings.map((b) => ({
    bookingId: String(b._id),
    lab: b.lab?.name || 'Computer lab',
    customer: userLabel(b.user),
    date: b.date,
    startTime: b.startTime,
    endTime: b.endTime,
    hours: round2(safeHours(b.startTime, b.endTime)),
    quantity: b.quantity,
    amount: b.amount,
    status: b.status,
    paymentStatus: b.paymentStatus
  }));
  return makeReport({
    title: 'Booking report', scope: 'owner', type: 'bookings',
    filters: { from, to, status: st, lab: ownedLab?._id || null, labName: ownedLab?.name || null },
    summary: [
      { label: 'Total bookings', value: rows.length },
      { label: 'Completed', value: rows.filter((r) => r.status === 'completed').length },
      { label: 'Cancelled / rejected', value: rows.filter((r) => ['cancelled', 'rejected'].includes(r.status)).length },
      { label: 'Total booking value', value: money2(sumOf(rows, (r) => r.amount)), format: 'money' },
      { label: 'Paid bookings', value: rows.filter((r) => r.paymentStatus === 'paid').length },
      { label: 'Paid value', value: money2(sumOf(rows.filter((r) => r.paymentStatus === 'paid'), (r) => r.amount)), format: 'money' }
    ],
    columns: [
      { key: 'bookingId', label: 'Booking ID', width: 2.8 },
      { key: 'lab', label: 'Computer lab', width: 1.7 },
      { key: 'customer', label: 'Customer', width: 2.2 },
      { key: 'date', label: 'Date', width: 1.1 },
      { key: 'startTime', label: 'Start', width: 0.8 },
      { key: 'endTime', label: 'End', width: 0.8 },
      { key: 'hours', label: 'Hours', width: 0.7, format: 'hours', align: 'right' },
      { key: 'quantity', label: 'Qty', width: 0.5, align: 'right' },
      { key: 'amount', label: 'Amount', width: 1.1, format: 'money', align: 'right' },
      { key: 'status', label: 'Status', width: 1 },
      { key: 'paymentStatus', label: 'Payment', width: 1 }
    ],
    rows
  });
}

async function buildOwnerRevenue(owner, { from, to, status, lab }) {
  const st = parseStatus(status, REVENUE_STATUSES);
  const ownedLab = await resolveOwnerLab(owner, lab);
  const bookingFilter = { owner: owner._id, ...(ownedLab && { lab: ownedLab._id }) };
  const bookingIds = await Booking.find(bookingFilter).distinct('_id');
  const payments = bookingIds.length
    ? await Payment.find({ booking: { $in: bookingIds }, status: st || { $in: REVENUE_STATUSES } })
      .populate(paymentPopulate(false))
      .sort({ createdAt: -1 })
      .lean()
    : [];
  const filtered = payments.filter((p) => inKeys(dateKeyOf(p), from, to));
  const rows = filtered.map((p) => mapPaymentRow(p));
  const succeeded = filtered.filter((p) => p.status === 'succeeded');
  const refunded = filtered.filter((p) => p.status === 'refunded');
  return makeReport({
    title: 'Revenue report', scope: 'owner', type: 'revenue',
    filters: { from, to, status: st, lab: ownedLab?._id || null, labName: ownedLab?.name || null },
    summary: [
      { label: 'Revenue (successful)', value: money2(sumOf(succeeded, (p) => p.amount)), format: 'money' },
      { label: 'Successful payments', value: succeeded.length },
      { label: 'Refunded amount', value: money2(sumOf(refunded, (p) => p.amount)), format: 'money' },
      { label: 'Refunded payments', value: refunded.length },
      { label: 'Transactions listed', value: rows.length }
    ],
    columns: [
      { key: 'date', label: 'Date', width: 1.6 },
      { key: 'reference', label: 'Reference', width: 2.2 },
      { key: 'bookingId', label: 'Booking ID', width: 2.8 },
      { key: 'lab', label: 'Computer lab', width: 1.8 },
      { key: 'customer', label: 'Customer', width: 2.1 },
      { key: 'amount', label: 'Amount', width: 1.1, format: 'money', align: 'right' },
      { key: 'status', label: 'Status', width: 0.9 },
      { key: 'provider', label: 'Provider', width: 1.2 }
    ],
    rows
  });
}

async function buildOwnerPayments(owner, { from, to, status, lab }) {
  const st = parseStatus(status, PAYMENT_REPORT_STATUSES);
  const ownedLab = await resolveOwnerLab(owner, lab);
  const bookingIds = await Booking.find({ owner: owner._id, ...(ownedLab && { lab: ownedLab._id }) }).distinct('_id');
  const payments = bookingIds.length
    ? await Payment.find({ booking: { $in: bookingIds }, ...(st && { status: st }) })
      .populate(paymentPopulate(false))
      .sort({ createdAt: -1 })
      .lean()
    : [];
  const filtered = payments.filter((p) => inKeys(dateKeyOf(p), from, to));
  const rows = filtered.map((p) => mapPaymentRow(p, { includeFailure: true }));
  const { summary } = paymentSummary(filtered);
  return makeReport({
    title: 'Payment report', scope: 'owner', type: 'payments',
    filters: { from, to, status: st, lab: ownedLab?._id || null, labName: ownedLab?.name || null },
    summary,
    columns: [...paymentColumns(false, true)],
    rows
  });
}

async function buildOwnerUtilization(owner, { from, to, lab }) {
  const ownedLab = await resolveOwnerLab(owner, lab);
  const today = localNow().date;
  const effectiveTo = to || today;
  const effectiveFrom = from || addDays(effectiveTo, -29);
  const labFilter = { owner: owner._id, ...(ownedLab && { _id: ownedLab._id }) };
  const labs = await ComputerLab.find(labFilter).select('name city operatingHours').lean();
  if (ownedLab && !labs.length) throw new AppError('Lab not found for this owner', 404);
  const labIds = labs.map((l) => l._id);

  const [bookings, computerGroups] = await Promise.all([
    labIds.length
      ? Booking.find({
        owner: owner._id, lab: { $in: labIds }, date: { $gte: effectiveFrom, $lte: effectiveTo },
        status: { $nin: ['cancelled', 'rejected'] }
      }).select('lab date startTime endTime quantity status').lean()
      : [],
    labIds.length
      ? Computer.aggregate([
        { $match: { lab: { $in: labIds } } },
        {
          $group: {
            _id: '$lab',
            total: { $sum: 1 },
            usable: { $sum: { $cond: [{ $in: ['$status', ['maintenance', 'offline']] }, 0, 1] } }
          }
        }
      ])
      : []
  ]);
  const computerMap = new Map(computerGroups.map((g) => [String(g._id), g]));
  const days = daysBetween(effectiveFrom, effectiveTo);

  const rows = labs.map((l) => {
    const cg = computerMap.get(String(l._id));
    const total = cg?.total || 0;
    const usable = cg?.usable || 0;
    const labBookings = bookings.filter((b) => String(b.lab) === String(l._id));
    const completed = labBookings.filter((b) => b.status === 'completed').length;
    let bookedHours = 0;
    for (const b of labBookings) bookedHours += safeHours(b.startTime, b.endTime) * (Number(b.quantity) || 1);
    bookedHours = round2(bookedHours);
    const openHours = l.operatingHours?.open && l.operatingHours?.close ? safeHours(l.operatingHours.open, l.operatingHours.close) : 0;
    const capacityHours = usable > 0 && openHours > 0 && days > 0 ? round2(usable * openHours * days) : null;
    const utilizationPct = capacityHours ? round1((bookedHours / capacityHours) * 100) : null;
    return {
      lab: l.name, city: l.city || '', computers: total, usableComputers: usable,
      bookings: labBookings.length, completed, bookedHours, capacityHours, utilizationPct
    };
  });

  const totalCapacity = rows.reduce((acc, r) => acc + (r.capacityHours || 0), 0);
  const totalBooked = sumOf(rows, (r) => r.bookedHours);
  const averageUtilization = totalCapacity > 0 ? round1((totalBooked / totalCapacity) * 100) : null;

  return makeReport({
    title: 'Computer utilization report', scope: 'owner', type: 'utilization',
    filters: {
      from, to, effectiveFrom, effectiveTo,
      lab: ownedLab?._id || null, labName: ownedLab?.name || null,
      note: from || to ? undefined : 'Defaulted to the last 30 days'
    },
    summary: [
      { label: 'Period', value: `${effectiveFrom} to ${effectiveTo}` },
      { label: 'Total labs', value: rows.length },
      { label: 'Total computers', value: rows.reduce((a, r) => a + r.computers, 0) },
      { label: 'Total bookings', value: rows.reduce((a, r) => a + r.bookings, 0) },
      { label: 'Booked computer-hours', value: totalBooked, format: 'hours' },
      { label: 'Average utilization', value: averageUtilization, format: 'percent' }
    ],
    columns: [
      { key: 'lab', label: 'Computer lab', width: 2 },
      { key: 'city', label: 'City', width: 1.2 },
      { key: 'computers', label: 'Computers', width: 1 },
      { key: 'usableComputers', label: 'Usable', width: 1 },
      { key: 'bookings', label: 'Bookings', width: 1 },
      { key: 'completed', label: 'Completed', width: 1 },
      { key: 'bookedHours', label: 'Booked hours', width: 1.3, format: 'hours', align: 'right' },
      { key: 'capacityHours', label: 'Capacity hours', width: 1.3, format: 'hours', align: 'right' },
      { key: 'utilizationPct', label: 'Utilization', width: 1.1, format: 'percent', align: 'right' }
    ],
    rows
  });
}

async function buildOwnerMonthly(owner, { from, to, lab }) {
  const ownedLab = await resolveOwnerLab(owner, lab);
  const bookingFilter = { owner: owner._id, ...(ownedLab && { lab: ownedLab._id }) };
  const bookings = await Booking.find(bookingFilter).select('date status').lean();
  const bookingIds = await Booking.find(bookingFilter).distinct('_id');
  const payments = bookingIds.length
    ? await Payment.find({ booking: { $in: bookingIds }, status: { $in: REVENUE_STATUSES } })
      .select('booking amount status paidAt createdAt').lean()
    : [];
  const mFrom = from ? from.slice(0, 7) : null;
  const mTo = to ? to.slice(0, 7) : null;
  const monthSet = new Set();
  for (const b of bookings) {
    const mk = String(b.date || '').slice(0, 7);
    if (mk && inKeys(mk, mFrom, mTo)) monthSet.add(mk);
  }
  for (const p of payments) {
    const mk = localMonthKey(paymentDate(p));
    if (inKeys(mk, mFrom, mTo)) monthSet.add(mk);
  }
  let months = [...monthSet].sort();
  if (months.length) {
    const startM = months[0];
    const endM = months[months.length - 1];
    months = [];
    for (let m = startM; m <= endM && months.length < 24; m = addMonths(m, 1)) months.push(m);
  } else if (mFrom && mTo) {
    for (let m = mFrom; m <= mTo && months.length < 24; m = addMonths(m, 1)) months.push(m);
  }

  const rows = months.map((month) => {
    const monthBookings = bookings.filter((b) => String(b.date || '').slice(0, 7) === month);
    const succeeded = payments.filter((p) => p.status === 'succeeded' && localMonthKey(paymentDate(p)) === month);
    const refunded = payments.filter((p) => p.status === 'refunded' && localMonthKey(paymentDate(p)) === month);
    return {
      month,
      bookings: monthBookings.length,
      completed: monthBookings.filter((b) => b.status === 'completed').length,
      cancelled: monthBookings.filter((b) => b.status === 'cancelled').length,
      successfulPayments: succeeded.length,
      revenue: money2(sumOf(succeeded, (p) => p.amount)),
      refunded: money2(sumOf(refunded, (p) => p.amount))
    };
  });

  return makeReport({
    title: 'Monthly business report', scope: 'owner', type: 'monthly',
    filters: { from, to, lab: ownedLab?._id || null, labName: ownedLab?.name || null },
    summary: [
      { label: 'Months covered', value: rows.length },
      { label: 'Total bookings', value: rows.reduce((a, r) => a + r.bookings, 0) },
      { label: 'Completed bookings', value: rows.reduce((a, r) => a + r.completed, 0) },
      { label: 'Total revenue (successful)', value: money2(sumOf(rows, (r) => r.revenue)), format: 'money' },
      { label: 'Total refunded', value: money2(sumOf(rows, (r) => r.refunded)), format: 'money' }
    ],
    columns: [
      { key: 'month', label: 'Month', width: 1.1 },
      { key: 'bookings', label: 'Bookings', width: 0.9, align: 'right' },
      { key: 'completed', label: 'Completed', width: 0.9, align: 'right' },
      { key: 'cancelled', label: 'Cancelled', width: 0.9, align: 'right' },
      { key: 'successfulPayments', label: 'Payments', width: 0.9, align: 'right' },
      { key: 'revenue', label: 'Revenue', width: 1.3, format: 'money', align: 'right' },
      { key: 'refunded', label: 'Refunded', width: 1.2, format: 'money', align: 'right' }
    ],
    rows
  });
}

// ---------------------------------------------------------------------------
// ADMIN REPORTS
// ---------------------------------------------------------------------------
async function buildAdminBookings({ from, to, status }) {
  const st = parseStatus(status, BOOKING_STATUSES);
  const filter = {};
  if (st) filter.status = st;
  if (from || to) filter.date = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  const bookings = await Booking.find(filter)
    .populate('lab', 'name city')
    .populate('user', 'name email')
    .populate('owner', 'name')
    .sort({ date: -1, startTime: -1 })
    .lean();
  const rows = bookings.map((b) => ({
    bookingId: String(b._id),
    lab: b.lab?.name || 'Computer lab',
    owner: b.owner?.name || '-',
    customer: userLabel(b.user),
    date: b.date,
    startTime: b.startTime,
    endTime: b.endTime,
    amount: b.amount,
    status: b.status,
    paymentStatus: b.paymentStatus
  }));
  return makeReport({
    title: 'Platform booking report', scope: 'admin', type: 'bookings',
    filters: { from, to, status: st },
    summary: [
      { label: 'Total bookings', value: rows.length },
      { label: 'Completed', value: rows.filter((r) => r.status === 'completed').length },
      { label: 'Cancelled / rejected', value: rows.filter((r) => ['cancelled', 'rejected'].includes(r.status)).length },
      { label: 'Total booking value', value: money2(sumOf(rows, (r) => r.amount)), format: 'money' }
    ],
    columns: [
      { key: 'bookingId', label: 'Booking ID', width: 2.6 },
      { key: 'lab', label: 'Computer lab', width: 1.6 },
      { key: 'owner', label: 'Owner', width: 1.3 },
      { key: 'customer', label: 'Customer', width: 2 },
      { key: 'date', label: 'Date', width: 1 },
      { key: 'startTime', label: 'Start', width: 0.7 },
      { key: 'endTime', label: 'End', width: 0.7 },
      { key: 'amount', label: 'Amount', width: 1.1, format: 'money', align: 'right' },
      { key: 'status', label: 'Status', width: 0.9 },
      { key: 'paymentStatus', label: 'Payment', width: 0.9 }
    ],
    rows
  });
}

async function buildAdminUsers({ from, to, status }) {
  const st = parseStatus(status, USER_REG_STATUSES);
  const filter = { ...createdAtBounds(from, to, 'createdAt') };
  if (st) filter.active = st === 'active';
  const users = await User.find(filter).select('-passwordHash').sort({ createdAt: -1 }).lean();
  const rows = users.map((u) => ({
    name: u.name || '-',
    email: u.email,
    role: u.role,
    phone: u.phone || '',
    institution: u.institutionName || '',
    status: u.active === false ? 'Inactive' : 'Active',
    registered: localDateKey(u.createdAt)
  }));
  return makeReport({
    title: 'User registration report', scope: 'admin', type: 'users',
    filters: { from, to, status: st },
    summary: [
      { label: 'Total registrations', value: rows.length },
      { label: 'Users', value: users.filter((u) => u.role === 'user').length },
      { label: 'Lab owners', value: users.filter((u) => u.role === 'owner').length },
      { label: 'Admins', value: users.filter((u) => u.role === 'admin').length },
      { label: 'Active accounts', value: users.filter((u) => u.active !== false).length },
      { label: 'Inactive accounts', value: users.filter((u) => u.active === false).length }
    ],
    columns: [
      { key: 'name', label: 'Name', width: 1.8 },
      { key: 'email', label: 'Email', width: 2.2 },
      { key: 'role', label: 'Role', width: 0.8 },
      { key: 'phone', label: 'Phone', width: 1.2 },
      { key: 'institution', label: 'Institution', width: 1.8 },
      { key: 'status', label: 'Status', width: 0.8 },
      { key: 'registered', label: 'Registered', width: 1.1 }
    ],
    rows
  });
}

async function buildAdminLabs({ from, to, status }) {
  const st = parseStatus(status, LAB_REG_STATUSES);
  const filter = { ...createdAtBounds(from, to, 'createdAt') };
  if (st) filter.verificationStatus = st;
  const labs = await ComputerLab.find(filter)
    .populate('owner', 'name email')
    .sort({ createdAt: -1 })
    .lean();
  const counts = labs.length
    ? await Computer.aggregate([
      { $match: { lab: { $in: labs.map((l) => l._id) } } },
      { $group: { _id: '$lab', count: { $sum: 1 } } }
    ])
    : [];
  const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
  const rows = labs.map((l) => ({
    lab: l.name,
    institution: l.institutionName || '',
    owner: l.owner ? `${l.owner.name}${l.owner.email ? ` (${l.owner.email})` : ''}` : '-',
    city: l.city || '',
    hourlyRate: l.hourlyRate,
    computers: countMap.get(String(l._id)) || 0,
    verification: l.verificationStatus,
    active: l.active === false ? 'Disabled' : 'Active',
    registered: localDateKey(l.createdAt)
  }));
  return makeReport({
    title: 'Lab registration report', scope: 'admin', type: 'labs',
    filters: { from, to, status: st },
    summary: [
      { label: 'Total labs', value: rows.length },
      { label: 'Approved', value: labs.filter((l) => l.verificationStatus === 'approved').length },
      { label: 'Pending approval', value: labs.filter((l) => l.verificationStatus === 'pending').length },
      { label: 'Rejected', value: labs.filter((l) => l.verificationStatus === 'rejected').length },
      { label: 'Active labs', value: labs.filter((l) => l.active !== false).length },
      { label: 'Total computers', value: rows.reduce((a, r) => a + r.computers, 0) }
    ],
    columns: [
      { key: 'lab', label: 'Computer lab', width: 1.8 },
      { key: 'institution', label: 'Institution', width: 1.8 },
      { key: 'owner', label: 'Owner', width: 2.2 },
      { key: 'city', label: 'City', width: 1 },
      { key: 'hourlyRate', label: 'Hourly rate', width: 1.1, format: 'money', align: 'right' },
      { key: 'computers', label: 'Computers', width: 0.8, align: 'right' },
      { key: 'verification', label: 'Verification', width: 1 },
      { key: 'active', label: 'Status', width: 0.8 },
      { key: 'registered', label: 'Registered', width: 1.1 }
    ],
    rows
  });
}

async function buildAdminPaymentsReport({ from, to, status, revenueOnly = false }) {
  const allowed = revenueOnly ? REVENUE_STATUSES : PAYMENT_REPORT_STATUSES;
  const st = parseStatus(status, allowed);
  const statusFilter = st ? st : (revenueOnly ? { $in: REVENUE_STATUSES } : undefined);
  const payments = await Payment.find(statusFilter ? { status: statusFilter } : {})
    .populate(paymentPopulate(true))
    .sort({ createdAt: -1 })
    .lean();
  const filtered = payments.filter((p) => inKeys(dateKeyOf(p), from, to));
  const rows = filtered.map((p) => mapPaymentRow(p, { includeOwner: true, includeFailure: !revenueOnly }));
  const { summary } = paymentSummary(filtered);
  const columns = paymentColumns(true, !revenueOnly);
  if (revenueOnly) {
    return makeReport({
      title: 'Platform revenue report', scope: 'admin', type: 'revenue',
      filters: { from, to, status: st },
      summary: summary.filter((s) => ['Successful payments', 'Revenue (successful)', 'Refunded amount', 'Transactions'].includes(s.label)),
      columns,
      rows
    });
  }
  return makeReport({
    title: 'Platform payment report', scope: 'admin', type: 'payments',
    filters: { from, to, status: st },
    summary,
    columns,
    rows
  });
}

// ---------------------------------------------------------------------------
// Public builders used by the reports route
// ---------------------------------------------------------------------------
export async function buildUserReport(user, { type, query = {} }) {
  const { from, to } = parseFilters(query);
  if (type === 'bookings') return buildUserBookings(user, { from, to, status: query.status });
  if (type === 'payments') return buildUserPayments(user, { from, to, status: query.status });
  if (type === 'invoices') return buildUserInvoices(user, { from, to, status: query.status });
  throw new AppError('Invalid user report type');
}

export async function buildOwnerReport(owner, { type, query = {} }) {
  const { from, to } = parseFilters(query);
  const lab = query.lab ? String(query.lab) : null;
  if (type === 'bookings') return buildOwnerBookings(owner, { from, to, status: query.status, lab });
  if (type === 'revenue') return buildOwnerRevenue(owner, { from, to, status: query.status, lab });
  if (type === 'utilization') return buildOwnerUtilization(owner, { from, to, lab });
  if (type === 'payments') return buildOwnerPayments(owner, { from, to, status: query.status, lab });
  if (type === 'monthly') return buildOwnerMonthly(owner, { from, to, lab });
  throw new AppError('Invalid owner report type');
}

export async function buildAdminReport(_admin, { type, query = {} }) {
  const { from, to } = parseFilters(query);
  if (type === 'bookings') return buildAdminBookings({ from, to, status: query.status });
  if (type === 'users') return buildAdminUsers({ from, to, status: query.status });
  if (type === 'labs') return buildAdminLabs({ from, to, status: query.status });
  if (type === 'revenue') return buildAdminPaymentsReport({ from, to, status: query.status, revenueOnly: true });
  if (type === 'payments') return buildAdminPaymentsReport({ from, to, status: query.status, revenueOnly: false });
  throw new AppError('Invalid admin report type');
}

// ---------------------------------------------------------------------------
// PDF export
// ---------------------------------------------------------------------------
function formatReportValue(value, format) {
  if (value === null || value === undefined || value === '') return '-';
  if (format === 'money') return formatMoneyText(value);
  if (format === 'percent') return `${value}%`;
  if (format === 'hours') return `${value} h`;
  return String(value);
}

export function renderReportPdf(report) {
  const doc = createPdf({ title: report.title, subject: `LabNova ${report.scope} report` });
  const M = PAGE.margin;
  const W = PAGE.width - M * 2;
  const { NAVY, INK, MUTED, LEAF, WHITE, LINE } = PDF_COLORS;

  // Header
  doc.rect(0, 0, PAGE.width, 84, { fill: NAVY });
  doc.rect(M, 24, 32, 32, { fill: LEAF });
  doc.text('LN', M, 33, { size: 12, bold: true, color: NAVY, align: 'center', maxWidth: 32 });
  doc.text('LabNova', M + 42, 24, { size: 19, bold: true, color: WHITE });
  doc.text('Business reports', M + 42, 50, { size: 8.5, color: [0.75, 0.8, 0.87] });
  doc.text(report.title, M, 32, { size: 14, bold: true, color: WHITE, align: 'right', maxWidth: W });
  doc.text(`${String(report.scope).toUpperCase()} REPORT`, M, 54, { size: 8, bold: true, color: LEAF, align: 'right', maxWidth: W });

  let y = 102;
  const meta = [];
  const f = report.filters || {};
  if (f.effectiveFrom || f.effectiveTo) meta.push(`Period: ${f.effectiveFrom} to ${f.effectiveTo}`);
  else if (f.from || f.to) meta.push(`Period: ${f.from || 'start'} to ${f.to || 'today'}`);
  else meta.push('Period: all time');
  if (f.status) meta.push(`Status: ${f.status}`);
  if (f.labName) meta.push(`Lab: ${f.labName}`);
  meta.push(`Generated: ${localDateTime(report.generatedAt)}`);
  doc.text(meta.join('   |   '), M, y, { size: 8, color: MUTED, maxWidth: W });
  y += 16;

  // Summary cards (2-column grid)
  const summary = report.summary || [];
  if (summary.length) {
    doc.text('SUMMARY', M, y, { size: 8, bold: true, color: MUTED });
    y += 13;
    const colW = W / 2;
    const boxH = 34;
    for (let i = 0; i < summary.length; i += 2) {
      if (y + boxH > PAGE.height - PAGE.bottom) { doc.addPage(); y = doc.y; }
      for (let j = 0; j < 2 && i + j < summary.length; j += 1) {
        const item = summary[i + j];
        const x = M + j * colW;
        doc.rect(x, y, colW - 8, boxH - 6, { fill: [0.972, 0.976, 0.98], stroke: LINE, lineWidth: 0.5 });
        doc.text(String(item.label || ''), x + 8, y + 5, { size: 7.5, color: MUTED, maxWidth: colW - 24 });
        doc.text(formatReportValue(item.value, item.format), x + 8, y + 16, { size: 10, bold: true, color: NAVY, maxWidth: colW - 24 });
      }
      y += boxH;
    }
    y += 8;
  }

  if (!report.rows?.length) {
    doc.text('No records found for the selected filters.', M, y + 4, { size: 9, color: MUTED });
    doc.y = y + 20;
  } else {
    const cols = report.columns || [];
    const fontSize = cols.length > 9 ? 6.2 : cols.length > 7 ? 6.8 : cols.length > 5 ? 7.5 : 8.2;
    const rowHeight = fontSize + 9;
    doc.y = y;
    doc.ensureSpace(rowHeight * 3);
    drawTable(doc, {
      columns: cols,
      rows: report.rows,
      y: doc.y,
      width: W,
      fontSize,
      headerFontSize: Math.max(6.5, fontSize),
      rowHeight,
      headerHeight: rowHeight + 2,
      formatValue: (v, col) => formatReportValue(v, col.format)
    });
  }

  doc.footerText = `${report.title} - LabNova`;
  return doc.toBuffer();
}
