import { Router } from 'express';
import { z } from 'zod';
import { ComputerLab } from '../models/ComputerLab.js';
import { Computer } from '../models/Computer.js';
import { Review } from '../models/Review.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { notify, notifyAdmins } from '../services/notificationService.js';
import jwt from 'jsonwebtoken';
const router = Router();
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // prevent regex injection

// Strict price validation: accepts numeric strings, rejects blank/NaN/Infinity/negative values.
const priceField = (label) => z.preprocess((v) => {
  if (v === null) return undefined;
  if (typeof v === 'string') { const t = v.trim(); return t === '' ? undefined : Number(t); }
  return v;
}, z.number({ error: `${label} must be a number` })
  .refine((n) => Number.isFinite(n), `${label} must be a finite number`)
  .min(0, `${label} cannot be negative`)
  .max(1000000, `${label} is too large`));

// Optional price (daily rate): blank or null clears the value; any other input must be a valid number.
const optionalPriceField = (label) => z.preprocess((v) => {
  if (v === null) return undefined;
  if (typeof v === 'string') { const t = v.trim(); return t === '' ? undefined : Number(t); }
  return v;
}, z.number({ error: `${label} must be a number` })
  .refine((n) => Number.isFinite(n), `${label} must be a finite number`)
  .min(0, `${label} cannot be negative`)
  .max(1000000, `${label} is too large`).optional());

const pricingSchema = z.object({
  hourlyRate: priceField('Hourly rate'),
  dailyRate: optionalPriceField('Daily rate')
});

const labSchema = z.object({
  name: z.string().min(2), institutionName: z.string().min(2), description: z.string().optional(),
  address: z.string().min(4), city: z.string().min(2), state: z.string().optional(), pincode: z.string().optional(),
  hourlyRate: priceField('Hourly rate'), dailyRate: optionalPriceField('Daily rate'),
  facilities: z.array(z.string()).optional(), images: z.array(z.string().url()).max(6).optional(),
  operatingHours: z.object({ open: z.string().regex(/^\d{2}:\d{2}$/), close: z.string().regex(/^\d{2}:\d{2}$/) }).optional()
});

// Public discovery: city, q, price range, capacity, availability, sort
router.get('/', asyncHandler(async (req, res) => {
  const { city, q, minPrice, maxPrice, minCapacity, available, sort } = req.query;
  const filter = { verificationStatus: 'approved', active: true };
  if (city) filter.city = new RegExp(esc(city), 'i');
  if (q) { const r = new RegExp(esc(q), 'i'); filter.$or = [{ name: r }, { institutionName: r }, { city: r }, { facilities: r }]; }
  if (minPrice || maxPrice) filter.hourlyRate = { ...(minPrice ? { $gte: Number(minPrice) } : {}), ...(maxPrice ? { $lte: Number(maxPrice) } : {}) };
  const sorts = { price_asc: { hourlyRate: 1 }, price_desc: { hourlyRate: -1 }, newest: { createdAt: -1 } };
  const labs = await ComputerLab.find(filter).sort(sorts[sort] || sorts.newest).limit(100);
  const counts = await Computer.aggregate([{ $match: { lab: { $in: labs.map(l => l._id) } } }, { $group: { _id: '$lab', total: { $sum: 1 }, available: { $sum: { $cond: [{ $eq: ['$status', 'available'] }, 1, 0] } } } }]);
  const map = new Map(counts.map(c => [String(c._id), c]));
  let data = labs.map(l => ({ ...l.toObject(), capacity: map.get(String(l._id))?.total || 0, availableComputers: map.get(String(l._id))?.available || 0 }));
  if (minCapacity) data = data.filter(l => l.capacity >= Number(minCapacity));
  if (available === 'true') data = data.filter(l => l.availableComputers > 0);
  res.json({ success: true, data });
}));

router.get('/stats', asyncHandler(async (req, res) => {
  const [labs, computers] = await Promise.all([ComputerLab.countDocuments({ verificationStatus: 'approved', active: true }), Computer.countDocuments()]);
  res.json({ success: true, data: { labs, computers } });
}));

router.get('/mine', protect, allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await ComputerLab.find(req.user.role === 'admin' ? {} : { owner: req.user._id }).sort({ createdAt: -1 }) });
}));

