// Phase 6 revenue dashboards: owner (own labs only) and admin (platform-wide).
import { Router } from 'express';
import { Payment } from '../models/Payment.js';
import { Booking } from '../models/Booking.js';
import { ComputerLab } from '../models/ComputerLab.js';
import { User } from '../models/User.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { localNow } from '../utils/time.js';
import {
  isDateStr, paymentStatusLabel, providerLabel,
  localDateKey, localMonthKey, addDays, addMonths, weekStartStr, dateList,
  percentageChange, round2
} from '../services/finance.js';

const router = Router();
router.use(protect);

const paymentDate = (p) => new Date(p.paidAt || p.createdAt);
const dateKeyOf = (p) => localDateKey(paymentDate(p));
const inDateRange = (p, from, to) => {
  const d = dateKeyOf(p);
  return (!from || d >= from) && (!to || d <= to);
};
const sumAmount = (rows) => round2(rows.reduce((acc, p) => acc + (Number(p.amount) || 0), 0));

function validateRange(query) {
  const from = query.from ? String(query.from) : '';
  const to = query.to ? String(query.to) : '';
  if (from && !isDateStr(from)) throw new AppError('from must be a valid YYYY-MM-DD date');
  if (to && !isDateStr(to)) throw new AppError('to must be a valid YYYY-MM-DD date');
  if (from && to && from > to) throw new AppError('from must not be after to');
  return { from: from || null, to: to || null, hasFilter: Boolean(from || to) };
}

function statusTotals(payments) {
  const totals = {
    successfulCount: 0, successfulAmount: 0,
    pendingCount: 0, pendingAmount: 0,
    failedCount: 0, failedAmount: 0,
    refundedCount: 0, refundedAmount: 0,
    totalTransactions: payments.length
  };
  for (const p of payments) {
    const amount = Number(p.amount) || 0;
    if (p.status === 'succeeded') { totals.successfulCount += 1; totals.successfulAmount = round2(totals.successfulAmount + amount); }
    else if (p.status === 'created') { totals.pendingCount += 1; totals.pendingAmount = round2(totals.pendingAmount + amount); }
    else if (p.status === 'failed') { totals.failedCount += 1; totals.failedAmount = round2(totals.failedAmount + amount); }
    else if (p.status === 'refunded') { totals.refundedCount += 1; totals.refundedAmount = round2(totals.refundedAmount + amount); }
  }
  return totals;
}

function periodRevenue(succeededPayments, anchor, kind) {
  let total = 0;
  if (kind === 'day') {
    for (const p of succeededPayments) if (localDateKey(paymentDate(p)) === anchor) total += p.amount;
  } else if (kind === 'week') {
    const ws = weekStartStr(anchor);
    const we = addDays(ws, 6);
    for (const p of succeededPayments) {
      const d = localDateKey(paymentDate(p));
      if (d >= ws && d <= we) total += p.amount;
    }
  } else {
    const mk = anchor.slice(0, 7);
    for (const p of succeededPayments) if (localMonthKey(paymentDate(p)) === mk) total += p.amount;
  }
  return round2(total);
}

function monthlyComparison(succeededPayments, anchor) {
  const currentMonth = anchor.slice(0, 7);
  const previousMonth = addMonths(currentMonth, -1);
  let currentRevenue = 0, previousRevenue = 0, currentCount = 0, previousCount = 0;
  for (const p of succeededPayments) {
    const mk = localMonthKey(paymentDate(p));
    if (mk === currentMonth) { currentRevenue = round2(currentRevenue + p.amount); currentCount += 1; }
    else if (mk === previousMonth) { previousRevenue = round2(previousRevenue + p.amount); previousCount += 1; }
  }
  return {
    currentMonth, previousMonth, currentRevenue, previousRevenue,
    changePercent: percentageChange(currentRevenue, previousRevenue), currentCount, previousCount
  };
}

