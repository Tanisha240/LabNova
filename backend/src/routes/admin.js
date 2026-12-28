import { Router } from 'express';
import { User } from '../models/User.js';
import { ComputerLab } from '../models/ComputerLab.js';
import { Computer } from '../models/Computer.js';
import { Booking } from '../models/Booking.js';
import { Maintenance } from '../models/Maintenance.js';
import { Payment } from '../models/Payment.js';
import { InsuranceEnquiry } from '../models/InsuranceEnquiry.js';
import { Review } from '../models/Review.js';
import { Notification } from '../models/Notification.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { notify } from '../services/notificationService.js';
import { localNow } from '../utils/time.js';
import { aiConfigView, saveAiConfig, clearAiConfigKey, resolveAiConfig } from '../services/aiConfig.js';
import { testProvider } from '../services/chatbotEngine.js';

const router = Router();
router.use(protect, allowRoles('admin'));
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BOOKING_STATUSES = ['pending', 'confirmed', 'rejected', 'cancelled', 'completed'];
const REVIEW_STATUSES = ['published', 'hidden'];

const paging = (query, defaultLimit = 50) => {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
};
const sendPaged = (res, data, total, page, limit) => res.json({
  success: true, data,
  pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }
});

router.get('/stats', asyncHandler(async (req, res) => {
  const now = localNow();
  const ongoing = { date: now.date, status: { $in: ['pending', 'confirmed'] }, startTime: { $lte: now.time }, endTime: { $gt: now.time } };
  const [users, owners, labs, pendingLabs, computers, bookings, pendingBookings, maintenance, paymentGroups,
    totalUsers, inactiveUsers, totalLabs, rejectedLabs, inactiveLabs, totalReviews, hiddenReviews,
    completedBookings, cancelledBookings, confirmedBookings,
    availableComputers, maintenanceComputers, unavailableComputers, activeNowBookings, checkInsToday,
    checkInsTotal, activeSessions, computerStatusGroups, ongoingBookings] = await Promise.all([
    User.countDocuments({ role: 'user' }), User.countDocuments({ role: 'owner' }),
    ComputerLab.countDocuments({ verificationStatus: 'approved' }), ComputerLab.countDocuments({ verificationStatus: 'pending' }),
    Computer.countDocuments(), Booking.countDocuments(), Booking.countDocuments({ status: 'pending' }),
    Maintenance.countDocuments({ status: { $ne: 'completed' } }),
    Payment.aggregate([{ $group: { _id: '$status', total: { $sum: '$amount' }, count: { $sum: 1 } } }]),
    User.countDocuments(), User.countDocuments({ active: false }), ComputerLab.countDocuments(),
    ComputerLab.countDocuments({ verificationStatus: 'rejected' }), ComputerLab.countDocuments({ active: false }),
    Review.countDocuments(), Review.countDocuments({ status: 'hidden' }),
    Booking.countDocuments({ status: 'completed' }), Booking.countDocuments({ status: 'cancelled' }),
    Booking.countDocuments({ status: 'confirmed' }),
    Computer.countDocuments({ status: 'available' }), Computer.countDocuments({ status: 'maintenance' }),
    Computer.countDocuments({ status: { $in: ['unavailable', 'offline'] } }),
    Booking.countDocuments(ongoing),
    Booking.countDocuments({ date: now.date, checkedInAt: { $ne: null } }),
    Booking.countDocuments({ checkedInAt: { $ne: null } }),
    Booking.countDocuments({ status: 'confirmed', sessionStatus: 'active' }),
    Computer.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Booking.find(ongoing).select('computers').lean()
  ]);
  const groups = Object.fromEntries(paymentGroups.map((g) => [g._id, g]));
  const revenue = groups.succeeded?.total || 0;
  const computersByStatus = Object.fromEntries(computerStatusGroups.map((g) => [g._id, g.count]));
  const bookedComputersNow = new Set(ongoingBookings.flatMap((b) => (b.computers || []).map(String))).size;
  res.json({
    success: true,
    data: {
      users, owners, labs, pendingLabs, computers, bookings, pendingBookings, maintenance,
      testRevenue: revenue, revenue, refundedAmount: groups.refunded?.total || 0,
      pendingAmount: groups.created?.total || 0,
      successfulPayments: groups.succeeded?.count || 0,
      pendingPayments: groups.created?.count || 0,
      refundedPayments: groups.refunded?.count || 0,
      failedPayments: groups.failed?.count || 0,
      totalUsers, inactiveUsers, totalLabs, rejectedLabs, inactiveLabs, totalReviews, hiddenReviews,
      completedBookings, cancelledBookings, confirmedBookings,
      registeredLabs: totalLabs, registeredComputers: computers,
      availableComputers, maintenanceComputers, unavailableComputers, bookedComputersNow,
      activeNowBookings, checkInsToday, checkInsTotal, activeSessions, computersByStatus
    }
  });
}));

