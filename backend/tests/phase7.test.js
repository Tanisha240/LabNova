// Phase 7 unit + HTTP checks (no database needed). Run from backend/:
// node --test tests/phase7.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
process.env.JWT_SECRET = 'phase7_test_secret_12345';

const ops = await import('../src/services/operationsService.js');
const { newQrToken } = await import('../src/services/bookingService.js');
const { default: opsRoutes } = await import('../src/routes/ops.js');
const { default: maintenanceRoutes } = await import('../src/routes/maintenance.js');
const { default: bookingsRoutes } = await import('../src/routes/bookings.js');
const { errorHandler } = await import('../src/middleware/errors.js');
const { allowRoles } = await import('../src/middleware/auth.js');
const { dateTimeMs, offsetMinutes } = await import('../src/utils/time.js');

const withEnv = async (key, value, fn) => {
  const saved = process.env[key];
  try {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
    return await fn();
  } finally {
    if (saved === undefined) delete process.env[key]; else process.env[key] = saved;
  }
};

// ---------------------------------------------------------------------------
// Constants, QR token and check-in window
// ---------------------------------------------------------------------------
test('Phase 7 activity types, labels and status constants are consistent', () => {
  for (const type of ['booking_confirmed', 'booking_cancelled', 'qr_verified', 'check_in', 'session_completed', 'computer_assigned', 'maintenance_updated']) {
    assert.ok(ops.ACTIVITY_TYPES.includes(type), `activity type ${type}`);
    assert.equal(typeof ops.ACTIVITY_LABELS[type], 'string', `label for ${type}`);
  }
  assert.equal(ops.ACTIVITY_TYPES.length, Object.keys(ops.ACTIVITY_LABELS).length);
  assert.deepEqual(ops.SESSION_STATUSES, ['scheduled', 'active', 'completed']);
  assert.ok(ops.BOOKABLE.includes('available'));
  assert.ok(!ops.BOOKABLE.includes('maintenance'));
  assert.ok(!ops.BOOKABLE.includes('unavailable'));
});

test('QR tokens are opaque 48-char hex strings without personal data', () => {
  const tokens = new Set(Array.from({ length: 50 }, () => newQrToken()));
  assert.equal(tokens.size, 50);
  for (const t of tokens) {
    assert.match(t, /^[a-f0-9]{48}$/);
    assert.ok(!t.includes('@') && !t.includes(' '), 'token has no readable PII');
  }
});

test('check-in window minutes read env with safe bounds and fallback', async () => {
  await withEnv('CHECKIN_WINDOW_MINUTES', undefined, () => assert.equal(ops.checkInWindowMinutes(), 60));
  await withEnv('CHECKIN_WINDOW_MINUTES', '30', () => assert.equal(ops.checkInWindowMinutes(), 30));
  await withEnv('CHECKIN_WINDOW_MINUTES', '0', () => assert.equal(ops.checkInWindowMinutes(), 0));
  await withEnv('CHECKIN_WINDOW_MINUTES', '720', () => assert.equal(ops.checkInWindowMinutes(), 720));
  await withEnv('CHECKIN_WINDOW_MINUTES', '-1', () => assert.equal(ops.checkInWindowMinutes(), 60));
  await withEnv('CHECKIN_WINDOW_MINUTES', '721', () => assert.equal(ops.checkInWindowMinutes(), 60));
  await withEnv('CHECKIN_WINDOW_MINUTES', 'abc', () => assert.equal(ops.checkInWindowMinutes(), 60));
});

test('checkInWindow computes local open/close times and window state', async () => {
  await withEnv('CHECKIN_WINDOW_MINUTES', undefined, async () => {
    const b = { date: '2026-12-20', startTime: '10:00', endTime: '11:00' };
    const startMs = dateTimeMs('2026-12-20', '10:00');
    const endMs = dateTimeMs('2026-12-20', '11:00');
    assert.equal(startMs, Date.UTC(2026, 11, 20, 10, 0) - offsetMinutes() * 60000);

    const before = ops.checkInWindow(b, new Date(startMs - 61 * 60000));
    assert.equal(before.minutesBefore, 60);
    assert.equal(before.opensAtMs, startMs - 60 * 60000);
    assert.equal(before.closesAtMs, endMs);
    assert.equal(before.open, false);

    const inside = ops.checkInWindow(b, new Date(startMs - 10 * 60000));
    assert.equal(inside.open, true);
    assert.match(inside.opensAtLocal, /09:00$/);
    assert.match(inside.closesAtLocal, /11:00$/);

    const atEnd = ops.checkInWindow(b, new Date(endMs));
    assert.equal(atEnd.open, true);
    const after = ops.checkInWindow(b, new Date(endMs + 60000));
    assert.equal(after.open, false);
  });
  await withEnv('CHECKIN_WINDOW_MINUTES', '30', () => {
    const startMs = dateTimeMs('2026-12-20', '10:00');
    const w = ops.checkInWindow({ date: '2026-12-20', startTime: '10:00', endTime: '11:00' }, new Date(startMs));
    assert.equal(w.minutesBefore, 30);
    assert.match(w.opensAtLocal, /09:30$/);
    assert.equal(w.open, true);
  });
});