function buildTrendBuckets(payments, { anchor, from, to, kind }) {
  const succeeded = payments.filter((p) => p.status === 'succeeded');
  if (kind === 'daily') {
    let start, end;
    if (from && to) {
      end = to;
      const capStart = addDays(to, -89); // keep at most 90 days
      start = from < capStart ? capStart : from;
    } else {
      end = anchor;
      start = addDays(anchor, -29);
    }
    const buckets = dateList(start, end).map((d) => ({ key: d, label: d.slice(5), full: d, value: 0, count: 0 }));
    const map = new Map(buckets.map((b) => [b.key, b]));
    for (const p of succeeded) {
      const b = map.get(dateKeyOf(p));
      if (b) { b.value = round2(b.value + p.amount); b.count += 1; }
    }
    return buckets;
  }
  if (kind === 'weekly') {
    let endWeek = weekStartStr(anchor);
    let startWeek;
    if (from && to) {
      endWeek = weekStartStr(to);
      const capStart = addDays(endWeek, -7 * 11); // keep at most 12 weeks
      const fromWeek = weekStartStr(from);
      startWeek = fromWeek < capStart ? capStart : fromWeek;
    } else {
      startWeek = addDays(endWeek, -7 * 7); // 8 weeks including current
    }
    const buckets = [];
    for (let ws = startWeek; ws <= endWeek; ws = addDays(ws, 7)) {
      buckets.push({ key: ws, label: `W/c ${ws.slice(5)}`, full: `Week of ${ws}`, value: 0, count: 0 });
    }
    const map = new Map(buckets.map((b) => [b.key, b]));
    for (const p of succeeded) {
      const b = map.get(weekStartStr(dateKeyOf(p)));
      if (b) { b.value = round2(b.value + p.amount); b.count += 1; }
    }
    return buckets;
  }
  let endMonth = anchor.slice(0, 7);
  let startMonth;
  if (from && to) {
    endMonth = to.slice(0, 7);
    const capStart = addMonths(endMonth, -11); // keep at most 12 months
    const fromMonth = from.slice(0, 7);
    startMonth = fromMonth < capStart ? capStart : fromMonth;
  } else {
    startMonth = addMonths(endMonth, -5); // 6 months including current
  }
  const buckets = [];
  for (let m = startMonth; m <= endMonth; m = addMonths(m, 1)) {
    buckets.push({ key: m, label: m, full: m, value: 0, count: 0 });
  }
  const map = new Map(buckets.map((b) => [b.key, b]));
  for (const p of succeeded) {
    const b = map.get(localMonthKey(paymentDate(p)));
    if (b) { b.value = round2(b.value + p.amount); b.count += 1; }
  }
  return buckets;
}

function paymentStatusBreakdown(payments) {
  const labels = { succeeded: 'Successful', created: 'Pending', failed: 'Failed', refunded: 'Refunded' };
  return ['succeeded', 'created', 'failed', 'refunded'].map((status) => {
    const rows = payments.filter((p) => p.status === status);
    return { status, label: labels[status], count: rows.length, amount: sumAmount(rows) };
  });
}

const hasTestPayments = (payments) => payments.some(
  (p) => ['simulation', 'razorpay_test'].includes(p.provider) && ['succeeded', 'refunded'].includes(p.status)
);

async function buildRecentPayments(payments, bookingMap, labMap, limit = 8) {
  const recent = [...payments].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, limit);
  const userIds = [...new Set(recent.map((p) => String(p.user)))];
  const users = userIds.length ? await User.find({ _id: { $in: userIds } }).select('name email').lean() : [];
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  return recent.map((p) => {
    const booking = bookingMap.get(String(p.booking));
    const labId = booking?.lab ? String(booking.lab._id || booking.lab) : null;
    const lab = labId ? labMap.get(labId) : null;
    const user = userMap.get(String(p.user));
    return {
      _id: p._id,
      amount: p.amount,
      currency: p.currency || 'INR',
      status: p.status,
      statusLabel: paymentStatusLabel(p.status),
      provider: p.provider,
      providerLabel: providerLabel(p.provider),
      transactionReference: p.transactionReference,
      providerPaymentId: p.providerPaymentId || null,
      failureReason: p.failureReason || null,
      createdAt: p.createdAt,
      paidAt: p.paidAt || null,
      refundedAt: p.refundedAt || null,
      date: dateKeyOf(p),
      booking: booking ? {
        _id: booking._id, date: booking.date, startTime: booking.startTime, endTime: booking.endTime, status: booking.status
      } : null,
      lab: lab ? { _id: labId, name: lab.name, city: lab.city } : null,
      user: user ? { name: user.name, email: user.email } : null
    };
  });
}

