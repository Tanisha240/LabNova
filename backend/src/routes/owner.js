import { Router } from 'express';
import mongoose from 'mongoose';
import { Booking } from '../models/Booking.js';
import { Computer } from '../models/Computer.js';
import { ComputerLab } from '../models/ComputerLab.js';
import { Review } from '../models/Review.js';
import { Notification } from '../models/Notification.js';
import { Activity } from '../models/Activity.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { localNow, addDaysStr, daysBetween, minutesOf } from '../utils/time.js';
import { ACTIVITY_LABELS, sessionBucket, checkInWindow } from '../services/operationsService.js';

const router = Router();
router.use(protect, allowRoles('owner'));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = ['pending', 'confirmed', 'rejected', 'cancelled', 'completed'];
const BOOKABLE = ['available', 'reserved', 'occupied'];
const ACTIVE_STATUSES = ['pending', 'confirmed', 'completed'];
const round1 = (n) => Math.round(n * 10) / 10;

// Owner operations dashboard: booked with real database counts, filters and recent activity.
router.get('/dashboard', asyncHandler(async (req, res) => {
  const { from, to, status, lab } = req.query;
  const now = localNow();
  const labs = await ComputerLab.find({ owner: req.user._id }).select('name city operatingHours verificationStatus active').lean();
  const allLabIds = labs.map((l) => l._id);
  let labIds = allLabIds;
  if (lab) {
    if (!mongoose.isValidObjectId(lab) || !allLabIds.map(String).includes(String(lab))) throw new AppError('Lab not found', 404);
    labIds = [new mongoose.Types.ObjectId(lab)];
  }
  if (from && !DATE_RE.test(from)) throw new AppError('from must use YYYY-MM-DD');
  if (to && !DATE_RE.test(to)) throw new AppError('to must use YYYY-MM-DD');
  if (status && !STATUSES.includes(status)) throw new AppError('Invalid booking status');

  const base = { lab: { $in: labIds } };
  if (from || to) base.date = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  const listFilter = { ...base };
  if (status) listFilter.status = status;

  const sessionFields = 'lab user date startTime endTime quantity status paymentStatus sessionStatus sessionStartedAt sessionCompletedAt checkedInAt checkedInBy computers';
  const [totalBookings, completedBookings, cancelledBookings, rejectedBookings, pendingBookings, upcomingBookings, listBookings, computers, ratings, recentReviews, recentNotifications, bookedNowBookings, utilBookings, todayBookings, activeSessions, upcomingSessions, checkedInToday, recentOpsActivity] = await Promise.all([
    Booking.countDocuments(base),
    Booking.countDocuments({ ...base, status: 'completed' }),
    Booking.countDocuments({ ...base, status: 'cancelled' }),
    Booking.countDocuments({ ...base, status: 'rejected' }),
    Booking.countDocuments({ ...base, status: 'pending' }),
    Booking.countDocuments({ ...base, status: { $in: ['pending', 'confirmed'] }, $or: [{ date: { $gt: now.date } }, { date: now.date, startTime: { $gt: now.time } }] }),
    Booking.find(listFilter).populate('lab', 'name city').populate('user', 'name email').populate('computers', 'computerNumber').sort({ date: -1, startTime: -1 }).limit(20),
    Computer.find({ lab: { $in: allLabIds } }).select('lab status computerNumber').lean(),
    Review.aggregate([{ $match: { lab: { $in: allLabIds }, status: { $ne: 'hidden' } } }, { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }]),
    Review.find({ lab: { $in: allLabIds }, status: { $ne: 'hidden' } }).populate('user', 'name').populate('lab', 'name').sort({ createdAt: -1 }).limit(5).lean(),
    Notification.find({ recipient: req.user._id }).sort({ createdAt: -1 }).limit(5).lean(),
    Booking.find({ lab: { $in: allLabIds }, date: now.date, status: { $in: ['pending', 'confirmed'] }, startTime: { $lte: now.time }, endTime: { $gt: now.time } }).select('computers').lean(),
    Booking.find({ lab: { $in: allLabIds }, status: { $in: ACTIVE_STATUSES }, date: { $gte: from || addDaysStr(to || now.date, -29), $lte: to || now.date } }).select('lab date startTime endTime quantity').lean(),
    Booking.find({ lab: { $in: allLabIds }, date: now.date, status: { $in: ['pending', 'confirmed', 'completed'] } })
      .select(sessionFields).populate('lab', 'name city').populate('user', 'name')
      .populate('computers', 'computerNumber processor ramGB storageGB operatingSystem status').sort({ startTime: 1 }),
    Booking.find({ lab: { $in: allLabIds }, status: 'confirmed', sessionStatus: 'active' })
      .select(sessionFields).populate('lab', 'name city').populate('user', 'name')
      .populate('computers', 'computerNumber processor ramGB storageGB operatingSystem status').sort({ startTime: 1 }),
    Booking.find({
      lab: { $in: allLabIds }, status: 'confirmed', sessionStatus: 'scheduled',
      $or: [{ date: { $gt: now.date } }, { date: now.date, startTime: { $gte: now.time } }]
    }).select(sessionFields).populate('lab', 'name city').populate('user', 'name')
      .populate('computers', 'computerNumber processor ramGB storageGB operatingSystem status')
      .sort({ date: 1, startTime: 1 }).limit(8),
    Booking.countDocuments({ lab: { $in: allLabIds }, date: now.date, checkedInAt: { $ne: null }, status: { $in: ['confirmed', 'completed'] } }),
    Activity.find({ owner: req.user._id }).populate('lab', 'name').populate('actor', 'name role').sort({ createdAt: -1 }).limit(8).lean()
  ]);

  const usable = computers.filter((c) => BOOKABLE.includes(c.status));
  const bookedNowIds = new Set(bookedNowBookings.flatMap((b) => b.computers.map(String)));
  const bookedComputers = computers.filter((c) => bookedNowIds.has(String(c._id))).length;
  const countStatus = (s) => computers.filter((c) => c.status === s).length;

  // Utilization for the selected date range (defaults to the last 30 days).
  const rangeTo = to || now.date;
  const rangeFrom = from || addDaysStr(rangeTo, -29);
  const rangeDays = Math.max(1, daysBetween(rangeFrom, rangeTo));
  let bookedComputerHours = 0;
  for (const b of utilBookings) {
    const hours = Math.max(0, (minutesOf(b.endTime) - minutesOf(b.startTime)) / 60);
    bookedComputerHours += hours * (b.quantity || 1);
  }
  const usableByLab = new Map();
  usable.forEach((c) => usableByLab.set(String(c.lab), (usableByLab.get(String(c.lab)) || 0) + 1));
  let availableComputerHours = 0;
  for (const l of labs) {
    const count = usableByLab.get(String(l._id)) || 0;
    const open = l.operatingHours?.open ? minutesOf(l.operatingHours.open) : 9 * 60;
    const close = l.operatingHours?.close ? minutesOf(l.operatingHours.close) : 18 * 60;
    const perDay = Math.max(0, (close - open) / 60);
    availableComputerHours += count * perDay * rangeDays;
  }
  const utilizationPercent = availableComputerHours > 0 ? round1(Math.min(100, Math.max(0, (bookedComputerHours / availableComputerHours) * 100))) : 0;

  const labSummaries = labs.map((l) => {
    const pcs = computers.filter((c) => String(c.lab) === String(l._id));
    return {
      id: l._id, name: l.name, city: l.city, verificationStatus: l.verificationStatus, active: l.active,
      capacity: pcs.length, available: pcs.filter((c) => c.status === 'available').length,
      maintenance: pcs.filter((c) => c.status === 'maintenance').length,
      offline: pcs.filter((c) => c.status === 'offline').length,
      unavailable: pcs.filter((c) => c.status === 'unavailable').length,
      bookedNow: pcs.filter((c) => bookedNowIds.has(String(c._id))).length
    };
  });

  const mapSession = (b) => ({
    ...b.toObject(), bucket: sessionBucket(b),
    checkInWindow: (() => { const w = checkInWindow(b); return { opensAtLocal: w.opensAtLocal, closesAtLocal: w.closesAtLocal, minutesBefore: w.minutesBefore, open: w.open }; })()
  });
  const todayRows = todayBookings.map(mapSession);
  const activeRows = activeSessions.map(mapSession);
  const upcomingRows = upcomingSessions.map(mapSession);
  const activityRows = recentOpsActivity.map((a) => ({
    _id: a._id, type: a.type, typeLabel: ACTIVITY_LABELS[a.type] || a.type, message: a.message, createdAt: a.createdAt,
    lab: a.lab ? { _id: a.lab._id, name: a.lab.name } : null,
    actor: a.actor ? { _id: a.actor._id, name: a.actor.name, role: a.actor.role } : null
  }));

  const stats = {
    totalBookings, upcomingBookings, completedBookings, cancelledBookings, rejectedBookings, pendingBookings,
    totalComputers: computers.length, availableComputers: countStatus('available'),
    bookedComputers, availableNow: Math.max(0, usable.length - bookedComputers),
    maintenanceComputers: countStatus('maintenance'), offlineComputers: countStatus('offline'), unavailableComputers: countStatus('unavailable'),
    capacity: computers.length, utilizationPercent, bookedComputerHours: round1(bookedComputerHours),
    availableComputerHours: round1(availableComputerHours), utilizationWindowDays: rangeDays,
    averageRating: ratings[0] ? round1(ratings[0].avg) : 0, ratingCount: ratings[0]?.count || 0
  };

  res.json({
    success: true,
    data: {
      ...stats, stats,
      filters: { from: from || '', to: to || '', status: status || '', lab: lab || '', utilizationFrom: rangeFrom, utilizationTo: rangeTo },
      labs: labSummaries,
      bookings: listBookings,
      recentReviews,
      recentNotifications,
      operational: {
        todayBookings: todayRows,
        activeSessions: activeRows,
        upcomingSessions: upcomingRows,
        checkedInToday,
        checkedInUsers: todayRows.filter((b) => b.checkedInAt).map((b) => ({
          booking: b._id, name: b.user?.name || '', lab: b.lab?.name || '', date: b.date,
          startTime: b.startTime, endTime: b.endTime,
          computers: (b.computers || []).map((c) => c.computerNumber).filter(Boolean),
          checkedInAt: b.checkedInAt, sessionStatus: b.sessionStatus || 'scheduled'
        })),
        recentActivity: activityRows
      },
      generatedAt: new Date().toISOString()
    }
  });
}));

export default router;
