import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Review } from '../models/Review.js';
import { Booking } from '../models/Booking.js';
import { ComputerLab } from '../models/ComputerLab.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { notify } from '../services/notificationService.js';
import { AppError } from '../utils/AppError.js';

const router = Router();
const visible = { status: { $ne: 'hidden' } };

// Public reviews for a lab (hidden/moderated reviews are excluded).
router.get('/lab/:labId', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await Review.find({ lab: req.params.labId, ...visible }).populate('user', 'name').sort({ createdAt: -1 }) });
}));

router.get('/mine', protect, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await Review.find({ user: req.user._id }).populate('lab', 'name').sort({ createdAt: -1 }) });
}));

// Lab owner review management: list reviews for owned labs with optional lab/status filters.
router.get('/owner', protect, allowRoles('owner', 'admin'), asyncHandler(async (req, res) => {
  const ids = await ComputerLab.find(req.user.role === 'admin' ? {} : { owner: req.user._id }).distinct('_id');
  const filter = { lab: { $in: ids } };
  if (req.query.lab) {
    if (!ids.map(String).includes(String(req.query.lab))) throw new AppError('Lab not found', 404);
    filter.lab = req.query.lab;
  }
  const reviews = await Review.find(filter).populate('user', 'name').populate('lab', 'name').sort({ createdAt: -1 });
  const published = reviews.filter((r) => r.status !== 'hidden');
  const average = published.length ? Math.round((published.reduce((s, r) => s + r.rating, 0) / published.length) * 10) / 10 : 0;
  res.json({ success: true, data: reviews, summary: { average, count: published.length, total: reviews.length } });
}));

router.post('/', protect, allowRoles('user'), asyncHandler(async (req, res) => {
  const body = z.object({
    bookingId: z.string().min(1, 'Booking is required'),
    rating: z.coerce.number().int().min(1, 'Rating must be between 1 and 5').max(5, 'Rating must be between 1 and 5'),
    comment: z.string().trim().max(1000, 'Review must be 1000 characters or fewer').optional()
  }).parse(req.body);
  if (!mongoose.isValidObjectId(body.bookingId)) throw new AppError('Only completed bookings can be reviewed', 403);
  const b = await Booking.findOne({ _id: body.bookingId, user: req.user._id, status: 'completed' }).populate('lab', 'name owner');
  if (!b) throw new AppError('Only your completed bookings can be reviewed', 403);
  const existing = await Review.findOne({ booking: b._id });
  if (existing) throw new AppError('You have already reviewed this booking', 409);
  const review = await Review.create({ booking: b._id, lab: b.lab._id, user: req.user._id, rating: body.rating, comment: body.comment || '' });
  await notify(b.lab.owner, {
    title: 'New review received',
    message: `${req.user.name} rated ${b.lab.name} ${body.rating}/5${body.comment ? `: "${body.comment.slice(0, 120)}"` : '.'}`,
    link: '/owner/reviews', type: 'review'
  });
  res.status(201).json({ success: true, data: review });
}));

export default router;
