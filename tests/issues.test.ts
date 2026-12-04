import { beforeAll, describe, expect, it } from 'vitest';
import { call, makeOrg, makeProject, makeSprint, makeUser, signInAs } from './setup/app';
import { POST as create } from '@/app/api/issues/route';
import { POST as bulk } from '@/app/api/issues/bulk/route';
import { DELETE as remove, PATCH as patch } from '@/app/api/issues/[key]/route';
import { Activity, Automation, Issue, Notification } from '@/server/models';

let org: any, admin: any, dev: any, viewer: any, project: any;
beforeAll(async () => {
  org = await makeOrg();
  [admin, dev, viewer] = [await makeUser(org, { role: 'org_admin' }), await makeUser(org), await makeUser(org)];
  project = await makeProject(org, admin, [{ userId: dev._id, role: 'developer' }, { userId: viewer._id, role: 'viewer' }]);
  await signInAs(admin);
});
const add = async (over: Record<string, unknown> = {}) => (await call(create, { project: project.key, summary: 'A work item', ...over })).data.key as string;
const edit = (key: string, body: Record<string, unknown>) => call(patch, body, { key });
const get = (key: string) => Issue.findOne({ key }).lean<any>();

describe('create', () => {
  it('numbers issues in order and starts them in the first status', async () => {
    const a = await add(), b = await add();
    expect(Number(b.split('-')[1])).toBe(Number(a.split('-')[1]) + 1);
    expect(await get(a)).toMatchObject({ status: 'todo', statusCategory: 'todo', priority: 'Medium', type: 'task' });
  });
  it('refuses a short title, an unknown type, an unknown status and a due date before the start date', async () => {
    const p = { project: project.key, summary: 'A work item' };
    expect((await call(create, { ...p, summary: 'ab' })).status).toBe(422);
    expect((await call(create, { ...p, type: 'nonsense' })).error.code).toBe('BAD_TYPE');
    expect((await call(create, { ...p, status: 'nonsense' })).error.code).toBe('BAD_STATUS');
    expect((await call(create, { ...p, startDate: '2026-12-10', dueDate: '2026-12-01' })).error.code).toBe('DATES');
  });
  it('a viewer gets 403 and someone from another organization gets 404', async () => {
    await signInAs(viewer);
    expect((await call(create, { project: project.key, summary: 'A work item' })).status).toBe(403);
    await signInAs(await makeUser(await makeOrg(), { role: 'org_admin' }));
    expect((await call(create, { project: project.key, summary: 'A work item' })).status).toBe(404);
    await signInAs(admin);
  });
});

describe('create: assignee and sprint', () => {
  const send = (over: Record<string, unknown>) => call(create, { project: project.key, summary: 'A work item', ...over });
  it('accepts a project member and a sprint of the project', async () => {
    const s = await makeSprint(project), r = await send({ assigneeId: String(dev._id), sprintId: String(s._id) });
    expect(await get(r.data.key)).toMatchObject({ assigneeId: dev._id, sprintId: s._id });
  });
  it('refuses an outsider, a viewer, a deactivated user and a bad id', async () => {
    const outsider = await makeUser(await makeOrg()), gone = await makeUser(org, { status: 'deactivated' });
    for (const id of [outsider._id, viewer._id, gone._id, 'nonsense']) expect((await send({ assigneeId: String(id) })).error.code).toBe('BAD_ASSIGNEE');
  });
  it('refuses a sprint of another project, on create, edit and bulk edit', async () => {
    const sprintId = String((await makeSprint(await makeProject(org, admin)))._id), key = await add();
    expect((await send({ sprintId })).error.code).toBe('BAD_SPRINT');
    expect((await send({ sprintId: 'nonsense' })).error.code).toBe('BAD_SPRINT');
    expect((await edit(key, { sprintId })).error.code).toBe('BAD_SPRINT');
    expect((await call(bulk, { keys: [key], patch: { sprintId } })).data.succeeded).toBe(0);
  });
  it('explains that an archived project takes no new issues', async () => {
    const old = await makeProject(org, admin, [], { archived: true });
    expect(await call(create, { project: old.key, summary: 'A work item' })).toMatchObject({ status: 400, error: { code: 'ARCHIVED' } });
  });
});

describe('epic hierarchy', () => {
  it('a task can sit under an epic; an epic cannot', async () => {
    const epic = await get(await add({ type: 'epic' })), task = await add({ epicId: String(epic._id) });
    expect(String((await get(task)).epicId)).toBe(String(epic._id));
    expect((await call(create, { project: project.key, summary: 'Nested epic', type: 'epic', epicId: String(epic._id) })).error.code).toBe('BAD_EPIC');
    expect((await edit(epic.key, { type: 'task' })).error.code).toBe('BAD_TYPE'); // it still has a child
  });
  it('the target must be an epic', async () => {
    const task = await get(await add());
    expect((await call(create, { project: project.key, summary: 'A work item', epicId: String(task._id) })).error.code).toBe('BAD_EPIC');
  });
});

describe('update', () => {
  it('moving to Done sets the resolution, and moving back clears it', async () => {
    const key = await add();
    await edit(key, { status: 'done' });
    let i = await get(key);
    expect(i).toMatchObject({ statusCategory: 'done', resolution: 'Done' }); expect(i.resolvedAt).toBeTruthy();
    await edit(key, { status: 'progress' });
    i = await get(key);
    expect(i.statusCategory).toBe('inprogress'); expect(i.resolution).toBeUndefined(); expect(i.resolvedAt).toBeUndefined();
  });
  it('refuses an edit based on an old version', async () => {
    const key = await add();
    expect((await edit(key, { summary: 'First change', version: 1 })).status).toBe(200);
    expect((await edit(key, { summary: 'Second change', version: 1 })).status).toBe(409);
    expect((await get(key)).summary).toBe('First change');
  });
  it('assigns and notifies a member, but not a viewer or an outsider', async () => {
    const key = await add(), outsider = await makeUser(await makeOrg());
    expect((await edit(key, { assigneeId: String(dev._id) })).status).toBe(200);
    expect(await Notification.countDocuments({ userId: dev._id, issueKey: key, type: 'assigned' })).toBe(1);
    expect((await edit(key, { assigneeId: String(viewer._id) })).error.code).toBe('BAD_ASSIGNEE');
    expect((await edit(key, { assigneeId: String(outsider._id) })).error.code).toBe('BAD_ASSIGNEE');
  });
  it('writes the change to the history', async () => {
    const key = await add(); await edit(key, { priority: 'High' });
    const log = await Activity.findOne({ issueId: (await get(key))._id, action: 'updated' }).lean<any>();
    expect(log.diff.priority).toEqual({ from: 'Medium', to: 'High' });
  });
  it('a deleted issue can no longer be opened for editing', async () => {
    const key = await add();
    expect((await call(remove, {}, { key })).status).toBe(200);
    expect((await edit(key, { priority: 'High' })).status).toBe(404);
  });
});

it('automation runs only when its condition matches', async () => {
  const rule = await Automation.create({ orgId: org._id, projectId: project._id, name: 'Label bugs', trigger: 'issue_created', conditionField: 'type', conditionValue: 'bug', actionType: 'add_label', actionValue: 'triage' });
  const bug = await add({ type: 'bug' }), task = await add();
  expect((await get(bug)).labels).toEqual(['triage']);
  expect((await get(task)).labels).toEqual([]);
  expect((await Automation.findById(rule._id).lean<any>()).runCount).toBe(1);
});
