import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { Payment } from '../models/Payment.js';
import { Booking } from '../models/Booking.js';
import { Invoice } from '../models/Invoice.js';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { notifyAdmins } from '../services/notificationService.js';
import {
  razorpayConfig, providerForGateway, isTestMode,
  createRazorpayOrder, fetchRazorpayPayment, captureRazorpayPayment,
  verifyRazorpaySignature, verifyWebhookSignature
} from '../services/paymentProvider.js';
import { completePayment, failPayment, refundPayment } from '../services/paymentService.js';
import { DATE_RE, createdAtRange, paymentStatusLabel } from '../services/finance.js';

const router = Router();
const PAYMENT_STATUSES = ['created', 'succeeded', 'failed', 'refunded'];
const statusLabel = (s) => paymentStatusLabel(s);

async function attachInvoices(payments) {
  if (!payments.length) return [];
  const invoices = await Invoice.find({ payment: { $in: payments.map((p) => p._id) } })
    .select('invoiceNumber payment paymentStatus issuedAt totalAmount')
    .lean();
  const byPayment = new Map(invoices.map((inv) => [String(inv.payment), inv]));
  return payments.map((p) => {
    const plain = typeof p.toObject === 'function' ? p.toObject() : p;
    const inv = byPayment.get(String(plain._id));
    return {
      ...plain,
      statusLabel: statusLabel(plain.status),
      paidAt: plain.paidAt || plain.createdAt,
      invoice: inv ? {
        _id: inv._id, invoiceNumber: inv.invoiceNumber, paymentStatus: inv.paymentStatus,
        issuedAt: inv.issuedAt, totalAmount: inv.totalAmount
      } : null
    };
  });
}

// ---------------------------------------------------------------------------
// Razorpay webhook: verified with HMAC over the raw request body. No user session.
// ---------------------------------------------------------------------------
router.post('/webhook/razorpay', asyncHandler(async (req, res) => {
  const cfg = razorpayConfig();
  if (!cfg.webhookConfigured) throw new AppError('Webhook signing secret is not configured', 503);
  const signature = req.headers['x-razorpay-signature'];
  if (!verifyWebhookSignature(req.rawBody, signature, cfg.webhookSecret)) {
    throw new AppError('Invalid webhook signature', 400);
  }

  const event = req.body?.event;
  const payload = req.body?.payload || {};

  if (event === 'payment.captured' || event === 'order.paid') {
    const entity = payload.payment?.entity;
    if (!entity?.id || !entity?.order_id) return res.json({ success: true, received: true, ignored: 'missing_payment_entity' });

    const payment = await Payment.findOne({ providerOrderId: entity.order_id, provider: { $in: ['razorpay', 'razorpay_test'] } });
    if (!payment) return res.json({ success: true, received: true, ignored: 'unknown_order' });

    const expectedPaise = Math.round(payment.amount * 100);
    if (Number(entity.amount) !== expectedPaise || String(entity.currency || 'INR').toUpperCase() !== String(payment.currency || 'INR').toUpperCase()) {
      console.error(`Razorpay webhook amount mismatch for order ${entity.order_id}`);
      await notifyAdmins({
        title: 'Payment mismatch flagged',
        message: `A provider webhook for order ${entity.order_id} did not match the expected booking amount. No payment was recorded.`,
        link: '/admin/payments', type: 'payment'
      });
      return res.json({ success: true, received: true, ignored: 'amount_mismatch' });
    }
    if (payment.status === 'refunded') return res.json({ success: true, received: true, ignored: 'already_refunded' });

    await completePayment(payment, { providerPaymentId: entity.id, verifiedVia: 'webhook', providerSignatureVerified: false });
    return res.json({ success: true, received: true });
  }

  if (event === 'payment.failed') {
    const entity = payload.payment?.entity;
    if (!entity?.order_id) return res.json({ success: true, received: true, ignored: 'missing_payment_entity' });
    const payment = await Payment.findOne({ providerOrderId: entity.order_id, status: 'created' });
    if (payment) await failPayment(payment._id, entity.error_description || entity.error_code || 'Payment failed at provider');
    return res.json({ success: true, received: true });
  }

  if (event === 'refund.processed' || event === 'refund.created') {
    const entity = payload.refund?.entity;
    if (!entity?.payment_id) return res.json({ success: true, received: true, ignored: 'missing_refund_entity' });
    const payment = await Payment.findOne({ providerPaymentId: entity.payment_id });
    if (!payment) return res.json({ success: true, received: true, ignored: 'unknown_payment' });
    if (payment.status === 'refunded') return res.json({ success: true, received: true });
    if (Number(entity.amount) !== Math.round(payment.amount * 100)) {
      console.error(`Razorpay webhook refund amount mismatch for payment ${payment._id}`);
      return res.json({ success: true, received: true, ignored: 'amount_mismatch' });
    }
    if (payment.status === 'succeeded') {
      await refundPayment(payment, { externalRefund: true, refundReference: entity.id });
    }
    return res.json({ success: true, received: true });
  }

  res.json({ success: true, received: true, ignored: 'unhandled_event' });
}));

