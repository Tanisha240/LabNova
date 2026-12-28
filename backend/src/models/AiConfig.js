import mongoose from 'mongoose';

// Singleton document (key: 'default') holding the admin-managed LLM provider settings.
// The API key is stored encrypted (AES-256-GCM) and is never returned to clients.
const aiConfigSchema = new mongoose.Schema({
  key: { type: String, default: 'default', unique: true },
  provider: { type: String, default: 'custom' },
  apiKeyEncrypted: { type: String },
  apiUrl: { type: String, default: '' },
  model: { type: String, default: '' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

export const AiConfig = mongoose.model('AiConfig', aiConfigSchema);