// ---------------------------------------------------------------------------
// Pure check-in decision rules
// ---------------------------------------------------------------------------
const slot = { date: '2026-12-20', startTime: '10:00', endTime: '11:00' };
const paidConfirmed = (extra = {}) => ({ ...slot, status: 'confirmed', paymentStatus: 'paid', checkedInAt: null, ...extra });
const startMs = dateTimeMs(slot.date, slot.startTime);
const endMs = dateTimeMs(slot.date, slot.endTime);
const inSlot = new Date(startMs - 15 * 60000);

test('evaluateCheckIn accepts an eligible booking inside the window', () => {
  const d = ops.evaluateCheckIn(paidConfirmed(), { now: inSlot, checkIn: false });
  assert.equal(d.result, 'valid');
  assert.equal(d.canCheckIn, true);
  assert.equal(d.alreadyCheckedIn, false);
  assert.equal(d.window.open, true);
});

test('evaluateCheckIn rejects cancelled, rejected, pending, completed and unpaid bookings', () => {
  assert.equal(ops.evaluateCheckIn(paidConfirmed({ status: 'cancelled' }), { now: inSlot }).result, 'cancelled');
  assert.equal(ops.evaluateCheckIn(paidConfirmed({ status: 'rejected' }), { now: inSlot }).result, 'invalid');
  assert.equal(ops.evaluateCheckIn(paidConfirmed({ status: 'pending' }), { now: inSlot }).result, 'invalid');
  assert.equal(ops.evaluateCheckIn(paidConfirmed({ status: 'completed' }), { now: inSlot }).result, 'completed');
  const unpaid = ops.evaluateCheckIn(paidConfirmed({ paymentStatus: 'unpaid' }), { now: inSlot });
  assert.equal(unpaid.result, 'invalid');
  assert.match(unpaid.reason, /Payment not completed/);
  assert.equal(unpaid.canCheckIn, false);
});

test('evaluateCheckIn rejects early and expired check-in attempts', () => {
  const early = ops.evaluateCheckIn(paidConfirmed(), { now: new Date(startMs - 120 * 60000) });
  assert.equal(early.result, 'invalid');
  assert.match(early.reason, /Check-in opens at 2026-12-20 09:00/);
  assert.equal(early.canCheckIn, false);

  const expired = ops.evaluateCheckIn(paidConfirmed(), { now: new Date(endMs + 60000) });
  assert.equal(expired.result, 'expired');
  assert.match(expired.reason, /time has passed/);
  assert.equal(expired.canCheckIn, false);
});

test('evaluateCheckIn prevents duplicate check-ins but still reports a valid verification', () => {
  const checked = paidConfirmed({ checkedInAt: new Date(startMs - 5 * 60000) });
  const duplicate = ops.evaluateCheckIn(checked, { now: inSlot, checkIn: true });
  assert.equal(duplicate.result, 'already_checked_in');
  assert.equal(duplicate.alreadyCheckedIn, true);
  assert.equal(duplicate.canCheckIn, false);
  assert.match(duplicate.reason, /duplicate check-in prevented/);

  const verifyOnly = ops.evaluateCheckIn(checked, { now: inSlot, checkIn: false });
  assert.equal(verifyOnly.result, 'valid');
  assert.equal(verifyOnly.alreadyCheckedIn, true);
  assert.equal(verifyOnly.canCheckIn, false);
});

test('invalid QR tokens are rejected before any database lookup', async () => {
  const owner = { _id: '6751abc1234567890abcdef1', role: 'owner' };
  for (const token of ['', 'abc', 'z'.repeat(48), 'A'.repeat(48), 'a'.repeat(47), 'a'.repeat(49), null, undefined]) {
    await assert.rejects(
      () => ops.verifyBookingByToken({ token, user: owner, checkIn: true }),
      (err) => err.statusCode === 400 && /Invalid QR code/.test(err.message),
      `token ${String(token)}`
    );
  }
});