// User management: search, role/status filters, pagination.
router.get('/users', asyncHandler(async (req, res) => {
  const { q, role, active } = req.query;
  const filter = {};
  if (q) { const rx = new RegExp(esc(q), 'i'); filter.$or = [{ name: rx }, { email: rx }, { institutionName: rx }]; }
  if (role) { if (!['user', 'owner', 'admin'].includes(role)) throw new AppError('Invalid role filter'); filter.role = role; }
  if (active === 'true' || active === 'false') filter.active = active === 'true';
  const { page, limit, skip } = paging(req.query);
  const [data, total] = await Promise.all([
    User.find(filter).select('-passwordHash').sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter)
  ]);
  sendPaged(res, data, total, page, limit);
}));

// Lab owner management: owners with their lab counts and status.
router.get('/owners', asyncHandler(async (req, res) => {
  const { q, active } = req.query;
  const filter = { role: 'owner' };
  if (q) { const rx = new RegExp(esc(q), 'i'); filter.$or = [{ name: rx }, { email: rx }, { institutionName: rx }]; }
  if (active === 'true' || active === 'false') filter.active = active === 'true';
  const { page, limit, skip } = paging(req.query);
  const [owners, total] = await Promise.all([
    User.find(filter).select('-passwordHash').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    User.countDocuments(filter)
  ]);
  const labs = await ComputerLab.find({ owner: { $in: owners.map((o) => o._id) } }).select('owner name verificationStatus active').lean();
  const data = owners.map((o) => {
    const mine = labs.filter((l) => String(l.owner) === String(o._id));
    return {
      ...o,
      labsCount: mine.length,
      approvedLabs: mine.filter((l) => l.verificationStatus === 'approved').length,
      pendingLabs: mine.filter((l) => l.verificationStatus === 'pending').length,
      labs: mine.map((l) => ({ id: l._id, name: l.name, verificationStatus: l.verificationStatus, active: l.active }))
    };
  });
  sendPaged(res, data, total, page, limit);
}));

router.patch('/users/:id/active', asyncHandler(async (req, res) => {
  if (String(req.params.id) === String(req.user._id)) throw new AppError('You cannot deactivate your own account', 409);
  const user = await User.findByIdAndUpdate(req.params.id, { active: Boolean(req.body.active) }, { new: true }).select('-passwordHash');
  if (!user) throw new AppError('User not found', 404);
  res.json({ success: true, data: user });
}));

// Lab approval / status management with search, filters and pagination.
router.get('/labs', asyncHandler(async (req, res) => {
  const { status, active, q } = req.query;
  const filter = {};
  if (status) { if (!['pending', 'approved', 'rejected'].includes(status)) throw new AppError('Invalid lab status'); filter.verificationStatus = status; }
  if (active === 'true' || active === 'false') filter.active = active === 'true';
  if (q) { const rx = new RegExp(esc(q), 'i'); filter.$or = [{ name: rx }, { institutionName: rx }, { city: rx }]; }
  const { page, limit, skip } = paging(req.query, 100);
  const [data, total] = await Promise.all([
    ComputerLab.find(filter).populate('owner', 'name email').sort({ createdAt: -1 }).skip(skip).limit(limit),
    ComputerLab.countDocuments(filter)
  ]);
  sendPaged(res, data, total, page, limit);
}));

