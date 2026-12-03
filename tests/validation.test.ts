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
