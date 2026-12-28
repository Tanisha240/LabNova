// Phase 7 — smart lab operations: QR check-in, computer allocation, sessions, maintenance automation and activity.
// All state changes go through this service so routes stay thin and automation is never duplicated.
import { Booking } from '../models/Booking.js';
import { Computer } from '../models/Computer.js';
import { ComputerLab } from '../models/ComputerLab.js';
import { Maintenance } from '../models/Maintenance.js';
import { Activity } from '../models/Activity.js';
import { notify } from './notificationService.js';
import { AppError } from '../utils/AppError.js';
import { localNow, dateTimeMs, offsetMinutes } from '../utils/time.js';

export const BOOKABLE = ['available', 'reserved', 'occupied'];
export const SESSION_STATUSES = ['scheduled', 'active', 'completed'];
export const ACTIVITY_TYPES = [
  'booking_confirmed', 'booking_rejected', 'booking_cancelled',
  'qr_verified', 'check_in', 'session_started', 'session_completed',
  'computer_assigned', 'computer_reassigned', 'allocation_required',
  'maintenance_created', 'maintenance_updated', 'maintenance_completed'
];
export const ACTIVITY_LABELS = {
  booking_confirmed: 'Booking confirmed', booking_rejected: 'Booking rejected', booking_cancelled: 'Booking cancelled',
  qr_verified: 'QR verified', check_in: 'Check-in', session_started: 'Session started', session_completed: 'Session completed',
  computer_assigned: 'Computer assigned', computer_reassigned: 'Computer reallocated', allocation_required: 'Reassignment needed',
  maintenance_created: 'Maintenance opened', maintenance_updated: 'Maintenance updated', maintenance_completed: 'Maintenance completed'
};

/** Minutes before the session start that QR check-in opens (env CHECKIN_WINDOW_MINUTES, default 60). */
export const checkInWindowMinutes = () => {
  const n = Number(process.env.CHECKIN_WINDOW_MINUTES);
  return Number.isFinite(n) && n >= 0 && n <= 720 ? Math.floor(n) : 60;
};

// Local booking timezone formatting for human-readable reason strings.
const localDateTime = (ms) => new Date(ms + offsetMinutes() * 60000).toISOString().slice(0, 16).replace('T', ' ');
const localTime = (ms) => new Date(ms + offsetMinutes() * 60000).toISOString().slice(11, 16);

/** Check-in time window for a booking, computed from its local date/start/end times. */
export function checkInWindow(booking, now = new Date()) {
  const startMs = dateTimeMs(booking.date, booking.startTime);
  const endMs = dateTimeMs(booking.date, booking.endTime);
  const minutesBefore = checkInWindowMinutes();
  const opensAtMs = startMs - minutesBefore * 60000;
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  return {
    startMs, endMs, opensAtMs, closesAtMs: endMs, minutesBefore,
    opensAt: new Date(opensAtMs).toISOString(), closesAt: new Date(endMs).toISOString(),
    opensAtLocal: localDateTime(opensAtMs), closesAtLocal: localDateTime(endMs),
    open: nowMs >= opensAtMs && nowMs <= endMs
  };
}

/**
 * Pure check-in decision for a booking. Never trusts the client: status, payment,
 * time window and duplicate check-in are all evaluated here.
 */