router.patch('/labs/:id/active', asyncHandler(async (req, res) => {
  const lab = await ComputerLab.findByIdAndUpdate(req.params.id, { active: Boolean(req.body.active) }, { new: true });
  if (!lab) throw new AppError('Lab not found', 404);
  await notify(lab.owner, {
    title: lab.active ? 'Lab enabled' : 'Lab disabled',
    message: lab.active ? `"${lab.name}" was enabled by a platform admin.` : `"${lab.name}" was disabled by a platform admin and is hidden from users.`,
    link: '/owner/labs', type: 'lab'
  });
  res.json({ success: true, data: lab });
}));

// Booking overview with status, date and lab search filters + pagination.
router.get('/bookings', asyncHandler(async (req, res) => {
  const { status, from, to, q } = req.query;
  const filter = {};
  if (status) { if (!BOOKING_STATUSES.includes(status)) throw new AppError('Invalid booking status'); filter.status = status; }
  if (from || to) {
    if (from && !DATE_RE.test(from)) throw new AppError('from must use YYYY-MM-DD');
    if (to && !DATE_RE.test(to)) throw new AppError('to must use YYYY-MM-DD');
    filter.date = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  }
  if (q) {
    const labIds = await ComputerLab.find({ name: new RegExp(esc(q), 'i') }).distinct('_id');
    filter.lab = { $in: labIds };
  }
  const { page, limit, skip } = paging(req.query, 100);
  const [data, total] = await Promise.all([
    Booking.find(filter).populate('lab', 'name city').populate('user', 'name email').populate('owner', 'name').sort({ createdAt: -1 }).skip(skip).limit(limit),
    Booking.countDocuments(filter)
  ]);
  sendPaged(res, data, total, page, limit);
}));

router.get('/payments', asyncHandler(async (req, res) => {
  const { status } = req.query;
  const filter = {};
  if (status) { if (!['created', 'succeeded', 'failed', 'refunded'].includes(status)) throw new AppError('Invalid payment status'); filter.status = status; }
  const { page, limit, skip } = paging(req.query, 100);
  const [data, total] = await Promise.all([
    Payment.find(filter).populate('user', 'name email').sort({ createdAt: -1 }).skip(skip).limit(limit),
    Payment.countDocuments(filter)
  ]);
  sendPaged(res, data, total, page, limit);
}));

// Review moderation: list all reviews (including hidden) and publish/hide.
router.get('/reviews', asyncHandler(async (req, res) => {
  const { status, q } = req.query;
  const filter = {};
  if (status) { if (!REVIEW_STATUSES.includes(status)) throw new AppError('Invalid review status'); filter.status = status; }
  if (q) filter.comment = new RegExp(esc(q), 'i');
  const { page, limit, skip } = paging(req.query);
  const [data, total] = await Promise.all([
    Review.find(filter).populate('user', 'name email').populate('lab', 'name').populate('booking', 'date startTime endTime').sort({ createdAt: -1 }).skip(skip).limit(limit),
    Review.countDocuments(filter)
  ]);
  sendPaged(res, data, total, page, limit);
}));

router.patch('/reviews/:id/status', asyncHandler(async (req, res) => {
  if (!REVIEW_STATUSES.includes(req.body.status)) throw new AppError('Status must be published or hidden');
  const review = await Review.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true }).populate('lab', 'name owner');
  if (!review) throw new AppError('Review not found', 404);
  if (review.lab?.owner) {
    await notify(review.lab.owner, {
      title: review.status === 'hidden' ? 'Review hidden by admin' : 'Review republished by admin',
      message: `A review for ${review.lab.name} is now ${review.status}.`,
      link: '/owner/reviews', type: 'review'
    });
  }
  res.json({ success: true, data: review });
}));

