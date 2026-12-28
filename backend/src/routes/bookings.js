import { Router } from 'express';
import QRCode from 'qrcode';
import { Booking } from '../models/Booking.js';
import { Payment } from '../models/Payment.js';
import { Invoice } from '../models/Invoice.js';
import { Review } from '../models/Review.js';
import { ComputerLab } from '../models/ComputerLab.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { createBooking, getAvailability, newQrToken, validateSlot } from '../services/bookingService.js';
import { refundPayment } from '../services/paymentService.js';
import { notify, notifyAdmins } from '../services/notificationService.js';
import { localNow } from '../utils/time.js';
import { AppError } from '../utils/AppError.js';
import { calculateBookingAmount, billableHours, round2, DATE_RE } from '../services/finance.js';
import { logActivity, verifyBookingByToken, checkInWindow } from '../services/operationsService.js';

const router = Router();
const CANCEL_CUTOFF_HOURS = 2; // booking rule: users cannot cancel within 2h of start
const ACTIVE_OK = ['pending', 'confirmed'];
const STATUSES = ['pending', 'confirmed', 'rejected', 'cancelled', 'completed'];
const startsAt = (b) => new Date(`${b.date}T${b.startTime}:00`);
const isParty = (b, u) => u.role === 'admin' || String(b.user._id || b.user) === String(u._id) || String(b.owner._id || b.owner) === String(u._id);
const scopeFilter = (req) => req.user.role === 'admin' ? {} : req.user.role === 'owner' ? { owner: req.user._id } : { user: req.user._id };

// Public availability for a slot (informational; createBooking re-validates)
router.get('/availability', asyncHandler(async (req, res) => {
  const { labId, date, startTime, endTime } = req.query;
  res.json({ success: true, data: await getAvailability(labId, { date, startTime, endTime }) });
}));

// Public price quote using the same calculation as createBooking (total shown before confirming).
router.get('/quote', asyncHandler(async (req, res) => {
  const { labId, date, startTime, endTime, quantity } = req.query;
  if (!labId) throw new AppError('labId is required');
  if (!DATE_RE.test(date || '')) throw new AppError('Date must use YYYY-MM-DD');
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 100) throw new AppError('Invalid computer quantity');
  const lab = await ComputerLab.findOne({ _id: labId, verificationStatus: 'approved', active: true }).select('name hourlyRate operatingHours');
  if (!lab) throw new AppError('Approved computer lab not found', 404);
  validateSlot({ date, startTime, endTime }, lab);
  let hours, amount;
  try {
    hours = round2(billableHours(startTime, endTime));
    amount = calculateBookingAmount({ hourlyRate: lab.hourlyRate, startTime, endTime, quantity: qty });
  } catch (err) {
    throw new AppError(err.message);
  }
  res.json({
    success: true,
    data: {
      labId: lab._id, labName: lab.name, hourlyRate: lab.hourlyRate, date, startTime, endTime,
      hours, quantity: qty, currency: 'INR', amount
    }
  });
}));

router.use(protect);

router.post('/', allowRoles('user'), asyncHandler(async (req, res) => {
  const { labId, date, startTime, endTime, quantity, purpose } = req.body;
  const booking = await createBooking({ user: req.user, labId, date, startTime, endTime, quantity: Number(quantity), purpose });
  res.status(201).json({ success: true, data: booking });
}));

// Booking history with status, scope (upcoming/completed/cancelled/history), date range and lab filters.
router.get('/mine', asyncHandler(async (req, res) => {
  const filter = scopeFilter(req);
  const { status, scope, from, to, lab } = req.query;
  if (status) {
    if (!STATUSES.includes(status)) throw new AppError('Invalid booking status');
    filter.status = status;
  }
  if (from || to) {
    const date = {};
    if (from) { if (!DATE_RE.test(from)) throw new AppError('from must use YYYY-MM-DD'); date.$gte = from; }
    if (to) { if (!DATE_RE.test(to)) throw new AppError('to must use YYYY-MM-DD'); date.$lte = to; }
    filter.date = date;
  }
  if (lab) filter.lab = lab;
  if (scope) {
    const now = localNow();
    if (scope === 'upcoming') {
      if (!filter.status) filter.status = { $in: ACTIVE_OK };
      filter.$or = [{ date: { $gt: now.date } }, { date: now.date, startTime: { $gt: now.time } }];
    } else if (scope === 'completed') filter.status = 'completed';
    else if (scope === 'cancelled') filter.status = { $in: ['cancelled', 'rejected'] };
    else if (scope === 'history') filter.status = { $in: ['completed', 'cancelled', 'rejected'] };
    else throw new AppError('Invalid scope');
  }
  res.json({ success: true, data: await Booking.find(filter).populate('lab', 'name city').populate('user', 'name email').populate('computers', 'computerNumber').sort({ createdAt: -1 }) });
}));

