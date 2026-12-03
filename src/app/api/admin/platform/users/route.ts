import { requireSuperAdmin, route } from '@/server/api';
import { escapeRe, OBJECT_ID } from '@/lib/text';
import { User, Org } from '@/server/models';
import { NO_SECRETS } from '@/server/users';

export const GET = route(async (req, { user }) => {
  requireSuperAdmin(user);
  const sp = new URL(req.url).searchParams; const q = sp.get('q'); const orgId = sp.get('orgId');
  const re = q ? new RegExp(escapeRe(q), 'i') : null;
  const filter: any = {};
  if (re) filter.$or = [{ name: re }, { email: re }];
  if (orgId === 'none') filter.orgId = null; else if (orgId && OBJECT_ID.test(orgId)) filter.orgId = orgId;
  const users = await User.find(filter).sort({ createdAt: -1 }).limit(500).select(NO_SECRETS).lean<any[]>();
  const orgs = await Org.find({ _id: { $in: users.map((u) => u.orgId).filter(Boolean) } }).select('name').lean<any[]>();
  const rank = (u: any) => (u.platformRole === 'super_admin' ? 0 : u.role === 'org_admin' ? 1 : 2);
  // grouped by organization, with each organization's single Org Admin first
  return users.map((u) => ({ ...u, orgName: orgs.find((o) => String(o._id) === String(u.orgId))?.name }))
    .sort((a, b) => (a.orgName || '').localeCompare(b.orgName || '') || rank(a) - rank(b) || a.name.localeCompare(b.name));
});
