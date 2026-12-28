// Server-side render / export checks for Phase 7 operations UI (no browser). Run from project root:
// node --test tests/phase7-frontend.test.cjs
const test = require('node:test'), assert = require('node:assert/strict'), Module = require('node:module'), fs = require('node:fs'), path = require('node:path');
const { transform } = require('sucrase');

const PAYMENT_LABELS = { created: 'Pending', succeeded: 'Successful', failed: 'Failed', refunded: 'Refunded' };
const PROVIDER_LABELS = { simulation: 'Test mode', razorpay_test: 'Razorpay (test)', razorpay: 'Razorpay' };
const apiMock = {
  api: async () => ({ data: null }),
  money: (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`,
  paymentStatusLabel: (s) => PAYMENT_LABELS[s] || s || '',
  providerLabel: (p) => PROVIDER_LABELS[p] || p || '—',
  isTestProvider: (p) => p === 'simulation' || p === 'razorpay_test',
  fetchBlob: async () => ({}),
  saveBlob: () => {},
  downloadFile: async () => {},
  setUnauthorizedHandler: () => {},
  getToken: () => null,
  getStoredUser: () => null,
  saveSession: () => {},
  clearSession: () => {}
};
const origLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (/(^|\/)lib\/api$/.test(request)) return apiMock;
  return origLoad.call(this, request, parent, ...rest);
};
Module._extensions['.jsx'] = (mod, filename) => mod._compile(transform(fs.readFileSync(filename, 'utf8'), { transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', production: true, filePath: filename }).code, filename);
const origJs = Module._extensions['.js'];
Module._extensions['.js'] = (mod, filename) => (filename.includes(`${path.sep}src${path.sep}`) && !filename.includes('node_modules') ? mod._compile(transform(fs.readFileSync(filename, 'utf8'), { transforms: ['imports'], filePath: filename }).code, filename) : origJs(mod, filename));

const React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
const src = (p) => require(path.resolve(__dirname, '..', 'src', p));
const root = path.resolve(__dirname, '..');
const readSrc = (p) => fs.readFileSync(path.join(root, 'src', p), 'utf8');
const count = (html, re) => (html.match(re) || []).length;
const render = (C, props) => renderToStaticMarkup(React.createElement(C, props));

// ---------------------------------------------------------------------------
// Exports and static wiring
// ---------------------------------------------------------------------------
test('Phase 7 operations pages export the expected components and options', () => {
  const operations = src('pages/Operations.jsx');
  for (const n of ['VerifyPage', 'OwnerSessions', 'MaintenancePage', 'ActivityPage', 'CheckInResult', 'ActivityList']) {
    assert.equal(typeof operations[n], 'function', `Operations.${n}`);
  }
  assert.equal(operations.ACTIVITY_OPTIONS.length, 13);
  assert.ok(operations.ACTIVITY_OPTIONS.some(([v]) => v === 'check_in'));
  assert.ok(operations.ACTIVITY_OPTIONS.some(([v]) => v === 'maintenance_completed'));
  assert.equal(operations.RESULT_LABELS.valid, 'Valid booking');
  assert.equal(operations.RESULT_LABELS.already_checked_in, 'Already checked in');
  assert.equal(operations.SESSION_LABELS.scheduled, 'Upcoming');

  const owner = src('pages/Owner.jsx'), admin = src('pages/Admin.jsx'), common = src('pages/Common.jsx');
  assert.equal(typeof owner.MaintenancePage, 'function');
  assert.equal(owner.MaintenancePage, operations.MaintenancePage);
  assert.equal(typeof admin.AdminMaintenance, 'function');
  assert.equal(admin.AdminMaintenance, operations.MaintenancePage);
  assert.equal(common.Verify, operations.VerifyPage);
});

test('Phase 7 routes, navigation and stylesheet are wired', () => {
  const app = readSrc('App.jsx'), shell = readSrc('components/Shell.jsx'), main = readSrc('main.jsx'), css = readSrc('phase7.css');
  for (const route of ['path="/verify"', 'path="/owner/sessions"', 'path="/activity"']) assert.ok(app.includes(route), route);
  for (const nav of ['/verify', '/owner/sessions', '/activity']) assert.ok(shell.includes(`'${nav}'`) || shell.includes(`"${nav}"`), `nav ${nav}`);
  assert.match(main, /import '\.\/phase7\.css';/);
  assert.match(app, /P\(OA, <VerifyPage \/>\)/);
  assert.match(app, /P\(OA, <OwnerSessions \/>\)/);
  assert.match(app, /P\(ALL, <ActivityPage \/>\)/);
  // Minimalist responsive styles, no gradients/glass effects.
  assert.match(css, /@media\(max-width:1000px\)/);
  assert.match(css, /@media\(max-width:800px\)/);
  assert.match(css, /@media\(max-width:680px\)/);
  assert.match(css, /\.p7-scan-grid\{/);
  assert.match(css, /\.p7-ov-grid\{/);
  assert.match(css, /\.p7-activity-row\{/);
  assert.doesNotMatch(css, /gradient|backdrop-filter/i);
});

test('QR check-in UI uses camera scanning, manual fallback and server verification only', () => {
  const ops = readSrc('pages/Operations.jsx');
  assert.ok(ops.includes('navigator.mediaDevices.getUserMedia'), 'opens the camera');
  assert.ok(ops.includes('BarcodeDetector'), 'uses the native QR detector');
  assert.ok(ops.includes("formats: ['qr_code']"), 'restricts detection to QR codes');
  assert.ok(ops.includes('/ops/checkin/verify'), 'verifies with the backend');
  assert.ok(ops.includes("method: 'POST', body: { code: value, checkIn }"), 'sends token and check-in flag to server');
  assert.ok(ops.includes('Manual booking code'), 'provides manual fallback');
  assert.ok(ops.includes('/ops/sessions/'), 'session actions go through ops API');
  assert.ok(ops.includes('/ops/bookings/'), 'computer allocation goes through ops API');
  assert.ok(ops.includes('/ops/labs/'), 'computer overview goes through ops API');
  assert.ok(ops.includes('/maintenance'), 'maintenance routes are wired');
  assert.ok(ops.includes("api('/labs/mine')"), 'owners pick only their own labs');
  assert.ok(ops.includes("api('/admin/labs'"), 'admins can inspect any lab');
  assert.doesNotMatch(ops, /localStorage|sessionStorage/, 'never stores tokens or verification state in the browser');
  assert.doesNotMatch(ops, /email/i, 'owner screens do not display customer email addresses');
});

test('dashboards and booking details are wired to Phase 7 data (all from the API)', () => {
  const common = readSrc('pages/Common.jsx'), owner = readSrc('pages/Owner.jsx'), admin = readSrc('pages/Admin.jsx'), bookings = readSrc('pages/Bookings.jsx');
  assert.ok(common.includes("'/ops/dashboard/user'"), 'user dashboard uses operations endpoint');
  assert.ok(common.includes('/qr`'), 'user dashboard loads booking QR from the server');
  assert.ok(common.includes('assigned computer') || common.includes('Assigned computer'), 'user dashboard shows assigned computers');
  assert.ok(owner.includes('operational'), 'owner dashboard uses operational data');
  assert.ok(owner.includes('/owner/sessions'), 'owner dashboard links to sessions');
  assert.ok(owner.includes('/verify'), 'owner dashboard links to QR check-in');
  assert.ok(admin.includes("'/ops/activity'"), 'admin dashboard loads operational activity');
  assert.ok(admin.includes('registeredLabs') && admin.includes('registeredComputers'), 'admin dashboard shows totals');
  assert.ok(admin.includes('activeNowBookings') && admin.includes('checkInsToday'), 'admin dashboard shows live operations');
  assert.ok(admin.includes('availableComputers') && admin.includes('maintenanceComputers'), 'admin dashboard shows availability/maintenance');
  assert.ok(bookings.includes('Check-in &amp; session'), 'booking details show check-in and session card');
  assert.ok(bookings.includes('session.sessionStatus'), 'booking details read server session state');
  assert.ok(bookings.includes('p7-detail-kv'), 'booking details use the minimal status grid');
});

