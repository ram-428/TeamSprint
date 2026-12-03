import { z } from 'zod';
import type { Model } from 'mongoose';
import { requireSuperAdmin, route, AppError, audit } from '@/server/api';
import { Org, User, Project, Issue } from '@/server/models';
import { hash, temporaryPassword } from '@/server/auth';
import { sendInviteMail, siteUrl } from '@/server/mail';
import { planLimits } from '@/lib/plans';
import { webSlug } from '@/lib/text';
import { assertEmailFree } from '@/server/users';

/** How many matching documents each organization has, in one query. */
async function countByOrg(model: Model<any>, match: Record<string, unknown>) {
  const rows = await model.aggregate<{ _id: unknown; n: number }>([{ $match: match }, { $group: { _id: '$orgId', n: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

export const GET = route(async (_req, { user }) => {
  requireSuperAdmin(user);
  const [orgs, users, projects, issues] = await Promise.all([
    Org.find({}).sort({ createdAt: -1 }).lean<any[]>(),
    countByOrg(User, { platformRole: { $ne: 'super_admin' }, status: { $ne: 'deactivated' } }),
    countByOrg(Project, { archived: { $ne: true } }),
    countByOrg(Issue, { deletedAt: null }),
  ]);
  return orgs.map((o) => { const id = String(o._id); return { ...o, users: users.get(id) ?? 0, projects: projects.get(id) ?? 0, issues: issues.get(id) ?? 0 }; });
});

const schema = z.object({
  name: z.string().trim().min(2, 'Name is required'), slug: z.string().regex(/^[a-z0-9-]{2,40}$/, 'lowercase letters, numbers, dashes').optional(),
  plan: z.enum(['free', 'pro', 'enterprise']).default('pro'), adminName: z.string().min(2), adminEmail: z.string().email(),
});
export const POST = route(async (req, { user }) => {
  requireSuperAdmin(user);
  const d = schema.parse(await req.json());
  const slug = d.slug || webSlug(d.name);
  if (await Org.exists({ slug })) throw new AppError(409, 'SLUG_TAKEN', 'Slug already used', { slug: 'Already used' });
  await assertEmailFree(d.adminEmail, 'Email already registered', { field: 'adminEmail' });
  const limits = planLimits(d.plan);
  const org = await Org.create({ name: d.name, slug, plan: d.plan, ...limits });
  const tmp = temporaryPassword();
  await User.create({ name: d.adminName, email: d.adminEmail, passwordHash: await hash(tmp), orgId: org._id, role: 'org_admin', color: '#7c5cff' });
  await audit(user, 'platform.org_created', d.name);
  const emailed = await sendInviteMail(d.adminEmail, d.adminName, tmp, user.name, d.name, siteUrl(req));
  return { id: org._id, adminEmail: d.adminEmail, temporaryPassword: tmp, emailed };
});