router.use(protect);

// Payment configuration for the checkout UI. Only the public key id is exposed.
router.get('/config', asyncHandler(async (req, res) => {
  const cfg = razorpayConfig();
  res.json({
    success: true,
    data: {
      gatewayConfigured: cfg.configured,
      provider: cfg.configured ? cfg.provider : 'simulation',
      publicKey: cfg.configured ? cfg.keyId : null,
      testMode: isTestMode(),
      webhookConfigured: cfg.webhookConfigured,
      currency: 'INR'
    }
  });
}));

const orderSchema = z.object({ bookingId: z.string().min(1) });

// Start a gateway payment: creates a Razorpay order and links a pending Payment row to the booking.
router.post('/order', allowRoles('user'), asyncHandler(async (req, res) => {
  const { bookingId } = orderSchema.parse(req.body || {});
  const booking = await Booking.findOne({ _id: bookingId, user: req.user._id }).populate('lab', 'name');
  if (!booking) throw new AppError('Booking not found', 404);
  if (booking.status !== 'confirmed') throw new AppError('Booking must be approved by the lab owner before payment', 409);
  if (booking.paymentStatus === 'paid') throw new AppError('This booking is already paid', 409);
  if (booking.paymentStatus === 'refunded') throw new AppError('This booking payment was already refunded', 409);
  if (!(booking.amount > 0)) throw new AppError('This booking has no payable amount', 409);

  const cfg = razorpayConfig();
  const testMode = isTestMode();

  if (!cfg.configured) {
    if (!testMode) throw new AppError('Online payments are not configured yet', 503);
    return res.json({
      success: true,
      message: 'Payment gateway is not configured. Test mode is available.',
      data: {
        gatewayConfigured: false, testMode: true, provider: 'simulation', currency: 'INR',
        bookingId: booking._id, amount: booking.amount, amountPaise: Math.round(booking.amount * 100),
        labName: booking.lab?.name || ''
      }
    });
  }

  const provider = providerForGateway();
  const existing = await Payment.findOne({ booking: booking._id, status: 'created' });
  if (existing?.providerOrderId && existing.provider === provider) {
    // Reuse an open order for the same booking instead of creating duplicate payment records.
    return res.json({
      success: true,
      data: {
        gatewayConfigured: true, orderId: existing.providerOrderId, amount: Math.round(existing.amount * 100),
        currency: existing.currency || 'INR', publicKey: cfg.keyId, bookingId: booking._id,
        paymentId: existing._id, provider, amountDisplay: existing.amount, reused: true
      }
    });
  }
  if (existing) await failPayment(existing._id, 'Payment session replaced');

  const amountPaise = Math.round(booking.amount * 100);
  const receipt = `labnova_${String(booking._id).slice(-24)}`;
  const order = await createRazorpayOrder({
    amountPaise,
    receipt,
    notes: { bookingId: String(booking._id), lab: String(booking.lab?.name || '').slice(0, 60), userId: String(req.user._id) }
  });

  let payment = null;
  try {
    payment = await Payment.create({
      booking: booking._id, user: req.user._id, amount: booking.amount, currency: order.currency || 'INR',
      provider, transactionReference: `ORDER-${order.id}`, providerOrderId: order.id, status: 'created'
    });
  } catch (err) {
    if (err?.code === 11000) {
      const again = await Payment.findOne({ booking: booking._id, status: 'created' });
      if (again?.providerOrderId === order.id) payment = again;
      else throw new AppError('Another payment is already in progress for this booking', 409);
    } else throw err;
  }

  res.status(201).json({
    success: true,
    data: {
      gatewayConfigured: true, orderId: order.id, amount: order.amount ?? amountPaise,
      currency: order.currency || 'INR', publicKey: cfg.keyId, bookingId: booking._id,
      paymentId: payment._id, provider, amountDisplay: booking.amount
    }
  });
}));

