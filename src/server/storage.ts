import * as cloudinary from '@/server/cloudinary';
import * as s3 from '@/server/s3';

/**
 * Local runs store files in Cloudinary.
 * Vercel production and preview store files in Amazon S3.
 * Set STORAGE_PROVIDER to `cloudinary` or `s3` to override.
 */
export function storageProvider(): 'cloudinary' | 's3' {
  const forced = (process.env.STORAGE_PROVIDER || '').trim().toLowerCase();
  if (forced === 'cloudinary' || forced === 's3') return forced;
  const vercel = process.env.VERCEL_ENV;
  return vercel === 'production' || vercel === 'preview' ? 's3' : 'cloudinary';
}

export const storageConfigured = () => (storageProvider() === 's3' ? s3.s3Configured() : cloudinary.cloudinaryConfigured());

export function uploadsDisabledMessage(what = 'File upload') {
  const where = storageProvider() === 's3' ? 'the S3 bucket' : 'the Cloudinary keys';
  return `${what} is not configured yet. Ask your administrator to set ${where}.`;
}

export function signIssueUpload(orgId: string, name: string, size: number) {
  if (storageProvider() === 's3') return s3.signIssueUpload(orgId, name, size).then((t) => ({ provider: 's3' as const, ...t }));
  return Promise.resolve({ provider: 'cloudinary' as const, ...cloudinary.signIssueUpload(orgId) });
}

export function cleanAttachments(input: unknown, orgId: string, userId: string) {
  return storageProvider() === 's3' ? s3.cleanAttachments(input, orgId, userId) : cloudinary.cleanAttachments(input, orgId, userId);
}

const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return ''; } };

/** Deletes the object from the service that actually holds it, so older Cloudinary files still get removed after a move to S3. */
export async function destroyAsset(publicId: string, resourceType: string, url?: string) {
  if (url && hostOf(url) === 'res.cloudinary.com') return cloudinary.destroyAsset(publicId, resourceType);
  if (url && s3.s3Configured() && hostOf(url) === hostOf(s3.s3PublicBase())) return s3.deleteObject(publicId);
  if (storageProvider() === 's3') return s3.deleteObject(publicId);
  return cloudinary.destroyAsset(publicId, resourceType);
}

export async function uploadImage(file: Blob, opts: { folder: string; publicId: string }) {
  return storageProvider() === 's3' ? s3.uploadImage(file, opts) : cloudinary.uploadImage(file, opts);
}

export async function destroyImage(publicId: string) {
  if (storageProvider() === 's3') return s3.deleteObject(publicId.endsWith('.jpg') ? publicId : `${publicId}.jpg`);
  return cloudinary.destroyImage(publicId);
}

/** Cloudinary can crop and compress. S3 serves the file as it was stored. */
export function avatarThumb(url: string, px = 256) {
  return hostOf(url) === 'res.cloudinary.com' ? cloudinary.avatarThumb(url, px) : url;
}