export function evaluateCheckIn(booking, { now = new Date(), checkIn = false } = {}) {
  const window = checkInWindow(booking, now);
  const alreadyCheckedIn = Boolean(booking.checkedInAt);
  const out = (result, reason, extra = {}) => ({ result, reason, window, alreadyCheckedIn, canCheckIn: false, ...extra });
  if (booking.status === 'cancelled') return out('cancelled', 'Booking was cancelled');
  if (booking.status === 'rejected') return out('invalid', 'Booking was rejected');
  if (booking.status === 'pending') return out('invalid', 'Booking is awaiting lab owner approval');
  if (booking.status === 'completed') return out('completed', 'Booking is already completed');
  if (booking.paymentStatus !== 'paid') return out('invalid', 'Payment not completed');
  const nowMs = now.getTime();
  if (nowMs > window.closesAtMs) return out('expired', 'Booking time has passed');
  if (nowMs < window.opensAtMs) {
    return out('invalid', `Check-in opens at ${window.opensAtLocal} (${window.minutesBefore} minutes before the session starts)`);
  }
  if (alreadyCheckedIn) {
    const at = localDateTime(new Date(booking.checkedInAt).getTime());
    if (checkIn) return out('already_checked_in', `Already checked in at ${at} — duplicate check-in prevented`, { alreadyCheckedIn: true });
    return out('valid', `Booking is valid (already checked in at ${at})`, { alreadyCheckedIn: true });
  }
  return out('valid', 'Booking is valid', { canCheckIn: true });
}

/** Operational status shown to owners/admins: available | booked | maintenance | unavailable. */
export function operationalStatus(computerStatus, bookedNow = false) {
  if (computerStatus === 'maintenance') return 'maintenance';
  if (computerStatus === 'unavailable' || computerStatus === 'offline') return 'unavailable';
  if (bookedNow || computerStatus === 'occupied' || computerStatus === 'reserved') return 'booked';
  return 'available';
}

/** Session bucket for dashboards: upcoming | active | completed (cancelled/rejected excluded by callers). */
export function sessionBucket(booking) {
  if (!booking) return 'upcoming';
  if (booking.status === 'cancelled' || booking.status === 'rejected') return 'cancelled';
  if (booking.sessionStatus === 'completed' || booking.status === 'completed') return 'completed';
  if (booking.sessionStatus === 'active') return 'active';
  return 'upcoming';
}

/** Role-based activity visibility filter. Owners see their labs, users only their own events, admins see all. */
export function activityScopeFilter(user) {
  if (!user) return null;
  if (user.role === 'admin') return {};
  if (user.role === 'owner') return { owner: user._id };
  return { user: user._id };
}

/** Record an operational activity entry. Never throws: logging must not break the main action. */
export async function logActivity({ type, message, lab, booking, computer, owner, user, actor, meta }) {
  try {
    const doc = { type, message: String(message || '').slice(0, 500) };
    if (lab) doc.lab = lab._id || lab;
    if (booking) doc.booking = booking._id || booking;
    if (computer) doc.computer = computer._id || computer;
    if (owner) doc.owner = owner._id || owner;
    if (user) doc.user = user._id || user;
    if (actor) { doc.actor = actor._id || actor; doc.actorRole = actor.role; }
    if (meta) doc.meta = meta;
    return await Activity.create(doc);
  } catch (err) {
    console.error('Activity log failed:', err.message);
    return null;
  }
}

const assertBookingOwner = (booking, actor) => {
  if (actor.role !== 'admin' && String(booking.owner) !== String(actor._id)) throw new AppError('Not your booking', 403);
};

const computerNames = (list) => (list || []).map((c) => c.computerNumber).filter(Boolean).join(', ');

/** All lab computers annotated with availability for one booking slot (used by the allocation UI). */
export async function allocationOptions(booking) {
  const labId = booking.lab?._id || booking.lab;
  const [computers, busy] = await Promise.all([
    Computer.find({ lab: labId }).select('computerNumber processor ramGB storageGB operatingSystem installedSoftware status notes').sort({ computerNumber: 1 }).lean(),
    Booking.find({
      _id: { $ne: booking._id }, lab: labId, date: booking.date, status: { $in: ['pending', 'confirmed'] },
      startTime: { $lt: booking.endTime }, endTime: { $gt: booking.startTime }
    }).select('computers').lean()
  ]);
  const busyIds = new Set(busy.flatMap((b) => b.computers.map(String)));
  const assigned = new Set((booking.computers || []).map((c) => String(c._id || c)));
  return computers.map((c) => {
    const id = String(c._id);
    const assignedToThis = assigned.has(id);
    const usable = BOOKABLE.includes(c.status);
    const busyElsewhere = busyIds.has(id);
    const availableForSlot = usable && !busyElsewhere;
    let reason = '';
    if (assignedToThis) reason = 'Assigned to this booking';
    else if (c.status === 'maintenance') reason = 'Under maintenance';
    else if (c.status === 'unavailable' || c.status === 'offline') reason = 'Unavailable';
    else if (busyElsewhere) reason = 'Assigned to another booking in this slot';
    return {
      ...c,
      operationalStatus: operationalStatus(c.status, busyElsewhere),
      assignedToThis, availableForSlot, busyElsewhere, reason
    };
  });
}