// Platform activity overview (recent users, labs, bookings, reviews + admin notifications).
router.get('/activity', asyncHandler(async (req, res) => {
  const [users, labs, bookings, reviews, notifications] = await Promise.all([
    User.find().select('name email role createdAt').sort({ createdAt: -1 }).limit(8).lean(),
    ComputerLab.find().select('name city verificationStatus createdAt owner').populate('owner', 'name').sort({ createdAt: -1 }).limit(8).lean(),
    Booking.find().select('date startTime endTime status amount createdAt lab user').populate('lab', 'name').populate('user', 'name').sort({ createdAt: -1 }).limit(8).lean(),
    Review.find().select('rating comment status createdAt lab user').populate('lab', 'name').populate('user', 'name').sort({ createdAt: -1 }).limit(8).lean(),
    Notification.find({ recipient: req.user._id }).sort({ createdAt: -1 }).limit(10).lean()
  ]);
  const timeline = [
    ...users.map((u) => ({ type: 'user', title: `New ${u.role} registration`, detail: `${u.name} (${u.email})`, createdAt: u.createdAt, link: '/admin/users' })),
    ...labs.map((l) => ({ type: 'lab', title: `${l.name} — ${l.verificationStatus}`, detail: `${l.city || ''}${l.owner?.name ? ` · Owner: ${l.owner.name}` : ''}`, createdAt: l.createdAt, link: '/admin/labs' })),
    ...bookings.map((b) => ({ type: 'booking', title: `Booking ${b.status}`, detail: `${b.lab?.name || 'Lab'} · ${b.user?.name || 'User'} · ${b.date} ${b.startTime}–${b.endTime}`, createdAt: b.createdAt, link: '/admin/bookings' })),
    ...reviews.map((r) => ({ type: 'review', title: `Review ${r.status === 'hidden' ? 'hidden' : 'published'} · ${r.rating}/5`, detail: `${r.user?.name || 'User'} on ${r.lab?.name || 'Lab'}`, createdAt: r.createdAt, link: '/admin/reviews' }))
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 20);
  res.json({ success: true, data: { timeline, notifications } });
}));

// AI Control: admin-managed LLM API key that powers the user-facing chatbot.
router.get('/ai-config', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await aiConfigView() });
}));

router.put('/ai-config', asyncHandler(async (req, res) => {
  const { apiKey, apiUrl, model, provider } = req.body || {};
  if (apiKey != null && (typeof apiKey !== 'string' || apiKey.trim().length > 400)) throw new AppError('API key must be at most 400 characters');
  if (apiUrl != null && typeof apiUrl !== 'string') throw new AppError('API URL must be a string');
  if (typeof apiUrl === 'string' && apiUrl.trim()) {
    let parsed;
    try { parsed = new URL(apiUrl.trim()); } catch { throw new AppError('API URL must be a valid URL'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new AppError('API URL must start with http:// or https://');
  }
  if (model != null && (typeof model !== 'string' || model.trim().length > 120)) throw new AppError('Model name must be at most 120 characters');
  if (typeof model === 'string' && model.trim() && !/^[\w.:/@+-]+$/.test(model.trim())) throw new AppError('Model name contains invalid characters');
  if (provider != null && !['openai', 'groq', 'openrouter', 'gemini', 'custom'].includes(provider)) throw new AppError('Invalid provider');
  await saveAiConfig({ apiKey, apiUrl: typeof apiUrl === 'string' ? apiUrl : undefined, model: typeof model === 'string' ? model : undefined, provider: typeof provider === 'string' ? provider : undefined, userId: req.user._id });
  res.json({ success: true, message: 'AI settings saved. The chatbot will use this key right away.', data: await aiConfigView() });
}));

router.delete('/ai-config', asyncHandler(async (req, res) => {
  await clearAiConfigKey();
  res.json({ success: true, message: 'Stored API key removed.', data: await aiConfigView() });
}));

router.post('/ai-config/test', asyncHandler(async (req, res) => {
  const result = await testProvider(await resolveAiConfig({ fresh: true }));
  res.json({ success: true, data: result });
}));

router.get('/insurance', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await InsuranceEnquiry.find().populate('user', 'name email').sort({ createdAt: -1 }) });
}));
router.patch('/insurance/:id', asyncHandler(async (req, res) => {
  if (!['new', 'in_review', 'closed'].includes(req.body.status)) throw new AppError('Invalid status');
  const item = await InsuranceEnquiry.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true });
  if (!item) throw new AppError('Enquiry not found', 404);
  res.json({ success: true, data: item });
}));

export default router;
