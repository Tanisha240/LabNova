// Phase 6 unit + HTTP checks (no database needed). Run from backend/:
// node --test tests/phase6.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
process.env.JWT_SECRET = 'phase6_test_secret_12345';

const finance = await import('../src/services/finance.js');
const { pricingSchema, labSchema } = await import('../src/routes/labs.js');
const { formatInvoiceNumber, renderInvoicePdf } = await import('../src/services/invoiceService.js');
const { REPORT_TYPES, renderReportPdf } = await import('../src/services/reportService.js');
const provider = await import('../src/services/paymentProvider.js');
const { sanitizeText } = await import('../src/utils/pdf.js');
const { allowRoles } = await import('../src/middleware/auth.js');
const { errorHandler } = await import('../src/middleware/errors.js');
const { default: invoices } = await import('../src/routes/invoices.js');
const { default: payments } = await import('../src/routes/payments.js');
const { default: financeRoutes } = await import('../src/routes/finance.js');
const { default: reports } = await import('../src/routes/reports.js');
const { default: labs } = await import('../src/routes/labs.js');
const { default: bookings } = await import('../src/routes/bookings.js');

// ---------------------------------------------------------------------------
// Pricing & booking amount
// ---------------------------------------------------------------------------
test('booking price calculation matches the booking rule (rate x exact hours x computers)', () => {
  assert.equal(finance.calculateBookingAmount({ hourlyRate: 100, startTime: '09:00', endTime: '11:00', quantity: 1 }), 200);
  assert.equal(finance.calculateBookingAmount({ hourlyRate: 100, startTime: '09:00', endTime: '10:20', quantity: 2 }), 266.67);
  assert.equal(finance.calculateBookingAmount({ hourlyRate: 0, startTime: '09:00', endTime: '10:00', quantity: 3 }), 0);
  assert.equal(finance.calculateBookingAmount({ hourlyRate: '75.5', startTime: '10:00', endTime: '12:30', quantity: 4 }), 755);
  assert.equal(finance.billableHours('09:00', '10:20'), 80 / 60);
  assert.throws(() => finance.calculateBookingAmount({ hourlyRate: -1, startTime: '09:00', endTime: '10:00', quantity: 1 }), /non-negative/);
  assert.throws(() => finance.calculateBookingAmount({ hourlyRate: 100, startTime: '09:00', endTime: '10:00', quantity: 0 }), /quantity/);
  assert.throws(() => finance.calculateBookingAmount({ hourlyRate: 100, startTime: '10:00', endTime: '09:00', quantity: 1 }), /after start/);
  assert.throws(() => finance.billableHours('9am', '10:00'), /HH:MM/);
});

test('pricing schema accepts valid rates and rejects invalid/negative values', () => {
  assert.deepEqual(pricingSchema.parse({ hourlyRate: '250.5' }), { hourlyRate: 250.5 });
  assert.deepEqual(pricingSchema.parse({ hourlyRate: 0, dailyRate: '1200' }), { hourlyRate: 0, dailyRate: 1200 });
  assert.equal(pricingSchema.parse({ hourlyRate: '100', dailyRate: '' }).dailyRate, undefined);
  for (const bad of [
    { hourlyRate: -1 }, { hourlyRate: '-0.01' }, { hourlyRate: 'abc' }, { hourlyRate: '' }, {},
    { hourlyRate: 100, dailyRate: -50 }, { hourlyRate: 100, dailyRate: 'NaN' }, { hourlyRate: 5000000 }
  ]) {
    assert.throws(() => pricingSchema.parse(bad), 'expected rejection for ' + JSON.stringify(bad));
  }
  // Existing lab edit schema still works with partial + preprocessed price fields
  const partial = labSchema.partial().parse({ hourlyRate: '180' });
  assert.equal(partial.hourlyRate, 180);
  assert.throws(() => labSchema.partial().parse({ hourlyRate: -10 }));
  assert.throws(() => labSchema.parse({
    name: 'Lab', institutionName: 'Inst', address: 'Street 1', city: 'Pune', hourlyRate: -5
  }));
});

