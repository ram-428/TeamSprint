import { expect, it } from 'vitest';
import { call, makeOrg, makeProject, makeUser, signInAs } from './setup/app';
import { POST as invite } from '@/app/api/admin/org/members/route';
import { POST as createProject } from '@/app/api/projects/route';
import { User } from '@/server/models';

it('refuses a new member at the user limit, and a deactivated user frees the seat', async () => {
  const org = await makeOrg({ plan: 'free', maxUsers: 2 });
  const admin = await makeUser(org, { role: 'org_admin' }), other = await makeUser(org);
  await signInAs(admin);
  const body = { name: 'New Person', email: 'new.person@example.com' };
  expect(await call(invite, body)).toMatchObject({ status: 402, error: { code: 'PLAN_LIMIT' } });
  await User.updateOne({ _id: other._id }, { status: 'deactivated' });
  expect((await call(invite, body)).status).toBe(200);
});

it('refuses a new project at the project limit; archived projects do not count', async () => {
  const org = await makeOrg({ plan: 'free', maxProjects: 2 });
  const admin = await makeUser(org, { role: 'org_admin' });
  await makeProject(org, admin); await makeProject(org, admin, [], { archived: true });
  await signInAs(admin);
  expect((await call(createProject, { name: 'Second', key: 'SEC', type: 'scrum' })).status).toBe(200);
  expect(await call(createProject, { name: 'Third', key: 'THR', type: 'kanban' })).toMatchObject({ status: 402, error: { code: 'PLAN_LIMIT' } });
});

it('only an organization admin can invite members', async () => {
  await signInAs(await makeUser(await makeOrg()));
  expect((await call(invite, { name: 'New Person', email: 'x@example.com' })).status).toBe(403);
});
