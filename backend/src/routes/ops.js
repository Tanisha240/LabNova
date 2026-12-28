import { Router } from 'express';
import { Booking } from '../models/Booking.js';
import { ComputerLab } from '../models/ComputerLab.js';
import { Activity } from '../models/Activity.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { localNow } from '../utils/time.js';
import {
  ACTIVITY_TYPES, ACTIVITY_LABELS,
  allocationOptions, assignComputers, verifyBookingByToken,
  startSession, completeSession, getLabComputerOverview,
  activityScopeFilter, sessionBucket, checkInWindow
} from '../services/operationsService.js';

const router = Router();
router.use(protect);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SESSION_SCOPES = ['upcoming', 'active', 'completed', 'all'];
const sessionPopulate = (q) => q
  .populate('lab', 'name city')
  .populate('user', 'name email')
  .populate('computers', 'computerNumber processor ramGB storageGB operatingSystem status');
const mapWindow = (w) => ({ opensAtLocal: w.opensAtLocal, closesAtLocal: w.closesAtLocal, minutesBefore: w.minutesBefore, open: w.open });

// ---------- QR check-in verification (owner/admin) ----------
router.post('/checkin/verify', allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const token = String(req.body.code || req.body.qrToken || req.body.token || '').trim();
  const data = await verifyBookingByToken({ token, user: req.user, checkIn: Boolean(req.body.checkIn) });
  res.json({ success: true, data });
}));

// ---------- Computer allocation (owner/admin) ----------
router.get('/bookings/:id/computers', allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const booking = await Booking.findById(req.params.id).populate('lab', 'name city').populate('user', 'name');
  if (!booking) throw new AppError('Booking not found', 404);
  if (req.user.role !== 'admin' && String(booking.owner) !== String(req.user._id)) throw new AppError('Not your booking', 403);
  const options = await allocationOptions(booking);
  res.json({
    success: true,
    data: {
      booking: {
        id: booking._id, date: booking.date, startTime: booking.startTime, endTime: booking.endTime,
        quantity: booking.quantity, status: booking.status, paymentStatus: booking.paymentStatus,
        lab: booking.lab ? { _id: booking.lab._id, name: booking.lab.name, city: booking.lab.city } : null,
        customer: booking.user?.name || ''
      },
      selected: options.filter((o) => o.assignedToThis).map((o) => String(o._id)),
      options
    }
  });
}));

router.patch('/bookings/:id/computers', allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const booking = await Booking.findById(req.params.id).populate('lab', 'name owner');
  if (!booking) throw new AppError('Booking not found', 404);
  const ids = req.body.computerIds ?? req.body.computers;
  await assignComputers(booking, ids, req.user);
  const fresh = await sessionPopulate(Booking.findById(booking._id));
  res.json({ success: true, data: fresh });
}));

// ---------- Lab session management (owner/admin) ----------
router.get('/sessions', allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const { scope = 'all', lab, from, to } = req.query;
  if (!SESSION_SCOPES.includes(scope)) throw new AppError('Invalid session scope');
  if (from && !DATE_RE.test(from)) throw new AppError('from must use YYYY-MM-DD');
  if (to && !DATE_RE.test(to)) throw new AppError('to must use YYYY-MM-DD');

  let labFilter;
  if (req.user.role === 'owner') {
    const ownLabIds = await ComputerLab.find({ owner: req.user._id }).distinct('_id');
    if (lab) {
      if (!ownLabIds.map(String).includes(String(lab))) throw new AppError('Not your lab', 403);
      labFilter = lab;
    } else {
      labFilter = { $in: ownLabIds };
    }
  } else if (lab) {
    labFilter = lab;
  }

  const base = {};
  if (labFilter) base.lab = labFilter;
  if (from || to) base.date = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  const now = localNow();

  const scopes = {
    upcoming: {
      ...base, status: 'confirmed', sessionStatus: 'scheduled',
      $or: [{ date: { $gt: now.date } }, { date: now.date, endTime: { $gte: now.time } }]
    },
    active: { ...base, status: 'confirmed', sessionStatus: 'active' },
    completed: { ...base, $or: [{ sessionStatus: 'completed' }, { status: 'completed' }] },
    all: { ...base, status: { $in: ['pending', 'confirmed', 'completed'] } }
  };

  const [upcoming, active, completed] = await Promise.all([
    Booking.countDocuments(scopes.upcoming),
    Booking.countDocuments(scopes.active),
    Booking.countDocuments(scopes.completed)
  ]);

  const sort = scope === 'upcoming' || scope === 'all' ? { date: 1, startTime: 1 } : { date: -1, startTime: -1 };
  const rows = await sessionPopulate(Booking.find(scopes[scope]).sort(sort).limit(200));
  const data = rows.map((b) => ({ ...b.toObject(), bucket: sessionBucket(b), checkInWindow: mapWindow(checkInWindow(b)) }));
  res.json({ success: true, data, counts: { upcoming, active, completed } });
}));

