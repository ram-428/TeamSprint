import { expect, it } from 'vitest';
import { call, makeOrg, makeProject, makeUser, signInAs } from './setup/app';
import { GET as dashboard } from '@/app/api/dashboard/route';
import { Issue } from '@/server/models';

it('counts every open issue and lists the most urgent first, even with more than 30', async () => {
  const org = await makeOrg(), me = await makeUser(org, { role: 'org_admin' }), project = await makeProject(org, me);
  const base = { orgId: org._id, projectId: project._id, assigneeId: me._id, summary: 'Item', description: 'long text' };
  await Issue.insertMany([
    ...Array.from({ length: 35 }, (_, i) => ({ ...base, key: `D-${i}`, priority: 'Low' })),
    { ...base, key: 'D-M2', priority: 'Medium', dueDate: new Date(Date.now() + 2 * 864e5) }, { ...base, key: 'D-M1', priority: 'Medium', dueDate: new Date(Date.now() + 864e5) },
    { ...base, key: 'D-H', priority: 'Highest', dueDate: new Date(Date.now() - 864e5) },
    { ...base, key: 'D-DONE', priority: 'Highest', statusCategory: 'done' }, { ...base, key: 'D-DEL', priority: 'Highest', deletedAt: new Date() },
  ]);
  await signInAs(me);
  const { data } = await call(dashboard);
  expect(data.stats).toMatchObject({ open: 38, due: 2, overdue: 1 });
  expect(data.mine).toHaveLength(30);
  expect(data.mine.slice(0, 4).map((i: any) => i.key)).toEqual(['D-H', 'D-M1', 'D-M2', expect.stringMatching(/^D-\d+$/)]);
  expect(data.mine[0].assignee.name).toBe(me.name);
});