// ---------------------------------------------------------------------------
// QR verification result
// ---------------------------------------------------------------------------
const validResult = {
  result: 'valid', reason: 'Booking is valid', alreadyCheckedIn: false, checkedIn: false, checkedInAt: null,
  checkInWindow: { opensAtLocal: '2026-12-20 09:00', closesAtLocal: '2026-12-20 11:00', minutesBefore: 60, open: true },
  booking: {
    id: 'bk1', lab: 'Central Computing Lab', city: 'Pune', customer: 'Aarav Sharma',
    date: '2026-12-20', startTime: '10:00', endTime: '11:00', computers: ['PC-01'],
    computerDetails: [{ computerNumber: 'PC-01', processor: 'Intel i5', ramGB: 8, storageGB: 512, operatingSystem: 'Windows 11' }],
    status: 'confirmed', paymentStatus: 'paid', sessionStatus: 'scheduled',
    sessionStartedAt: null, sessionCompletedAt: null
  }
};

test('CheckInResult renders valid booking details, assigned computers and check-in window', () => {
  const { CheckInResult } = src('pages/Operations.jsx');
  assert.equal(render(CheckInResult, { data: null }), '');
  const html = render(CheckInResult, { data: validResult });
  assert.match(html, /class="p3-badge p3-g">Valid booking</);
  assert.match(html, /Booking is valid/);
  assert.match(html, /Central Computing Lab, Pune/);
  assert.match(html, /Aarav Sharma/);
  assert.match(html, /2026-12-20 · 10:00–11:00/);
  assert.match(html, /PC-01 — Intel i5 · 8GB RAM · 512GB storage · Windows 11/);
  assert.match(html, /Not checked in/);
  assert.match(html, /Check-in window/);
  assert.match(html, /2026-12-20 09:00 → 2026-12-20 11:00 \(60 min before start\)/);
  assert.match(html, /class="p3-badge p3-y">Upcoming</);
  assert.doesNotMatch(html, /duplicate check-in is blocked/);
});

