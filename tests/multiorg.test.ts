import { describe, expect, it } from 'vitest';
import { call, makeOrg, makeUser, PASSWORD, signInAs } from './setup/app';
import { POST as invite } from '@/app/api/admin/org/members/route';
import { PATCH as editMember } from '@/app/api/admin/org/members/[id]/route';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as forgot } from '@/app/api/auth/forgot-password/route';
import { POST as reset } from '@/app/api/auth/reset-password/route';
import { hash, verifySession } from '@/server/auth';
import { User } from '@/server/models';
import { migrateEmailIndex } from '@/server/migrate';

/** The same email can have one account per organization, each with its own password. */
describe('invite: the same email in more than one organization', () => {
  it('lets an email that belongs to another organization be invited', async () => {
    const email = 'shared.person@example.com';
    await makeUser(await makeOrg(), { email });
    const orgB = await makeOrg(); await signInAs(await makeUser(orgB, { role: 'org_admin' }));
    const r = await call(invite, { name: 'Shared Person', email });
    expect(r.status).toBe(200);
    expect(await User.countDocuments({ email })).toBe(2);
  });
  it('still refuses the same email twice inside one organization, and says why', async () => {
    const org = await makeOrg(); await signInAs(await makeUser(org, { role: 'org_admin' }));
    const body = { name: 'Dup Person', email: 'dup.person@example.com' };
    expect((await call(invite, body)).status).toBe(200);
    expect(await call(invite, body)).toMatchObject({ status: 409, error: { fields: { email: 'Already a member' } } });
    await User.updateOne({ email: body.email }, { status: 'deactivated' });
    expect(await call(invite, body)).toMatchObject({ status: 409, error: { fields: { email: 'Deactivated member' } } });
  });
  it('ignores upper case and spaces, and stores the email in lower case', async () => {
    const org = await makeOrg(); await signInAs(await makeUser(org, { role: 'org_admin' }));
    expect((await call(invite, { name: 'Case Person', email: 'Case.Person@Example.com' })).status).toBe(200);
    expect(await User.exists({ email: 'case.person@example.com' })).toBeTruthy();
    expect((await call(invite, { name: 'Case Person', email: 'CASE.PERSON@example.com' })).status).toBe(409);
  });
  it('lets a member change their email to one used in another organization, but not to one used in their own', async () => {
    const orgA = await makeOrg(), orgB = await makeOrg();
    await makeUser(orgB, { email: 'elsewhere@example.com' });
    const admin = await makeUser(orgA, { role: 'org_admin' }), m = await makeUser(orgA), taken = await makeUser(orgA);
    await signInAs(admin);
    expect((await call(editMember, { email: 'elsewhere@example.com' }, { id: String(m._id) })).status).toBe(200);
    expect((await call(editMember, { email: taken.email }, { id: String(m._id) })).status).toBe(409);
  });
});

describe('login with an email that has several accounts', () => {
  const email = () => `multi${Math.random().toString(36).slice(2, 8)}@example.com`;
  it('signs in to the account whose password matches', async () => {
    const e = email(), pw = 'Another-pass1';
    const a = await makeUser(await makeOrg(), { email: e }), b = await makeUser(await makeOrg(), { email: e, passwordHash: await hash(pw) });
    const ra = await call(login, { email: e, password: PASSWORD }), rb = await call(login, { email: e, password: pw });
    expect(ra.status).toBe(200); expect(rb.status).toBe(200);
    expect((await verifySession(/orbit_session=([^;]+)/.exec(ra.cookie!)![1]))?.uid).toBe(String(a._id));
    expect((await verifySession(/orbit_session=([^;]+)/.exec(rb.cookie!)![1]))?.uid).toBe(String(b._id));
  });
  it('asks which organization when the password matches more than one, then signs in to the chosen one', async () => {
    const e = email();
    const orgA = await makeOrg({ name: 'Alpha Org' }), orgB = await makeOrg({ name: 'Beta Org' });
    await makeUser(orgA, { email: e }); const b = await makeUser(orgB, { email: e });
    const ask = await call(login, { email: e, password: PASSWORD });
    expect(ask.status).toBe(200); expect(ask.cookie).toBeNull();
    expect(ask.data.chooseOrg.map((o: any) => o.name).sort()).toEqual(['Alpha Org', 'Beta Org']);
    const pick = await call(login, { email: e, password: PASSWORD, orgId: String(orgB._id) });
    expect(pick.status).toBe(200);
    expect((await verifySession(/orbit_session=([^;]+)/.exec(pick.cookie!)![1]))?.uid).toBe(String(b._id));
  });
  it('skips a deactivated account when only one active account matches', async () => {
    const e = email();
    await makeUser(await makeOrg(), { email: e, status: 'deactivated' }); const live = await makeUser(await makeOrg(), { email: e });
    const r = await call(login, { email: e, password: PASSWORD });
    expect(r.status).toBe(200);
    expect((await verifySession(/orbit_session=([^;]+)/.exec(r.cookie!)![1]))?.uid).toBe(String(live._id));
  });
  it('gives the same error for a wrong password, and locks every account after 5 tries', async () => {
    const e = email(); await makeUser(await makeOrg(), { email: e }); await makeUser(await makeOrg(), { email: e });
    for (let i = 0; i < 5; i++) expect((await call(login, { email: e, password: 'nope' })).status).toBe(401);
    expect((await call(login, { email: e, password: PASSWORD })).status).toBe(423);
  });
});

