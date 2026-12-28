// Razorpay integration via REST (no SDK dependency) + signature verification helpers.
// Secrets are read from environment variables only and never returned to clients.
import crypto from 'node:crypto';
import { AppError } from '../utils/AppError.js';

const API_BASE = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 15000;

export function razorpayConfig(env = process.env) {
  const keyId = String(env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = String(env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const configured = Boolean(keyId && keySecret);
  const isTestKey = keyId.startsWith('rzp_test_');
  return {
    keyId,
    keySecret,
    webhookSecret,
    configured,
    test: isTestKey,
    provider: isTestKey ? 'razorpay_test' : 'razorpay',
    webhookConfigured: Boolean(webhookSecret)
  };
}

export const gatewayConfigured = () => razorpayConfig().configured;

/** Provider key stored with a payment created through the configured gateway. */
export function providerForGateway() {
  return razorpayConfig().test ? 'razorpay_test' : 'razorpay';
}

/**
 * Test-mode simulation is allowed only when explicitly enabled, or outside production
 * when PAYMENTS_TEST_MODE is not set. In production it is disabled unless set to true.
 */
export function isTestMode(env = process.env) {
  const raw = String(env.PAYMENTS_TEST_MODE ?? '').trim().toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return String(env.NODE_ENV || 'development') !== 'production';
}

function authHeader(cfg) {
  return `Basic ${Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString('base64')}`;
}

async function rzpRequest(path, { method = 'GET', body } = {}) {
  const cfg = razorpayConfig();
  if (!cfg.configured) throw new AppError('Payment gateway is not configured', 503);
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: { Authorization: authHeader(cfg), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch {
    throw new AppError('Payment provider could not be reached. Please try again.', 502);
  }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON error body */ }
  if (!res.ok) {
    const description = data?.error?.description || data?.error?.reason || 'Payment provider request failed';
    const message = res.status === 401 ? 'Payment provider credentials were rejected' : description;
    const err = new AppError(message, 502);
    err.providerStatus = res.status;
    err.providerCode = data?.error?.code;
    throw err;
  }
  return data;
}

export function createRazorpayOrder({ amountPaise, receipt, notes }) {
  return rzpRequest('/orders', {
    method: 'POST',
    body: { amount: amountPaise, currency: 'INR', receipt, notes, payment_capture: 1 }
  });
}

export function fetchRazorpayPayment(paymentId) {
  return rzpRequest(`/payments/${encodeURIComponent(paymentId)}`);
}

export function captureRazorpayPayment(paymentId, { amount, currency = 'INR' }) {
  return rzpRequest(`/payments/${encodeURIComponent(paymentId)}/capture`, {
    method: 'POST',
    body: { amount, currency }
  });
}

export function refundRazorpayPayment(paymentId, { amount, notes } = {}) {
  return rzpRequest(`/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: 'POST',
    body: { amount, notes, speed: 'normal' }
  });
}

/** Constant-time string comparison that never throws on length mismatch. */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Razorpay checkout signature: HMAC-SHA256(order_id + "|" + payment_id, key_secret). */
export function verifyRazorpaySignature({ orderId, paymentId, signature, secret = razorpayConfig().keySecret }) {
  if (!orderId || !paymentId || !signature || !secret) return false;
  if (!/^[a-f0-9]{64}$/i.test(String(signature))) return false;
  const expected = crypto.createHmac('sha256', String(secret)).update(`${orderId}|${paymentId}`).digest('hex');
  return safeEqual(expected, String(signature).toLowerCase());
}

/** Razorpay webhook signature: HMAC-SHA256(raw request body, webhook secret). */
export function verifyWebhookSignature(rawBody, signature, secret = razorpayConfig().webhookSecret) {
  if (rawBody === undefined || rawBody === null || !signature || !secret) return false;
  if (!/^[a-f0-9]{64}$/i.test(String(signature))) return false;
  const expected = crypto.createHmac('sha256', String(secret)).update(rawBody).digest('hex');
  return safeEqual(expected, String(signature).toLowerCase());
}
