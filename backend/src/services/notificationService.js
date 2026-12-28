import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { Booking } from '../models/Booking.js';
import { localNow, addDaysStr, dateTimeMs } from '../utils/time.js';

// Central helper so notifications are only created through one place.
export async function notify(recipient, { title, message, link, type = 'general', dedupeKey }) {
  if (!recipient) return null;
  try {
    if (dedupeKey) {
      const existing = await Notification.findOne({ dedupeKey }).lean();
      if (existing) return existing;
    }
    const doc = { recipient, title, message, link, type };
    if (dedupeKey) doc.dedupeKey = dedupeKey;
    return await Notification.create(doc);
  } catch (err) {
    if (err?.code === 11000) return null; // duplicate reminder created concurrently
    console.error('Notification failed:', err.message);
    return null;
  }
}

export async function notifyAdmins(payload) {
  const admins = await User.find({ role: 'admin', active: true }).select('_id').lean();
  await Promise.all(admins.map((a) => notify(a._id, payload)));
}

// Smart reminders: created once per booking/recipient when the start is within the next 24 hours.
// Called when a user reads their notifications, so no background worker is needed.
export async function ensureUpcomingReminders(user) {
  if (!user || !['user', 'owner'].includes(user.role)) return;
  const now = Date.now();
  const { date: today } = localNow();
  const dates = [today, addDaysStr(today, 1)];
  const filter = user.role === 'user'
    ? { user: user._id, status: 'confirmed', date: { $in: dates } }
    : { owner: user._id, status: 'confirmed', date: { $in: dates } };
  const bookings = await Booking.find(filter).populate('lab', 'name').select('lab date startTime endTime');
  for (const b of bookings) {
    const start = dateTimeMs(b.date, b.startTime);
    if (start <= now || start > now + 24 * 60 * 60 * 1000) continue;
    const dedupeKey = `upcoming:${user._id}:${b._id}`;
    const labName = b.lab?.name || 'your lab';
    if (user.role === 'user') {
      await notify(user._id, {
        title: 'Upcoming booking reminder',
        message: `Your booking for ${labName} starts on ${b.date} at ${b.startTime}.`,
        link: `/bookings/${b._id}`, type: 'booking', dedupeKey
      });
    } else {
      await notify(user._id, {
        title: 'Upcoming reservation',
        message: `${labName} has an upcoming reservation on ${b.date}, ${b.startTime}–${b.endTime}.`,
        link: '/owner/bookings', type: 'booking', dedupeKey
      });
    }
  }
}
