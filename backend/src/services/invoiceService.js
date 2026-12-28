// Invoice lifecycle (idempotent creation from a successful payment) and PDF rendering.
import { Invoice } from '../models/Invoice.js';
import { Counter } from '../models/Counter.js';
import { Booking } from '../models/Booking.js';
import { AppError } from '../utils/AppError.js';
import { createPdf, drawTable, PAGE, PDF_COLORS } from '../utils/pdf.js';
import {
  billableHours, round2, computeInvoiceTax, invoiceTaxConfig,
  formatMoneyText, providerLabel, localDateKey
} from './finance.js';

/** Invoice numbers look like LN-YYYYMM-00001 using the local booking calendar month. */
export function formatInvoiceNumber(seq, date = new Date()) {
  const month = localDateKey(date).replace(/-/g, '').slice(0, 6);
  return `LN-${month}-${String(seq).padStart(5, '0')}`;
}

async function nextInvoiceSequence() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const counter = await Counter.findByIdAndUpdate(
        'invoice',
        { $inc: { seq: 1 } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
      return counter.seq;
    } catch (err) {
      if (err?.code !== 11000 || attempt === 1) throw err;
    }
  }
  throw new AppError('Could not allocate an invoice number', 500);
}

/**
 * Create (or return the existing) invoice for a completed payment.
 * Snapshots booking/customer/lab details so later edits do not change historical invoices.
 */
export async function ensureInvoiceForPayment(payment) {
  if (!payment) throw new AppError('Payment not found', 404);
  if (!['succeeded', 'refunded'].includes(payment.status)) {
    throw new AppError('Invoices are available only for completed payments', 409);
  }

  const existing = await Invoice.findOne({ payment: payment._id });
  if (existing) {
    if (payment.status === 'refunded' && existing.paymentStatus !== 'refunded') {
      existing.paymentStatus = 'refunded';
      existing.refundedAt = payment.refundedAt || new Date();
      if (payment.refundReference) existing.refundReference = payment.refundReference;
      await existing.save();
    }
    return existing;
  }

  const bookingId = payment.booking?._id || payment.booking;
  const booking = await Booking.findById(bookingId)
    .populate('user', 'name email phone')
    .populate('lab', 'name institutionName address city state')
    .populate('computers', 'computerNumber');
  if (!booking) throw new AppError('Booking not found for invoice', 404);

  const tax = computeInvoiceTax(payment.amount, invoiceTaxConfig());
  let hours = 0;
  try { hours = round2(billableHours(booking.startTime, booking.endTime)); } catch { hours = 0; }
  const quantity = Math.max(1, Number(booking.quantity) || (booking.computers?.length || 1));
  const unitAmount = round2(tax.subtotal / quantity);
  const labName = booking.lab?.name || 'Computer lab';
  const computers = (booking.computers || []).map((c) => c?.computerNumber).filter(Boolean);
  const issuedAt = new Date();
  const seq = await nextInvoiceSequence();

  const doc = {
    invoiceNumber: formatInvoiceNumber(seq, issuedAt),
    payment: payment._id,
    booking: booking._id,
    user: booking.user?._id || booking.user,
    owner: booking.owner,
    lab: booking.lab?._id || booking.lab,
    seller: { name: 'LabNova' },
    customer: {
      name: booking.user?.name || 'Customer',
      email: booking.user?.email || '',
      phone: booking.user?.phone || ''
    },
    labDetails: {
      name: labName,
      institutionName: booking.lab?.institutionName || '',
      address: booking.lab?.address || '',
      city: booking.lab?.city || '',
      state: booking.lab?.state || ''
    },
    bookingDetails: {
      date: booking.date,
      startTime: booking.startTime,
      endTime: booking.endTime,
      durationHours: hours,
      quantity,
      computers
    },
    lineItems: [{
      description: `${labName} - computer lab rental (${booking.startTime}-${booking.endTime}, ${hours} h x ${quantity} computer${quantity === 1 ? '' : 's'})`,
      quantity,
      unitAmount,
      amount: tax.subtotal
    }],
    subtotal: tax.subtotal,
    taxConfigured: tax.configured,
    taxLabel: tax.taxLabel,
    taxRate: tax.taxRate,
    taxAmount: tax.taxAmount,
    taxIncluded: true,
    totalAmount: tax.totalAmount,
    currency: payment.currency || 'INR',
    paymentStatus: payment.status === 'refunded' ? 'refunded' : 'paid',
    transactionReference: payment.transactionReference,
    provider: payment.provider,
    issuedAt,
    refundedAt: payment.status === 'refunded' ? (payment.refundedAt || issuedAt) : undefined,
    refundReference: payment.status === 'refunded' ? payment.refundReference : undefined
  };

  try {
    return await Invoice.create(doc);
  } catch (err) {
    if (err?.code === 11000) {
      const again = await Invoice.findOne({ payment: payment._id });
      if (again) return again;
    }
    throw err;
  }
}