/**
 * Assign (or change) the computers of a pending/confirmed booking.
 * Validates lab ownership, count, usable status and overlapping-booking conflicts.
 */
export async function assignComputers(booking, computerIds, actor) {
  assertBookingOwner(booking, actor);
  const raw = Array.isArray(computerIds) ? computerIds.map(String) : [];
  const unique = [...new Set(raw)];
  if (!unique.length) throw new AppError('Select at least one computer', 400);
  if (unique.length !== raw.length) throw new AppError('Each computer can only be selected once', 400);
  if (unique.length !== booking.quantity) throw new AppError(`Select exactly ${booking.quantity} computer${booking.quantity === 1 ? '' : 's'} for this booking`, 400);
  if (!['pending', 'confirmed'].includes(booking.status)) throw new AppError('Computers cannot be reassigned for a completed, cancelled or rejected booking', 409);

  const labId = booking.lab?._id || booking.lab;
  const [lab, computers] = await Promise.all([
    ComputerLab.findById(labId).select('name owner'),
    Computer.find({ _id: { $in: unique }, lab: labId }).select('computerNumber status lab')
  ]);
  if (!lab) throw new AppError('Computer lab not found', 404);
  if (computers.length !== unique.length) throw new AppError('Selected computers must belong to this lab', 400);
  const blocked = computers.filter((c) => !BOOKABLE.includes(c.status));
  if (blocked.length) throw new AppError(`${blocked.map((c) => `${c.computerNumber} (${c.status})`).join(', ')} cannot be assigned`, 409);

  const overlaps = await Booking.find({
    _id: { $ne: booking._id }, lab: labId, date: booking.date, status: { $in: ['pending', 'confirmed'] },
    startTime: { $lt: booking.endTime }, endTime: { $gt: booking.startTime }, computers: { $in: unique }
  }).select('computers').lean();
  const numberById = new Map(computers.map((c) => [String(c._id), c.computerNumber]));
  const conflicts = new Set();
  overlaps.forEach((b) => b.computers.forEach((id) => { if (unique.includes(String(id))) conflicts.add(String(id)); }));
  if (conflicts.size) {
    const names = [...conflicts].map((id) => numberById.get(id) || 'Computer').join(', ');
    throw new AppError(`${names} ${conflicts.size === 1 ? 'is' : 'are'} already assigned to another booking in this time slot`, 409);
  }

  booking.computers = unique;
  await booking.save();
  const names = unique.map((id) => numberById.get(id)).filter(Boolean).join(', ');
  await logActivity({
    type: 'computer_assigned',
    message: `Computers assigned for booking on ${booking.date} ${booking.startTime}–${booking.endTime} at ${lab.name}: ${names}.`,
    lab: lab._id, owner: lab.owner, user: booking.user, booking: booking._id, actor
  });
  await notify(booking.user?._id || booking.user, {
    title: 'Computers assigned',
    message: `Your computers for ${lab.name} on ${booking.date} (${booking.startTime}–${booking.endTime}) are: ${names}.`,
    link: `/bookings/${booking._id}`, type: 'booking',
    dedupeKey: `assign:${booking._id}:${[...unique].sort().join(',')}`
  });
  return booking;
}