// ---------------------------------------------------------------------------
// Operational status, session buckets and activity scope
// ---------------------------------------------------------------------------
test('operationalStatus maps computer states and ongoing bookings', () => {
  assert.equal(ops.operationalStatus('available', false), 'available');
  assert.equal(ops.operationalStatus('available', true), 'booked');
  assert.equal(ops.operationalStatus('occupied', false), 'booked');
  assert.equal(ops.operationalStatus('reserved', false), 'booked');
  assert.equal(ops.operationalStatus('maintenance', true), 'maintenance');
  assert.equal(ops.operationalStatus('unavailable', false), 'unavailable');
  assert.equal(ops.operationalStatus('offline', false), 'unavailable');
});

test('sessionBucket groups bookings into upcoming, active, completed and cancelled', () => {
  assert.equal(ops.sessionBucket(null), 'upcoming');
  assert.equal(ops.sessionBucket({ status: 'confirmed', sessionStatus: 'scheduled' }), 'upcoming');
  assert.equal(ops.sessionBucket({ status: 'confirmed', sessionStatus: 'active' }), 'active');
  assert.equal(ops.sessionBucket({ status: 'confirmed', sessionStatus: 'completed' }), 'completed');
  assert.equal(ops.sessionBucket({ status: 'completed' }), 'completed');
  assert.equal(ops.sessionBucket({ status: 'cancelled' }), 'cancelled');
  assert.equal(ops.sessionBucket({ status: 'rejected' }), 'cancelled');
});

test('activityScopeFilter restricts users and owners to their own records', () => {
  assert.deepEqual(ops.activityScopeFilter({ _id: 'admin1', role: 'admin' }), {});
  assert.deepEqual(ops.activityScopeFilter({ _id: 'owner1', role: 'owner' }), { owner: 'owner1' });
  assert.deepEqual(ops.activityScopeFilter({ _id: 'user1', role: 'user' }), { user: 'user1' });
  assert.equal(ops.activityScopeFilter(null), null);
});

test('allowRoles protects owner/admin operational actions from users', () => {
  const guard = allowRoles('owner', 'admin');
  const run = (role) => {
    let status = 200; let body = null;
    const res = { status(c) { status = c; return res; }, json(p) { body = p; return res; } };
    let passed = false;
    guard({ user: { role } }, res, () => { passed = true; });
    return { status, body, passed };
  };
  assert.equal(run('owner').passed, true);
  assert.equal(run('admin').passed, true);
  const user = run('user');
  assert.equal(user.passed, false);
  assert.equal(user.status, 403);
  assert.equal(user.body.success, false);
});

// ---------------------------------------------------------------------------
// HTTP authentication checks (no DB access on unauthenticated requests)
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json());
app.use('/api/ops', opsRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/bookings', bookingsRoutes);
app.use(errorHandler);

let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());
const call = (p, { method = 'GET', body, headers = {} } = {}) => fetch(base + p, {
  method, headers: { 'Content-Type': 'application/json', ...headers },
  body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('Phase 7 operational, check-in, maintenance and session APIs require authentication', async () => {
  const endpoints = [
    ['POST', '/api/ops/checkin/verify'],
    ['GET', '/api/ops/bookings/abc/computers'],
    ['PATCH', '/api/ops/bookings/abc/computers'],
    ['GET', '/api/ops/sessions'],
    ['POST', '/api/ops/sessions/abc/start'],
    ['POST', '/api/ops/sessions/abc/complete'],
    ['GET', '/api/ops/labs/abc/computers/overview'],
    ['GET', '/api/ops/activity'],
    ['GET', '/api/ops/dashboard/user'],
    ['POST', '/api/bookings/verify'],
    ['GET', '/api/bookings/abc/qr'],
    ['GET', '/api/maintenance'],
    ['POST', '/api/maintenance'],
    ['PATCH', '/api/maintenance/abc']
  ];
  for (const [method, path] of endpoints) {
    const r = await call(path, { method });
    assert.equal(r.status, 401, `${method} ${path}`);
    assert.equal(r.body.success, false);
  }
});

test('Phase 7 endpoints reject malformed bearer tokens with JSON 401', async () => {
  for (const [method, path] of [['POST', '/api/ops/checkin/verify'], ['GET', '/api/ops/activity'], ['GET', '/api/maintenance']]) {
    const r = await call(path, { method, headers: { Authorization: 'Bearer x.y.z' }, body: method === 'POST' ? { code: 'abc' } : undefined });
    assert.equal(r.status, 401, `${method} ${path}`);
    assert.equal(r.body.success, false);
  }
});

test('public booking quote still validates input (Phase 6 regression)', async () => {
  const r = await call('/api/bookings/quote');
  assert.equal(r.status, 400);
  assert.match(r.body.message, /labId is required/);
});
