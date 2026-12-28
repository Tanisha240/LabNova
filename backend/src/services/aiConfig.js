import crypto from 'crypto';
import mongoose from 'mongoose';
import { AiConfig } from '../models/AiConfig.js';
import { User } from '../models/User.js';

export const DEFAULT_AI_URL = 'https://api.openai.com/v1/chat/completions';
export const DEFAULT_AI_MODEL = 'gpt-4o-mini';
const CACHE_TTL_MS = 15000;
let cache = null;

const encKey = () => crypto.scryptSync(String(process.env.JWT_SECRET || 'labnova-local-ai-config'), 'labnova-ai-config-salt', 32);

export function encryptSecret(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${data.toString('base64')}`;
}

export function decryptSecret(payload) {
  try {
    if (typeof payload !== 'string' || !payload.startsWith('v1.')) return null;
    const [, iv, tag, data] = payload.split('.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch { return null; }
}

export const maskKey = (key) => {
  const k = String(key || '');
  if (!k) return '';
  return k.length >= 8 ? `${'•'.repeat(Math.min(12, Math.max(8, k.length - 4)))}${k.slice(-4)}` : '••••';
};

export const invalidateAiConfigCache = () => { cache = null; };

async function readStored() {
  // Tests and scripts may call the chatbot without a database connection.
  if (mongoose.connection.readyState !== 1) return null;
  try { return await AiConfig.findOne({ key: 'default' }).lean(); } catch { return null; }
}

/** Admin-saved config takes priority; otherwise fall back to AI_* env vars. */
export async function resolveAiConfig({ fresh = false } = {}) {
  if (!fresh && cache && cache.expiresAt > Date.now()) return cache.value;
  const doc = await readStored();
  const storedKey = doc?.apiKeyEncrypted ? decryptSecret(doc.apiKeyEncrypted) : null;
  let value;
  if (storedKey) {
    value = {
      apiKey: storedKey,
      apiUrl: doc.apiUrl || process.env.AI_API_URL || DEFAULT_AI_URL,
      model: doc.model || process.env.AI_MODEL || DEFAULT_AI_MODEL,
      provider: doc.provider || 'custom',
      source: 'admin',
      updatedAt: doc.updatedAt || null,
      updatedBy: doc.updatedBy || null
    };
  } else if (process.env.AI_API_KEY) {
    value = {
      apiKey: process.env.AI_API_KEY,
      apiUrl: process.env.AI_API_URL || DEFAULT_AI_URL,
      model: process.env.AI_MODEL || DEFAULT_AI_MODEL,
      provider: 'env',
      source: 'env',
      updatedAt: null,
      updatedBy: null
    };
  } else {
    value = {
      apiKey: '',
      apiUrl: doc?.apiUrl || process.env.AI_API_URL || DEFAULT_AI_URL,
      model: doc?.model || process.env.AI_MODEL || DEFAULT_AI_MODEL,
      provider: doc?.provider || 'custom',
      source: 'none',
      updatedAt: doc?.updatedAt || null,
      updatedBy: null
    };
  }
  cache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  return value;
}

/** Saves settings. A blank apiKey keeps the existing stored key. */
export async function saveAiConfig({ apiKey, apiUrl, model, provider, userId }) {
  const current = await readStored();
  const update = {
    key: 'default',
    apiUrl: (apiUrl && apiUrl.trim()) || current?.apiUrl || process.env.AI_API_URL || DEFAULT_AI_URL,
    model: (model && model.trim()) || current?.model || process.env.AI_MODEL || DEFAULT_AI_MODEL,
    provider: (provider && provider.trim()) || current?.provider || 'custom',
    updatedBy: userId || null
  };
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (key) update.apiKeyEncrypted = encryptSecret(key);
  const doc = await AiConfig.findOneAndUpdate({ key: 'default' }, { $set: update }, { upsert: true, new: true, setDefaultsOnInsert: true });
  invalidateAiConfigCache();
  return doc;
}

export async function clearAiConfigKey() {
  if (mongoose.connection.readyState === 1) await AiConfig.updateOne({ key: 'default' }, { $unset: { apiKeyEncrypted: 1 } });
  invalidateAiConfigCache();
}

/** Safe shape for the admin UI: never exposes the full key. */
export async function aiConfigView() {
  const cfg = await resolveAiConfig({ fresh: true });
  const doc = await readStored();
  let updatedByName = null;
  if (cfg.source === 'admin' && cfg.updatedBy) {
    try { const u = await User.findById(cfg.updatedBy).select('name').lean(); updatedByName = u?.name || null; } catch { /* ignore */ }
  }
  return {
    configured: Boolean(cfg.apiKey && cfg.apiUrl && cfg.model),
    source: cfg.source, // admin | env | none
    maskedKey: cfg.apiKey ? maskKey(cfg.apiKey) : '',
    apiUrl: cfg.apiUrl,
    model: cfg.model,
    provider: cfg.provider || 'custom',
    updatedAt: cfg.source === 'admin' ? doc?.updatedAt || null : null,
    updatedByName: cfg.source === 'admin' ? updatedByName : null
  };
}
