import { z } from 'zod';
import { route, AppError } from '@/server/api';
import { storageConfigured, signIssueUpload, uploadsDisabledMessage } from '@/server/storage';
import { checkFile } from '@/lib/attachments';

/** Hands the browser a short-lived upload permit: a Cloudinary signature locally, an S3 PUT URL on Vercel. */
export const POST = route(async (req, { user }) => {
  if (!user.orgId) throw new AppError(403, 'NO_ORG', 'Join an organization to attach files');
  if (user.impersonatedBy) throw new AppError(403, 'IMPERSONATING', 'Not available while viewing as another user');
  if (!storageConfigured()) throw new AppError(503, 'UPLOADS_DISABLED', uploadsDisabledMessage());
  const { name, size } = z.object({ name: z.string().min(1).max(200), size: z.number().int().min(1) }).parse(await req.json());
  const why = checkFile(name, size);
  if (why) throw new AppError(400, 'BAD_FILE', why);
  return signIssueUpload(user.orgId, name, size);
});
