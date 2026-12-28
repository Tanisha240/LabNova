import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAnalytics, dataQuality, addDays, dayOfWeek } from '../src/services/analytics.js';
import { generateSampleBookings, SAMPLE_LABS } from '../src/data/sampleData.js';
import { answerRule } from '../src/services/chatbotEngine.js';

const today = '2026-12-16'; // Wednesday
const lab = { id: 'L1', name: 'Lab 1', inService: 10, open: 9 * 60, close: 17 * 60 };
const bk = (date, s, e, q, status = 'completed', l = 'L1') => ({ lab: l, date, startTime: s, endTime: e, quantity: q, status });

test('hand-checked numbers: totals, hours, utilization, capacity', () => {
  const bookings = [bk('2026-12-16', '10:00', '12:00', 4), bk('2026-12-15', '10:00', '11:00', 2), bk('2026-12-14', '14:00', '16:00', 5, 'cancelled'), bk('2026-12-20', '10:00', '12:00', 3, 'confirmed')];
  const r = buildAnalytics({ bookings, labs: [lab], today, nowTime: '10:30' });
  assert.equal(r.totals.allBookings, 4); assert.equal(r.totals.activeBookings, 3); assert.equal(r.totals.upcomingBookings, 1); assert.deepEqual(r.totals.byStatus, { completed: 2, cancelled: 1, confirmed: 1 });
  assert.equal(r.trends.daily.length, 30); assert.equal(r.trends.daily.at(-1).value, 1); assert.equal(r.trends.daily.at(-2).value, 1);
  assert.equal(r.hourly[10].value, 6); assert.equal(r.hourly[11].value, 4); assert.equal(r.hourly[14].value, 0); // cancelled + future excluded
  assert.equal(r.utilization.bookedComputerHours, 10); // 4*2 + 2*1
  assert.equal(r.utilization.availableComputerHours, 2400); // 10 pcs * 8h * 30 days
  assert.equal(r.utilization.percent, 0.4);
  assert.deepEqual(r.capacity[0], { id: 'L1', name: 'Lab 1', inService: 10, bookedNow: 4, availableNow: 6, bookedToday: 4 });
  assert.equal(r.quality.sufficient, false);
});
test('forecast values follow the weekday average', () => {
  const bookings = []; for (let w = 0; w < 8; w++) { const d = addDays('2026-10-26', w * 7); bookings.push(bk(d, '10:00', '12:00', 5), bk(d, '10:00', '11:00', 3)); }
  const r = buildAnalytics({ bookings, labs: [lab], today, nowTime: '09:00' });
  const monday = r.forecast.find((f) => f.day === 'Monday');
  const occurrences = [...Array(Math.round((Date.UTC(2026, 11, 16) - Date.UTC(2026, 9, 26)) / 86400000) + 1)].filter((_, i) => dayOfWeek(addDays('2026-10-26', i)) === 1).length;
  assert.equal(monday.expectedBookings, Math.round((16 / occurrences) * 10) / 10);
  assert.equal(monday.expectedComputersPeak, Math.round((8 * 8) / occurrences)); // peak concurrency 8 on each Monday
  assert.equal(r.forecast.find((f) => f.day === 'Tuesday').expectedBookings, 0);
  assert.equal(r.forecast.length, 14);
});
test('data quality thresholds', () => {
  assert.equal(dataQuality([]).level, 'insufficient');
  const many = Array.from({ length: 30 }, (_, i) => bk(addDays(today, -i), '10:00', '11:00', 1));
  assert.equal(dataQuality(many).level, 'low');
  assert.equal(dataQuality(many.slice(0, 19)).sufficient, false);
});
test('sample data is deterministic, labelled sample labs, and sufficient', () => {
  const a = generateSampleBookings(today), b = generateSampleBookings(today);
  assert.deepEqual(a, b); assert.ok(a.length > 300);
  assert.ok(SAMPLE_LABS.every((l) => /sample/i.test(l.name)));
  const r = buildAnalytics({ bookings: a, labs: SAMPLE_LABS, today });
  assert.equal(r.quality.level, 'high'); assert.ok(r.utilization.percent > 0 && r.utilization.percent <= 100);
  assert.ok(r.forecast.every((f) => f.expectedBookings >= 0));
  assert.ok(r.prediction.trendFactor >= 0.7 && r.prediction.trendFactor <= 1.3);
});
test('empty scope does not crash', () => {
  const r = buildAnalytics({ bookings: [], labs: [], today });
  assert.equal(r.totals.allBookings, 0); assert.equal(r.utilization.percent, 0); assert.equal(r.forecast.length, 14);
});

const data = { cities: async () => ['Surat', 'Ahmedabad'], searchLabs: async (f) => (f.city === 'Surat' ? [{ id: '1', name: 'Surat Lab', city: 'Surat', hourlyRate: 400, availableComputers: 5 }] : []), bookingSummary: async () => [{ status: 'pending', count: 2 }] };
const ask = (message, user = null) => answerRule({ message, user, data });
test('chatbot: FAQ, search, summary, unknown', async () => {
  assert.match((await ask('How do I book a lab?')).reply, /browse labs/i);
  assert.match((await ask('what is the cancellation policy')).reply, /cancel/i);
  const s = await ask('find labs in surat under 500'); assert.equal(s.labs.length, 1); assert.match(s.reply, /Surat/);
  assert.equal((await ask('labs in Ahmedabad')).labs.length, 0);
  assert.match((await ask('show my booking summary')).reply, /log in/i);
  assert.match((await ask('show my booking summary', { role: 'user', _id: 'u' })).reply, /2 pending/);
  const u = await ask('what is the weather on mars'); assert.match(u.reply, /do not have an answer/i); assert.ok(u.suggestions.length >= 3);
  assert.match((await ask('   ')).reply, /type a question/i);
  assert.match((await ask('hi')).reply, /Hello/);
  const dbDown = await answerRule({ message: 'labs in Surat', user: null, data: { ...data, cities: async () => { throw new Error('db'); } } });
  assert.match(dbDown.reply, /cannot look up/i);
  assert.match((await ask('how do I book a lab in Surat?')).reply, /browse labs/i);
  assert.equal((await ask('cheap labs in Surat')).labs.length, 1);
});
