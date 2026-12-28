// Server-side render / export checks for Phase 6 business UI (no browser). Run from project root:
// node --test tests/phase6-frontend.test.cjs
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
test('Phase 6 pages and map components export the expected functions', () => {
  const finance = src('pages/Finance.jsx'), billing = src('pages/Billing.jsx'), reports = src('pages/Reports.jsx'), charts = src('components/FinanceCharts.jsx');
  for (const n of ['OwnerRevenue', 'AdminRevenue', 'OwnerPricing']) assert.equal(typeof finance[n], 'function', `Finance.${n}`);
  assert.equal(typeof finance.default, 'function');
  for (const n of ['InvoiceDocument', 'InvoicesPage', 'InvoiceView', 'PaymentsPage']) assert.equal(typeof billing[n], 'function', `Billing.${n}`);
  assert.equal(billing.default, billing.PaymentsPage);
  assert.equal(typeof reports.default, 'function');
  for (const n of ['ReportPreview', 'formatReportValue']) assert.equal(typeof reports[n], 'function', `Reports.${n}`);
  assert.equal(typeof charts.TrendChart, 'function');
  assert.equal(typeof charts.compactMoney, 'function');
  assert.equal(charts.default, charts.TrendChart);
});

test('report catalogue matches backend report types for every role', () => {
  const { REPORTS } = src('pages/Reports.jsx');
  const types = (role) => REPORTS[role].map((r) => r.type);
  assert.deepEqual(types('user'), ['bookings', 'payments', 'invoices']);
  assert.deepEqual(types('owner'), ['bookings', 'revenue', 'utilization', 'payments', 'monthly']);
  assert.deepEqual(types('admin'), ['bookings', 'users', 'labs', 'revenue', 'payments']);
  for (const role of Object.keys(REPORTS)) {
    for (const r of REPORTS[role]) {
      assert.ok(r.label && r.desc, `${role}.${r.type} has label and description`);
      assert.ok(Array.isArray(r.statuses), `${role}.${r.type} statuses array`);
    }
  }
  const noStatus = (role, type) => REPORTS[role].find((r) => r.type === type).statuses.length;
  assert.equal(noStatus('owner', 'utilization'), 0);
  assert.equal(noStatus('owner', 'monthly'), 0);
});