/**
 * Automation when a computer becomes maintenance/unavailable/offline:
 * every affected active booking keeps its history; if possible the computer is replaced
 * automatically with a free one, otherwise the owner is alerted to reassign manually.
 */
export async function handleComputerUnavailable(computerOrId, { actor, reason = 'unavailable' } = {}) {
  const comp = computerOrId?._id ? computerOrId : await Computer.findById(computerOrId);
  if (!comp) return { reassigned: [], needsAttention: [] };
  const lab = await ComputerLab.findById(comp.lab).select('name owner');
  const now = localNow();
  const affected = await Booking.find({
    computers: comp._id, status: { $in: ['pending', 'confirmed'] },
    $or: [{ date: { $gt: now.date } }, { date: now.date, endTime: { $gt: now.time } }]
  }).select('user owner lab date startTime endTime status paymentStatus sessionStatus checkedInAt computers quantity');

  const reassigned = [];
  const needsAttention = [];
  for (const b of affected) {
    const labName = lab?.name || 'the lab';
    if (b.sessionStatus === 'active') {
      needsAttention.push({ booking: b._id, reason: 'active_session' });
      await logActivity({
        type: 'allocation_required',
        message: `Computer ${comp.computerNumber} at ${labName} became ${reason} during an active session (${b.date} ${b.startTime}–${b.endTime}). Manual follow-up needed.`,
        lab: comp.lab, owner: lab?.owner, user: b.user, booking: b._id, computer: comp._id, actor
      });
      await notify(lab?.owner, {
        title: 'Active session computer needs attention',
        message: `Computer ${comp.computerNumber} became ${reason} during an active session at ${labName} on ${b.date} ${b.startTime}–${b.endTime}.`,
        link: '/owner/sessions', type: 'maintenance', dedupeKey: `alloc:${b._id}:${comp._id}:active`
      });
      continue;
    }
    const usable = await Computer.find({
      lab: comp.lab, status: { $in: BOOKABLE }, _id: { $nin: [...(b.computers || []), comp._id] }
    }).select('computerNumber').sort({ computerNumber: 1 }).lean();
    let replacement = null;
    for (const cand of usable) {
      const busy = await Booking.exists({
        _id: { $ne: b._id }, lab: comp.lab, date: b.date, status: { $in: ['pending', 'confirmed'] },
        startTime: { $lt: b.endTime }, endTime: { $gt: b.startTime }, computers: cand._id
      });
      if (!busy) { replacement = cand; break; }
    }
    if (replacement) {
      b.computers = b.computers.map((id) => (String(id) === String(comp._id) ? replacement._id : id));
      await b.save();
      reassigned.push({ booking: b._id, from: comp._id, to: replacement._id });
      await logActivity({
        type: 'computer_reassigned',
        message: `Booking on ${b.date} ${b.startTime}–${b.endTime} at ${labName}: computer ${comp.computerNumber} (${reason}) was automatically replaced with ${replacement.computerNumber}.`,
        lab: comp.lab, owner: lab?.owner, user: b.user, booking: b._id, computer: replacement._id, actor
      });
      await notify(b.user?._id || b.user, {
        title: 'Computer changed for your booking',
        message: `Computer ${comp.computerNumber} is unavailable, so ${replacement.computerNumber} was assigned to your booking at ${labName} on ${b.date} (${b.startTime}–${b.endTime}).`,
        link: `/bookings/${b._id}`, type: 'booking', dedupeKey: `reassign:${b._id}:${comp._id}:${replacement._id}`
      });
      await notify(lab?.owner, {
        title: 'Booking reallocated automatically',
        message: `${labName}: booking on ${b.date} ${b.startTime}–${b.endTime} moved from ${comp.computerNumber} to ${replacement.computerNumber}.`,
        link: '/owner/sessions', type: 'maintenance', dedupeKey: `reassign-owner:${b._id}:${comp._id}:${replacement._id}`
      });
    } else {
      needsAttention.push({ booking: b._id, reason: 'no_replacement' });
      await logActivity({
        type: 'allocation_required',
        message: `Booking on ${b.date} ${b.startTime}–${b.endTime} at ${labName} needs a new computer: ${comp.computerNumber} is ${reason} and no free replacement was found.`,
        lab: comp.lab, owner: lab?.owner, user: b.user, booking: b._id, computer: comp._id, actor
      });
      await notify(lab?.owner, {
        title: 'Computer unavailable — reassignment needed',
        message: `Computer ${comp.computerNumber} (${labName}) is ${reason} and no free replacement was found for booking on ${b.date} ${b.startTime}–${b.endTime}. Open Lab sessions to assign another computer.`,
        link: '/owner/sessions', type: 'maintenance', dedupeKey: `alloc-needed:${b._id}:${comp._id}`
      });
    }
  }
  return { reassigned, needsAttention };
}

