import { Router } from 'express';
import { Notification } from '../models/Notification.js';
import { protect } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ensureUpcomingReminders } from '../services/notificationService.js';
const router = Router(); router.use(protect);
router.get('/', asyncHandler(async (req, res) => {
  // Smart reminders (within 24h) are generated once per booking, deduplicated in the database.
  try { await ensureUpcomingReminders(req.user); } catch (err) { console.error('Reminder check failed:', err.message); }
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 200);
  const filter = { recipient: req.user._id };
  if (req.query.unread === 'true') filter.read = false;
  const [data, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).limit(limit),
    Notification.countDocuments({ recipient: req.user._id, read: false })
  ]);
  res.json({ success: true, data, unread });
}));
router.patch('/read-all', asyncHandler(async (req, res) => {
  await Notification.updateMany({ recipient: req.user._id, read: false }, { read: true });
  res.json({ success: true, message: 'All notifications marked as read' });
}));
router.patch('/:id/read', asyncHandler(async (req, res) => {
  const n = await Notification.findOneAndUpdate({ _id: req.params.id, recipient: req.user._id }, { read: true }, { new: true });
  if (!n) return res.status(404).json({ success: false, message: 'Notification not found' });
  res.json({ success: true, data: n });
}));
export default router;
