import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { dateText, labelList, hexColor, assertDateOrder, checkAutomationRule } from '../src/server/validators';
import { checkFile, MAX_BYTES } from '../src/lib/attachments';
import { planLimits, PLANS } from '../src/lib/plans';
import { parseDuration } from '../src/server/time';

const ok = (schema: z.ZodType, v: unknown) => schema.safeParse(v).success;

describe('date fields', () => {
  it('accepts a real date and an empty value', () => { expect(ok(dateText, '2026-12-05')).toBe(true); expect(ok(dateText, '')).toBe(true); });
  it('rejects text that is not a date', () => expect(ok(dateText, 'banana')).toBe(false));
  it('rejects a due date before the start date', () => {
    expect(() => assertDateOrder('2026-12-10', '2026-12-01')).toThrow(/before the start date/);
  });
  it('allows the same day, or only one date, or none', () => {
    expect(() => assertDateOrder('2026-12-01', '2026-12-01')).not.toThrow();
    expect(() => assertDateOrder(null, '2026-12-01')).not.toThrow();
    expect(() => assertDateOrder('', '')).not.toThrow();
    expect(() => assertDateOrder(undefined, undefined)).not.toThrow();
  });
  it('compares Date objects too (an edit compares the saved date with the new one)', () => {
    expect(() => assertDateOrder(new Date('2026-12-10'), '2026-12-01')).toThrow();
  });
});

describe('labels', () => {
  it('accepts up to 20 labels of 1-40 characters', () => { expect(ok(labelList, Array(20).fill('a'))).toBe(true); expect(ok(labelList, ['x'.repeat(40)])).toBe(true); });
  it('rejects 21 labels, a 41-character label and an empty label', () => {
    expect(ok(labelList, Array(21).fill('a'))).toBe(false);
    expect(ok(labelList, ['x'.repeat(41)])).toBe(false);
    expect(ok(labelList, [''])).toBe(false);
  });
});

describe('colour', () => {
  it('needs a #rrggbb value', () => { expect(ok(hexColor, '#7c5cff')).toBe(true); expect(ok(hexColor, 'red')).toBe(false); expect(ok(hexColor, '#fff')).toBe(false); });
});

describe('automation rule', () => {
  const S = z.object({
    conditionField: z.enum(['priority', 'status', 'type']).optional(), conditionValue: z.string().optional(),
    actionType: z.string(), actionValue: z.string().optional(),
  }).superRefine(checkAutomationRule);
  it('set priority needs one of the five priorities', () => {
    expect(ok(S, { actionType: 'set_priority', actionValue: 'High' })).toBe(true);
    expect(ok(S, { actionType: 'set_priority', actionValue: 'banana' })).toBe(false);
    expect(ok(S, { actionType: 'set_priority' })).toBe(false);
  });
  it('add label needs 1-40 characters and no spaces', () => {
    expect(ok(S, { actionType: 'add_label', actionValue: 'needs-review' })).toBe(true);
    expect(ok(S, { actionType: 'add_label' })).toBe(false);
    expect(ok(S, { actionType: 'add_label', actionValue: 'a b' })).toBe(false);
    expect(ok(S, { actionType: 'add_label', actionValue: 'x'.repeat(41) })).toBe(false);
  });
  it('a condition needs a value, and a priority condition needs a real priority', () => {
    expect(ok(S, { conditionField: 'priority', actionType: 'assign_lead' })).toBe(false);
    expect(ok(S, { conditionField: 'priority', conditionValue: 'x', actionType: 'assign_lead' })).toBe(false);
    expect(ok(S, { conditionField: 'priority', conditionValue: 'High', actionType: 'assign_lead' })).toBe(true);
    expect(ok(S, { conditionField: 'status', conditionValue: 'Done', actionType: 'notify_lead' })).toBe(true);
  });
  it('assign lead and notify lead need no value', () => {
    expect(ok(S, { actionType: 'assign_lead' })).toBe(true);
    expect(ok(S, { actionType: 'notify_lead' })).toBe(true);
  });
  it('the field must be priority, status or type', () => expect(ok(S, { conditionField: 'summary', conditionValue: 'x', actionType: 'assign_lead' })).toBe(false));
});