/**
 * Backend QR verification + optional check-in. The QR token is opaque (no PII inside).
 * Check-in is an atomic conditional update, so duplicate/concurrent check-ins cannot overwrite it.
 */
export async function verifyBookingByToken({ token, user, checkIn = false }) {
  const value = String(token || '').trim();
  if (!/^[a-f0-9]{48}$/.test(value)) throw new AppError('Invalid QR code', 400);
  const booking = await Booking.findOne({ qrToken: value })
    .populate('lab', 'name city owner')
    .populate('user', 'name')
    .populate('computers', 'computerNumber processor ramGB storageGB operatingSystem installedSoftware status');
  if (!booking) throw new AppError('Booking not found for this QR code', 404);
  if (user.role !== 'admin' && String(booking.owner) !== String(user._id)) {
    throw new AppError('This booking belongs to another lab owner', 403);
  }

  const now = new Date();
  const decision = evaluateCheckIn(booking, { now, checkIn: Boolean(checkIn) });
  const priorCheckedInAt = booking.checkedInAt || null;
  let checkedInAt = priorCheckedInAt;
  let alreadyCheckedIn = Boolean(priorCheckedInAt);
  let newlyCheckedIn = false;

  if (checkIn && decision.result === 'valid' && !priorCheckedInAt) {
    const updated = await Booking.findOneAndUpdate(
      { _id: booking._id, checkedInAt: null, status: 'confirmed', paymentStatus: 'paid' },
      { $set: { checkedInAt: now, checkedInBy: user._id } },
      { new: true }
    );
    if (updated) {
      booking.checkedInAt = updated.checkedInAt;
      checkedInAt = updated.checkedInAt;
      alreadyCheckedIn = false;
      newlyCheckedIn = true;
      const label = computerNames(booking.computers) || 'assigned computer';
      await logActivity({
        type: 'check_in',
        message: `Customer checked in for ${booking.lab?.name || 'lab'} on ${booking.date} ${booking.startTime}–${booking.endTime} (computer${booking.computers?.length === 1 ? '' : 's'}: ${label}).`,
        lab: booking.lab?._id, owner: booking.owner, user: booking.user?._id || booking.user, booking: booking._id, actor: user
      });
      await notify(booking.user?._id || booking.user, {
        title: 'Checked in successfully',
        message: `You are checked in at ${booking.lab?.name || 'the lab'} for ${booking.date} ${booking.startTime}–${booking.endTime}. Assigned computer${booking.computers?.length === 1 ? '' : 's'}: ${label}.`,
        link: `/bookings/${booking._id}`, type: 'booking', dedupeKey: `checkin:${booking._id}`
      });
    } else {
      const fresh = await Booking.findById(booking._id).select('checkedInAt');
      if (fresh?.checkedInAt) { booking.checkedInAt = fresh.checkedInAt; checkedInAt = fresh.checkedInAt; alreadyCheckedIn = true; }
    }
  }

  if (decision.result === 'valid') {
    await logActivity({
      type: 'qr_verified',
      message: `QR ${newlyCheckedIn ? 'verified and checked in' : 'verified'} for ${booking.lab?.name || 'lab'} booking on ${booking.date} (${booking.startTime}–${booking.endTime}).`,
      lab: booking.lab?._id, owner: booking.owner, user: booking.user?._id || booking.user, booking: booking._id, actor: user
    });
  }

  const labName = booking.lab?.name || '';
  const computers = booking.computers || [];
  return {
    result: decision.result,
    reason: decision.reason,
    alreadyCheckedIn,
    checkedIn: Boolean(checkedInAt),
    checkedInAt,
    checkInWindow: {
      opensAt: decision.window.opensAt, closesAt: decision.window.closesAt,
      opensAtLocal: decision.window.opensAtLocal, closesAtLocal: decision.window.closesAtLocal,
      minutesBefore: decision.window.minutesBefore, open: decision.window.open
    },
    canStartSession: booking.status === 'confirmed' && booking.paymentStatus === 'paid'
      && Boolean(checkedInAt) && (booking.sessionStatus || 'scheduled') === 'scheduled',
    booking: {
      id: booking._id, lab: labName, city: booking.lab?.city || '',
      customer: booking.user?.name || '',
      date: booking.date, startTime: booking.startTime, endTime: booking.endTime,
      computers: computers.map((c) => c.computerNumber),
      computerDetails: computers.map((c) => ({
        id: c._id, computerNumber: c.computerNumber, processor: c.processor || '',
        ramGB: c.ramGB ?? null, storageGB: c.storageGB ?? null, operatingSystem: c.operatingSystem || '', status: c.status || ''
      })),
      status: booking.status, paymentStatus: booking.paymentStatus,
      sessionStatus: booking.sessionStatus || 'scheduled',
      sessionStartedAt: booking.sessionStartedAt || null,
      sessionCompletedAt: booking.sessionCompletedAt || null,
      checkedInAt
    }
  };
}

