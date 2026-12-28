// Pure analytics + demand-prediction logic. No database access here, so it is easy to test.
// Method: weekday-average forecast with a clamped recent-trend factor. It is a simple statistical
// estimate from booking history, NOT a machine-learning model, and it reports no accuracy percentage.
export const ACTIVE_STATUSES = ['pending', 'confirmed', 'completed'];
export const DEFAULT_OPEN = 9 * 60, DEFAULT_CLOSE = 18 * 60; // assumed when a lab has no operating hours
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MIN = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const round1 = (n) => Math.round(n * 10) / 10;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const dayMs = 86400000;
const toUtc = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const addDays = (s, n) => new Date(toUtc(s) + n * dayMs).toISOString().slice(0, 10);
export const dayOfWeek = (s) => new Date(toUtc(s)).getUTCDay();
export const diffDays = (a, b) => Math.round((toUtc(a) - toUtc(b)) / dayMs);
const weekStart = (s) => addDays(s, -((dayOfWeek(s) + 6) % 7)); // Monday
const monthKey = (s) => s.slice(0, 7);
const hourLabel = (h) => `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`;

export function dataQuality(active) {
  const days = new Set(active.map((b) => b.date));
  const dates = [...days].sort();
  const spanDays = dates.length ? diffDays(dates[dates.length - 1], dates[0]) + 1 : 0;
  let level = 'insufficient';
  if (active.length >= 20 && days.size >= 14) level = spanDays >= 112 ? 'high' : spanDays >= 56 ? 'medium' : 'low';
  return { activeBookings: active.length, distinctDays: days.size, spanDays, level, sufficient: level !== 'insufficient' };
}