// ---------------------------------------------------------------------------
// Finance helpers, tax config, CSV
// ---------------------------------------------------------------------------
test('date helpers validate real calendar dates', () => {
  assert.equal(finance.isDateStr('2026-12-18'), true);
  assert.equal(finance.isDateStr('2024-02-29'), true);
  assert.equal(finance.isDateStr('2026-02-31'), false);
  assert.equal(finance.isDateStr('2026-13-01'), false);
  assert.equal(finance.isDateStr('18-12-2026'), false);
  assert.equal(finance.isDateStr(''), false);
  assert.equal(finance.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(finance.weekStartStr('2026-12-18'), '2026-12-14'); // Friday -> Monday
  assert.equal(finance.addMonths('2026-01', -1), '2025-12');
  assert.equal(finance.addMonths('2026-12', 1), '2027-01');
  assert.deepEqual(finance.monthBounds('2024-02'), { from: '2024-02-01', to: '2024-02-29' });
  assert.deepEqual(finance.dateList('2026-12-28', '2027-01-02'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(finance.dateList('2026-02-31', '2026-03-02'), []);
  assert.equal(finance.percentageChange(150, 100), 50);
  assert.equal(finance.percentageChange(0, 0), 0);
  assert.equal(finance.percentageChange(50, 0), null);
  assert.equal(finance.percentageChange(75, 100), -25);
  assert.equal(finance.paymentStatusLabel('created'), 'Pending');
  assert.equal(finance.paymentStatusLabel('succeeded'), 'Successful');
  assert.equal(finance.providerLabel('simulation'), 'Test mode');
  assert.equal(finance.formatMoneyText(1234.5), 'INR 1,234.50');
});

test('invoice tax is only applied when configured and stays inclusive of the paid amount', () => {
  assert.equal(finance.invoiceTaxConfig({}).configured, false);
  assert.equal(finance.invoiceTaxConfig({ INVOICE_TAX_RATE: 'abc' }).configured, false);
  assert.equal(finance.invoiceTaxConfig({ INVOICE_TAX_RATE: '-5' }).configured, false);
  assert.equal(finance.invoiceTaxConfig({ INVOICE_TAX_RATE: '150' }).configured, false);
  assert.deepEqual(finance.invoiceTaxConfig({ INVOICE_TAX_RATE: '18', INVOICE_TAX_LABEL: 'GST' }), { configured: true, rate: 18, label: 'GST' });

  const noTax = finance.computeInvoiceTax(1000, finance.invoiceTaxConfig({}));
  assert.deepEqual(noTax, { configured: false, subtotal: 1000, taxLabel: 'Tax', taxRate: 0, taxAmount: 0, totalAmount: 1000 });

  const withTax = finance.computeInvoiceTax(1000, finance.invoiceTaxConfig({ INVOICE_TAX_RATE: '18' }));
  assert.equal(withTax.configured, true);
  assert.equal(withTax.subtotal, 847.46);
  assert.equal(withTax.taxAmount, 152.54);
  assert.equal(withTax.totalAmount, 1000);
});

test('CSV export escapes values and guards against formula injection', () => {
  assert.equal(finance.csvEscape('plain'), 'plain');
  assert.equal(finance.csvEscape('a,b'), '"a,b"');
  assert.equal(finance.csvEscape('say "hi"'), '"say ""hi"""');
  assert.equal(finance.csvEscape('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(finance.csvEscape('+919999999999'), "'+919999999999");
  assert.equal(finance.csvEscape(-25), '-25'); // numeric cells are not prefixed
  assert.equal(finance.csvEscape(null), '');
  const csv = finance.toCsv(
    [{ key: 'name', label: 'Name' }, { key: 'amount', label: 'Amount' }],
    [{ name: '=cmd', amount: 100.5 }, { name: 'Asha', amount: 0 }]
  );
  assert.equal(csv, "Name,Amount\r\n'=cmd,100.5\r\nAsha,0\r\n");
});

// ---------------------------------------------------------------------------
// Payment provider helpers (no network)
// ---------------------------------------------------------------------------
test('Razorpay credentials are read from env and provider type follows the key', () => {
  assert.equal(provider.razorpayConfig({}).configured, false);
  assert.equal(provider.razorpayConfig({ RAZORPAY_KEY_ID: 'rzp_test_abc' }).configured, false);
  const testCfg = provider.razorpayConfig({ RAZORPAY_KEY_ID: 'rzp_test_abc', RAZORPAY_KEY_SECRET: 's', RAZORPAY_WEBHOOK_SECRET: 'w' });
  assert.equal(testCfg.configured, true);
  assert.equal(testCfg.provider, 'razorpay_test');
  assert.equal(testCfg.webhookConfigured, true);
  const liveCfg = provider.razorpayConfig({ RAZORPAY_KEY_ID: 'rzp_live_abc', RAZORPAY_KEY_SECRET: 's' });
  assert.equal(liveCfg.provider, 'razorpay');
  assert.equal(liveCfg.test, false);
});

test('test mode defaults to non-production and can be overridden explicitly', () => {
  assert.equal(provider.isTestMode({}), true);
  assert.equal(provider.isTestMode({ NODE_ENV: 'production' }), false);
  assert.equal(provider.isTestMode({ NODE_ENV: 'production', PAYMENTS_TEST_MODE: 'true' }), true);
  assert.equal(provider.isTestMode({ NODE_ENV: 'development', PAYMENTS_TEST_MODE: 'false' }), false);
});

test('checkout signature verification accepts only the matching HMAC', () => {
  const secret = 'key_secret_test';
  const orderId = 'order_ABC123';
  const paymentId = 'pay_XYZ789';
  const signature = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  assert.equal(provider.verifyRazorpaySignature({ orderId, paymentId, signature, secret }), true);
  assert.equal(provider.verifyRazorpaySignature({ orderId, paymentId, signature: signature.toUpperCase(), secret }), true);
  assert.equal(provider.verifyRazorpaySignature({ orderId, paymentId, signature, secret: 'other' }), false);
  assert.equal(provider.verifyRazorpaySignature({ orderId, paymentId: 'pay_OTHER', signature, secret }), false);
  assert.equal(provider.verifyRazorpaySignature({ orderId, paymentId, signature: 'not-hex', secret }), false);
  assert.equal(provider.verifyRazorpaySignature({ orderId, paymentId, signature: '', secret }), false);
});

test('webhook signature verification works on the raw body buffer', () => {
  const secret = 'whsec_test';
  const raw = Buffer.from('{"event":"payment.captured","payload":{}}');
  const good = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  assert.equal(provider.verifyWebhookSignature(raw, good, secret), true);
  assert.equal(provider.verifyWebhookSignature(raw, 'a'.repeat(64), secret), false);
  assert.equal(provider.verifyWebhookSignature(Buffer.from('{"event":"x"}'), good, secret), false);
  assert.equal(provider.verifyWebhookSignature(undefined, good, secret), false);
  assert.equal(provider.verifyWebhookSignature(raw, null, secret), false);
});

// ---------------------------------------------------------------------------
// Invoices & PDFs
// ---------------------------------------------------------------------------
test('invoice numbers use LN-YYYYMM-##### format', () => {
  assert.equal(formatInvoiceNumber(1, new Date('2026-12-18T06:00:00Z')), 'LN-202612-00001');
  assert.equal(formatInvoiceNumber(42, new Date('2026-01-05T06:00:00Z')), 'LN-202601-00042');
  assert.equal(formatInvoiceNumber(123456, new Date('2026-12-18T06:00:00Z')), 'LN-202612-123456');
});

const sampleInvoice = (overrides = {}) => ({
  invoiceNumber: 'LN-202612-00001',
  booking: '6751abc1234567890abcdef1',
  paymentStatus: 'paid',
  provider: 'simulation',
  transactionReference: 'SIM-1234',
  issuedAt: new Date('2026-12-18T06:00:00Z'),
  customer: { name: 'Aarav Sharma', email: 'aarav@example.com', phone: '+91 99999 00000' },
  labDetails: { name: 'Central Computing Lab', institutionName: 'LabNova Institute', address: '12 Main Street', city: 'Pune', state: 'MH' },
  bookingDetails: { date: '2026-12-20', startTime: '10:00', endTime: '12:00', durationHours: 2, quantity: 2, computers: ['PC-01', 'PC-02'] },
  lineItems: [{ description: 'Central Computing Lab - computer lab rental', quantity: 2, unitAmount: 500, amount: 1000 }],
  subtotal: 1000, taxConfigured: false, taxLabel: 'Tax', taxRate: 0, taxAmount: 0, totalAmount: 1000,
  currency: 'INR',
  ...overrides
});

test('invoice PDF renders a valid PDF document with key details', () => {
  const pdf = renderInvoicePdf(sampleInvoice());
  assert.ok(Buffer.isBuffer(pdf));
  const text = pdf.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.match(text, /\/Type \/Catalog/);
  assert.match(text, /\/Type \/Page\b/);
  assert.match(text, /%%EOF\s*$/);
  assert.match(text, /LN-202612-00001/);
  assert.match(text, /LabNova/);
  assert.match(text, /Aarav Sharma/);
  assert.match(text, /Central Computing Lab/);
  assert.match(text, /INR 1,000\.00/);
  assert.match(text, /Taxes/);
  assert.match(text, /Test mode payment/);
  // PDF xref offsets point to real object offsets
  const startxref = Number(text.match(/startxref\s+(\d+)\s+%%EOF/)[1]);
  assert.equal(text.slice(startxref, startxref + 4), 'xref');
});

test('invoice PDF shows configured tax and refunded state', () => {
  const taxed = renderInvoicePdf(sampleInvoice({
    subtotal: 847.46, taxConfigured: true, taxLabel: 'GST', taxRate: 18, taxAmount: 152.54, totalAmount: 1000, provider: 'razorpay'
  })).toString('latin1');
  assert.match(taxed, /GST/);
  assert.match(taxed, /18% included/);
  assert.match(taxed, /INR 152\.54/);
  assert.doesNotMatch(taxed, /Test mode payment/);

  const refunded = renderInvoicePdf(sampleInvoice({
    paymentStatus: 'refunded', refundedAt: new Date('2026-12-19T06:00:00Z'), refundReference: 'TEST-REFUND-1'
  })).toString('latin1');
  assert.match(refunded, /Refunded/);
  assert.ok(refunded.includes('Total \\(refunded\\)'), 'expected a refunded total label in the PDF');
  assert.match(refunded, /TEST-REFUND-1/);
});

test('PDF helpers sanitise unsupported glyphs', () => {
  assert.equal(sanitizeText('₹1,000 – “Lab” • ok…'), 'INR 1,000 - "Lab" - ok...');
});

test('report types cover every required report for each role', () => {
  assert.deepEqual(REPORT_TYPES.user, ['bookings', 'payments', 'invoices']);
  assert.deepEqual(REPORT_TYPES.owner, ['bookings', 'revenue', 'utilization', 'payments', 'monthly']);
  assert.deepEqual(REPORT_TYPES.admin, ['bookings', 'users', 'labs', 'revenue', 'payments']);
});

test('report PDF renders summary, table and paginates long reports', () => {
  const makeReport = (rows) => ({
    title: 'Revenue report', scope: 'owner', type: 'revenue',
    filters: { from: '2026-12-01', to: '2026-12-31', status: null, labName: 'Central Lab' },
    summary: [
      { label: 'Revenue (successful)', value: 1500, format: 'money' },
      { label: 'Successful payments', value: 2 },
      { label: 'Average utilization', value: 42.5, format: 'percent' }
    ],
    columns: [
      { key: 'date', label: 'Date', width: 1.6 },
      { key: 'reference', label: 'Reference', width: 2.2 },
      { key: 'amount', label: 'Amount', width: 1.1, format: 'money', align: 'right' },
      { key: 'status', label: 'Status', width: 1 }
    ],
    rows,
    generatedAt: '2026-12-18T06:00:00Z'
  });
  const small = renderReportPdf(makeReport([
    { date: '2026-12-18 10:00', reference: 'SIM-1', amount: 1500, status: 'Successful' }
  ]));
  assert.ok(Buffer.isBuffer(small));
  const text = small.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.match(text, /Revenue report/);
  assert.match(text, /OWNER REPORT/);
  assert.match(text, /INR 1,500\.00/);
  assert.match(text, /42\.5%/);
  assert.match(text, /SIM-1/);
  assert.match(text, /%%EOF\s*$/);

  const many = Array.from({ length: 140 }, (_, i) => ({
    date: `2026-12-${String((i % 28) + 1).padStart(2, '0')} 10:00`, reference: `SIM-${i}`, amount: 100, status: 'Successful'
  }));
  const big = renderReportPdf(makeReport(many)).toString('latin1');
  const pageCount = Number((big.match(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/) || [])[1]);
  assert.ok(pageCount >= 2, 'expected a multi-page PDF for 140 rows, got ' + pageCount);
});

// ---------------------------------------------------------------------------
// Role guard + HTTP authentication/validation checks
// ---------------------------------------------------------------------------
test('allowRoles permits listed roles and blocks others with 403', () => {
  const res = () => {
    const out = { status: 200, body: null };
    out.status = (code) => { out.code = code; return out; };
    out.json = (payload) => { out.body = payload; return out; };
    return out;
  };
  let nextCalled = false;
  const r1 = res();
  allowRoles('admin')({ user: { role: 'admin' } }, r1, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  const r2 = res();
  allowRoles('admin')({ user: { role: 'user' } }, r2, () => {});
  assert.equal(r2.code, 403);
  assert.equal(r2.body.success, false);
});

const app = express();
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use('/api/invoices', invoices);
app.use('/api/payments', payments);
app.use('/api/finance', financeRoutes);
app.use('/api/reports', reports);
app.use('/api/labs', labs);
app.use('/api/bookings', bookings);
app.use(errorHandler);

let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());
const call = (p, { method = 'GET', body, headers = {} } = {}) => fetch(base + p, {
  method, headers: { 'Content-Type': 'application/json', ...headers }, body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('Phase 6 financial, invoice, report and pricing APIs require authentication', async () => {
  const endpoints = [
    ['GET', '/api/invoices'], ['GET', '/api/invoices/abc'], ['GET', '/api/invoices/abc/pdf'],
    ['GET', '/api/payments/config'], ['POST', '/api/payments/order'], ['POST', '/api/payments/verify'],
    ['POST', '/api/payments/simulate-success'], ['POST', '/api/payments/abc/refund'],
    ['GET', '/api/payments/mine'], ['GET', '/api/payments/booking/abc'],
    ['GET', '/api/finance/owner'], ['GET', '/api/finance/admin'],
    ['GET', '/api/reports/user'], ['GET', '/api/reports/owner'], ['GET', '/api/reports/admin'],
    ['PATCH', '/api/labs/abc/pricing']
  ];
  for (const [method, path] of endpoints) {
    const r = await call(path, { method });
    assert.equal(r.status, 401, `${method} ${path}`);
    assert.equal(r.body.success, false);
  }
});

test('public price quote validates input before touching the database', async () => {
  const missing = await call('/api/bookings/quote');
  assert.equal(missing.status, 400);
  assert.match(missing.body.message, /labId is required/);
  const badDate = await call('/api/bookings/quote?labId=abc&date=20-12-2026&startTime=10:00&endTime=11:00&quantity=1');
  assert.equal(badDate.status, 400);
  assert.match(badDate.body.message, /YYYY-MM-DD/);
  const badQty = await call('/api/bookings/quote?labId=abc&date=2026-12-20&startTime=10:00&endTime=11:00&quantity=0');
  assert.equal(badQty.status, 400);
  assert.match(badQty.body.message, /quantity/i);
});

test('Razorpay webhook is refused when unconfigured, rejects bad signatures and accepts signed ignored events', async () => {
  const saved = { ...process.env };
  try {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    const unconfigured = await call('/api/payments/webhook/razorpay', { method: 'POST', body: { event: 'payment.captured' } });
    assert.equal(unconfigured.status, 503);

    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_phase6_test';
    const payload = JSON.stringify({ event: 'payment.captured', payload: {} });
    const bad = await call('/api/payments/webhook/razorpay', {
      method: 'POST', body: payload, headers: { 'x-razorpay-signature': 'b'.repeat(64) }
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.success, false);

    const missingSig = await call('/api/payments/webhook/razorpay', { method: 'POST', body: payload });
    assert.equal(missingSig.status, 400);

    const goodSig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(Buffer.from(payload)).digest('hex');
    const signed = await call('/api/payments/webhook/razorpay', {
      method: 'POST', body: payload, headers: { 'x-razorpay-signature': goodSig }
    });
    assert.equal(signed.status, 200);
    assert.equal(signed.body.received, true);
    assert.equal(signed.body.ignored, 'missing_payment_entity');

    const unknownPayload = JSON.stringify({ event: 'order.created', payload: {} });
    const unknownSig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(Buffer.from(unknownPayload)).digest('hex');
    const unknown = await call('/api/payments/webhook/razorpay', {
      method: 'POST', body: unknownPayload, headers: { 'x-razorpay-signature': unknownSig }
    });
    assert.equal(unknown.status, 200);
    assert.equal(unknown.body.ignored, 'unhandled_event');
  } finally {
    for (const key of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET']) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});
