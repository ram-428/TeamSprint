import { z } from 'zod';
import { NextResponse } from 'next/server';
import { route, AppError } from '@/server/api';
import { Org, User } from '@/server/models';
import { hash, setSessionCookie } from '@/server/auth';
import { newPassword } from '@/server/validators';
import { planLimits } from '@/lib/plans';
import { randomColor } from '@/lib/colors';
import { webSlug } from '@/lib/text';
import { assertEmailFree } from '@/server/users';

const schema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(80, 'Keep your name under 80 characters'), email: z.string().trim().email('Enter a valid email').max(254, 'Email is too long'),
  orgName: z.string().trim().min(2, 'Name your workspace').max(60, 'Keep the workspace name under 60 characters'),
  password: newPassword,
});

export const POST = route(async (req) => {
  if (process.env.ALLOW_SELF_SIGNUP === 'false') throw new AppError(403, 'DISABLED', 'Self sign-up is disabled');
  const d = schema.parse(await req.json());
  await assertEmailFree(d.email, 'An account with this email already exists');
  let slug = webSlug(d.orgName) || 'workspace';
  if (await Org.exists({ slug })) slug += '-' + Math.random().toString(36).slice(2, 6);
  const org = await Org.create({ name: d.orgName, slug, plan: 'free', ...planLimits('free') }); // self sign-up starts on the Free plan
  const u = await User.create({ name: d.name, email: d.email, passwordHash: await hash(d.password), orgId: org._id, role: 'org_admin', color: randomColor() });
  const res = NextResponse.json({ ok: true, data: { id: String(u._id) } }, { status: 201 });
  await setSessionCookie(res, u);
  return res;
}, { auth: false });