const sessionPopulate = (q) => q
  .populate('lab', 'name city')
  .populate('user', 'name email')
  .populate('computers', 'computerNumber processor ramGB storageGB operatingSystem status');

/** Owner/admin: start a checked-in, paid, confirmed booking's session. */
export async function startSession(bookingId, actor) {
  const booking = await Booking.findById(bookingId).populate('lab', 'name');
  if (!booking) throw new AppError('Booking not found', 404);
  assertBookingOwner(booking, actor);
  if (booking.status === 'cancelled' || booking.status === 'rejected') throw new AppError('This booking is not active', 409);
  if (booking.status !== 'confirmed') throw new AppError('Only confirmed bookings can be started', 409);
  if (booking.paymentStatus !== 'paid') throw new AppError('Payment must be completed before the session can start', 409);
  if (!booking.checkedInAt) throw new AppError('Check in the customer with the booking QR before starting the session', 409);
  if (booking.sessionStatus === 'active') throw new AppError('Session is already active', 409);
  if (booking.sessionStatus === 'completed') throw new AppError('Session is already completed', 409);
  const now = new Date();
  const updated = await sessionPopulate(Booking.findOneAndUpdate(
    { _id: booking._id, sessionStatus: 'scheduled', status: 'confirmed', checkedInAt: { $ne: null } },
    { $set: { sessionStatus: 'active', sessionStartedAt: now } },
    { new: true }
  ));
  if (!updated) throw new AppError('Session could not be started in its current state', 409);
  const labName = updated.lab?.name || 'the lab';
  await logActivity({
    type: 'session_started',
    message: `Session started at ${labName} (${updated.date} ${updated.startTime}–${updated.endTime}).`,
    lab: updated.lab?._id, owner: updated.owner, user: updated.user?._id || updated.user, booking: updated._id, actor
  });
  await notify(updated.user?._id || updated.user, {
    title: 'Lab session started',
    message: `Your session at ${labName} has started. Assigned computer${updated.computers?.length === 1 ? '' : 's'}: ${computerNames(updated.computers) || '—'}.`,
    link: `/bookings/${updated._id}`, type: 'booking', dedupeKey: `session:start:${updated._id}`
  });
  return updated;
}

