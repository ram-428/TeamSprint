import { requireSuperAdmin, route } from '@/server/api';
import { Org, User, Project, Issue, Audit } from '@/server/models';
import mongoose, { type Model } from 'mongoose';
import { OBJECT_ID } from '@/lib/text';

/** Optional ?orgId=<id|none> narrows every figure to a single organization. */
const orgScope = (v: string | null) => (v === 'none' ? { orgId: null } : v && OBJECT_ID.test(v) ? { orgId: new mongoose.Types.ObjectId(v) } : {});

/** Documents created on each day (keyed by the day's start time), in one query. `starts` is oldest first. */
async function countByDay(model: Model<any>, match: Record<string, unknown>, starts: Date[]) {
  const end = new Date(+starts[starts.length - 1] + 864e5);
  const rows = await model.aggregate<{ _id: Date; n: number }>([
    { $match: { ...match, createdAt: { $gte: starts[0], $lt: end } } },
    { $bucket: { groupBy: '$createdAt', boundaries: [...starts, end], output: { n: { $sum: 1 } } } },
  ]);
  return new Map(rows.map((r) => [+r._id, r.n]));
}

export const GET = route(async (req, { user }) => {
  requireSuperAdmin(user);
  const sc: any = orgScope(new URL(req.url).searchParams.get('orgId')); const scoped = Object.keys(sc).length > 0;
  const since = new Date(Date.now() - 864e5);
  const [orgs, users, projects, issues, failedLogins, recent, signups, activeDay] = await Promise.all([
    scoped ? (sc.orgId ? 1 : 0) : Org.countDocuments(), User.countDocuments(sc), Project.countDocuments({ ...sc, archived: false }), Issue.countDocuments({ ...sc, deletedAt: null }),
    Audit.countDocuments({ ...sc, action: 'auth.locked', createdAt: { $gte: since } }),
    Audit.find(sc).sort({ createdAt: -1 }).limit(12).lean<any[]>(),
    User.find(sc).sort({ createdAt: -1 }).limit(5).select('name email createdAt color avatarUrl').lean<any[]>(),
    User.countDocuments({ ...sc, lastLoginAt: { $gte: since } }),
  ]);
  const starts = Array.from({ length: 14 }, (_, i) => { const s = new Date(); s.setHours(0, 0, 0, 0); s.setDate(s.getDate() - (13 - i)); return s; });
  const [logins, created] = await Promise.all([countByDay(Audit, { ...sc, action: 'auth.login' }, starts), countByDay(Issue, sc, starts)]);
  const days = starts.map((s) => ({ day: s.toISOString().slice(5, 10), logins: logins.get(+s) ?? 0, issues: created.get(+s) ?? 0 }));
  const actors = await User.find({ _id: { $in: recent.map((r) => r.actorId) } }).select('name').lean<any[]>();
  return {
    totals: { orgs, users, projects, issues, failedLogins, activeDay },
    days, signups,
    recent: recent.map((r) => ({ ...r, actor: actors.find((a) => String(a._id) === String(r.actorId))?.name || 'System' })),
    health: { db: mongoose.connection.readyState === 1 ? 'connected' : 'down', uptimeSec: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1048576), node: process.version },
  };
});