router.post('/', protect, allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const data = labSchema.parse(req.body);
  const lab = await ComputerLab.create({ ...data, owner: req.user._id });
  if (req.user.role !== 'admin') {
    await notifyAdmins({ title: 'New lab registration — approval needed', message: `${req.user.name} submitted "${lab.name}" in ${lab.city} for approval.`, link: '/admin/labs', type: 'lab' });
  }
  res.status(201).json({ success: true, data: lab });
}));

// Edit: owner of the lab (or admin). Edits by owners send a lab back to review only if rejected.
router.patch('/:id', protect, allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const lab = await ComputerLab.findById(req.params.id);
  if (!lab) throw new AppError('Lab not found', 404);
  if (req.user.role !== 'admin' && String(lab.owner) !== String(req.user._id)) throw new AppError('You do not own this lab', 403);
  Object.assign(lab, labSchema.partial().parse(req.body));
  let resubmitted = false;
  if (req.user.role === 'owner' && lab.verificationStatus === 'rejected') { lab.verificationStatus = 'pending'; resubmitted = true; }
  await lab.save();
  if (resubmitted) await notifyAdmins({ title: 'Lab resubmitted for approval', message: `"${lab.name}" in ${lab.city} was updated and needs review.`, link: '/admin/labs', type: 'lab' });
  res.json({ success: true, data: lab });
}));

// Phase 6 pricing management: owners (or admins) update hourly / optional daily rental rates.
// Changes affect only new bookings; existing bookings keep their confirmed amount.
router.patch('/:id/pricing', protect, allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const lab = await ComputerLab.findById(req.params.id);
  if (!lab) throw new AppError('Lab not found', 404);
  if (req.user.role !== 'admin' && String(lab.owner) !== String(req.user._id)) throw new AppError('You do not own this lab', 403);
  const body = req.body || {};
  const parsed = pricingSchema.parse(body);
  lab.hourlyRate = parsed.hourlyRate;
  if (Object.prototype.hasOwnProperty.call(body, 'dailyRate')) {
    lab.dailyRate = parsed.dailyRate === undefined ? undefined : parsed.dailyRate;
  }
  await lab.save();
  res.json({ success: true, message: 'Pricing updated. New rates apply to new bookings only.', data: lab });
}));

router.patch('/:id/approval', protect, allowRoles('admin'), asyncHandler(async (req, res) => {
  if (!['approved', 'rejected'].includes(req.body.status)) throw new AppError('Invalid status');
  const lab = await ComputerLab.findByIdAndUpdate(req.params.id, { verificationStatus: req.body.status }, { new: true });
  if (!lab) throw new AppError('Lab not found', 404);
  await notify(lab.owner, {
    title: lab.verificationStatus === 'approved' ? 'Lab approved' : 'Lab rejected',
    message: lab.verificationStatus === 'approved' ? `"${lab.name}" is now approved and visible to users.` : `"${lab.name}" was not approved. Update the details and resubmit for review.`,
    link: '/owner/labs', type: 'lab'
  });
  res.json({ success: true, data: lab });
}));

// Detail: public for approved labs; owner/admin can also open their pending lab (optional token).
router.get('/:id', asyncHandler(async (req, res) => {
  let viewer = null;
  try { const t = req.headers.authorization?.slice(7); if (t) viewer = jwt.verify(t, process.env.JWT_SECRET); } catch { /* anonymous */ }
  const lab = await ComputerLab.findById(req.params.id);
  const visible = lab && lab.active && (lab.verificationStatus === 'approved' || viewer?.role === 'admin' || String(lab.owner) === String(viewer?.sub));
  if (!visible) throw new AppError('Computer lab not found', 404);
  const [computers, rating] = await Promise.all([
    Computer.find({ lab: lab._id }).select('computerNumber processor ramGB storageGB operatingSystem installedSoftware status').sort({ computerNumber: 1 }),
    Review.aggregate([{ $match: { lab: lab._id, status: { $ne: 'hidden' } } }, { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }])
  ]);
  res.json({ success: true, data: lab, computers, rating: rating[0] ? { average: Math.round(rating[0].avg * 10) / 10, count: rating[0].count } : { average: 0, count: 0 } });
}));
export { pricingSchema, labSchema };
export default router;