/** Owner/admin: complete a checked-in session; booking status becomes completed automatically. */
export async function completeSession(bookingId, actor) {
  const booking = await Booking.findById(bookingId).populate('lab', 'name');
  if (!booking) throw new AppError('Booking not found', 404);
  assertBookingOwner(booking, actor);
  if (booking.status === 'completed' || booking.sessionStatus === 'completed') throw new AppError('Session is already completed', 409);
  if (booking.status === 'cancelled' || booking.status === 'rejected') throw new AppError('This booking is not active', 409);
  if (booking.status !== 'confirmed') throw new AppError('Only confirmed bookings can be completed', 409);
  if (booking.paymentStatus !== 'paid') throw new AppError('Payment must be completed before the session can be completed', 409);
  if (!booking.checkedInAt) throw new AppError('The customer has not checked in yet. Verify the booking QR and check in first.', 409);
  const now = new Date();
  const set = { status: 'completed', sessionStatus: 'completed', sessionCompletedAt: now };
  if (!booking.sessionStartedAt) set.sessionStartedAt = booking.checkedInAt || now;
  const updated = await sessionPopulate(Booking.findOneAndUpdate(
    { _id: booking._id, status: 'confirmed', sessionStatus: { $in: ['scheduled', 'active'] }, checkedInAt: { $ne: null } },
    { $set: set }, { new: true }
  ));
  if (!updated) throw new AppError('Session could not be completed in its current state', 409);
  const labName = updated.lab?.name || 'the lab';
  await logActivity({
    type: 'session_completed',
    message: `Session completed at ${labName} (${updated.date} ${updated.startTime}–${updated.endTime}).`,
    lab: updated.lab?._id, owner: updated.owner, user: updated.user?._id || updated.user, booking: updated._id, actor
  });
  await notify(updated.user?._id || updated.user, {
    title: 'Session completed',
    message: `Your session at ${labName} is complete. You can now leave a review for this booking.`,
    link: `/bookings/${updated._id}`, type: 'booking', dedupeKey: `session:complete:${updated._id}`
  });
  return updated;
}

/** Computer status overview (Available / Booked / Under Maintenance / Unavailable) for one lab. */
export async function getLabComputerOverview(labId) {
  const lab = await ComputerLab.findById(labId).select('name owner');
  if (!lab) throw new AppError('Computer lab not found', 404);
  const now = localNow();
  const [computers, openMaintenance, activeBookings] = await Promise.all([
    Computer.find({ lab: lab._id }).select('computerNumber processor ramGB storageGB operatingSystem installedSoftware status notes').sort({ computerNumber: 1 }).lean(),
    Maintenance.find({ lab: lab._id, status: { $ne: 'completed' } }).select('computer issue status maintenanceDate scheduledAt createdAt').sort({ createdAt: -1 }).lean(),
    Booking.find({
      lab: lab._id, date: now.date, status: { $in: ['pending', 'confirmed'] },
      startTime: { $lte: now.time }, endTime: { $gt: now.time }
    }).select('computers').lean()
  ]);
  const bookedIds = new Set(activeBookings.flatMap((b) => b.computers.map(String)));
  const maintByComputer = new Map();
  openMaintenance.forEach((m) => { const k = String(m.computer); if (!maintByComputer.has(k)) maintByComputer.set(k, m); });
  const rows = computers.map((c) => ({
    ...c,
    operationalStatus: operationalStatus(c.status, bookedIds.has(String(c._id))),
    openMaintenance: maintByComputer.get(String(c._id)) || null
  }));
  const count = (s) => rows.filter((r) => r.operationalStatus === s).length;
  return {
    lab: { _id: lab._id, name: lab.name },
    counts: { total: rows.length, available: count('available'), booked: count('booked'), maintenance: count('maintenance'), unavailable: count('unavailable') },
    computers: rows
  };
}

export { localTime, localDateTime };
