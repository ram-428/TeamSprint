import { z } from 'zod';
import { randomInt } from 'node:crypto';
import { route, AppError } from '@/server/api';
import { User } from '@/server/models';
import { hash, signSession } from '@/server/auth';
import { sendResetCode, smtpConfigured, siteUrl } from '@/server/mail';
import { maskEmail } from '@/server/otp';
import { rateLimit } from '@/server/rateLimit';

const schema = z.object({ email: z.string().trim().email('Enter a valid email') });
const TTL = 10 * 60_000, COOLDOWN = 60_000;
const limit = rateLimit(10, 15 * 60_000, 'Too many requests. Please try again in a few minutes.');

/** Step 1 of "forgot password": emails a 6-digit code to the account's address (rate-limited per IP, 60s resend cooldown). */
export const POST = route(async (req) => {
  const { email } = schema.parse(await req.json());
  limit(req);

  const dev = process.env.NODE_ENV !== 'production';
  if (!smtpConfigured() && !dev) throw new AppError(503, 'MAIL_UNAVAILABLE', 'Password reset by email is not available right now. Contact your administrator.');

  // One email can have an account in several organizations; a single code resets all the active ones.
  const accounts = await User.find({ email: email.toLowerCase() });
  if (!accounts.length) throw new AppError(404, 'NO_ACCOUNT', 'No account found with this email', { email: 'No account found with this email' });
  const active = accounts.filter((x) => x.status === 'active');
  if (!active.length) throw new AppError(403, 'SUSPENDED', 'This account is suspended. Contact your administrator.');
  const u = active[0];
  {
    // resend cooldown: otpExpires - TTL is when the last code was sent
    const sentAt = u.otpExpires ? +u.otpExpires - TTL : 0;
    if (Date.now() - sentAt < COOLDOWN) throw new AppError(429, 'TOO_SOON', `Please wait ${Math.ceil((COOLDOWN - (Date.now() - sentAt)) / 1000)}s before requesting another code.`);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const otpHash = await hash(code);
    for (const x of active) { x.otpHash = otpHash; x.otpExpires = new Date(Date.now() + TTL); x.otpTries = 0; await x.save(); }
    if (dev) console.log(`[dev] password reset code for ${u.email}: ${code}`);
    if (smtpConfigured()) {
      try { await sendResetCode(u.email, u.name || 'there', code, siteUrl(req)); }
      catch (e) { console.error('[mail] reset code failed', e); throw new AppError(502, 'MAIL_FAILED', 'Could not send the email. Try again shortly.'); }
    }
  }
  const challenge = await signSession({ uid: String(u._id), tv: -2 }, '15m');
  return { challenge, email: maskEmail(email) };
}, { auth: false });