describe('file storage', () => {
  const keep = ['S3_BUCKET', 'AWS_REGION', 'S3_PUBLIC_URL', 'VERCEL_ENV', 'STORAGE_PROVIDER'] as const;
  const saved = Object.fromEntries(keep.map((k) => [k, process.env[k]]));
  const restore = () => { for (const k of keep) { const v = saved[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; } };

  it('uses Cloudinary on a machine and S3 on Vercel', async () => {
    const { storageProvider } = await import('../src/server/storage');
    try {
      delete process.env.STORAGE_PROVIDER; delete process.env.VERCEL_ENV;
      expect(storageProvider()).toBe('cloudinary');
      process.env.VERCEL_ENV = 'production';
      expect(storageProvider()).toBe('s3');
      process.env.STORAGE_PROVIDER = 'cloudinary';
      expect(storageProvider()).toBe('cloudinary');
    } finally { restore(); }
  });

  it('accepts an S3 file only from this organization folder', async () => {
    process.env.S3_BUCKET = 'team-sprint-files';
    process.env.AWS_REGION = 'us-east-1';
    delete process.env.S3_PUBLIC_URL;
    try {
      const { cleanAttachments, s3ObjectUrl } = await import('../src/server/s3');
      const org = 'a'.repeat(24);
      const key = `team-sprint/issues/${org}/11111111-1111-1111-1111-111111111111.png`;
      const file = { name: 'photo.png', url: s3ObjectUrl(key), publicId: key, resourceType: 'image', format: 'png', bytes: 100 };
      expect(cleanAttachments([file], org, 'user')[0]).toMatchObject({ publicId: key, kind: 'image', url: file.url });
      expect(() => cleanAttachments([{ ...file, url: 'https://evil.example/photo.png' }], org, 'user')).toThrow(/BAD_ATTACHMENT/);
      const other = `team-sprint/issues/${'b'.repeat(24)}/11111111-1111-1111-1111-111111111111.png`;
      expect(() => cleanAttachments([{ ...file, publicId: other, url: s3ObjectUrl(other) }], org, 'user')).toThrow(/BAD_ATTACHMENT/);
    } finally { restore(); }
  });
});

describe('attachments', () => {
  it('accepts supported types within the size limit', () => {
    expect(checkFile('photo.PNG', 1024)).toBeNull();
    expect(checkFile('clip.mp4', MAX_BYTES.video)).toBeNull();
    expect(checkFile('report.pdf', MAX_BYTES.document)).toBeNull();
  });
  it('rejects unsupported types, empty files and oversize files', () => {
    expect(checkFile('virus.exe', 100)).toMatch(/isn.t a supported type/);
    expect(checkFile('empty.png', 0)).toMatch(/empty/);
    expect(checkFile('big.png', MAX_BYTES.image + 1)).toMatch(/too large/);
    expect(checkFile('big.mp4', MAX_BYTES.video + 1)).toMatch(/too large/);
  });
});

describe('plans', () => {
  it('Free, Pro and Enterprise limits', () => {
    expect(planLimits('free')).toEqual({ maxUsers: 10, maxProjects: 3 });
    expect(planLimits('pro')).toEqual({ maxUsers: 100, maxProjects: 50 });
    expect(planLimits('enterprise')).toEqual({ maxUsers: 5000, maxProjects: 1000 });
  });
  it('an unknown plan falls back to Pro', () => expect(planLimits('mystery')).toEqual({ maxUsers: PLANS.pro.maxUsers, maxProjects: PLANS.pro.maxProjects }));
});

describe('work-log time', () => {
  it('1w = 5 days, 1d = 8 hours', () => { expect(parseDuration('1w')).toBe(5 * 8 * 3600); expect(parseDuration('2h 30m')).toBe(9000); });
  it('rejects text without a unit and zero time', () => { expect(parseDuration('2')).toBeNull(); expect(parseDuration('0h')).toBeNull(); });
});