// Summary counts for the current user's portal (user / owner / admin scope).
router.get('/summary', asyncHandler(async (req, res) => {
  const base = scopeFilter(req);
  const now = localNow();
  const [rows, total, upcoming] = await Promise.all([
    Booking.aggregate([{ $match: base }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Booking.countDocuments(base),
    Booking.countDocuments({
      ...base, status: { $in: ACTIVE_OK },
      $or: [{ date: { $gt: now.date } }, { date: now.date, startTime: { $gt: now.time } }]
    })
  ]);
  const counts = { pending: 0, confirmed: 0, rejected: 0, cancelled: 0, completed: 0 };
  rows.forEach((r) => { if (r._id in counts) counts[r._id] = r.count; });
  res.json({ success: true, data: { total, upcoming, counts } });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const b = await Booking.findById(req.params.id).populate('lab', 'name city address operatingHours institutionName').populate('user', 'name email').populate('computers', 'computerNumber processor ramGB storageGB operatingSystem installedSoftware status');
  if (!b) throw new AppError('Booking not found', 404);
  if (!isParty(b, req.user)) throw new AppError('Not your booking', 403);
  const [payments, review, invoice] = await Promise.all([
    Payment.find({ booking: b._id }).select('transactionReference provider providerOrderId providerPaymentId amount currency status failureReason refundReference paidAt refundedAt createdAt verifiedVia').sort({ createdAt: -1 }),
    Review.findOne({ booking: b._id }).select('rating comment status createdAt'),
    Invoice.findOne({ booking: b._id }).select('invoiceNumber issuedAt paymentStatus totalAmount payment')
  ]);
  const payment = payments.find((p) => p.status === 'succeeded' || p.status === 'refunded') || null;
  const win = checkInWindow(b);
  res.json({
    success: true, data: b, payment, payments, invoice, review,
    session: {
      sessionStatus: b.sessionStatus || 'scheduled', sessionStartedAt: b.sessionStartedAt || null,
      sessionCompletedAt: b.sessionCompletedAt || null, checkedInAt: b.checkedInAt || null,
      checkInWindow: { opensAtLocal: win.opensAtLocal, closesAtLocal: win.closesAtLocal, minutesBefore: win.minutesBefore, open: win.open }
    }
  });
}));

// QR image for the booking holder. Encodes ONLY an opaque token (no PII).
router.get('/:id/qr', asyncHandler(async (req, res) => {
  const b = await Booking.findById(req.params.id);
  if (!b) throw new AppError('Booking not found', 404);
  if (String(b.user) !== String(req.user._id) && req.user.role !== 'admin') throw new AppError('Not your booking', 403);
  if (b.status !== 'confirmed' || b.paymentStatus !== 'paid' || !b.qrToken) throw new AppError('QR is available after approval and payment', 409);
  const win = checkInWindow(b);
  res.json({
    success: true,
    data: {
      qrToken: b.qrToken, qrImage: await QRCode.toDataURL(b.qrToken, { margin: 1, width: 280 }),
      checkedInAt: b.checkedInAt || null, sessionStatus: b.sessionStatus || 'scheduled',
      checkInWindow: { opensAtLocal: win.opensAtLocal, closesAtLocal: win.closesAtLocal, minutesBefore: win.minutesBefore, open: win.open }
    }
  });
}));

// Authorized QR verification (owner of that lab or admin) with server-side check-in rules.
router.post('/verify', allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const token = String(req.body.qrToken || req.body.code || req.body.token || '').trim();
  const data = await verifyBookingByToken({ token, user: req.user, checkIn: Boolean(req.body.checkIn) });
  res.json({ success: true, data });
}));

