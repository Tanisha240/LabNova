import mongoose from 'mongoose';

// Invoices are immutable snapshots created from a successful payment.
const schema = new mongoose.Schema({
  invoiceNumber: { type: String, required: true, unique: true },
  payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', required: true, unique: true },
  booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  lab: { type: mongoose.Schema.Types.ObjectId, ref: 'ComputerLab', required: true },
  seller: {
    name: { type: String, default: 'LabNova' }
  },
  customer: {
    name: String,
    email: String,
    phone: String
  },
  labDetails: {
    name: String,
    institutionName: String,
    address: String,
    city: String,
    state: String
  },
  bookingDetails: {
    date: String,
    startTime: String,
    endTime: String,
    durationHours: Number,
    quantity: Number,
    computers: [String]
  },
  lineItems: [{
    description: String,
    quantity: Number,
    unitAmount: Number,
    amount: Number
  }],
  subtotal: { type: Number, required: true, min: 0 },
  taxConfigured: { type: Boolean, default: false },
  taxLabel: { type: String, default: 'Tax' },
  taxRate: { type: Number, default: 0, min: 0 },
  taxAmount: { type: Number, default: 0, min: 0 },
  taxIncluded: { type: Boolean, default: true },
  totalAmount: { type: Number, required: true, min: 0 },
  currency: { type: String, default: 'INR' },
  paymentStatus: { type: String, enum: ['paid', 'refunded'], default: 'paid' },
  transactionReference: { type: String, required: true },
  provider: { type: String, default: 'simulation' },
  issuedAt: { type: Date, default: Date.now, index: true },
  refundedAt: Date,
  refundReference: String
}, { timestamps: true });

schema.index({ owner: 1, issuedAt: -1 });
schema.index({ user: 1, issuedAt: -1 });

export const Invoice = mongoose.model('Invoice', schema);
