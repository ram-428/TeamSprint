import { AppError } from './api';
import { User } from './models';

/** Use with `.select()` when returning whole users: leaves out password and reset-code hashes. */
export const NO_SECRETS = '-passwordHash -otpHash';

/**
 * Throws a 409 when the email is taken.
 * - With `orgId`: only that organization counts. The same person may have an account in other organizations, each with its own password.
 * - Without it (self sign-up, new organization): any existing account counts.
 */
export async function assertEmailFree(email: string, message = 'This email is already registered', opts: { field?: string; exceptId?: unknown; orgId?: unknown } = {}) {
  const found = await User.findOne({
    email: email.trim().toLowerCase(),
    ...(opts.orgId ? { orgId: opts.orgId } : {}),
    ...(opts.exceptId ? { _id: { $ne: opts.exceptId } } : {}),
  }).select('status').lean<any>();
  if (!found) return;
  const field = opts.field ?? 'email';
  if (opts.orgId) {
    if (found.status === 'active') throw new AppError(409, 'EMAIL_TAKEN', 'This person is already a member of this organization', { [field]: 'Already a member' });
    throw new AppError(409, 'EMAIL_TAKEN', 'This person is already in this organization but deactivated. Reactivate them from the member list', { [field]: 'Deactivated member' });
  }
  throw new AppError(409, 'EMAIL_TAKEN', message, { [field]: 'Already registered' });
}
