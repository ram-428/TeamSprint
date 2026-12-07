import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { extOf, kindOfExt, type Attachment } from '@/lib/attachments';
import { attachmentListSchema } from '@/server/cloudinary';

const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/x-m4v',
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain', csv: 'text/csv', zip: 'application/zip',
};

/** Production file storage. Uses the same AWS key as SES, plus a bucket. */
export const s3Configured = () => !!(process.env.AWS_REGION && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && process.env.S3_BUCKET);

const bucket = () => process.env.S3_BUCKET || '';

/** Public base for stored files. Set S3_PUBLIC_URL when a CloudFront domain serves the bucket. */
export function s3PublicBase() {
  const explicit = (process.env.S3_PUBLIC_URL || '').trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  return `https://${bucket()}.s3.${process.env.AWS_REGION}.amazonaws.com`;
}

export function s3ObjectUrl(key: string) {
  return `${s3PublicBase()}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

let client: S3Client | null = null;
const s3 = () => (client ||= new S3Client({
  region: process.env.AWS_REGION,
  credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID || '', secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '' },
  // Leave checksums off the presigned PUT. The browser cannot send the CRC the SDK would otherwise require.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
}));

const resourceTypeOf = (kind: 'image' | 'video' | 'document') => (kind === 'document' ? 'raw' : kind);

/** Short-lived PUT the browser uses to upload one file straight into this organization's folder. */
export async function signIssueUpload(orgId: string, name: string, size: number) {
  const ext = extOf(name);
  const kind = kindOfExt(ext);
  if (!kind || size < 1) throw new Error('BAD_FILE');
  const key = `team-sprint/issues/${orgId}/${randomUUID()}.${ext}`;
  const contentType = MIME[ext] || 'application/octet-stream';
  // Only Content-Type is signed. The browser must send that exact header; extra signed headers are a common cause of a 403.
  const uploadUrl = await getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType }), { expiresIn: 600 });
  return { uploadUrl, headers: { 'Content-Type': contentType }, publicUrl: s3ObjectUrl(key), publicId: key, resourceType: resourceTypeOf(kind) };
}

/**
 * Accepts a file only when its URL is this bucket (or S3_PUBLIC_URL) and its key sits in this organization's folder.
 */
export function cleanAttachments(input: unknown, orgId: string, userId: string): Attachment[] {
  const list = attachmentListSchema.parse(input ?? []);
  const folder = `team-sprint/issues/${orgId}/`;
  return list.map((a) => {
    const ext = (a.format || extOf(a.name) || extOf(a.publicId)).toLowerCase();
    const kind = kindOfExt(ext);
    const file = a.publicId.startsWith(folder) ? a.publicId.slice(folder.length) : '';
    if (!kind || !file || a.publicId.includes('..') || !/^[0-9a-f-]{36}\.[a-z0-9]+$/i.test(file) || a.url !== s3ObjectUrl(a.publicId)) throw new Error('BAD_ATTACHMENT');
    return {
      id: randomUUID(), name: a.name.replace(/[<>"\\]/g, ''), url: a.url, publicId: a.publicId, resourceType: resourceTypeOf(kind), kind,
      format: ext, bytes: a.bytes, width: a.width, height: a.height, uploadedBy: userId, createdAt: new Date().toISOString(),
    };
  });
}

export async function deleteObject(key: string) {
  if (!s3Configured() || !key || key.includes('..')) return;
  await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key })).catch((e) => console.error('[s3] delete failed', e));
}

/** Profile photo. The key is stable per user, so a new upload replaces the previous one. */
export async function uploadImage(file: Blob, opts: { folder: string; publicId: string }): Promise<{ url: string; publicId: string; bytes: number }> {
  if (!s3Configured()) throw new Error('S3_NOT_CONFIGURED');
  const key = `${opts.folder}/${opts.publicId}.jpg`;
  const body = Buffer.from(await file.arrayBuffer());
  await s3().send(new PutObjectCommand({
    Bucket: bucket(), Key: key, Body: body, ContentType: file.type || 'image/jpeg', CacheControl: 'public, max-age=86400',
  }));
  return { url: `${s3ObjectUrl(key)}?v=${Date.now()}`, publicId: key, bytes: body.length };
}
