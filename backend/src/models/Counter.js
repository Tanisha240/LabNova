import mongoose from 'mongoose';

// Atomic sequence generator (e.g. invoice numbers). _id is the sequence name.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 }
}, { versionKey: false });

export const Counter = mongoose.model('Counter', schema);
