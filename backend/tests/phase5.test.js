import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
process.env.JWT_SECRET = 'phase5_test_secret_12345';

const { localNow, addDaysStr, daysBetween, minutesOf, dateTimeMs, offsetMinutes } = await import('../src/utils/time.js');
const { errorHandler } = await import('../src/middleware/errors.js');
const { notify, ensureUpcomingReminders } = await import('../src/services/notificationService.js');
const { default: admin } = await import('../src/routes/admin.js');
const { default: owner } = await import('../src/routes/owner.js');
const { default: bookings } = await import('../src/routes/bookings.js');
const { default: computers } = await import('../src/routes/computers.js');
const { default: reviews } = await import('../src/routes/reviews.js');

const app = express(); app.use(express.json());
app.get('/boom', () => { throw new Error('secret db details'); });
app.get('/cast', () => { const e = new Error('cast'); e.name = 'CastError'; throw e; });
app.get('/dup', () => { const e = new Error('dup'); e.code = 11000; throw e; });
app.get('/zod', () => { const e = new Error('zod'); e.name = 'ZodError'; e.issues = [{ message: 'Field is required' }]; throw e; });
app.use('/api/admin', admin);
app.use('/api/owner', owner);
app.use('/api/bookings', bookings);
app.use('/api/computers', computers);
app.use('/api/reviews', reviews);
app.use(errorHandler);

let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());
const call = (p, { method = 'GET', body } = {}) => fetch(base + p, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, body: await r.json() }));

test('booking timezone helpers', () => {
  assert.equal(offsetMinutes(), 330);
  assert.deepEqual(localNow(new Date('2026-12-18T00:00:00Z')), { date: '2026-12-18', time: '05:30' });
  assert.equal(addDaysStr('2026-12-31', 1), '2027-01-01');
  assert.equal(daysBetween('2026-12-01', '2026-12-01'), 1);
  assert.equal(minutesOf('10:30'), 630);
  assert.equal(dateTimeMs('2026-12-18', '05:30'), Date.parse('2026-12-18T00:00:00Z'));
});

test('owner, admin and private booking APIs require authentication', async () => {
  const endpoints = [
    ['GET', '/api/admin/stats'], ['GET', '/api/admin/users'], ['GET', '/api/admin/owners'],
    ['GET', '/api/admin/labs'], ['GET', '/api/admin/reviews'], ['GET', '/api/admin/bookings'], ['GET', '/api/admin/activity'],
    ['PATCH', '/api/admin/reviews/abc/status'], ['PATCH', '/api/admin/users/abc/active'], ['PATCH', '/api/admin/labs/abc/active'],
    ['GET', '/api/owner/dashboard'],
    ['GET', '/api/bookings/mine'], ['GET', '/api/bookings/summary'], ['PATCH', '/api/bookings/abc/cancel'],
    ['POST', '/api/computers'], ['PATCH', '/api/computers/abc/status'], ['PATCH', '/api/computers/abc'],
    ['GET', '/api/reviews/owner'], ['POST', '/api/reviews']
  ];
  for (const [method, path] of endpoints) {
    const r = await call(path, { method });
    assert.equal(r.status, 401, `${method} ${path}`);
    assert.equal(r.body.success, false);
  }
});

test('error handler maps validation errors and hides internal details', async () => {
  const orig = console.error; console.error = () => {};
  try {
    const boom = await call('/boom');
    assert.equal(boom.status, 500);
    assert.equal(boom.body.message, 'Internal server error');
    assert.doesNotMatch(JSON.stringify(boom.body), /secret/);
    assert.equal((await call('/cast')).status, 400);
    assert.equal((await call('/cast')).body.message, 'Invalid identifier');
    assert.equal((await call('/dup')).status, 409);
    assert.equal((await call('/zod')).status, 400);
    assert.equal((await call('/zod')).body.message, 'Field is required');
  } finally { console.error = orig; }
});

test('notification helpers ignore missing recipients and non-portal roles', async () => {
  assert.equal(await notify(null, { title: 'x', message: 'y' }), null);
  await ensureUpcomingReminders(null);
  await ensureUpcomingReminders({ role: 'admin', _id: 'x' });
});
