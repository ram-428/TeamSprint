import { afterAll, beforeAll, inject, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

// The session cookie the routes see. Tests change it with `signInAs`.
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k) } : undefined) }) }));

// Point the app at the temporary MongoDB and make sure no real email can be sent.
process.env.MONGODB_URI = inject('mongoUri');
process.env.MONGODB_DB = 'test-' + randomUUID().slice(0, 8); // every test file gets its own database
process.env.JWT_SECRET = 'unit-test-secret-unit-test-secret-32';
process.env.MAIL_PROVIDER = 'smtp';
process.env.STORAGE_PROVIDER = 'cloudinary';
for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) delete process.env[k];

const { connectDB } = await import('@/server/db');
const { Org, Project, Sprint, User } = await import('@/server/models');
const { COOKIE, hash, signSession } = await import('@/server/auth');
const { STATUSES } = await import('@/lib/statuses');

beforeAll(async () => {
  const m = await connectDB();
  if (m.connection.host !== '127.0.0.1') throw new Error('Tests must only use the temporary MongoDB');
});
afterAll(async () => { const m = await connectDB(); await m.connection.dropDatabase(); await m.disconnect(); });

export const PASSWORD = 'Correct-horse1';
let n = 0;
let pwHash: Promise<string> | undefined;

export async function makeOrg(over: Record<string, unknown> = {}): Promise<any> { n++; return Org.create({ name: `Org ${n}`, slug: `org-${n}`, ...over }); }
export async function makeUser(org: any, over: Record<string, unknown> = {}): Promise<any> {
  n++; pwHash ??= hash(PASSWORD);
  return User.create({ name: `User ${n}`, email: `user${n}@example.com`, passwordHash: await pwHash, orgId: org._id, ...over });
}
export async function makeProject(org: any, lead: any, members: { userId: any; role: string }[] = [], over: Record<string, unknown> = {}): Promise<any> {
  n++; return Project.create({ orgId: org._id, key: `P${n}`, name: `Project ${n}`, type: 'scrum', leadId: lead._id, statuses: STATUSES, members, ...over });
}
export async function makeSprint(project: any, over: Record<string, unknown> = {}): Promise<any> { n++; return Sprint.create({ orgId: project.orgId, projectId: project._id, name: `Sprint ${n}`, ...over }); }

export async function signInAs(u: any | null) {
  jar.clear();
  if (u) jar.set(COOKIE, await signSession({ uid: String(u._id), tv: u.tokenVersion || 0 }));
}

/** Calls a route handler the way Next.js does and returns the status and the JSON body. */
export async function call(handler: any, body?: unknown, params: Record<string, string> = {}, headers: Record<string, string> = {}) {
  const req = new Request('http://localhost/api', { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res: Response = await handler(req, { params: Promise.resolve(params) });
  return { status: res.status, cookie: res.headers.get('set-cookie'), ...((await res.json()) as { ok: boolean; data?: any; error?: any }) };
}

/** Runs `fn` and counts the database operations it made. */
export async function countQueries<T>(fn: () => Promise<T>): Promise<{ result: T; queries: number }> {
  const m = await connectDB(); let queries = 0;
  m.set('debug', () => { queries++; });
  try { const result = await fn(); return { result, queries }; } finally { m.set('debug', false); }
}