router.post('/sessions/:id/start', allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await startSession(req.params.id, req.user) });
}));

router.post('/sessions/:id/complete', allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await completeSession(req.params.id, req.user) });
}));

// ---------- Computer overview for maintenance (owner/admin) ----------
router.get('/labs/:labId/computers/overview', allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const lab = await ComputerLab.findById(req.params.labId).select('name owner');
  if (!lab) throw new AppError('Computer lab not found', 404);
  if (req.user.role !== 'admin' && String(lab.owner) !== String(req.user._id)) throw new AppError('Not your lab', 403);
  res.json({ success: true, data: await getLabComputerOverview(lab._id) });
}));

// ---------- Activity history (role-scoped) ----------
router.get('/activity', asyncHandler(async (req, res) => {
  const { type } = req.query;
  if (type && !ACTIVITY_TYPES.includes(type)) throw new AppError('Invalid activity type');
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
  const filter = { ...activityScopeFilter(req.user) };
  if (type) filter.type = type;
  const rows = await Activity.find(filter)
    .populate('lab', 'name')
    .populate('actor', 'name role')
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  const data = rows.map((a) => ({
    _id: a._id, type: a.type, typeLabel: ACTIVITY_LABELS[a.type] || a.type,
    message: a.message, createdAt: a.createdAt,
    lab: a.lab ? { _id: a.lab._id, name: a.lab.name } : null,
    actor: a.actor ? { _id: a.actor._id, name: a.actor.name, role: a.actor.role } : null,
    actorRole: a.actorRole || null
  }));
  res.json({ success: true, data });
}));

// ---------- User operations dashboard ----------
router.get('/dashboard/user', allowRoles('user'), asyncHandler(async (req, res) => {
  const now = localNow();
  const uid = req.user._id;
  const future = [{ date: { $gt: now.date } }, { date: now.date, endTime: { $gte: now.time } }];

  const [total, upcomingCount, checkedInCount, completedCount, cancelledCount, upcoming, history, recentActivity] = await Promise.all([
    Booking.countDocuments({ user: uid }),
    Booking.countDocuments({ user: uid, status: { $in: ['pending', 'confirmed'] }, $or: future }),
    Booking.countDocuments({ user: uid, checkedInAt: { $ne: null } }),
    Booking.countDocuments({ user: uid, status: 'completed' }),
    Booking.countDocuments({ user: uid, status: { $in: ['cancelled', 'rejected'] } }),
    Booking.find({ user: uid, status: { $in: ['pending', 'confirmed'] }, $or: future })
      .populate('lab', 'name city address')
      .populate('computers', 'computerNumber processor ramGB storageGB operatingSystem status')
      .sort({ date: 1, startTime: 1 }).limit(10),
    Booking.find({ user: uid, status: { $in: ['completed', 'cancelled', 'rejected'] } })
      .populate('lab', 'name city')
      .populate('computers', 'computerNumber')
      .sort({ updatedAt: -1 }).limit(8),
    Activity.find({ user: uid }).populate('lab', 'name').populate('actor', 'name role').sort({ createdAt: -1 }).limit(6).lean()
  ]);

  const upcomingRows = upcoming.map((b) => ({
    ...b.toObject(),
    bucket: sessionBucket(b),
    qrEligible: b.status === 'confirmed' && b.paymentStatus === 'paid' && Boolean(b.qrToken),
    checkInWindow: mapWindow(checkInWindow(b))
  }));
  const historyRows = history.map((b) => ({ ...b.toObject(), bucket: sessionBucket(b) }));
  const activityRows = recentActivity.map((a) => ({
    _id: a._id, type: a.type, typeLabel: ACTIVITY_LABELS[a.type] || a.type, message: a.message, createdAt: a.createdAt,
    lab: a.lab ? { _id: a.lab._id, name: a.lab.name } : null,
    actor: a.actor ? { _id: a.actor._id, name: a.actor.name, role: a.actor.role } : null
  }));

  res.json({
    success: true,
    data: {
      counts: { total, upcoming: upcomingCount, checkedIn: checkedInCount, completed: completedCount, cancelled: cancelledCount },
      upcoming: upcomingRows,
      history: historyRows,
      recentActivity: activityRows,
      generatedAt: new Date().toISOString()
    }
  });
}));

export default router;