export async function markInvoiceRefunded(paymentId, { refundedAt = new Date(), refundReference } = {}) {
  const update = { paymentStatus: 'refunded', refundedAt };
  if (refundReference) update.refundReference = refundReference;
  return Invoice.findOneAndUpdate({ payment: paymentId }, { $set: update }, { new: true });
}

/** Render a clean, single-page A4 invoice PDF. */
export function renderInvoicePdf(invoice) {
  const inv = typeof invoice?.toObject === 'function' ? invoice.toObject() : invoice;
  const doc = createPdf({ title: `Invoice ${inv.invoiceNumber}`, subject: `LabNova invoice for booking ${inv.booking}` });
  const M = PAGE.margin;
  const W = PAGE.width - M * 2;
  const { NAVY, INK, MUTED, LEAF, WHITE, LINE } = PDF_COLORS;
  const testMode = inv.provider === 'simulation' || inv.provider === 'razorpay_test';

  // Header band
  doc.rect(0, 0, PAGE.width, 118, { fill: NAVY });
  doc.rect(M, 28, 38, 38, { fill: LEAF });
  doc.text('LN', M, 39, { size: 15, bold: true, color: NAVY, align: 'center', maxWidth: 38 });
  doc.text('LabNova', M + 50, 27, { size: 23, bold: true, color: WHITE });
  doc.text('Discover. Book. Use. Manage.', M + 50, 58, { size: 8.5, color: [0.75, 0.8, 0.87] });
  doc.text('INVOICE', M, 30, { size: 20, bold: true, color: WHITE, align: 'right', maxWidth: W });
  doc.text(inv.invoiceNumber, M, 58, { size: 10.5, bold: true, color: LEAF, align: 'right', maxWidth: W });
  doc.text('Computer lab booking', M, 75, { size: 8.5, color: [0.75, 0.8, 0.87], align: 'right', maxWidth: W });

  // Invoice meta grid
  let y = 138;
  doc.text('INVOICE DETAILS', M, y, { size: 8.5, bold: true, color: MUTED });
  y += 16;
  const leftMeta = [
    ['Invoice number', inv.invoiceNumber],
    ['Invoice date', localDateKey(inv.issuedAt)],
    ['Booking ID', String(inv.booking || '')],
    ['Transaction ref.', inv.transactionReference || '-']
  ];
  const rightMeta = [
    ['Payment status', inv.paymentStatus === 'refunded' ? 'Refunded' : 'Paid'],
    ['Payment method', `${providerLabel(inv.provider)}${testMode ? ' (test mode)' : ''}`],
    ['Booking', `${inv.bookingDetails?.date || '-'}  ${inv.bookingDetails?.startTime || ''}-${inv.bookingDetails?.endTime || ''}`],
    ['Duration', `${inv.bookingDetails?.durationHours ?? 0} h x ${inv.bookingDetails?.quantity ?? 1} computer(s)`]
  ];
  for (let i = 0; i < 4; i += 1) {
    const ry = y + i * 16;
    doc.text(leftMeta[i][0], M, ry, { size: 8, color: MUTED });
    doc.text(leftMeta[i][1], M + 92, ry, { size: 9, bold: true, color: INK, maxWidth: 160 });
    doc.text(rightMeta[i][0], M + 262, ry, { size: 8, color: MUTED });
    doc.text(rightMeta[i][1], M + 344, ry, { size: 9, bold: true, color: INK, maxWidth: W - 344 });
  }
  y += 4 * 16 + 8;

  // Parties
  const boxH = 98;
  const boxFill = [0.976, 0.98, 0.985];
  doc.rect(M, y, 248, boxH, { fill: boxFill, stroke: LINE, lineWidth: 0.6 });
  doc.rect(M + 267, y, W - 267, boxH, { fill: boxFill, stroke: LINE, lineWidth: 0.6 });
  doc.text('BILLED TO', M + 12, y + 11, { size: 8, bold: true, color: MUTED });
  doc.text(inv.customer?.name || 'Customer', M + 12, y + 27, { size: 10.5, bold: true, color: NAVY, maxWidth: 224 });
  doc.text(inv.customer?.email || '-', M + 12, y + 43, { size: 8.5, color: INK, maxWidth: 224 });
  if (inv.customer?.phone) doc.text(inv.customer.phone, M + 12, y + 57, { size: 8.5, color: INK, maxWidth: 224 });
  if (inv.bookingDetails?.computers?.length) {
    doc.text(`Computers: ${inv.bookingDetails.computers.join(', ')}`, M + 12, y + 73, { size: 8, color: MUTED, maxWidth: 224 });
  }

  const lx = M + 267 + 12;
  const lw = W - 267 - 24;
  doc.text('LAB DETAILS', lx, y + 11, { size: 8, bold: true, color: MUTED });
  doc.text(inv.labDetails?.name || 'Computer lab', lx, y + 27, { size: 10.5, bold: true, color: NAVY, maxWidth: lw });
  doc.text(inv.labDetails?.institutionName || '-', lx, y + 43, { size: 8.5, color: INK, maxWidth: lw });
  const loc = [inv.labDetails?.address, inv.labDetails?.city, inv.labDetails?.state].filter(Boolean).join(', ');
  doc.text(loc || '-', lx, y + 57, { size: 8.5, color: INK, maxWidth: lw });
  y += boxH + 22;

  // Line items
  doc.text('BOOKING CHARGES', M, y, { size: 8.5, bold: true, color: MUTED });
  y += 14;
  const lineItems = (inv.lineItems || []).map((it) => (typeof it?.toObject === 'function' ? it.toObject() : it));
  const rows = lineItems.length ? lineItems : [{
    description: 'Computer lab rental', quantity: inv.bookingDetails?.quantity || 1,
    unitAmount: inv.subtotal, amount: inv.subtotal
  }];
  const tableEnd = drawTable(doc, {
    columns: [
      { key: 'description', label: 'Description', width: 5.2 },
      { key: 'quantity', label: 'Qty', width: 0.8, align: 'center' },
      { key: 'unitAmount', label: 'Unit price', width: 1.6, align: 'right' },
      { key: 'amount', label: 'Amount', width: 1.6, align: 'right' }
    ],
    rows,
    y,
    width: W,
    fontSize: 8.5,
    rowHeight: 22,
    headerHeight: 22,
    formatValue: (v, col) => (col.key === 'unitAmount' || col.key === 'amount' ? formatMoneyText(v) : (v ?? ''))
  });
  doc.y = tableEnd;
  y = tableEnd + 16;

  // Totals block
  const tW = 230;
  const tX = M + W - tW;
  const totalRow = (label, value, opts = {}) => {
    doc.text(label, tX, y, { size: opts.size || 9, bold: Boolean(opts.bold), color: opts.color || INK });
    doc.text(value, tX, y, { size: opts.size || 9, bold: Boolean(opts.bold), color: opts.valueColor || NAVY, align: 'right', maxWidth: tW });
    y += opts.gap || 17;
  };
  totalRow('Subtotal', formatMoneyText(inv.subtotal));
  if (inv.taxConfigured) totalRow(`${inv.taxLabel || 'Tax'} (${inv.taxRate}% included)`, formatMoneyText(inv.taxAmount));
  else totalRow('Taxes', 'Not configured', { color: MUTED, valueColor: MUTED, size: 8.5 });
  doc.line(tX, y - 4, M + W, y - 4, { color: LINE, width: 0.8 });
  y += 4;
  totalRow(
    inv.paymentStatus === 'refunded' ? 'Total (refunded)' : 'Total paid',
    formatMoneyText(inv.totalAmount),
    { bold: true, size: 11, gap: 24 }
  );

  if (inv.paymentStatus === 'refunded') {
    const refundText = `This payment was refunded${inv.refundedAt ? ` on ${localDateKey(inv.refundedAt)}` : ''}${inv.refundReference ? ` (ref ${inv.refundReference})` : ''}.`;
    doc.rect(M, y, W, 34, { fill: [0.992, 0.953, 0.953], stroke: [0.906, 0.706, 0.706], lineWidth: 0.6 });
    doc.text('Refunded', M + 10, y + 8, { size: 9, bold: true, color: [0.54, 0.17, 0.17] });
    doc.text(refundText, M + 58, y + 8, { size: 8.5, color: [0.54, 0.17, 0.17], maxWidth: W - 68 });
    y += 46;
  }

  // Notes
  if (y < PAGE.height - 150) {
    doc.line(M, y, M + W, y, { color: LINE, width: 0.6 });
    y += 10;
    if (testMode) {
      y = doc.paragraph(
        inv.provider === 'simulation'
          ? 'Test mode payment: this invoice records a simulated payment. No real money was charged.'
          : 'Test mode payment: processed with payment gateway test keys. No real money was charged.',
        M, y, W, { size: 8, color: MUTED }
      );
      y += 4;
    }
    y = doc.paragraph(
      'This is a system-generated invoice from LabNova. Keep it for your records. For booking changes or refunds, contact the lab owner through LabNova.',
      M, y, W, { size: 8, color: MUTED }
    );
  }

  doc.footerText = `Invoice ${inv.invoiceNumber} - LabNova`;
  return doc.toBuffer();
}
