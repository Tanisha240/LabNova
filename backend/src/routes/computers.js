import { Router } from 'express';
import { z } from 'zod';
import { Computer } from '../models/Computer.js';
import { ComputerLab } from '../models/ComputerLab.js';
import { Booking } from '../models/Booking.js';
import { Maintenance } from '../models/Maintenance.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { localNow } from '../utils/time.js';
import { handleComputerUnavailable, logActivity } from '../services/operationsService.js';

const router = Router();
const STATUSES = ['available', 'unavailable', 'maintenance', 'offline'];
const BOOKABLE = ['available', 'reserved', 'occupied'];
const ownsLab = (req, lab) => lab && (req.user.role === 'admin' || String(lab.owner) === String(req.user._id));

router.get('/lab/:labId', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await Computer.find({ lab: req.params.labId }).sort({ computerNumber: 1 }) });
}));

// Database-backed availability summary for a lab (total/available/booked/current capacity).
router.get('/lab/:labId/summary', asyncHandler(async (req, res) => {
  const lab = await ComputerLab.findById(req.params.labId).select('name totalComputers owner');
  if (!lab) throw new AppError('Computer lab not found', 404);
  const computers = await Computer.find({ lab: lab._id }).select('status').lean();
  const now = localNow();
  const todays = await Booking.find({
    lab: lab._id, date: now.date, status: { $in: ['pending', 'confirmed'] },
    startTime: { $lte: now.time }, endTime: { $gt: now.time }
  }).select('computers').lean();
  const bookedIds = new Set(todays.flatMap((b) => b.computers.map(String)));
  const count = (status) => computers.filter((c) => c.status === status).length;
  const total = computers.length;
  const usable = computers.filter((c) => BOOKABLE.includes(c.status)).length;
  const available = count('available');
  const bookedNow = computers.filter((c) => bookedIds.has(String(c._id))).length;
  res.json({
    success: true,
    data: {
      lab: lab._id, name: lab.name,
      capacity: total, labCapacity: lab.totalComputers ?? total, total,
      available, bookedNow, availableNow: Math.max(0, usable - bookedNow),
      reserved: count('reserved'), occupied: count('occupied'),
      maintenance: count('maintenance'), offline: count('offline'), unavailable: count('unavailable'),
      usable
    }
  });
}));

router.post('/', protect, allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const d = z.object({
    lab: z.string().min(1), computerNumber: z.string().trim().min(1, 'Computer number is required'), processor: z.string().optional(),
    ramGB: z.coerce.number().min(1).optional(), storageGB: z.coerce.number().min(1).optional(), operatingSystem: z.string().optional(),
    installedSoftware: z.array(z.string()).optional(), notes: z.string().optional()
  }).parse(req.body);
  const lab = await ComputerLab.findById(d.lab);
  if (!ownsLab(req, lab)) return res.status(403).json({ success: false, message: 'You do not own this lab' });
  const computer = await Computer.create(d);
  await ComputerLab.findByIdAndUpdate(lab._id, { $inc: { totalComputers: 1 } });
  res.status(201).json({ success: true, data: computer });
}));

// Update computer specifications and details.
router.patch('/:id', protect, allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const c = await Computer.findById(req.params.id).populate('lab');
  if (!c) throw new AppError('Computer not found', 404);
  if (!ownsLab(req, c.lab)) return res.status(403).json({ success: false, message: 'Not your computer lab' });
  const d = z.object({
    computerNumber: z.string().trim().min(1).optional(), processor: z.string().optional(),
    ramGB: z.coerce.number().min(1).optional(), storageGB: z.coerce.number().min(1).optional(),
    operatingSystem: z.string().optional(), installedSoftware: z.array(z.string()).optional(), notes: z.string().optional()
  }).parse(req.body);
  Object.assign(c, d);
  await c.save();
  res.json({ success: true, data: c });
}));

router.patch('/:id/status', protect, allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const c = await Computer.findById(req.params.id).populate('lab');
  if (!c) throw new AppError('Computer not found', 404);
  if (!ownsLab(req, c.lab)) return res.status(403).json({ success: false, message: 'Not your computer lab' });
  if (!STATUSES.includes(req.body.status)) throw new AppError('Status must be available, unavailable, maintenance or offline');
  const previous = c.status;
  if (req.body.status === 'available') {
    const openMaintenance = await Maintenance.exists({ computer: c._id, status: { $ne: 'completed' } });
    if (openMaintenance) throw new AppError('Complete the open maintenance record before marking this computer available', 409);
  }
  c.status = req.body.status;
  await c.save();
  let affected = { reassigned: [], needsAttention: [] };
  if (['maintenance', 'offline', 'unavailable'].includes(c.status)) {
    affected = await handleComputerUnavailable(c, { actor: req.user, reason: c.status });
  }
  await logActivity({
    type: 'maintenance_updated',
    message: `Computer ${c.computerNumber} at ${c.lab.name} marked ${c.status}${previous !== c.status ? ` (was ${previous})` : ''}.`,
    lab: c.lab._id, owner: c.lab.owner, computer: c._id, actor: req.user,
    meta: { from: previous, to: c.status, reassigned: affected.reassigned.length, needsAttention: affected.needsAttention.length }
  });
  res.json({ success: true, data: c, affected });
}));

router.delete('/:id', protect, allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const c = await Computer.findById(req.params.id).populate('lab');
  if (!c) throw new AppError('Computer not found', 404);
  if (!ownsLab(req, c.lab)) return res.status(403).json({ success: false, message: 'Not your computer lab' });
  const activeBooking = await Booking.exists({ computers: c._id, status: { $in: ['pending', 'confirmed'] } });
  if (activeBooking) throw new AppError('This computer has active bookings. Cancel or complete them before deleting it.', 409);
  await c.deleteOne();
  await ComputerLab.findByIdAndUpdate(c.lab._id, { $inc: { totalComputers: -1 } });
  res.json({ success: true, message: 'Computer removed' });
}));

export default router;