// ---------------------------------------------------------------------------
// Lab owner revenue dashboard (only the authenticated owner's bookings/payments)
// ---------------------------------------------------------------------------
router.get('/owner', allowRoles('owner'), asyncHandler(async (req, res) => {
  const { from, to, hasFilter } = validateRange(req.query);
  const today = localNow().date;
  const anchor = to || today;

  const [bookings, labs] = await Promise.all([
    Booking.find({ owner: req.user._id }).select('lab date startTime endTime status amount paymentStatus createdAt').lean(),
    ComputerLab.find({ owner: req.user._id }).select('name city hourlyRate').lean()
  ]);
  const bookingMap = new Map(bookings.map((b) => [String(b._id), b]));
  const labMap = new Map(labs.map((l) => [String(l._id), l]));
  const payments = bookings.length
    ? await Payment.find({ booking: { $in: bookings.map((b) => b._id) } })
      .select('booking user amount currency status provider transactionReference providerPaymentId failureReason createdAt paidAt refundedAt').lean()
    : [];

  const rangePayments = hasFilter ? payments.filter((p) => inDateRange(p, from, to)) : payments;
  const allTotals = statusTotals(payments);
  const rangeTotals = statusTotals(rangePayments);
  const succeededAll = payments.filter((p) => p.status === 'succeeded');

  // Most booked labs (booking counts respect booking date filter; revenue respects payment date range)
  const labStats = new Map();
  const ensureLab = (labId) => {
    if (!labStats.has(labId)) {
      const l = labMap.get(labId);
      labStats.set(labId, {
        labId, name: l?.name || 'Computer lab', city: l?.city || '',
        bookings: 0, completed: 0, revenue: 0, refundedAmount: 0
      });
    }
    return labStats.get(labId);
  };
  for (const b of bookings) {
    const inBookingRange = !hasFilter || ((!from || b.date >= from) && (!to || b.date <= to));
    if (!inBookingRange) continue;
    const labId = String(b.lab);
    if (!labMap.has(labId)) continue;
    const stat = ensureLab(labId);
    stat.bookings += 1;
    if (b.status === 'completed') stat.completed += 1;
  }
  for (const p of rangePayments) {
    if (!['succeeded', 'refunded'].includes(p.status)) continue;
    const b = bookingMap.get(String(p.booking));
    if (!b) continue;
    const labId = String(b.lab);
    if (!labMap.has(labId)) continue;
    const stat = ensureLab(labId);
    if (p.status === 'succeeded') stat.revenue = round2(stat.revenue + p.amount);
    else stat.refundedAmount = round2(stat.refundedAmount + p.amount);
  }
  const topLabs = [...labStats.values()]
    .sort((a, b) => (b.bookings - a.bookings) || (b.revenue - a.revenue))
    .slice(0, 5);

  const stats = {
    totalRevenue: allTotals.successfulAmount,
    rangeRevenue: rangeTotals.successfulAmount,
    monthRevenue: periodRevenue(succeededAll, anchor, 'month'),
    weekRevenue: periodRevenue(succeededAll, anchor, 'week'),
    dailyRevenue: periodRevenue(succeededAll, anchor, 'day'),
    anchorDate: anchor,
    periodMonth: anchor.slice(0, 7),
    successfulCount: allTotals.successfulCount,
    successfulAmount: allTotals.successfulAmount,
    pendingCount: allTotals.pendingCount,
    pendingAmount: allTotals.pendingAmount,
    failedCount: allTotals.failedCount,
    failedAmount: allTotals.failedAmount,
    refundedCount: allTotals.refundedCount,
    refundedAmount: allTotals.refundedAmount,
    totalTransactions: allTotals.totalTransactions,
    rangeSuccessfulCount: rangeTotals.successfulCount,
    rangeSuccessfulAmount: rangeTotals.successfulAmount,
    rangePendingCount: rangeTotals.pendingCount,
    rangePendingAmount: rangeTotals.pendingAmount,
    rangeFailedCount: rangeTotals.failedCount,
    rangeFailedAmount: rangeTotals.failedAmount,
    rangeRefundedCount: rangeTotals.refundedCount,
    rangeRefundedAmount: rangeTotals.refundedAmount,
    hasTestPayments: hasTestPayments(hasFilter ? rangePayments : payments)
  };

  res.json({
    success: true,
    data: {
      filters: { from, to, anchorDate: anchor, hasFilter },
      stats,
      trends: {
        daily: buildTrendBuckets(payments, { anchor, from, to, kind: 'daily' }),
        weekly: buildTrendBuckets(payments, { anchor, from, to, kind: 'weekly' }),
        monthly: buildTrendBuckets(payments, { anchor, from, to, kind: 'monthly' })
      },
      monthlyComparison: monthlyComparison(succeededAll, anchor),
      paymentStatus: paymentStatusBreakdown(hasFilter ? rangePayments : payments),
      topLabs,
      recentPayments: await buildRecentPayments(rangePayments, bookingMap, labMap, 8),
      generatedAt: new Date().toISOString()
    }
  });
}));

