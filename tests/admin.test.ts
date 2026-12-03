import { beforeAll, expect, it } from 'vitest';
import { call, countQueries, makeOrg, makeProject, makeUser, signInAs } from './setup/app';
import { GET as stats } from '@/app/api/admin/platform/stats/route';
import { GET as orgs } from '@/app/api/admin/platform/orgs/route';
import { GET as users } from '@/app/api/admin/platform/users/route';
import { GET as members } from '@/app/api/admin/org/members/route';
import { Audit, Issue } from '@/server/models';

const DAY = 864e5;
let a: any, b: any, root: any, n = 0;
const issue = (org: any, over: Record<string, unknown> = {}) => Issue.create({ orgId: org._id, key: `ADM-${++n}`, summary: 'Item', ...over });
const noon = (daysAgo: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - daysAgo); return new Date(+d + 1000); };

beforeAll(async () => {
  a = await makeOrg(); b = await makeOrg(); await makeOrg();
  root = await makeUser(a, { platformRole: 'super_admin' });
  const u = await makeUser(a); await makeUser(a, { status: 'deactivated' }); await makeUser(b);
  await makeProject(a, u); await makeProject(a, u, [], { archived: true }); await makeProject(b, u);
  await issue(a, { createdAt: noon(0) }); await issue(a, { createdAt: noon(3) }); await issue(a, { createdAt: noon(3), deletedAt: new Date() }); await issue(b, { createdAt: noon(13) }); await issue(b, { createdAt: noon(14) });
  for (const [org, d] of [[a, 0], [a, 13], [b, 13], [b, 20]] as const) await Audit.create({ orgId: org._id, action: 'auth.login', target: 'x', createdAt: noon(d) });
  await Audit.create({ orgId: a._id, action: 'auth.locked', target: 'x', createdAt: new Date(Date.now() - DAY / 2) });
  await signInAs(root);
});
const get = async (handler: any, qs = '') => (await (await handler(new Request('http://localhost/api' + qs), { params: Promise.resolve({}) })).json()).data;

it('stats: 14 days of logins and new issues, oldest first', async () => {
  const { days } = await get(stats);
  expect(days).toHaveLength(14);
  expect(days[0]).toMatchObject({ logins: 2, issues: 1 });
  expect(days[10]).toMatchObject({ logins: 0, issues: 2 });
  expect(days[13]).toMatchObject({ logins: 1, issues: 1 });
  expect(days[5]).toMatchObject({ logins: 0, issues: 0 });
});
it('stats: can be narrowed to one organization', async () => {
  const { days, totals } = await get(stats, `?orgId=${b._id}`);
  expect(days.map((d: any) => d.logins + d.issues).reduce((x: number, y: number) => x + y)).toBe(2);
  expect(totals).toMatchObject({ orgs: 1, users: 1, projects: 1, issues: 2, failedLogins: 0 });
  expect((await get(stats, '?orgId=none')).days.every((d: any) => !d.logins && !d.issues)).toBe(true);
});
it('organizations: newest first, with active users, live projects and live issues', async () => {
  const list = await get(orgs);
  expect(list.map((o: any) => [o.users, o.projects, o.issues])).toEqual([[0, 0, 0], [1, 1, 2], [1, 1, 2]]);
});
it('user lists never include password or reset-code hashes', async () => {
  await makeUser(a, { otpHash: 'secret-hash' });
  for (const list of [await get(users), await get(members, `?orgId=${a._id}`)]) {
    expect(list.length).toBeGreaterThan(0);
    expect(JSON.stringify(list)).not.toMatch(/passwordHash|otpHash/);
  }
});
it('only a super admin may open them', async () => {
  await signInAs(await makeUser(a, { role: 'org_admin' }));
  expect([(await call(stats)).status, (await call(orgs)).status]).toEqual([403, 403]);
  await signInAs(root);
});
it('use a fixed, small number of queries', async () => {
  expect((await countQueries(() => get(stats))).queries).toBeLessThan(15);
  expect((await countQueries(() => get(orgs))).queries).toBeLessThan(8);
});