const verifySchema = z.object({
  bookingId: z.string().min(1),
  razorpay_order_id: z.string().min(1).max(120),
  razorpay_payment_id: z.string().min(1).max(120),
  razorpay_signature: z.string().min(1).max(200)
});

// Verify the checkout result on the backend: signature + provider payment state/amount/order.
router.post('/verify', allowRoles('user'), asyncHandler(async (req, res) => {
  const payload = verifySchema.parse(req.body || {});
  const cfg = razorpayConfig();
  if (!cfg.configured) throw new AppError('Payment gateway is not configured', 503);

  const booking = await Booking.findOne({ _id: payload.bookingId, user: req.user._id });
  if (!booking) throw new AppError('Booking not found', 404);

  const payment = await Payment.findOne({ booking: booking._id, providerOrderId: payload.razorpay_order_id });
  if (!payment) throw new AppError('Payment order not found for this booking', 404);
  if (payment.status === 'succeeded') {
    if (payment.providerPaymentId && payment.providerPaymentId !== payload.razorpay_payment_id) {
      throw new AppError('This booking was already paid with a different transaction', 409);
    }
    const invoice = await Invoice.findOne({ payment: payment._id });
    return res.json({ success: true, message: 'Payment already verified', data: payment, invoice });
  }
  if (payment.status === 'refunded') throw new AppError('This payment was already refunded', 409);

  const validSignature = verifyRazorpaySignature({
    orderId: payload.razorpay_order_id,
    paymentId: payload.razorpay_payment_id,
    signature: payload.razorpay_signature,
    secret: cfg.keySecret
  });
  if (!validSignature) throw new AppError('Payment signature verification failed', 400);

  let providerPayment = await fetchRazorpayPayment(payload.razorpay_payment_id);
  const expectedPaise = Math.round(payment.amount * 100);
  if (providerPayment.order_id !== payload.razorpay_order_id
    || Number(providerPayment.amount) !== expectedPaise
    || String(providerPayment.currency || 'INR').toUpperCase() !== String(payment.currency || 'INR').toUpperCase()) {
    throw new AppError('Payment details do not match this booking', 400);
  }

  if (providerPayment.status === 'authorized') {
    providerPayment = await captureRazorpayPayment(providerPayment.id, { amount: providerPayment.amount, currency: providerPayment.currency });
  }
  if (providerPayment.status !== 'captured') {
    throw new AppError(`Payment is not captured yet (provider status: ${providerPayment.status || 'unknown'}). Please retry verification.`, 409);
  }

  const duplicate = await Payment.findOne({ providerPaymentId: providerPayment.id, _id: { $ne: payment._id } });
  if (duplicate) throw new AppError('This transaction is already linked to another payment', 409);

  const { payment: completed, invoice } = await completePayment(payment, {
    providerPaymentId: providerPayment.id,
    verifiedVia: 'checkout',
    providerSignatureVerified: true
  });
  res.json({ success: true, message: 'Payment verified and recorded', data: completed, invoice });
}));

