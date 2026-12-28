// Payment state transitions shared by checkout verification, webhooks, admin refunds and cancellations.
// Every transition is conditional on the current status so duplicate events never double-process.
import { Payment } from '../models/Payment.js';
import { Booking } from '../models/Booking.js';
import { AppError } from '../utils/AppError.js';
import { notify } from './notificationService.js';
import { ensureInvoiceForPayment, markInvoiceRefunded } from './invoiceService.js';
import { gatewayConfigured, refundRazorpayPayment } from './paymentProvider.js';
import { formatMoneyText } from './finance.js';

async function finishSuccess(payment) {
  let booking = null;
  try {
    // Only an active, still-unpaid booking is marked paid (never resurrect a cancelled booking).
    await Booking.updateOne(
      { _id: payment.booking, paymentStatus: 'unpaid', status: { $ne: 'cancelled' } },
      { $set: { paymentStatus: 'paid' } }
    );
    booking = await Booking.findById(payment.booking).populate('lab', 'name');
  } catch (err) {
    console.error('Booking payment status update failed:', err.message);
  }

  let invoice = null;
  try { invoice = await ensureInvoiceForPayment(payment); } catch (err) { console.error('Invoice generation failed:', err.message); }

  const testMode = payment.verifiedVia === 'test_mode' || payment.provider === 'simulation';
  const labName = booking?.lab?.name || 'your lab';
  const amountText = formatMoneyText(payment.amount);
  const suffix = testMode ? ' (test mode)' : '';

  await notify(payment.user, {
    title: `Payment successful${suffix}`,
    message: `Payment of ${amountText} for ${labName} was recorded.${testMode ? ' No real money was charged.' : ` Transaction reference: ${payment.transactionReference}.`}`,
    link: `/bookings/${payment.booking}`,
    type: 'payment',
    dedupeKey: `payment:${payment._id}:success`
  });
  if (booking) {
    await notify(booking.owner?._id || booking.owner, {
      title: `Payment received${suffix}`,
      message: `Payment of ${amountText} received for ${labName}.`,
      link: '/owner/revenue',
      type: 'payment',
      dedupeKey: `payment:${payment._id}:success:owner`
    });
  }
  return { payment, invoice };
}

/**
 * Mark a pending/failed payment as succeeded (idempotent). Callers must have verified the payment
 * with the provider (or explicitly in test mode) before calling this.
 */
export async function completePayment(paymentOrId, { providerPaymentId, verifiedVia = 'checkout', providerSignatureVerified = false, transactionReference } = {}) {
  const paymentId = paymentOrId?._id || paymentOrId;
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new AppError('Payment not found', 404);

  if (payment.status === 'succeeded') {
    if (!providerPaymentId || payment.providerPaymentId === providerPaymentId) return finishSuccess(payment);
    throw new AppError('Payment was already completed with a different transaction', 409);
  }
  if (payment.status === 'refunded') throw new AppError('Payment was already refunded', 409);

  const reference = transactionReference || providerPaymentId || payment.transactionReference;
  const update = {
    status: 'succeeded',
    paidAt: new Date(),
    transactionReference: reference,
    verifiedVia,
    providerSignatureVerified: Boolean(providerSignatureVerified)
  };
  if (providerPaymentId) update.providerPaymentId = providerPaymentId;

  let updated = null;
  try {
    updated = await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $in: ['created', 'failed'] } },
      { $set: update },
      { new: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      const existing = await Payment.findById(payment._id);
      if (existing?.status === 'succeeded' && (!providerPaymentId || existing.providerPaymentId === providerPaymentId)) {
        return finishSuccess(existing);
      }
      throw new AppError('Duplicate payment detected for this booking', 409);
    }
    throw err;
  }

  if (!updated) {
    const fresh = await Payment.findById(payment._id);
    if (fresh?.status === 'succeeded' && (!providerPaymentId || fresh.providerPaymentId === providerPaymentId)) {
      return finishSuccess(fresh);
    }
    throw new AppError('Payment could not be completed in its current state', 409);
  }
  return finishSuccess(updated);
}

