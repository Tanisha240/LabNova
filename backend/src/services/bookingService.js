import crypto from 'node:crypto';
import { ComputerLab } from '../models/ComputerLab.js';
import { Computer } from '../models/Computer.js';
import { Booking } from '../models/Booking.js';
import { notify } from './notificationService.js';
import { AppError } from '../utils/AppError.js';
import { calculateBookingAmount } from './finance.js';

export const ACTIVE = ['pending', 'confirmed'];
const toMin = (t) => {
  const m = /^(\d{2}):(\d{2})$/.exec(t || '');
  if (!m) throw new AppError('Time must use HH:MM format');
  const h = +m[1], mi = +m[2];
  if (h > 23 || mi > 59) throw new AppError('Time must use HH:MM format');
  return h * 60 + mi;
};

export function validateSlot({ date, startTime, endTime }, lab) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new AppError('Date must use YYYY-MM-DD');
  const start = toMin(startTime), end = toMin(endTime);
  if (end <= start) throw new AppError('End time must be after start time');
  if (new Date(`${date}T${startTime}:00`) < new Date()) throw new AppError('Booking must be in the future');
  if (lab?.operatingHours?.open && lab?.operatingHours?.close) {
    if (start < toMin(lab.operatingHours.open) || end > toMin(lab.operatingHours.close))
      throw new AppError(`Lab is open ${lab.operatingHours.open}–${lab.operatingHours.close}`);
  }
  return { start, end };
}

// SINGLE source of truth for availability: used by the public check AND by createBooking.
// A computer is free for a slot when it is usable (not maintenance/offline) and has no
// pending/confirmed booking that overlaps the slot. Computer.status is NOT flipped by bookings.
export async function freeComputers(labId, { date, startTime, endTime }) {
  const usable = await Computer.find({ lab: labId, status: { $in: ['available', 'reserved', 'occupied'] } }).select('computerNumber processor ramGB storageGB operatingSystem installedSoftware').sort({ computerNumber: 1 });
  const busy = await Booking.find({
    lab: labId, date, status: { $in: ACTIVE },
    startTime: { $lt: endTime }, endTime: { $gt: startTime }
  }).select('computers');
  const busyIds = new Set(busy.flatMap(b => b.computers.map(String)));
  return usable.filter(c => !busyIds.has(String(c._id)));
}

export async function getAvailability(labId, slot) {
  const lab = await ComputerLab.findOne({ _id: labId, verificationStatus: 'approved', active: true });
  if (!lab) throw new AppError('Approved computer lab not found', 404);
  validateSlot(slot, lab);
  const free = await freeComputers(labId, slot);
  return { available: free.length, computers: free };
}

export async function createBooking({ user, labId, date, startTime, endTime, quantity, purpose }) {
  const lab = await ComputerLab.findOne({ _id: labId, verificationStatus: 'approved', active: true });
  if (!lab) throw new AppError('Approved computer lab not found', 404);
  const { start, end } = validateSlot({ date, startTime, endTime }, lab);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new AppError('Invalid computer quantity');
  if (!purpose || !String(purpose).trim()) throw new AppError('Purpose is required');
  const free = await freeComputers(lab._id, { date, startTime, endTime });
  if (free.length < quantity) throw new AppError(`Only ${free.length} computer(s) free for this slot`, 409);
  const ids = free.slice(0, quantity).map(c => c._id);
  let amount;
  try { amount = calculateBookingAmount({ hourlyRate: lab.hourlyRate, startTime, endTime, quantity }); }
  catch (err) { throw new AppError(err.message); }
  const booking = await Booking.create({
    user: user._id, owner: lab.owner, lab: lab._id, computers: ids, date, startTime, endTime,
    purpose: String(purpose).slice(0, 500), quantity, amount
  });
  // Re-check after insert: if a concurrent request grabbed the same computers, roll back (authoritative).
  const clash = await Booking.exists({
    _id: { $ne: booking._id }, lab: lab._id, date, status: { $in: ACTIVE },
    startTime: { $lt: endTime }, endTime: { $gt: startTime }, computers: { $in: ids },
    createdAt: { $lte: booking.createdAt }
  });
  if (clash) { await booking.deleteOne(); throw new AppError('Slot was just taken. Refresh availability', 409); }
  await notify(lab.owner, { title: 'New booking request', message: `New booking request for ${lab.name} on ${date} ${startTime}-${endTime}.`, link: '/owner/bookings', type: 'booking' });
  await notify(user._id, { title: 'Booking request submitted', message: `Your booking request for ${lab.name} on ${date} ${startTime}-${endTime} was sent to the lab owner.`, link: `/bookings/${booking._id}`, type: 'booking' });
  return booking;
}

export const newQrToken = () => crypto.randomBytes(24).toString('hex'); // opaque; no personal data inside
