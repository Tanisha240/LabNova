import mongoose from 'mongoose';
// Operational activity history. Records only non-sensitive event data; visibility is scoped by route.
const schema = new mongoose.Schema({
  type: { type: String, required: true, index: true },
  message: { type: String, required: true },
  lab: { type: mongoose.Schema.Types.ObjectId, ref: 'ComputerLab', index: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking' },
  computer: { type: mongoose.Schema.Types.ObjectId, ref: 'Computer' },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  actorRole: String,
  meta: { type: mongoose.Schema.Types.Mixed }
}, { timestamps: true });
schema.index({ owner: 1, createdAt: -1 });
schema.index({ user: 1, createdAt: -1 });
schema.index({ lab: 1, createdAt: -1 });
export const Activity = mongoose.model('Activity', schema);