// ---------------------------------------------------------------------------
// Admin platform-wide revenue dashboard
// ---------------------------------------------------------------------------
router.get('/admin', allowRoles('admin'), asyncHandler(async (req, res) => {
  const { from, to, hasFilter } = validateRange(req.query);
  const today = localNow().date;
  const anchor = to || today;

  const [payments, bookingGroups, labGroups, ownerBookingGroups] = await Promise.all([
    Payment.find({}).select('booking user amount currency status provider transactionReference providerPaymentId failureReason createdAt paidAt refundedAt').lean(),
    Booking.aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
    ComputerLab.aggregate([{ $group: { _id: '$owner', labs: { $sum: 1 } } }]),
    Booking.aggregate([{
      $group: {
        _id: '$owner', bookings: { $sum: 1 },
        completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } }
      }
    }])
  ]);

  const rangePayments = hasFilter ? payments.filter((p) => inDateRange(p, from, to)) : payments;
  const allTotals = statusTotals(payments);
  const rangeTotals = statusTotals(rangePayments);
  const succeededAll = payments.filter((p) => p.status === 'succeeded');

  // Booking statistics (all-time platform snapshot)
  const bookingCounts = { pending: 0, confirmed: 0, completed: 0, cancelled: 0, rejected: 0 };
  let bookingValue = 0;
  for (const g of bookingGroups) {
    if (g._id in bookingCounts) bookingCounts[g._id] = g.count;
    bookingValue = round2(bookingValue + (g.amount || 0));
  }
  const bookingTotal = Object.values(bookingCounts).reduce((a, b) => a + b, 0);

  // Lab owner performance (revenue in the selected date range; booking/lab counts are all-time)
  const paymentBookingIds = [...new Set(rangePayments.map((p) => String(p.booking)))];
  const scopedBookings = paymentBookingIds.length
    ? await Booking.find({ _id: { $in: paymentBookingIds } }).select('owner').lean()
    : [];
  const bookingOwnerMap = new Map(scopedBookings.map((b) => [String(b._id), String(b.owner)]));
  const ownerRevenue = new Map();
  for (const p of rangePayments) {
    const ownerId = bookingOwnerMap.get(String(p.booking));
    if (!ownerId) continue;
    if (!ownerRevenue.has(ownerId)) ownerRevenue.set(ownerId, { revenue: 0, refundedAmount: 0, successfulPayments: 0 });
    const s = ownerRevenue.get(ownerId);
    if (p.status === 'succeeded') { s.revenue = round2(s.revenue + p.amount); s.successfulPayments += 1; }
    else if (p.status === 'refunded') { s.refundedAmount = round2(s.refundedAmount + p.amount); }
  }
  const labCountMap = new Map(labGroups.map((g) => [String(g._id), g.labs]));
  const ownerBookingMap = new Map(ownerBookingGroups.map((g) => [String(g._id), g]));
  const ownerIds = [...new Set([...labCountMap.keys(), ...ownerBookingMap.keys(), ...ownerRevenue.keys()])];
  const ownerUsers = ownerIds.length
    ? await User.find({ _id: { $in: ownerIds } }).select('name email').lean()
    : [];
  const ownerUserMap = new Map(ownerUsers.map((u) => [String(u._id), u]));
  const ownerPerformance = ownerIds.map((id) => {
    const u = ownerUserMap.get(id);
    const bookings = ownerBookingMap.get(id);
    const rev = ownerRevenue.get(id);
    return {
      ownerId: id,
      name: u?.name || 'Lab owner',
      email: u?.email || '',
      labs: labCountMap.get(id) || 0,
      bookings: bookings?.bookings || 0,
      completed: bookings?.completed || 0,
      revenue: rev?.revenue || 0,
      refundedAmount: rev?.refundedAmount || 0,
      successfulPayments: rev?.successfulPayments || 0
    };
  }).sort((a, b) => (b.revenue - a.revenue) || (b.bookings - a.bookings));

  // Recent payments enrichment
  const recentIds = [...new Set(
    [...rangePayments].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8).map((p) => String(p.booking))
  )];
  const recentBookings = recentIds.length
    ? await Booking.find({ _id: { $in: recentIds } }).select('lab date startTime endTime status').populate('lab', 'name city').lean()
    : [];
  const recentBookingMap = new Map(recentBookings.map((b) => [String(b._id), b]));
  const recentLabMap = new Map();
  for (const b of recentBookings) {
    if (b.lab) recentLabMap.set(String(b.lab._id || b.lab), { name: b.lab.name, city: b.lab.city });
  }

  const stats = {
    totalRevenue: allTotals.successfulAmount,
    rangeRevenue: rangeTotals.successfulAmount,
    successfulTransactions: allTotals.successfulCount,
    successfulAmount: allTotals.successfulAmount,
    pendingTransactions: allTotals.pendingCount,
    pendingAmount: allTotals.pendingAmount,
    refundedTransactions: allTotals.refundedCount,
    refundedAmount: allTotals.refundedAmount,
    failedTransactions: allTotals.failedCount,
    failedAmount: allTotals.failedAmount,
    totalTransactions: allTotals.totalTransactions,
    rangeSuccessfulTransactions: rangeTotals.successfulCount,
    rangeSuccessfulAmount: rangeTotals.successfulAmount,
    rangePendingTransactions: rangeTotals.pendingCount,
    rangePendingAmount: rangeTotals.pendingAmount,
    rangeRefundedTransactions: rangeTotals.refundedCount,
    rangeRefundedAmount: rangeTotals.refundedAmount,
    rangeFailedTransactions: rangeTotals.failedCount,
    rangeFailedAmount: rangeTotals.failedAmount,
    totalBookings: bookingTotal,
    totalBookingValue: bookingValue,
    hasTestPayments: hasTestPayments(hasFilter ? rangePayments : payments)
  };

  res.json({
    success: true,
    data: {
      filters: { from, to, anchorDate: anchor, hasFilter },
      stats,
      bookingStats: { total: bookingTotal, ...bookingCounts, totalValue: bookingValue },
      trends: {
        daily: buildTrendBuckets(payments, { anchor, from, to, kind: 'daily' }),
        weekly: buildTrendBuckets(payments, { anchor, from, to, kind: 'weekly' }),
        monthly: buildTrendBuckets(payments, { anchor, from, to, kind: 'monthly' })
      },
      monthlyComparison: monthlyComparison(succeededAll, anchor),
      paymentStatus: paymentStatusBreakdown(hasFilter ? rangePayments : payments),
      ownerPerformance,
      recentPayments: await buildRecentPayments(rangePayments, recentBookingMap, recentLabMap, 8),
      generatedAt: new Date().toISOString()
    }
  });
}));

export default router;
