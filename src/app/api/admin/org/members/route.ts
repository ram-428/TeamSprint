import { z } from 'zod';
import { route, AppError, audit, targetOrg } from '@/server/api';
import { User, Org, Project } from '@/server/models';
import { hash, temporaryPassword } from '@/server/auth';
import { sendInviteMail, siteUrl } from '@/server/mail';
import { assertSeat } from '@/server/plan';
import { randomColor } from '@/lib/colors';
import { isGlobalEmailConflict, migrateEmailIndex } from '@/server/migrate';
import { assertEmailFree, NO_SECRETS } from '@/server/users';

export const GET = route(async (req, { user }) => {
  const orgId = targetOrg(user, req);
  const users = await User.find({ orgId }).select(NO_SECRETS).sort({ createdAt: -1, name: 1 }).lean<any[]>();
  const projects = await Project.find({ orgId, archived: false }).select('key members').lean<any[]>();
  return users.map((u) => ({ ...u, projects: projects.filter((p) => p.members.some((m: any) => String(m.userId) === String(u._id))).map((p) => p.key) }));
});

const schema = z.object({ name: z.string().trim().min(2, 'Name is required'), email: z.string().email('Enter a valid email'), role: z.enum(['org_admin', 'member', 'guest']).default('member'), title: z.string().optional() });
const COLORS = ['#7c5cff', '#22d3ee', '#f472b6', '#34d399', '#fbbf24', '#60a5fa', '#fb7185', '#a78bfa'];
// const schema = z.object({ name: z.string().trim().min(2, 'Name is required'), email: z.string().email('Enter a valid email'), role: z.enum(['member', 'guest']).default('member'), title: z.string().optional() });

/** "Invite": creates the account with a one-time temporary password (emailed to the invitee, and shown once to the admin). */
export const POST = route(async (req, { user }) => {
  const orgId = targetOrg(user, req);
  const d = schema.parse(await req.json());
  const org = await Org.findById(orgId).lean<any>();
  if (!org) throw new AppError(404, 'NOT_FOUND', 'Organization not found');
  await assertSeat(orgId);
  await assertEmailFree(d.email, undefined, { orgId });
  const tmp = temporaryPassword();
  const email = d.email.trim().toLowerCase();
  const doc = { ...d, email, passwordHash: await hash(tmp), orgId, color: randomColor() };
  // The database used to allow an email only once. If that old index is still there, drop it and create the account in this organization.
  let u;
  try { u = await User.create({ ...doc }); }
  catch (e) {
    if (!isGlobalEmailConflict(e as { code?: number; message?: string })) throw e;
    await migrateEmailIndex();
    u = await User.create({ ...doc });
  }
  await audit({ ...user, orgId }, 'org.member_invited', d.email, { role: d.role });
  const emailed = await sendInviteMail(d.email, d.name, tmp, user.name, org?.name, siteUrl(req));
  return { id: u._id, temporaryPassword: tmp, emailed };
});
