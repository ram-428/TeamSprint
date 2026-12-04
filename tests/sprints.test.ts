import { beforeEach, describe, expect, it } from 'vitest';
import { call, makeOrg, makeProject, makeSprint, makeUser, signInAs } from './setup/app';
import { PATCH } from '@/app/api/sprints/[id]/route';
import { Issue, Sprint } from '@/server/models';

let admin: any, viewer: any, project: any, sprint: any, n = 0;
beforeEach(async () => {
  const org = await makeOrg();
  admin = await makeUser(org, { role: 'org_admin' }); viewer = await makeUser(org);
  project = await makeProject(org, admin, [{ userId: viewer._id, role: 'viewer' }]);
  sprint = await makeSprint(project);
  await signInAs(admin);
});
const item = (over: Record<string, unknown> = {}): Promise<any> => Issue.create({ orgId: project.orgId, projectId: project._id, key: `${project.key}-${++n}`, summary: 'Item', status: 'todo', sprintId: sprint._id, points: 3, ...over });
const act = (action: string, over: Record<string, unknown> = {}, s = sprint) => call(PATCH, { action, ...over }, { id: String(s._id) });
const sprintOf = async (i: any) => String((await Issue.findById(i._id).lean<any>()).sprintId ?? '');

describe('start', () => {
  it('needs at least one issue', async () => expect((await act('start')).error.code).toBe('EMPTY'));
  it('needs valid dates, with the end after the start', async () => {
    await item();
    expect((await act('start', { startDate: 'banana' })).error.code).toBe('DATES');
    expect((await act('start', { startDate: '2026-12-10', endDate: '2026-12-10' })).error.code).toBe('DATES');
  });
  it('records the committed points, and only one sprint can be active', async () => {
    await item(); await item({ points: 5 });
    expect((await act('start', { startDate: '2026-12-01', endDate: '2026-12-14' })).data).toMatchObject({ state: 'active', committed: 8 });
    const second = await makeSprint(project); await item({ sprintId: second._id });
    expect((await act('start', {}, second)).error.code).toBe('ACTIVE_EXISTS');
  });
  it('a viewer cannot start a sprint', async () => { await item(); await signInAs(viewer); expect((await act('start')).status).toBe(403); });
});

describe('complete', () => {
  it('only works on an active sprint', async () => expect((await act('complete')).error.code).toBe('STATE'));
  it('keeps done items and sends open ones to the backlog', async () => {
    const open = await item(), done = await item({ status: 'done', statusCategory: 'done', points: 5 });
    await act('start');
    expect((await act('complete')).data).toMatchObject({ state: 'closed', completed: 5 });
    expect(await sprintOf(open)).toBe('');
    expect(await sprintOf(done)).toBe(String(sprint._id));
  });
  it('can move open items to another sprint', async () => {
    const open = await item(), next = await makeSprint(project);
    await act('start'); await act('complete', { moveTo: String(next._id) });
    expect(await sprintOf(open)).toBe(String(next._id));
  });
});

describe('delete', () => {
  it('is refused while active; otherwise its items go back to the backlog', async () => {
    const i = await item();
    await act('start');
    expect((await act('delete')).error.code).toBe('ACTIVE');
    await act('complete');
    expect((await act('delete')).status).toBe(200);
    expect(await Sprint.countDocuments({ _id: sprint._id })).toBe(0);
    expect(await sprintOf(i)).toBe('');
  });
});
