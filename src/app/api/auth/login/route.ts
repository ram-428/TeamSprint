import { z } from 'zod';
import { NextResponse } from 'next/server';
import { route, AppError, audit } from '@/server/api';
import { Org, User } from '@/server/models';
import { OBJECT_ID } from '@/lib/text';
import { compare, setSessionCookie } from '@/server/auth';
import { rateLimit } from '@/server/rateLimit';

const schema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Password is required'), orgId: z.string().regex(OBJECT_ID).optional(), next: z.string().optional() });

const limit = rateLimit(30, 60_000, 'Too many attempts, slow down');

export const POST = route(async (req) => {
  const { email, password, orgId } = schema.parse(await req.json());
  limit(req);

  // The same email can have one account per organization, each with its own password.
  const accounts = await User.find({ email: email.toLowerCase() });
  const generic = new AppError(401, 'BAD_CREDENTIALS', 'Incorrect email or password');
  if (!accounts.length) throw generic;
  const now = new Date();
  const open = accounts.filter((x) => !(x.lockUntil && x.lockUntil > now));
  if (!open.length) {
    const soonest = Math.min(...accounts.map((x) => +x.lockUntil));
    throw new AppError(423, 'LOCKED', `Account locked. Try again in ${Math.ceil((soonest - Date.now()) / 60000)} min`);
  }
  const matches: any[] = [];
  for (const x of open) if (await compare(password, x.passwordHash)) matches.push(x);
  if (!matches.length) {
    for (const x of open) {
      x.failed = (x.failed || 0) + 1;
      if (x.failed >= 5) { x.lockUntil = new Date(Date.now() + 15 * 60_000); x.failed = 0; await audit({ id: String(x._id), orgId: x.orgId } as any, 'auth.locked', x.email); }
      await x.save();
    }
    throw generic;
  }

  // One account matches: use it. Several match (same password in more than one organization): use the chosen one, or ask which.
  let u = matches.length === 1 ? matches[0] : undefined;
  if (!u && orgId) u = matches.find((x) => String(x.orgId) === orgId);
  if (!u) { const live = matches.filter((x) => x.status === 'active'); if (live.length === 1) u = live[0]; }
  if (!u) {
    const orgs = await Org.find({ _id: { $in: matches.map((x) => x.orgId).filter(Boolean) } }).select('name').lean<any[]>();
    return { chooseOrg: matches.filter((x) => x.status === 'active').map((x) => ({ orgId: x.orgId ? String(x.orgId) : '', name: orgs.find((o) => String(o._id) === String(x.orgId))?.name || 'Platform' })) };
  }
  if (u.status !== 'active') throw new AppError(403, 'SUSPENDED', 'This account is suspended. Contact your administrator.');
  u.failed = 0; u.lockUntil = undefined; u.lastLoginAt = new Date(); await u.save();
  await audit({ id: String(u._id), orgId: u.orgId ? String(u.orgId) : null } as any, 'auth.login', u.email);
  const res = NextResponse.json({ ok: true, data: { role: u.role, platformRole: u.platformRole } });
  await setSessionCookie(res, u);
  return res;
}, { auth: false });
