import mongoose from 'mongoose';

let pending = null;

export async function connectDB() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is missing');
  if (!pending) {
    pending = mongoose.connect(process.env.MONGODB_URI)
      .then(() => {
        console.log(`MongoDB connected: ${mongoose.connection.host}`);
        return mongoose.connection;
      })
      .finally(() => { pending = null; });
  }
  return pending;
}
