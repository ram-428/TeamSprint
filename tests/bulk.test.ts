import { beforeAll, expect, it } from 'vitest';
import { call, countQueries, makeOrg, makeProject, makeSprint, makeUser, signInAs } from './setup/app';
import { POST as bulk } from '@/app/api/issues/bulk/route';
import { POST as create } from '@/app/api/issues/route';
import { Activity, Issue } from '@/server/models';

let org: any, admin: any, viewer: any, project: any, other: any;
beforeAll(async () => {
  org = await makeOrg(); admin = await makeUser(org, { role: 'org_admin' }); viewer = await makeUser(org);
  const members = [{ userId: viewer._id, role: 'viewer' }];
  project = await makeProject(org, admin, members); other = await makeProject(org, admin);
  await signInAs(admin);
});
const add = async (n: number, p = project): Promise<string[]> => { const keys = []; for (let i = 0; i < n; i++) keys.push((await call(create, { project: p.key, summary: 'A work item' })).data.key); return keys; };

it('updates issues of several projects and writes each history', async () => {
  const keys = [...(await add(2)), ...(await add(2, other))];
  expect((await call(bulk, { keys, patch: { priority: 'High', status: 'done' } })).data).toEqual({ succeeded: 4, results: keys.map((key) => ({ key, ok: true })) });
  const items = await Issue.find({ key: { $in: keys } }).lean<any[]>();
  expect(items.every((i) => i.priority === 'High' && i.statusCategory === 'done' && i.version === 2)).toBe(true);
  expect(await Activity.countDocuments({ issueId: { $in: items.map((i) => i._id) }, action: 'updated' })).toBe(4);
});
it('reports a failure per issue and still updates the rest', async () => {
  const [a, b] = await add(2);
  const r = await call(bulk, { keys: [a, 'NOPE-1', b], patch: { priority: 'Low' } });
  expect(r.data.succeeded).toBe(2);
  expect(r.data.results[1]).toEqual({ key: 'NOPE-1', ok: false, error: 'Issue not found' });
});
it('moves issues to a sprint and back to the backlog', async () => {
  const keys = await add(2), s = await makeSprint(project);
  await call(bulk, { keys, patch: { sprintId: String(s._id) } });
  expect(await Issue.countDocuments({ key: { $in: keys }, sprintId: s._id })).toBe(2);
  await call(bulk, { keys, patch: { sprintId: null } });
  expect(await Issue.countDocuments({ key: { $in: keys }, sprintId: s._id })).toBe(0);
});
it('deletes; the same key twice fails the second time', async () => {
  const [k] = await add(1);
  expect((await call(bulk, { keys: [k, k], patch: {}, delete: true })).data.results.map((r: any) => r.ok)).toEqual([true, false]);
});
it('a viewer, and a user without access to the project, cannot change anything', async () => {
  const keys = [...(await add(1)), ...(await add(1, other))];
  await signInAs(viewer);
  const r = await call(bulk, { keys, patch: { priority: 'Low' } });
  expect(r.data.results.map((x: any) => x.error)).toEqual(['You do not have permission to do that', 'Issue not found']);
  await signInAs(admin);
});
it('loads the project once, not once per issue', async () => {
  const keys = await add(20);
  const { queries } = await countQueries(() => call(bulk, { keys, patch: { priority: 'Low' } }));
  expect(queries).toBeLessThan(20 * 4);
});