router.patch('/:id/status', allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const b = await Booking.findById(req.params.id).populate('lab');
  if (!b) throw new AppError('Booking not found', 404);
  if (req.user.role !== 'admin' && String(b.owner) !== String(req.user._id)) throw new AppError('Not your booking', 403);
  const status = req.body.status;
  if (!['confirmed', 'rejected', 'completed'].includes(status)) throw new AppError('Invalid status');
  const okFromPending = b.status === 'pending' && ['confirmed', 'rejected'].includes(status);
  const okComplete = b.status === 'confirmed' && status === 'completed' && b.paymentStatus === 'paid';
  if (!okFromPending && !okComplete) throw new AppError('Booking cannot transition from current status', 409);
  b.status = status;
  if (status === 'confirmed' && !b.qrToken) b.qrToken = newQrToken();
  if (status === 'completed') {
    if (!b.sessionStartedAt) b.sessionStartedAt = b.checkedInAt || new Date();
    b.sessionStatus = 'completed';
    b.sessionCompletedAt = new Date();
  }
  await b.save();
  const titles = { confirmed: 'Booking confirmed', rejected: 'Booking rejected', completed: 'Booking completed' };
  const msg = status === 'confirmed' ? `Your booking for ${b.lab.name} was approved. Please complete payment.` : `Your booking for ${b.lab.name} is ${status}.`;
  await notify(b.user, { title: titles[status], message: msg, link: `/bookings/${b._id}`, type: 'booking' });
  const actType = status === 'confirmed' ? 'booking_confirmed' : status === 'rejected' ? 'booking_rejected' : 'session_completed';
  await logActivity({
    type: actType,
    message: status === 'completed'
      ? `Session completed at ${b.lab.name} (${b.date} ${b.startTime}–${b.endTime}).`
      : `Booking ${status} for ${b.lab.name} on ${b.date} (${b.startTime}–${b.endTime}).`,
    lab: b.lab._id, owner: b.owner, user: b.user, booking: b._id, actor: req.user
  });
  res.json({ success: true, data: b });
}));

router.patch('/:id/cancel', asyncHandler(async (req, res) => {
  const b = await Booking.findById(req.params.id).populate('lab', 'name');
  if (!b) throw new AppError('Booking not found', 404);
  if (!isParty(b, req.user)) throw new AppError('Not your booking', 403);
  if (!ACTIVE_OK.includes(b.status)) throw new AppError('Booking cannot be cancelled', 409);
  const isCustomer = String(b.user) === String(req.user._id);
  const isOwner = String(b.owner) === String(req.user._id);
  if (isCustomer && req.user.role !== 'admin' && (startsAt(b) - Date.now()) / 36e5 < CANCEL_CUTOFF_HOURS) {
    throw new AppError(`Bookings cannot be cancelled within ${CANCEL_CUTOFF_HOURS} hours of start time`, 409);
  }
  const wasPaid = b.paymentStatus === 'paid';
  const refunds = [];
  if (wasPaid) {
    const paidAttempts = await Payment.find({ booking: b._id, status: 'succeeded' });
    if (!paidAttempts.length) throw new AppError('No successful payment was found to refund', 409);
    // Real gateway payments are refunded via the provider first; failures abort the cancellation.
    for (const p of paidAttempts) refunds.push(await refundPayment(p));
  }
  b.status = 'cancelled';
  if (wasPaid) b.paymentStatus = 'refunded';
  await b.save();
  const simulationOnly = refunds.length > 0 && refunds.every((p) => p.provider === 'simulation');
  const refundNote = wasPaid
    ? (simulationOnly
      ? ' The test-mode payment is marked refunded; no real money was moved.'
      : ` Refund reference: ${refunds.map((p) => p.refundReference).filter(Boolean).join(', ') || 'recorded'}.`)
    : '';
  const summary = `Booking for ${b.lab.name} on ${b.date} (${b.startTime}–${b.endTime}) was cancelled.${refundNote}`;
  if (!isCustomer) await notify(b.user, { title: 'Booking cancelled', message: summary, link: `/bookings/${b._id}`, type: 'booking' });
  if (!isOwner) await notify(b.owner, { title: 'Booking cancelled', message: summary, link: '/owner/bookings', type: 'booking' });
  await notifyAdmins({ title: 'Booking cancelled', message: `A booking for ${b.lab.name} on ${b.date} was cancelled by ${req.user.role}.`, link: '/admin/bookings', type: 'booking' });
  await logActivity({
    type: 'booking_cancelled',
    message: `Booking for ${b.lab.name} on ${b.date} (${b.startTime}–${b.endTime}) was cancelled by ${req.user.role}.`,
    lab: b.lab._id, owner: b.owner, user: b.user, booking: b._id, actor: req.user
  });
  res.json({
    success: true,
    data: b,
    refunds: refunds.map((p) => ({ _id: p._id, amount: p.amount, status: p.status, refundReference: p.refundReference, provider: p.provider }))
  });
}));

export default router;
