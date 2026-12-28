import { Router } from 'express';
import { Invoice } from '../models/Invoice.js';
import { protect } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { renderInvoicePdf } from '../services/invoiceService.js';
import { DATE_RE, createdAtRange } from '../services/finance.js';

const router = Router();
router.use(protect);
const INVOICE_STATUSES = ['paid', 'refunded'];
const statusLabel = (s) => (s === 'refunded' ? 'Refunded' : 'Paid');

function scopeFilter(req) {
  if (req.user.role === 'admin') return {};
  if (req.user.role === 'owner') return { owner: req.user._id };
  return { user: req.user._id };
}

function canAccess(invoice, user) {
  if (user.role === 'admin') return true;
  if (user.role === 'owner') return String(invoice.owner?._id || invoice.owner) === String(user._id);
  return String(invoice.user?._id || invoice.user) === String(user._id);
}

function present(invoice) {
  const plain = typeof invoice.toObject === 'function' ? invoice.toObject() : invoice;
  return { ...plain, paymentStatusLabel: statusLabel(plain.paymentStatus) };
}

router.get('/', asyncHandler(async (req, res) => {
  const { from, to, status } = req.query;
  const filter = scopeFilter(req);
  if (status) {
    if (!INVOICE_STATUSES.includes(status)) throw new AppError('Invalid invoice status');
    filter.paymentStatus = status;
  }
  if (from || to) {
    if (from && !DATE_RE.test(from)) throw new AppError('from must use YYYY-MM-DD');
    if (to && !DATE_RE.test(to)) throw new AppError('to must use YYYY-MM-DD');
    if (from && to && from > to) throw new AppError('from must not be after to');
    Object.assign(filter, createdAtRange(from || to, to || from, 'issuedAt'));
  }
  const invoices = await Invoice.find(filter).sort({ issuedAt: -1 }).limit(500);
  res.json({ success: true, data: invoices.map(present) });
}));

router.get('/:id/pdf', asyncHandler(async (req, res) => {
  const invoice = await Invoice.findById(req.params.id);
  if (!invoice) throw new AppError('Invoice not found', 404);
  if (!canAccess(invoice, req.user)) throw new AppError('Not your invoice', 403);
  const pdf = renderInvoicePdf(invoice);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
  res.setHeader('Content-Length', pdf.length);
  res.send(pdf);
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const invoice = await Invoice.findById(req.params.id);
  if (!invoice) throw new AppError('Invoice not found', 404);
  if (!canAccess(invoice, req.user)) throw new AppError('Not your invoice', 403);
  res.json({ success: true, data: present(invoice) });
}));

export default router;
