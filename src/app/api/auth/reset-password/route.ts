import { z } from 'zod';
import mongoose from 'mongoose';
import { route, AppError, audit } from '@/server/api';
import { User } from '@/server/models';
import { compare, hash, verifySession } from '@/server/auth';
import { newPassword } from '@/server/validators';

const schema = z.object({
  challenge: z.string().min(10),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  password: newPassword,
});

/** Step 2 of "forgot password": checks the emailed code and sets the new password. Does not sign the user in. */
export const POST = route(async (req) => {
  const { challenge, code, password } = schema.parse(await req.json());
  const s = await verifySession(challenge);
  if (!s || s.tv !== -2 || !mongoose.isValidObjectId(s.uid)) throw new AppError(401, 'CHALLENGE_EXPIRED', 'This reset request expired. Please start again.');
  const u = await User.findById(s.uid);
  const invalid = new AppError(401, 'BAD_CODE', 'Incorrect or expired code', { code: 'Incorrect or expired code' });
  if (!u || u.status !== 'active' || !u.otpHash || !u.otpExpires || u.otpExpires < new Date()) throw invalid;
  if ((u.otpTries || 0) >= 5) { u.otpHash = undefined; u.otpExpires = undefined; await u.save(); throw new AppError(429, 'TOO_MANY', 'Too many wrong codes. Please request a new one.'); }
  if (!(await compare(code, u.otpHash))) { u.otpTries = (u.otpTries || 0) + 1; await u.save(); throw invalid; }
  // The emailed code resets every active account that uses this email (one per organization), all with the same new password.
  const passwordHash = await hash(password);
  const siblings = await User.find({ email: u.email, status: 'active', _id: { $ne: u._id }, otpHash: { $exists: true }, otpExpires: { $gt: new Date() } });
  const toReset = [u];
  for (const x of siblings) if (await compare(code, x.otpHash)) toReset.push(x);
  for (const x of toReset) {
    x.passwordHash = passwordHash;
    x.tokenVersion = (x.tokenVersion || 0) + 1; // signs out every existing session
    x.otpHash = undefined; x.otpExpires = undefined; x.otpTries = 0; x.failed = 0; x.lockUntil = undefined;
    await x.save();
    await audit({ id: String(x._id), orgId: x.orgId ? String(x.orgId) : null } as any, 'auth.password_reset', x.email);
  }
  return { done: true };
}, { auth: false });
