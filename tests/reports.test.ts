import { beforeAll, expect, it } from 'vitest';
import { call, makeOrg, makeProject, makeSprint, makeUser, signInAs } from './setup/app';
import { GET as reports } from '@/app/api/projects/[key]/reports/route';
import { Issue } from '@/server/models';

const ago = (d: number) => new Date(Date.now() - d * 864e5);
let project: any;
beforeAll(async () => {
  const org = await makeOrg(), admin = await makeUser(org, { role: 'org_admin', name: 'Asha' });
  project = await makeProject(org, admin);
  const s = await makeSprint(project, { name: 'P Sprint 1', state: 'active', startDate: ago(4), endDate: ago(-10), committed: 10 });
  const base = { orgId: org._id, projectId: project._id, summary: 'Item', status: 'todo', createdAt: ago(6), description: 'x'.repeat(500) };
  const epic = await Issue.create({ ...base, key: 'R-1', type: 'epic', summary: 'Big epic' });
  await Issue.create({ ...base, key: 'R-2', type: 'bug', sprintId: s._id, epicId: epic._id, points: 5, assigneeId: admin._id, dueDate: ago(1) });
  await Issue.create({ ...base, key: 'R-3', type: 'story', sprintId: s._id, epicId: epic._id, points: 3, assigneeId: admin._id, status: 'done', statusCategory: 'done', resolvedAt: ago(2), priority: 'High' });
  await Issue.create({ ...base, key: 'R-4', points: 2 });
  await signInAs(admin);
});

it('returns the totals, burndown, velocity and summaries', async () => {
  const { data: r } = await call(reports, undefined, { key: project.key });
  expect(r.stats).toEqual({ total: 4, open: 3, done: 1, overdue: 1, bugsOpen: 1, cycleP50: 4, cycleP90: 4 });
  expect(r.burndown[0]).toMatchObject({ ideal: 8, actual: 8 });
  expect(r.burndown[3].actual).toBe(5);
  expect(r.velocity).toEqual([{ sprint: 'S1', committed: 10, completed: 3, state: 'active' }]);
  expect(r.epicSummary[0]).toMatchObject({ key: 'R-1', name: 'Big epic', total: 2, points: 8, donePoints: 3 });
  expect(r.userSummary.map((u: any) => [u.name, u.total, u.points])).toEqual([['Asha', 2, 8], ['Unassigned', 1, 2]]);
  expect(r.byPriority).toEqual(expect.arrayContaining([{ name: 'High', value: 1 }, { name: 'Medium', value: 3 }]));
  expect(r.cfd.at(-1)).toMatchObject({ done: 1, open: 3 });
});
