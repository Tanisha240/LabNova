import { Router } from 'express';
import { z } from 'zod';
import { Maintenance } from '../models/Maintenance.js';
import { Computer } from '../models/Computer.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { notify } from '../services/notificationService.js';
import { handleComputerUnavailable, logActivity } from '../services/operationsService.js';

const router = Router();
router.use(protect, allowRoles('owner', 'admin'));

const STATUSES = ['open', 'in_progress', 'completed'];
const populateRecord = (q) => q
  .populate('computer', 'computerNumber processor ramGB storageGB operatingSystem status')
  .populate('lab', 'name');
const ownRecord = (req, record) => req.user.role === 'admin' || String(record.owner) === String(req.user._id);
const parseDate = (value, label = 'maintenance date') => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new AppError(`Invalid ${label}`, 400);
  return d;
};

// Maintenance history (owner: own records, admin: all), optional lab/computer/status filters.
router.get('/', asyncHandler(async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { owner: req.user._id };
  const { lab, computer, status } = req.query;
  if (status) {
    if (!STATUSES.includes(status)) throw new AppError('Invalid maintenance status', 400);
    filter.status = status;
  }
  if (lab) filter.lab = lab;
  if (computer) filter.computer = computer;
  const rows = await Maintenance.find(filter)
    .populate('computer', 'computerNumber processor ramGB storageGB operatingSystem status')
    .populate('lab', 'name')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: rows });
}));

// Open a maintenance record: computer becomes "under maintenance" and affected bookings are
// automatically reallocated when a free replacement exists (otherwise the owner is alerted).
router.post('/', asyncHandler(async (req, res) => {
  const d = z.object({
    computer: z.string().min(1, 'Computer is required'),
    issue: z.string().trim().min(1, 'Issue description is required'),
    maintenanceDate: z.string().optional(),
    technician: z.string().optional(),
    repairCost: z.coerce.number().min(0).optional(),
    notes: z.string().optional(),
    scheduledAt: z.string().optional()
  }).parse(req.body);
  const computer = await Computer.findById(d.computer).populate('lab');
  if (!computer) throw new AppError('Computer not found', 404);
  if (req.user.role !== 'admin' && String(computer.lab.owner) !== String(req.user._id)) throw new AppError('Not your computer', 403);

  const record = await Maintenance.create({
    lab: computer.lab._id, computer: computer._id, owner: computer.lab.owner,
    issue: d.issue,
    maintenanceDate: d.maintenanceDate ? parseDate(d.maintenanceDate) : new Date(),
    technician: d.technician ? d.technician.trim() : undefined,
    repairCost: d.repairCost ?? 0,
    notes: d.notes ? d.notes.trim() : undefined,
    scheduledAt: d.scheduledAt ? parseDate(d.scheduledAt, 'scheduled date') : undefined
  });

  computer.status = 'maintenance';
  await computer.save();
  const affected = await handleComputerUnavailable(computer, { actor: req.user, reason: 'maintenance' });

  await logActivity({
    type: 'maintenance_created',
    message: `Maintenance opened for computer ${computer.computerNumber} at ${computer.lab.name}: ${record.issue}.`,
    lab: computer.lab._id, owner: computer.lab.owner, computer: computer._id, actor: req.user,
    meta: { maintenance: record._id, reassigned: affected.reassigned.length, needsAttention: affected.needsAttention.length }
  });
  await notify(record.owner, {
    title: 'Computer under maintenance',
    message: `${computer.computerNumber} at ${computer.lab.name} is under maintenance (${record.issue}). `
      + `${affected.reassigned.length} booking(s) reallocated automatically, ${affected.needsAttention.length} need attention.`,
    link: '/owner/maintenance', type: 'maintenance', dedupeKey: `maint:${record._id}:created`
  });

  res.status(201).json({ success: true, data: await populateRecord(Maintenance.findById(record._id)), affected });
}));

// Update maintenance status / details. Completing the last open record marks the computer available.
router.patch('/:id', asyncHandler(async (req, res) => {
  const record = await Maintenance.findById(req.params.id).populate('computer').populate('lab', 'name');
  if (!record) throw new AppError('Record not found', 404);
  if (!ownRecord(req, record)) throw new AppError('Not your record', 403);
  if (!STATUSES.includes(req.body.status)) throw new AppError('Status must be open, in_progress or completed', 400);

  if (req.body.issue !== undefined) {
    const issue = String(req.body.issue).trim();
    if (issue) record.issue = issue;
  }
  if (req.body.technician !== undefined) record.technician = String(req.body.technician).trim();
  if (req.body.notes !== undefined) record.notes = String(req.body.notes).trim();
  if (req.body.repairCost !== undefined) {
    const cost = Number(req.body.repairCost);
    if (!Number.isFinite(cost) || cost < 0) throw new AppError('repairCost must be a non-negative number', 400);
    record.repairCost = cost;
  }
  if (req.body.maintenanceDate !== undefined) record.maintenanceDate = parseDate(req.body.maintenanceDate);

  const status = req.body.status;
  const computer = record.computer;
  const compName = computer?.computerNumber || 'Computer';
  const labName = record.lab?.name || 'the lab';
  const prevStatus = record.status;
  record.status = status;
  let affected = { reassigned: [], needsAttention: [] };

  if (status === 'completed') {
    record.completedAt = record.completedAt || new Date();
    await record.save();
    const otherOpen = await Maintenance.exists({ computer: computer._id, status: { $ne: 'completed' }, _id: { $ne: record._id } });
    if (!otherOpen && computer.status === 'maintenance') {
      computer.status = 'available';
      await computer.save();
    }
    await logActivity({
      type: 'maintenance_completed',
      message: `Maintenance completed for computer ${compName} at ${labName}. Computer is ${otherOpen ? 'still under another open record' : 'available'}.`,
      lab: record.lab?._id || record.lab, owner: record.owner, computer: computer._id, actor: req.user,
      meta: { maintenance: record._id }
    });
    await notify(record.owner, {
      title: 'Maintenance completed',
      message: `Maintenance for computer ${compName} at ${labName} is completed.`,
      link: '/owner/maintenance', type: 'maintenance', dedupeKey: `maint:${record._id}:completed`
    });
  } else {
    await record.save();
    if (computer && computer.status !== 'maintenance') {
      computer.status = 'maintenance';
      await computer.save();
      affected = await handleComputerUnavailable(computer, { actor: req.user, reason: 'maintenance' });
    }
    await logActivity({
      type: 'maintenance_updated',
      message: `Maintenance for computer ${compName} at ${labName} is now ${status}.`,
      lab: record.lab?._id || record.lab, owner: record.owner, computer: computer?._id, actor: req.user,
      meta: { maintenance: record._id, from: prevStatus, to: status }
    });
    await notify(record.owner, {
      title: `Maintenance ${status}`,
      message: `Maintenance for computer ${compName} is now ${status}.`,
      link: '/owner/maintenance', type: 'maintenance', dedupeKey: `maint:${record._id}:${status}`
    });
  }

  res.json({ success: true, data: await populateRecord(Maintenance.findById(record._id)), affected });
}));

export default router;
