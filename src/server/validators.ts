import { z } from 'zod';
import { AppError } from './api';
import { PRIORITIES } from '../lib/priorities';


/** Shared field rules, so every route validates the same field the same way. */

/** `#rrggbb` colour. */
export const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour');

/** A new password (register, reset, change). */
export const newPassword = z.string().min(10, 'Use at least 10 characters').regex(/[A-Z]/, 'Add an uppercase letter').regex(/[0-9]/, 'Add a number');

/** A date sent as text. Empty text is allowed (it clears the date). */
export const dateText = z.string().refine((v) => v === '' || !Number.isNaN(Date.parse(v)), 'Enter a valid date');

/** Up to 20 labels, each 1-40 characters. */
export const labelList = z.array(z.string().trim().min(1, 'A label cannot be empty').max(40, 'Keep each label under 40 characters')).max(20, 'Use at most 20 labels');

const toTime = (v: unknown) => (v == null || v === '' ? null : new Date(v as any).getTime());

/** Throws when both dates are set and the due date is before the start date. */
export function assertDateOrder(start: unknown, due: unknown) {
  const s = toTime(start), d = toTime(due);
  if (s !== null && d !== null && !Number.isNaN(s) && !Number.isNaN(d) && d < s)
    throw new AppError(400, 'DATES', 'Due date cannot be before the start date', { dueDate: 'Must be on or after the start date' });
}

/** Automation rule: the value must make sense for the chosen condition and action. */
export function checkAutomationRule(
  b: { conditionField?: string; conditionValue?: string; actionType: string; actionValue?: string },
  ctx: z.RefinementCtx,
) {
  const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (b.conditionField) {
    const v = (b.conditionValue ?? '').trim();
    if (!v) bad('conditionValue', 'Choose a value for the condition');
    else if (b.conditionField === 'priority' && !(PRIORITIES as readonly string[]).includes(v)) bad('conditionValue', 'Pick one of: ' + PRIORITIES.join(', '));
  }
  if (b.actionType === 'set_priority' && !(PRIORITIES as readonly string[]).includes(b.actionValue ?? ''))
    bad('actionValue', 'Pick one of: ' + PRIORITIES.join(', '));
  if (b.actionType === 'add_label') {
    const v = (b.actionValue ?? '').trim();
    if (!v) bad('actionValue', 'Enter a label');
    else if (v.length > 40) bad('actionValue', 'Keep the label under 40 characters');
    else if (/\s/.test(v)) bad('actionValue', 'A label cannot contain spaces');
  }
}
