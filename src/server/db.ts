import mongoose from 'mongoose';
import path from 'node:path';
import fs from 'node:fs';

type Cache = { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };
const g = globalThis as unknown as { __orbitMongo?: Cache };
const cache: Cache = (g.__orbitMongo ??= { conn: null, promise: null });

async function resolveUri(): Promise<string> {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  // Zero-config dev: embedded, persistent MongoDB stored in ./.data/mongo
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const dbPath = path.join(process.cwd(), '.data', 'mongo');
  fs.mkdirSync(dbPath, { recursive: true });
  const lock = path.join(process.cwd(), '.data', 'mongo-uri.txt');
  if (fs.existsSync(lock)) {
    const uri = fs.readFileSync(lock, 'utf8').trim();
    try {
      const c = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 1500 }).asPromise();
      await c.close();
      return uri; // an embedded instance is already running (e.g. started by the seed script)
    } catch {
      /* stale – start a new one */
    }
  }
  const mem = await MongoMemoryServer.create({ instance: { dbPath, storageEngine: 'wiredTiger', port: 27818 } });
  (globalThis as any).__orbitMem = mem;
  const uri = mem.getUri('orbit');
  fs.writeFileSync(lock, uri);
  return uri;
}

export async function connectDB() {
  if (!cache.conn) {
    if (!cache.promise) {
      cache.promise = resolveUri().then((uri) => mongoose.connect(uri, { dbName: process.env.MONGODB_DB || 'team-sprint', serverSelectionTimeoutMS: 15000, maxPoolSize: 20, minPoolSize: 4, retryReads: true }));
    }
    cache.conn = await cache.promise;
  }
  // Still runs when this process connected earlier: a hot reload keeps the connection but must apply new migrations.
  await runMigrations();
  return cache.conn;
}

/** Runs once per process, and again after the migration set changes, even if the database was already connected. */
function runMigrations() {
  const gm = globalThis as unknown as { __orbitMig?: { v: number; p: Promise<void> } };
  // Bump `v` when a new migration must run on servers that already finished an older set.
  if (gm.__orbitMig?.v === 3) return gm.__orbitMig.p;
  const p = import('./migrate').then(async (m) => {
    try { const r = await m.migrateStatuses(); if (r.migrated) console.log(`[migrate] moved ${r.migrated} of ${r.total} projects to the shared statuses`); } catch (e) { console.error('[migrate] status migration failed', e); }
    try { if (await m.migrateEmailIndex()) console.log('[migrate] emails are now unique per organization'); }
    catch (e) { console.error('[migrate] email index migration failed', e); gm.__orbitMig = undefined; }
  });
  gm.__orbitMig = { v: 3, p };
  return p;
}

export async function closeDB() {
  await mongoose.disconnect();
  await (globalThis as any).__orbitMem?.stop({ doCleanup: false });
  try { fs.rmSync(path.join(process.cwd(), '.data', 'mongo-uri.txt')); } catch { /* ignore */ }
}