// TEST MODE ONLY (explicitly labelled; never a real payment). Disabled in production by default.
router.post('/simulate-success', allowRoles('user'), asyncHandler(async (req, res) => {
  if (!isTestMode()) throw new AppError('Test-mode payments are disabled', 403);
  const bookingId = req.body?.bookingId;
  if (!bookingId) throw new AppError('bookingId is required');
  const booking = await Booking.findOne({ _id: bookingId, user: req.user._id }).populate('lab', 'name');
  if (!booking) throw new AppError('Booking not found', 404);
  if (booking.status !== 'confirmed') throw new AppError('Booking must be approved by the lab owner before payment', 409);
  if (booking.paymentStatus === 'paid') throw new AppError('This booking is already paid', 409);
  if (booking.paymentStatus === 'refunded') throw new AppError('This booking payment was already refunded', 409);

  const transactionReference = `SIM-${crypto.randomUUID()}`;
  let payment;
  try {
    payment = await Payment.create({
      booking: booking._id, user: req.user._id, amount: booking.amount, currency: 'INR',
      provider: 'simulation', transactionReference, status: 'created'
    });
  } catch (err) {
    if (err?.code === 11000) throw new AppError('A payment is already being processed for this booking', 409);
    throw err;
  }
  try {
    const { payment: completed, invoice } = await completePayment(payment, {
      verifiedVia: 'test_mode', providerSignatureVerified: false, transactionReference
    });
    res.status(201).json({ success: true, message: 'TEST MODE: no money was charged', data: completed, invoice });
  } catch (err) {
    await failPayment(payment._id, 'Test payment could not be completed');
    throw err;
  }
}));

// Admin-initiated refund. Real gateway payments are refunded through the provider.
router.post('/:id/refund', allowRoles('admin'), asyncHandler(async (req, res) => {
  const payment = await Payment.findById(req.params.id);
  if (!payment) throw new AppError('Payment not found', 404);
  const refunded = await refundPayment(payment);
  res.json({ success: true, message: 'Refund recorded', data: refunded });
}));

router.get('/mine', asyncHandler(async (req, res) => {
  const { status, from, to } = req.query;
  const filter = {};
  if (req.user.role === 'user') filter.user = req.user._id;
  else if (req.user.role === 'owner') {
    const ids = await Booking.find({ owner: req.user._id }).distinct('_id');
    filter.booking = { $in: ids };
  }
  if (status) {
    if (!PAYMENT_STATUSES.includes(status)) throw new AppError('Invalid payment status');
    filter.status = status;
  }
  if (from || to) {
    if (from && !DATE_RE.test(from)) throw new AppError('from must use YYYY-MM-DD');
    if (to && !DATE_RE.test(to)) throw new AppError('to must use YYYY-MM-DD');
    if (from && to && from > to) throw new AppError('from must not be after to');
    Object.assign(filter, createdAtRange(from || to, to || from));
  }
  const payments = await Payment.find(filter)
    .populate({ path: 'booking', select: 'date startTime endTime status paymentStatus lab', populate: { path: 'lab', select: 'name city' } })
    .populate('user', 'name email')
    .sort({ createdAt: -1 })
    .limit(500);
  res.json({ success: true, data: await attachInvoices(payments) });
}));

// All payments (with invoices) for one booking; restricted to the booking parties or an admin.
router.get('/booking/:bookingId', asyncHandler(async (req, res) => {
  const booking = await Booking.findById(req.params.bookingId)
    .select('user owner amount paymentStatus status date startTime endTime lab')
    .populate('lab', 'name city');
  if (!booking) throw new AppError('Booking not found', 404);
  const uid = String(req.user._id);
  const allowed = req.user.role === 'admin'
    || String(booking.user) === uid || String(booking.owner) === uid;
  if (!allowed) throw new AppError('Not your booking', 403);
  const payments = await Payment.find({ booking: booking._id }).populate('user', 'name email').sort({ createdAt: -1 });
  res.json({
    success: true,
    data: {
      booking: {
        _id: booking._id, amount: booking.amount, paymentStatus: booking.paymentStatus, status: booking.status,
        date: booking.date, startTime: booking.startTime, endTime: booking.endTime, lab: booking.lab
      },
      payments: await attachInvoices(payments)
    }
  });
}));

export default router;