/** bookings: [{lab,date,startTime,endTime,quantity,status}], labs: [{id,name,inService,open?,close?}] */
export function buildAnalytics({ bookings, labs, today, nowTime = '12:00' }) {
  const byStatus = {}; bookings.forEach((b) => { byStatus[b.status] = (byStatus[b.status] || 0) + 1; });
  const active = bookings.filter((b) => ACTIVE_STATUSES.includes(b.status));
  const history = active.filter((b) => b.date <= today);
  const upcoming = active.filter((b) => b.date > today);
  const quality = dataQuality(history);
  const labMap = new Map(labs.map((l) => [String(l.id), l]));
  const hoursOf = (b) => Math.max(0, (MIN(b.endTime) - MIN(b.startTime)) / 60);
  const qty = (b) => b.quantity || 1;

  // ---- trends (history only) ----
  const count = (arr, keyFn, keys) => { const m = Object.fromEntries(keys.map((k) => [k, 0])); arr.forEach((b) => { const k = keyFn(b); if (k in m) m[k] += 1; }); return keys.map((k) => ({ key: k, value: m[k] })); };
  const dayKeys = Array.from({ length: 30 }, (_, i) => addDays(today, i - 29));
  const daily = count(history, (b) => b.date, dayKeys).map((d) => ({ label: d.key.slice(5), full: d.key, value: d.value }));
  const thisWeek = weekStart(today);
  const weekKeys = Array.from({ length: 12 }, (_, i) => addDays(thisWeek, (i - 11) * 7));
  const weekly = count(history, (b) => weekStart(b.date), weekKeys).map((d) => ({ label: d.key.slice(5), full: `Week of ${d.key}`, value: d.value }));
  const monthKeys = []; { let [y, m] = today.split('-').map(Number); for (let i = 0; i < 6; i++) { monthKeys.unshift(`${y}-${String(m).padStart(2, '0')}`); m -= 1; if (m === 0) { m = 12; y -= 1; } } }
  const monthly = count(history, (b) => monthKey(b.date), monthKeys).map((d) => ({ label: d.key, full: d.key, value: d.value }));

  // ---- hours ----
  const hourlyComputers = Array(24).fill(0);
  history.forEach((b) => { for (let h = Math.floor(MIN(b.startTime) / 60); h < Math.ceil(MIN(b.endTime) / 60); h++) if (h >= 0 && h < 24) hourlyComputers[h] += qty(b); });
  const hourly = hourlyComputers.map((v, h) => ({ label: String(h).padStart(2, '0'), full: hourLabel(h), value: v }));
  const peakHours = hourly.filter((h) => h.value > 0).sort((a, b) => b.value - a.value).slice(0, 3).map((h) => h.full);

  // ---- weekday averages, daily peak concurrency ----
  const firstDate = history.length ? history.map((b) => b.date).sort()[0] : today;
  const lookbackStart = diffDays(today, firstDate) + 1 > 56 ? addDays(today, -55) : firstDate;
  const windowDays = diffDays(today, lookbackStart) + 1;
  const occurrences = Array(7).fill(0); for (let i = 0; i < windowDays; i++) occurrences[dayOfWeek(addDays(lookbackStart, i))] += 1;
  const win = history.filter((b) => b.date >= lookbackStart);
  const dowTotals = Array(7).fill(0); win.forEach((b) => { dowTotals[dayOfWeek(b.date)] += 1; });
  const perDay = new Map(); win.forEach((b) => { if (!perDay.has(b.date)) perDay.set(b.date, Array(24).fill(0)); const arr = perDay.get(b.date); for (let h = Math.floor(MIN(b.startTime) / 60); h < Math.ceil(MIN(b.endTime) / 60); h++) if (h >= 0 && h < 24) arr[h] += qty(b); });
  const peakTotals = Array(7).fill(0); perDay.forEach((arr, date) => { peakTotals[dayOfWeek(date)] += Math.max(...arr); });
  const dowAvg = dowTotals.map((t, d) => (occurrences[d] ? t / occurrences[d] : 0));
  const dowPeakAvg = peakTotals.map((t, d) => (occurrences[d] ? t / occurrences[d] : 0));
  const byWeekday = dowAvg.map((v, d) => ({ label: DAY_NAMES[d].slice(0, 3), full: DAY_NAMES[d], value: round1(v) }));

  // ---- trend factor: last 28 days vs the 28 before (only with >= 56 days of history) ----
  let trendFactor = 1;
  if (quality.spanDays >= 56) { const recent = history.filter((b) => b.date > addDays(today, -28)).length, prev = history.filter((b) => b.date <= addDays(today, -28) && b.date > addDays(today, -56)).length; if (prev > 0) trendFactor = clamp(recent / prev, 0.7, 1.3); }
  const inServiceTotal = labs.reduce((s, l) => s + (l.inService || 0), 0);
  const meanAvg = dowAvg.reduce((a, b) => a + b, 0) / 7;
  const forecast = Array.from({ length: 14 }, (_, i) => {
    const date = addDays(today, i + 1), d = dayOfWeek(date);
    const expected = dowAvg[d] * trendFactor, peak = Math.round(dowPeakAvg[d] * trendFactor);
    const level = meanAvg === 0 ? 'normal' : expected > meanAvg * 1.25 ? 'high' : expected < meanAvg * 0.6 ? 'low' : 'normal';
    return { date, day: DAY_NAMES[d], expectedBookings: round1(expected), expectedComputersPeak: peak, level, overCapacity: inServiceTotal > 0 && peak > inServiceTotal };
  });
  const next7 = forecast.slice(0, 7);
  const rank = byWeekday.map((d, i) => ({ ...d, i })).sort((a, b) => b.value - a.value);
  const prediction = {
    expectedBookingsNext7Days: round1(next7.reduce((s, f) => s + f.expectedBookings, 0)),
    highDemandDays: [...new Set(forecast.filter((f) => f.level === 'high').map((f) => f.day))],
    lowDemandDays: [...new Set(forecast.filter((f) => f.level === 'low').map((f) => f.day))],
    popularDays: meanAvg === 0 ? [] : rank.slice(0, 2).filter((d) => d.value > 0).map((d) => d.full),
    expectedComputersPeakNext7Days: Math.max(0, ...next7.map((f) => f.expectedComputersPeak)),
    trendFactor: round1(trendFactor * 100) / 100, trendNote: trendFactor === 1 ? 'No trend adjustment (not enough history or flat demand).' : trendFactor > 1 ? 'Recent weeks are busier than the weeks before.' : 'Recent weeks are quieter than the weeks before.'
  };

  // ---- utilization (last 30 days) ----
  const util30 = history.filter((b) => b.date >= dayKeys[0]);
  const hoursPerDay = (l) => ((l.close ?? DEFAULT_CLOSE) - (l.open ?? DEFAULT_OPEN)) / 60;
  const labStats = labs.map((l) => {
    const mine = util30.filter((b) => String(b.lab) === String(l.id)), mine90 = history.filter((b) => String(b.lab) === String(l.id) && b.date > addDays(today, -90));
    const booked = mine.reduce((s, b) => s + hoursOf(b) * qty(b), 0), avail = l.inService * hoursPerDay(l) * 30;
    return { id: l.id, name: l.name, bookings90d: mine90.length, bookedComputerHours: round1(booked), availableComputerHours: round1(avail), utilizationPercent: avail > 0 ? round1(clamp((booked / avail) * 100, 0, 100)) : 0 };
  });
  const totalBooked = labStats.reduce((s, l) => s + l.bookedComputerHours, 0), totalAvail = labStats.reduce((s, l) => s + l.availableComputerHours, 0);
  const utilization = { percent: totalAvail > 0 ? round1(clamp((totalBooked / totalAvail) * 100, 0, 100)) : 0, bookedComputerHours: round1(totalBooked), availableComputerHours: round1(totalAvail), windowDays: 30, assumption: labs.some((l) => l.open === undefined) ? 'Labs without operating hours are assumed to be open 09:00–18:00.' : null };
  const topLabs = [...labStats].sort((a, b) => b.bookings90d - a.bookings90d || b.utilizationPercent - a.utilizationPercent);

  // ---- capacity today ----
  const now = MIN(nowTime);
  const capacity = labs.map((l) => { const todays = active.filter((b) => String(b.lab) === String(l.id) && b.date === today); const nowBooked = todays.filter((b) => MIN(b.startTime) <= now && MIN(b.endTime) > now).reduce((s, b) => s + qty(b), 0);
    return { id: l.id, name: l.name, inService: l.inService, bookedNow: Math.min(nowBooked, l.inService), availableNow: Math.max(0, l.inService - nowBooked), bookedToday: todays.reduce((s, b) => s + qty(b), 0) }; });

  // ---- rule-based insights ----
  const insights = [];
  if (quality.sufficient) {
    if (prediction.popularDays.length) insights.push(`${prediction.popularDays.join(' and ')} ${prediction.popularDays.length > 1 ? 'are' : 'is'} your busiest day${prediction.popularDays.length > 1 ? 's' : ''} on average.`);
    if (peakHours.length) insights.push(`Peak booking hours are ${peakHours.join(', ')}. Make sure computers are working and staff are available then.`);
    if (prediction.lowDemandDays.length) insights.push(`Demand is usually low on ${prediction.lowDemandDays.join(', ')}. Consider a discount or a maintenance window on those days.`);
    if (forecast.some((f) => f.overCapacity)) insights.push('Expected peak demand on some upcoming days is higher than the computers currently in service. Check maintenance status.');
    if (utilization.percent < 25) insights.push(`Utilization over the last 30 days is ${utilization.percent}%. Promoting your lab or adjusting prices may help.`);
    else if (utilization.percent > 75) insights.push(`Utilization over the last 30 days is ${utilization.percent}%. Demand is strong; adding computers or raising prices could be considered.`);
    if (prediction.trendFactor !== 1) insights.push(prediction.trendNote);
  } else insights.push('There is not enough real booking history for dependable insights yet (needs at least 20 bookings across 14 different days).');
  if (!labs.length) insights.length = 0, insights.push('No approved labs found for this scope.');

  return {
    totals: { allBookings: bookings.length, activeBookings: active.length, upcomingBookings: upcoming.length, byStatus },
    quality, trends: { daily, weekly, monthly }, hourly, peakHours, byWeekday, forecast, prediction, utilization, topLabs, capacity, insights,
    method: 'Weekday-average forecast adjusted by a recent-trend factor (clamped to 0.7–1.3). Simple statistics on booking history — not a machine-learning model, and no accuracy percentage is claimed.'
  };
}
