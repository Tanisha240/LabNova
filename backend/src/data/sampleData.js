// DEMO DATA ONLY. Deterministic sample booking history used when real history is insufficient.
import { addDays, dayOfWeek } from '../services/analytics.js';
export const SAMPLE_LABS = [
  { id: 'demo-a', name: 'Demo Lab A (sample)', inService: 20 }, { id: 'demo-b', name: 'Demo Lab B (sample)', inService: 30 }, { id: 'demo-c', name: 'Demo Lab C (sample)', inService: 40 }
];
const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const WEEKDAY_WEIGHT = [0.5, 1.2, 1.0, 1.1, 1.3, 1.5, 1.8]; // Sun..Sat
const SLOTS = [['09:00', '11:00'], ['10:00', '12:00'], ['10:00', '13:00'], ['12:00', '14:00'], ['14:00', '16:00'], ['14:00', '17:00'], ['16:00', '18:00']];
const SLOT_WEIGHT = [1, 3, 2, 1, 3, 2, 1];
export function generateSampleBookings(today, days = 120) {
  const rnd = lcg(20260101), out = [];
  const pickSlot = () => { let r = rnd() * SLOT_WEIGHT.reduce((a, b) => a + b, 0); for (let i = 0; i < SLOTS.length; i++) { r -= SLOT_WEIGHT[i]; if (r <= 0) return SLOTS[i]; } return SLOTS[0]; };
  for (let i = days; i >= 0; i--) {
    const date = addDays(today, -i), growth = 1 + (days - i) / (days * 4); // gentle growth over time
    SAMPLE_LABS.forEach((lab, li) => {
      const n = Math.round(WEEKDAY_WEIGHT[dayOfWeek(date)] * (li === 1 ? 2.2 : li === 0 ? 1.4 : 1.0) * growth * (0.7 + rnd() * 0.6));
      for (let k = 0; k < n; k++) { const [startTime, endTime] = pickSlot(); const r = rnd();
        out.push({ lab: lab.id, date, startTime, endTime, quantity: 3 + Math.floor(rnd() * 10), status: r < 0.08 ? 'cancelled' : i === 0 ? 'confirmed' : 'completed' }); }
    });
  }
  return out;
}