test('routes, navigation and stylesheet are wired', () => {
  const app = readSrc('App.jsx'), shell = readSrc('components/Shell.jsx'), main = readSrc('main.jsx'), css = readSrc('phase6.css');
  for (const route of ['path="/payments"', 'path="/invoices"', 'path="/invoices/:id"', 'path="/reports"', 'path="/owner/revenue"', 'path="/owner/pricing"', 'path="/admin/revenue"']) assert.ok(app.includes(route), route);
  for (const nav of ['/payments', '/invoices', '/reports', '/owner/revenue', '/owner/pricing', '/admin/revenue']) assert.ok(shell.includes(`'${nav}'`) || shell.includes(`"${nav}"`), `nav ${nav}`);
  assert.match(main, /import '\.\/phase6\.css';/);
  assert.match(css, /@media print\{/);
  assert.match(css, /@media\(max-width:680px\)/);
  assert.match(css, /@media\(max-width:1000px\)/);
  assert.match(app, /P\(O, <OwnerPricing \/>\)/);
  assert.match(app, /P\(A, <OwnerRevenue \/>\)|P\(A, <AdminRevenue \/>\)/);
});

test('booking flow uses server pricing quote and real gateway verification', () => {
  const details = readSrc('pages/LabDetails.jsx'), bookings = readSrc('pages/Bookings.jsx');
  assert.ok(details.includes("'/bookings/quote'"), 'LabDetails fetches the server quote');
  assert.ok(details.includes('Final amount'), 'LabDetails shows the final amount before confirmation');
  assert.ok(bookings.includes("'/payments/config'"), 'Payment reads gateway config');
  assert.ok(bookings.includes("'/payments/order'"), 'Payment creates a server order');
  assert.ok(bookings.includes("'/payments/verify'"), 'Payment verifies on the backend');
  assert.ok(bookings.includes("'/payments/simulate-success'"), 'Test mode uses the explicit backend endpoint');
  assert.ok(bookings.includes('loadRazorpay'), 'Razorpay checkout is loaded on demand');
  assert.ok(bookings.includes('checkout.razorpay.com'), 'Official Razorpay checkout script');
});

// ---------------------------------------------------------------------------
// Revenue charts
// ---------------------------------------------------------------------------
test('TrendChart renders static SVG bars/lines and an empty state', () => {
  const { TrendChart, compactMoney } = src('components/FinanceCharts.jsx');
  assert.match(render(TrendChart, { data: [] }), /class="p6-chart-empty">No payment data for this period\.</);
  assert.equal(render(TrendChart, { data: [] }), '<div class="p6-chart-empty">No payment data for this period.</div>');
  const data = [
    { label: 'Jan', full: 'Jan 2026', value: 1000, count: 1 },
    { label: 'Feb', full: 'Feb 2026', value: 2500, count: 2 },
    { label: 'Mar', full: 'Mar 2026', value: 0, count: 0 }
  ];
  const bars = render(TrendChart, { data, kind: 'bar', label: 'Monthly revenue' });
  assert.match(bars, /<svg class="p6-chart"/);
  assert.match(bars, /role="img"/);
  assert.match(bars, /aria-label="Monthly revenue\. Total ₹3\.5k across 3 periods\."/);
  assert.equal(count(bars, /<rect x=/g), 3);
  assert.match(bars, /fill="#a47864" stroke="#6d1a2e"/); // last bar highlighted in mocha
  assert.doesNotMatch(bars, /NaN|Infinity/);
  const line = render(TrendChart, { data, kind: 'line', label: 'Daily revenue' });
  assert.match(line, /<polyline /);
  assert.equal(count(line, /<circle /g), 3);
  assert.match(line, /<title>Feb 2026: ₹2\.5k · 2 payments<\/title>/);
  assert.doesNotMatch(line, /NaN|Infinity/);
  const zeros = render(TrendChart, { data: [{ label: 'a', value: 0 }] });
  assert.doesNotMatch(zeros, /NaN|Infinity/);
  // compactMoney thresholds
  assert.equal(compactMoney(0), '₹0');
  assert.equal(compactMoney(950), '₹950');
  assert.equal(compactMoney(1000), '₹1k');
  assert.equal(compactMoney(2500), '₹2.5k');
  assert.equal(compactMoney(250000), '₹2.5L');
  assert.equal(compactMoney(25000000), '₹2.5Cr');
});

// ---------------------------------------------------------------------------
// Invoice document
// ---------------------------------------------------------------------------
const baseInvoice = {
  _id: 'inv1', invoiceNumber: 'LN-2026-000001', paymentStatus: 'paid', paymentStatusLabel: 'Paid',
  provider: 'razorpay', transactionReference: 'pay_N0tARealRef', issuedAt: '2026-12-10T09:15:00.000Z',
  booking: { _id: 'bk1' }, bookingDetails: { date: '2026-12-11', startTime: '10:00', endTime: '12:00', durationHours: 2, quantity: 2, computers: ['PC-01', 'PC-02'] },
  customer: { name: 'Asha Verma', email: 'asha@example.com', phone: '9000000000' },
  labDetails: { name: 'CSE Lab A', institutionName: 'LabNova Institute', address: '12 MG Road', city: 'Pune', state: 'Maharashtra' },
  lineItems: [{ description: 'Computer rental · CSE Lab A (hourly rate ₹250 × 2 hours × 2 computers)', quantity: 1, unitAmount: 1000, amount: 1000 }],
  subtotal: 1000, taxConfigured: false, taxRate: null, taxLabel: 'GST', taxAmount: 0, totalAmount: 1000
};

test('InvoiceDocument renders branding, booking details, totals and tax disclaimer', () => {
  const { InvoiceDocument } = src('pages/Billing.jsx');
  assert.equal(render(InvoiceDocument, { invoice: null }), '');
  const html = render(InvoiceDocument, { invoice: baseInvoice });
  assert.match(html, /aria-label="Invoice LN-2026-000001"/);
  assert.match(html, /class="p6-invoice"/);
  assert.match(html, /<b>Lab<span>Nova<\/span><\/b>/);
  assert.match(html, /Discover\. Book\. Use\. Manage\./);
  assert.match(html, /INVOICE/);
  assert.equal(count(html, /LN-2026-000001/g) >= 2, true);
  assert.match(html, /Billed to/); assert.match(html, /Asha Verma/); assert.match(html, /asha@example\.com/); assert.match(html, /9000000000/);
  assert.match(html, /Computer lab/); assert.match(html, /CSE Lab A/); assert.match(html, /LabNova Institute/); assert.match(html, /12 MG Road, Pune, Maharashtra/);
  assert.match(html, /Booking ID/); assert.match(html, /bk1/);
  assert.match(html, /2026-12-11/); assert.match(html, /10:00–12:00/); assert.match(html, /2 hours/); assert.match(html, /2 \(PC-01, PC-02\)/);
  assert.match(html, /Computer rental · CSE Lab A/);
  assert.match(html, /<span>Subtotal<\/span><b>₹1,000<\/b>/);
  assert.match(html, /<span>Taxes<\/span><b>Not configured<\/b>/);
  assert.match(html, /<span>Total<\/span><b>₹1,000<\/b>/);
  assert.match(html, /No tax rate is configured for this invoice\./);
  assert.match(html, /pay_N0tARealRef/);
  assert.match(html, /<b>Razorpay<\/b>/);
  assert.match(html, /class="p3-badge p3-g">Paid</);
  assert.doesNotMatch(html, /Total \(refunded\)/);
  assert.doesNotMatch(html, /Test mode payment/);
  assert.doesNotMatch(html, /Refunded on|Refund reference/);
});

test('InvoiceDocument shows configured tax, test-mode disclaimer and refund state', () => {
  const { InvoiceDocument } = src('pages/Billing.jsx');
  const taxed = render(InvoiceDocument, { invoice: { ...baseInvoice, invoiceId: 'x', provider: 'simulation', taxConfigured: true, taxRate: 18, taxLabel: 'GST', taxAmount: 180, subtotal: 1000, totalAmount: 1180 } });
  assert.match(taxed, /<span>GST \(18% included\)<\/span><b>₹180<\/b>/);
  assert.match(taxed, /<span>Total<\/span><b>₹1,180<\/b>/);
  assert.match(taxed, /Tax amounts are shown only because a tax rate was configured by the platform\./);
  assert.match(taxed, /class="p6-inv-test"><b>Test mode payment:<\/b> no real money was transferred\. This invoice is for testing only\.<\/p>/);
  assert.match(taxed, /<b>Test mode<\/b>/);
  assert.match(taxed, /class="p3-badge p3-g">Paid</);

  const refunded = render(InvoiceDocument, { invoice: { ...baseInvoice, paymentStatus: 'refunded', paymentStatusLabel: 'Refunded', refundedAt: '2026-12-12T10:00:00.000Z', refundReference: 'rfnd_123', totalAmount: 1000 } });
  assert.match(refunded, /class="p6-inv-refund"><b>Refunded<\/b>/);
  assert.match(refunded, /Refund reference: rfnd_123/);
  assert.match(refunded, /class="p3-badge p3-r">Refunded</);
  assert.match(refunded, /<span>Total \(refunded\)<\/span><b>₹1,000<\/b>/);
});

// ---------------------------------------------------------------------------
// Report preview and value formatting
// ---------------------------------------------------------------------------
test('formatReportValue formats money, percent, hours and blanks', () => {
  const { formatReportValue } = src('pages/Reports.jsx');
  assert.equal(formatReportValue(null), '—');
  assert.equal(formatReportValue(undefined), '—');
  assert.equal(formatReportValue(''), '—');
  assert.equal(formatReportValue(1500, 'money'), '₹1,500');
  assert.equal(formatReportValue(40, 'percent'), '40%');
  assert.equal(formatReportValue(12.5, 'hours'), '12.5 h');
  assert.equal(formatReportValue('PC-01'), 'PC-01');
  assert.equal(formatReportValue(0), '0');
});

test('ReportPreview renders header, filters, summary, table and empty state', () => {
  const { ReportPreview } = src('pages/Reports.jsx');
  assert.equal(render(ReportPreview, { report: null }), '');
  const report = {
    title: 'Revenue report', scope: 'owner', type: 'revenue',
    filters: { from: '2026-12-01', to: '2026-12-31', status: 'succeeded', labName: 'CSE Lab A' },
    summary: [{ label: 'Total revenue', value: 3500, format: 'money' }, { label: 'Successful payments', value: 3 }],
    columns: [{ key: 'date', label: 'Date' }, { key: 'lab', label: 'Computer lab' }, { key: 'amount', label: 'Amount', format: 'money', align: 'right' }],
    rows: [{ date: '2026-12-10', lab: 'CSE Lab A', amount: 1500 }, { date: '2026-12-11', lab: 'CSE Lab A', amount: 2000 }],
    generatedAt: '2026-12-18T08:00:00.000Z'
  };
  const html = render(ReportPreview, { report });
  assert.match(html, /class="p6-report" aria-label="Revenue report"/);
  assert.match(html, /class="p6-report-scope">OWNER REPORT</);
  assert.match(html, /<h2>Revenue report<\/h2>/);
  assert.match(html, /Dates: 2026-12-01 → 2026-12-31 · Status: Successful · Lab: CSE Lab A/);
  assert.match(html, /<b>Lab<span>Nova<\/span><\/b>/);
  assert.match(html, /<div class="p6-summary-item"><small>Total revenue<\/small><b>₹3,500<\/b><\/div>/);
  assert.match(html, /<div class="p6-summary-item"><small>Successful payments<\/small><b>3<\/b><\/div>/);
  assert.match(html, /<th class="">Date<\/th>/);
  assert.match(html, /<th class="p6-r">Amount<\/th>/);
  assert.match(html, /<td class="p6-r">₹1,500<\/td>/);
  assert.match(html, /<td class="p6-r">₹2,000<\/td>/);
  assert.match(html, /2 rows/);
  const empty = render(ReportPreview, { report: { title: 'Booking report', scope: 'admin', columns: [{ key: 'id', label: 'Booking' }], rows: [], summary: [], filters: {} } });
  assert.match(empty, /ADMIN REPORT/);
  assert.match(empty, /No filters applied/);
  assert.match(empty, /class="p6-empty-cell">No records match these filters\.</);
  assert.match(empty, /0 rows/);
  assert.doesNotMatch(empty, /p6-summary/);
});

// ---------------------------------------------------------------------------
// Status indicators
// ---------------------------------------------------------------------------
test('Badge maps payment and booking statuses to the right tones', () => {
  const { Badge } = src('components/ui.jsx');
  const cls = (v) => render(Badge, { value: v });
  const expectTone = (v, tone, text) => {
    const html = cls(v);
    assert.match(html, new RegExp(`class="p3-badge p3-${tone}">${text}<`), `${v} → ${tone}`);
  };
  expectTone('succeeded', 'g', 'succeeded');
  expectTone('successful', 'g', 'successful');
  expectTone('paid', 'g', 'paid');
  expectTone('Paid', 'g', 'Paid');
  expectTone('unpaid', 'y', 'unpaid');
  expectTone('created', 'y', 'created');
  expectTone('pending', 'y', 'pending');
  expectTone('failed', 'r', 'failed');
  expectTone('refunded', 'r', 'refunded');
});

test('payment and provider labels used by the UI mock match the documented mapping', () => {
  // The render tests above depend on these labels; keep the contract explicit.
  assert.equal(apiMock.paymentStatusLabel('created'), 'Pending');
  assert.equal(apiMock.paymentStatusLabel('succeeded'), 'Successful');
  assert.equal(apiMock.paymentStatusLabel('failed'), 'Failed');
  assert.equal(apiMock.paymentStatusLabel('refunded'), 'Refunded');
  assert.equal(apiMock.providerLabel('simulation'), 'Test mode');
  assert.equal(apiMock.providerLabel('razorpay_test'), 'Razorpay (test)');
  assert.equal(apiMock.providerLabel('razorpay'), 'Razorpay');
  assert.equal(apiMock.isTestProvider('simulation'), true);
  assert.equal(apiMock.isTestProvider('razorpay_test'), true);
  assert.equal(apiMock.isTestProvider('razorpay'), false);
  const apiSrc = readSrc('lib/api.js');
  assert.match(apiSrc, /created: 'Pending', succeeded: 'Successful', failed: 'Failed', refunded: 'Refunded'/);
  assert.match(apiSrc, /p === 'simulation' \? 'Test mode' : p === 'razorpay_test' \? 'Razorpay \(test\)' : p === 'razorpay' \? 'Razorpay'/);
  assert.match(apiSrc, /export const isTestProvider = \(p\) => p === 'simulation' \|\| p === 'razorpay_test';/);
});
