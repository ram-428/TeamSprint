import { describe, expect, it, vi } from 'vitest';
import { call, makeOrg, makeUser, PASSWORD, signInAs } from './setup/app';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as forgot } from '@/app/api/auth/forgot-password/route';
import { POST as reset } from '@/app/api/auth/reset-password/route';
import { GET as listProjects } from '@/app/api/projects/route';
import { POST as impersonate } from '@/app/api/admin/platform/impersonate/route';
import { temporaryPassword, verifySession } from '@/server/auth';
import { newPassword } from '@/server/validators';
import { Org, User } from '@/server/models';

describe('login', () => {
  it('signs in with the right password and sets an httpOnly cookie', async () => {
    const u = await makeUser(await makeOrg());
    const r = await call(login, { email: ` ${u.email.toUpperCase()} `, password: PASSWORD });
    expect(r.status).toBe(200);
    expect(r.cookie).toMatch(/orbit_session=.+HttpOnly/i);
  });
  it('gives the same answer for a wrong password and an unknown email', async () => {
    const u = await makeUser(await makeOrg());
    const wrong = await call(login, { email: u.email, password: 'nope' }), unknown = await call(login, { email: 'nobody@example.com', password: 'nope' });
    expect(wrong.status).toBe(401);
    expect(unknown).toEqual(wrong);
  });
  it('locks the account after 5 wrong passwords, even for the right one', async () => {
    const u = await makeUser(await makeOrg());
    for (let i = 0; i < 5; i++) expect((await call(login, { email: u.email, password: 'nope' })).status).toBe(401);
    expect((await call(login, { email: u.email, password: PASSWORD })).status).toBe(423);
  });
  it('refuses a suspended user', async () => {
    const u = await makeUser(await makeOrg(), { status: 'suspended' });
    expect((await call(login, { email: u.email, password: PASSWORD })).status).toBe(403);
  });
  it('blocks more than 30 attempts a minute from one address', async () => {
    const from = { 'x-forwarded-for': '10.0.0.9' };
    for (let i = 0; i < 30; i++) await call(login, { email: 'nobody@example.com', password: 'x' }, {}, from);
    expect((await call(login, { email: 'nobody@example.com', password: 'x' }, {}, from)).status).toBe(429);
  });
});

describe('register', () => {
  const body = { name: 'Asha', email: 'asha@example.com', orgName: 'Asha Works', password: 'Longenough1' };
  it('creates a Free workspace with the user as its admin, and refuses the same email again', async () => {
    expect((await call(register, body)).status).toBe(201);
    const u = await User.findOne({ email: body.email }).lean<any>();
    expect(u.role).toBe('org_admin');
    expect(await Org.findById(u.orgId).lean<any>()).toMatchObject({ plan: 'free', maxUsers: 10, maxProjects: 3 });
    expect((await call(register, body)).status).toBe(409);
  });
  it('refuses a weak password', async () => {
    for (const password of ['Short1', 'nouppercase1', 'NoNumberHere'])
      expect((await call(register, { ...body, email: 'weak@example.com', password })).error.fields.password).toBeTruthy();
  });
});

describe('session cookie', () => {
  it('is https-only in production, after register as well as login', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const email = 'secure@example.com', password = 'Longenough1';
    const r = await call(register, { name: 'Sec', email, orgName: 'Sec Works', password }), l = await call(login, { email, password });
    vi.unstubAllEnvs();
    for (const c of [r.cookie, l.cookie]) expect(c).toMatch(/orbit_session=.+Secure/i);
  });
  it('impersonation lasts 2 hours and carries the real admin', async () => {
    const org = await makeOrg(), root = await makeUser(org, { platformRole: 'super_admin' }), u = await makeUser(org);
    await signInAs(root);
    const r = await call(impersonate, { userId: String(u._id), reason: 'Support ticket' });
    expect(r.cookie).toMatch(/Max-Age=7200/i);
    expect(await verifySession(/orbit_session=([^;]+)/.exec(r.cookie!)![1])).toMatchObject({ uid: String(u._id), imp: String(root._id) });
  });
});

it('a temporary password passes the password rule', () => {
  for (let i = 0; i < 50; i++) { const p = temporaryPassword(); expect(p).toMatch(/^Welcome-[a-z0-9]{6}1A$/); expect(newPassword.safeParse(p).success).toBe(true); }
});

describe('forgot password', () => {
  it('resets with the emailed code, only once, and signs out old sessions', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const u = await makeUser(await makeOrg());
    await signInAs(u);
    const f = await call(forgot, { email: u.email });
    const code = /: (\d{6})$/.exec(log.mock.calls.map((c) => String(c[0])).find((l) => l.includes(u.email)) || '')![1];
    log.mockRestore();
    expect((await call(forgot, { email: u.email })).status).toBe(429); // 60 s cooldown

    const bad = code === '000000' ? '111111' : '000000', next = { challenge: f.data.challenge, password: 'Brand-new-pass1' };
    expect((await call(reset, { ...next, code: bad })).status).toBe(401);
    expect((await call(reset, { ...next, code })).status).toBe(200);
    expect((await call(reset, { ...next, code })).status).toBe(401);
    expect((await call(login, { email: u.email, password: next.password })).status).toBe(200);
    expect((await call(listProjects)).status).toBe(401); // cookie from before the reset
  });
});

it('an API call without a session gets 401', async () => { await signInAs(null); expect((await call(listProjects)).status).toBe(401); });
