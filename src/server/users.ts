import { AppError } from './api';
import { User } from './models';

/** Use with `.select()` when returning whole users: leaves out password and reset-code hashes. */
export const NO_SECRETS = '-passwordHash -otpHash';

/** Throws a 409 when another account already uses this email. */
export async function assertEmailFree(email: string, message = 'This email is already registered', opts: { field?: string; exceptId?: unknown } = {}) {
  if (await User.exists({ email: email.toLowerCase(), ...(opts.exceptId ? { _id: { $ne: opts.exceptId } } : {}) }))
    throw new AppError(409, 'EMAIL_TAKEN', message, { [opts.field ?? 'email']: 'Already registered' });
}
