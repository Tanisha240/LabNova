import { Router } from 'express';
import { ComputerLab } from '../models/ComputerLab.js';
import { Computer } from '../models/Computer.js';
import { Booking } from '../models/Booking.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { buildAnalytics, dataQuality, addDays, ACTIVE_STATUSES } from '../services/analytics.js';
import { generateSampleBookings, SAMPLE_LABS } from '../data/sampleData.js';
const router = Router(); router.use(protect);
const offset = () => { const m = /^([+-])(\d{2}):(\d{2})$/.exec(process.env.BOOKING_UTC_OFFSET || '+05:30'); return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 330; };
const nowParts = () => { const iso = new Date(Date.now() + offset() * 60000).toISOString(); return { today: iso.slice(0, 10), nowTime: iso.slice(11, 16) }; };
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

async function loadReal(ownerId, today) {
  const labFilter = { verificationStatus: 'approved', active: true, ...(ownerId && { owner: ownerId }) };
  const labs = await ComputerLab.find(labFilter).select('name operatingHours');
  const ids = labs.map((l) => l._id);
  const inService = new Map((await Computer.aggregate([{ $match: { lab: { $in: ids }, status: { $nin: ['maintenance', 'offline'] } } }, { $group: { _id: '$lab', n: { $sum: 1 } } }])).map((r) => [String(r._id), r.n]));
  const bookings = await Booking.find({ lab: { $in: ids }, date: { $gte: addDays(today, -120) } }).select('lab date startTime endTime quantity status').limit(50000).lean();
  return { bookings: bookings.map((b) => ({ ...b, lab: String(b.lab) })),
    labs: labs.map((l) => ({ id: String(l._id), name: l.name, inService: inService.get(String(l._id)) || 0, ...(l.operatingHours?.open && l.operatingHours?.close && { open: toMin(l.operatingHours.open), close: toMin(l.operatingHours.close) }) })) };
}
/** mode: auto (real if enough history, otherwise labelled sample), real, sample */
async function respond(req, res, ownerId) {
  const mode = ['auto', 'real', 'sample'].includes(req.query.mode) ? req.query.mode : 'auto';
  const { today, nowTime } = nowParts();
  const real = await loadReal(ownerId, today);
  const realQuality = dataQuality(real.bookings.filter((b) => ACTIVE_STATUSES.includes(b.status) && b.date <= today));
  const useSample = mode === 'sample' || (mode === 'auto' && !realQuality.sufficient);
  const input = useSample ? { bookings: generateSampleBookings(today), labs: SAMPLE_LABS } : real;
  const analytics = buildAnalytics({ ...input, today, nowTime });
  res.json({ success: true, data: { source: useSample ? 'sample' : 'real', isDemo: useSample, forecastReliable: useSample ? false : realQuality.sufficient, realDataQuality: realQuality,
    notice: useSample ? 'DEMO DATA: your real booking history is not large enough yet (needs 20+ bookings on 14+ different days), so these charts and predictions use generated sample data. They say nothing about your real demand.' : (realQuality.sufficient ? null : 'Not enough real history: forecast values below are rough and unreliable.'),
    today, generatedAt: new Date().toISOString(), ...analytics } });
}
router.get('/owner', allowRoles('owner'), asyncHandler((req, res) => respond(req, res, req.user._id)));
router.get('/admin', allowRoles('admin'), asyncHandler((req, res) => respond(req, res, null)));

// User portal: lab suggestions from the user's own cities and recent platform popularity (no AI claims).
router.get('/suggestions', allowRoles('user'), asyncHandler(async (req, res) => {
  const { today } = nowParts();
  const mine = await Booking.find({ user: req.user._id }).populate('lab', 'city').select('lab').limit(200);
  const myCities = [...new Set(mine.map((b) => b.lab?.city?.toLowerCase()).filter(Boolean))];
  const pop = await Booking.aggregate([{ $match: { date: { $gte: addDays(today, -90) }, status: { $in: ACTIVE_STATUSES } } }, { $group: { _id: '$lab', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 20 }]);
  const popMap = new Map(pop.map((p) => [String(p._id), p.n]));
  const labs = await ComputerLab.find({ verificationStatus: 'approved', active: true }).select('name city hourlyRate institutionName totalComputers images').limit(200);
  const scored = labs.map((l) => { const inCity = myCities.includes(l.city.toLowerCase()), n = popMap.get(String(l._id)) || 0;
    const reason = inCity && n ? `In ${l.city}, where you have booked before — and popular recently` : inCity ? `In ${l.city}, where you have booked before` : n ? 'Popular on LabNova in the last 90 days' : 'Recently listed';
    return { id: l._id, name: l.name, city: l.city, institutionName: l.institutionName, hourlyRate: l.hourlyRate, totalComputers: l.totalComputers, reason, score: (inCity ? 100 : 0) + n }; })
    .sort((a, b) => b.score - a.score).slice(0, 6).map(({ score, ...r }) => r);
  res.json({ success: true, data: scored });
}));
export default router;