export async function failPayment(paymentId, reason = 'Payment failed') {
  const payment = await Payment.findOneAndUpdate(
    { _id: paymentId, status: 'created' },
    { $set: { status: 'failed', failureReason: String(reason || 'Payment failed').slice(0, 300) } },
    { new: true }
  );
  if (!payment) return null;
  await notify(payment.user, {
    title: 'Payment failed',
    message: 'Your payment attempt could not be completed. No money has been recorded as paid. You can try again.',
    link: `/payment/${payment.booking}`,
    type: 'payment',
    dedupeKey: `payment:${payment._id}:failed`
  });
  return payment;
}

/**
 * Refund a successful payment. Real gateway payments are refunded through the provider first
 * (never faked); simulation payments are marked with an explicit TEST-REFUND reference.
 * `externalRefund` is used when the provider already processed a refund (webhook).
 */
export async function refundPayment(paymentOrId, { externalRefund = false, refundReference } = {}) {
  const paymentId = paymentOrId?._id || paymentOrId;
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new AppError('Payment not found', 404);
  if (payment.status === 'refunded') return payment;
  if (payment.status !== 'succeeded') throw new AppError('Only successful payments can be refunded', 409);

  let reference = '';
  if (externalRefund) {
    reference = refundReference || `PROVIDER-REFUND-${payment._id}`;
  } else if (payment.provider === 'simulation') {
    reference = `TEST-REFUND-${payment._id}`;
  } else {
    if (!gatewayConfigured()) throw new AppError('Payment gateway is not configured, so this payment cannot be refunded automatically', 503);
    if (!payment.providerPaymentId) throw new AppError('This payment has no provider payment reference to refund', 409);
    const refund = await refundRazorpayPayment(payment.providerPaymentId, {
      amount: Math.round(payment.amount * 100),
      notes: { paymentId: String(payment._id), bookingId: String(payment.booking) }
    });
    reference = refund?.id || `RZP-REFUND-${payment._id}`;
  }

  const refundedAt = payment.refundedAt || new Date();
  let updated = null;
  try {
    updated = await Payment.findOneAndUpdate(
      { _id: payment._id, status: 'succeeded' },
      { $set: { status: 'refunded', refundReference: reference, refundedAt } },
      { new: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      const existing = await Payment.findById(payment._id);
      if (existing?.status === 'refunded') return existing;
    }
    throw err;
  }
  if (!updated) {
    const fresh = await Payment.findById(payment._id);
    if (fresh?.status === 'refunded') return fresh;
    throw new AppError('Payment could not be refunded in its current state', 409);
  }

  let booking = null;
  try {
    await Booking.updateOne({ _id: updated.booking }, { $set: { paymentStatus: 'refunded' } });
    booking = await Booking.findById(updated.booking).populate('lab', 'name');
  } catch (err) {
    console.error('Booking refund status update failed:', err.message);
  }
  try {
    await markInvoiceRefunded(updated._id, { refundedAt, refundReference: reference });
  } catch (err) {
    console.error('Invoice refund update failed:', err.message);
  }

  const simulation = updated.provider === 'simulation';
  const modeNote = simulation ? ' This was a test-mode record; no real money was moved.' : '';
  const labName = booking?.lab?.name || 'your lab';
  const amountText = formatMoneyText(updated.amount);

  await notify(updated.user, {
    title: 'Payment refunded',
    message: `A refund of ${amountText} was recorded for ${labName}.${modeNote} Reference: ${reference}.`,
    link: `/bookings/${updated.booking}`,
    type: 'payment',
    dedupeKey: `payment:${updated._id}:refunded`
  });
  if (booking) {
    await notify(booking.owner?._id || booking.owner, {
      title: 'Payment refunded',
      message: `Payment of ${amountText} for ${labName} was refunded.${modeNote}`,
      link: '/owner/revenue',
      type: 'payment',
      dedupeKey: `payment:${updated._id}:refunded:owner`
    });
  }
  return updated;
}
