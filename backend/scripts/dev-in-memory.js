// Local dev helper for machines without MongoDB installed.
// Starts an in-memory MongoDB (mongodb-memory-server-core), seeds the admin user from .env,
// then boots the LabNova API on the normal PORT. Data is ephemeral and is lost on exit.
// Usage (from backend/): node scripts/dev-in-memory.js
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '..');
const dbPath = path.join(backendRoot, '.cache', 'mongo-data');
await fs.mkdir(dbPath, { recursive: true });

const mongo = await MongoMemoryServer.create({
  binary: { downloadDir: process.env.MONGOMS_DOWNLOAD_DIR || path.join(backendRoot, '.cache', 'mongodb-binaries') },
  instance: { dbName: 'labnova', ip: '127.0.0.1', port: 27017, dbPath }
});
process.env.MONGODB_URI = mongo.getUri('labnova');
console.log('In-memory MongoDB started:', process.env.MONGODB_URI.replace(/\/\/[^@]*@/, '//'));

await import('./seedAdmin.js');
await import('../src/server.js');

const stop = async () => { try { await mongo.stop(); } catch { /* ignore */ } process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