test('CheckInResult shows duplicate check-in state and completed session times', () => {
  const { CheckInResult } = src('pages/Operations.jsx');
  const dup = {
    ...validResult,
    result: 'already_checked_in',
    reason: 'Already checked in at 2026-12-20 09:55 — duplicate check-in prevented',
    alreadyCheckedIn: true,
    checkedIn: true,
    checkedInAt: '2026-12-20T04:25:00.000Z',
    booking: { ...validResult.booking, sessionStatus: 'active', sessionStartedAt: '2026-12-20T04:30:00.000Z' }
  };
  const html = render(CheckInResult, { data: dup });
  assert.match(html, /class="p3-badge p3-y">Already checked in</);
  assert.match(html, /duplicate check-in is blocked/);
  assert.match(html, /Checked in at /);
  assert.match(html, /class="p3-badge p3-g">Active</);
  assert.match(html, /Started /);
});

test('CheckInResult renders invalid/expired tokens in red without check-in data', () => {
  const { CheckInResult } = src('pages/Operations.jsx');
  const invalid = { result: 'expired', reason: 'Booking time has passed', booking: { ...validResult.booking, computers: [], computerDetails: [] } };
  const html = render(CheckInResult, { data: invalid });
  assert.match(html, /class="p3-badge p3-r">Expired</);
  assert.match(html, /Booking time has passed/);
  assert.match(html, /Not assigned yet/);
  assert.match(html, /Not checked in/);
});

// ---------------------------------------------------------------------------
// Activity history list
// ---------------------------------------------------------------------------
test('ActivityList renders empty state and role-safe activity rows', () => {
  const { ActivityList } = src('pages/Operations.jsx');
  assert.match(render(ActivityList, { items: [] }), /No activity yet/);
  assert.match(render(ActivityList, { items: null }), /No activity yet/);
  const html = render(ActivityList, {
    items: [
      {
        _id: 'a1', type: 'check_in', typeLabel: 'Check-in',
        message: 'Customer checked in for Central Computing Lab on 2026-12-20 10:00–11:00.',
        lab: { _id: 'l1', name: 'Central Computing Lab' },
        actor: { _id: 'u1', name: 'Asha Verma', role: 'owner' },
        createdAt: '2026-12-20T04:25:00.000Z',
        email: 'private@example.com', customerEmail: 'private@example.com'
      },
      { _id: 'a2', type: 'maintenance_updated', typeLabel: 'Maintenance updated', message: 'Computer PC-02 is under maintenance.', lab: null, actor: null, createdAt: '2026-12-20T05:00:00.000Z' }
    ]
  });
  assert.equal(count(html, /class="p7-activity-row"/g), 2);
  assert.match(html, /class="p7-tag">Check-in</);
  assert.match(html, /class="p7-tag">Maintenance updated</);
  assert.match(html, /Central Computing Lab/);
  assert.match(html, /by Asha Verma \(owner\)/);
  assert.match(html, /Computer PC-02 is under maintenance\./);
  assert.doesNotMatch(html, /private@example\.com/, 'activity rendering must not leak hidden private fields');
});

// ---------------------------------------------------------------------------
// Status indicators
// ---------------------------------------------------------------------------
test('Badge maps Phase 7 operational statuses to the right tones', () => {
  const { Badge } = src('components/ui.jsx');
  const expectTone = (v, tone, text) => {
    const html = render(Badge, { value: v });
    assert.match(html, new RegExp(`class="p3-badge p3-${tone}">${text}<`), `${v} → ${tone}`);
  };
  expectTone('checked_in', 'g', 'checked in');
  expectTone('not_checked_in', 'y', 'not checked in');
  expectTone('scheduled', 'y', 'scheduled');
  expectTone('upcoming', 'y', 'upcoming');
  expectTone('booked', 'y', 'booked');
  expectTone('valid', 'g', 'valid');
  expectTone('already_checked_in', 'y', 'already checked in');
  expectTone('expired', 'r', 'expired');
  expectTone('maintenance', 'r', 'maintenance');
  expectTone('unavailable', 'r', 'unavailable');
  // Existing statuses stay intact.
  expectTone('paid', 'g', 'paid');
  expectTone('pending', 'y', 'pending');
  expectTone('cancelled', 'r', 'cancelled');
});
