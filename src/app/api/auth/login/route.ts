import { z } from 'zod';
import { NextResponse } from 'next/server';
import { route, AppError, audit } from '@/server/api';
import { User } from '@/server/models';
import { compare, setSessionCookie } from '@/server/auth';
import { rateLimit } from '@/server/rateLimit';

const schema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Password is required'), next: z.string().optional() });

const limit = rateLimit(30, 60_000, 'Too many attempts, slow down');

export const POST = route(async (req) => {
  const { email, password } = schema.parse(await req.json());
  limit(req);

  const u = await User.findOne({ email: email.toLowerCase() });
  const generic = new AppError(401, 'BAD_CREDENTIALS', 'Incorrect email or password');
  if (!u) throw generic;
  if (u.lockUntil && u.lockUntil > new Date()) throw new AppError(423, 'LOCKED', `Account locked. Try again in ${Math.ceil((+u.lockUntil - Date.now()) / 60000)} min`);
  if (!(await compare(password, u.passwordHash))) {
    u.failed = (u.failed || 0) + 1;
    if (u.failed >= 5) { u.lockUntil = new Date(Date.now() + 15 * 60_000); u.failed = 0; await audit({ id: String(u._id), orgId: u.orgId } as any, 'auth.locked', u.email); }
    await u.save();
    throw generic;
  }
  if (u.status !== 'active') throw new AppError(403, 'SUSPENDED', 'This account is suspended. Contact your administrator.');
  u.failed = 0; u.lockUntil = undefined; u.lastLoginAt = new Date(); await u.save();
  await audit({ id: String(u._id), orgId: u.orgId ? String(u.orgId) : null } as any, 'auth.login', u.email);
  const res = NextResponse.json({ ok: true, data: { role: u.role, platformRole: u.platformRole } });
  await setSessionCookie(res, u);
  return res;
}, { auth: false });