describe('password reset with several accounts on one email', () => {
  it('one emailed code resets the password of every active account that uses the email', async () => {
    const e = `reset${Math.random().toString(36).slice(2, 8)}@example.com`;
    const a = await makeUser(await makeOrg(), { email: e }), b = await makeUser(await makeOrg(), { email: e });
    const r = await call(forgot, { email: e });
    expect(r.status).toBe(200);
    // The code is only emailed, so set a known one on the accounts the same way the route does.
    const code = '123456', otpHash = await hash(code), expires = new Date(Date.now() + 60_000);
    await User.updateMany({ email: e }, { otpHash, otpExpires: expires, otpTries: 0 });
    const done = await call(reset, { challenge: r.data.challenge, code, password: 'Brand-new-pass1' });
    expect(done.status).toBe(200);
    for (const u of [a, b]) expect((await call(login, { email: e, password: 'Brand-new-pass1', orgId: String(u.orgId) })).status).toBe(200);
  });
});

describe('email index migration', () => {
  it('replaces the old global unique email index, keeps data, and is safe to run twice', async () => {
    const coll = User.collection;
    await User.deleteMany({}); // earlier tests in this file already made duplicate emails across organizations
    // Put the collection back in the old state: one unique index on email alone.
    for (const name of ['email_lookup', 'org_email_unique', 'email_1']) await coll.dropIndex(name).catch(() => undefined);
    await coll.createIndex({ email: 1 }, { unique: true, name: 'email_1' });
    await makeUser(await makeOrg(), { email: 'keep@example.com' });
    const before = await User.countDocuments();
    expect(await migrateEmailIndex()).toBe(true);
    const names = (await coll.indexes()).map((i: any) => i.name);
    expect(names).not.toContain('email_1');
    expect(names).toEqual(expect.arrayContaining(['email_lookup', 'org_email_unique']));
    expect(await User.countDocuments()).toBe(before);
    expect(await migrateEmailIndex()).toBe(false);
    // And the database itself now refuses the same email twice in one organization but not across organizations.
    const orgA = await makeOrg(), orgB = await makeOrg();
    await makeUser(orgA, { email: 'idx@example.com' }); await makeUser(orgB, { email: 'idx@example.com' });
    await expect(makeUser(orgA, { email: 'idx@example.com' })).rejects.toThrow(/duplicate key/i);
  });

  it('still invites into another organization when the old global unique index is present', async () => {
    const coll = User.collection;
    await User.deleteMany({});
    const email = 'legacy.unique@example.com';
    await makeUser(await makeOrg(), { email });
    for (const name of ['email_lookup', 'email_1']) await coll.dropIndex(name).catch(() => undefined);
    await coll.createIndex({ email: 1 }, { unique: true, name: 'email_1' });
    const orgB = await makeOrg();
    await signInAs(await makeUser(orgB, { role: 'org_admin' }));
    const r = await call(invite, { name: 'Legacy Person', email });
    expect(r.status).toBe(200);
    expect(await User.countDocuments({ email })).toBe(2);
    expect((await coll.indexes()).map((i: any) => i.name)).not.toContain('email_1');
  });
});
