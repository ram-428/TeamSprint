/** Escapes user text so it can be used inside a RegExp. */
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Matches exactly this text, ignoring upper / lower case. */
export const exactText = (s: string) => new RegExp(`^${escapeRe(s)}$`, 'i');
/** A MongoDB id written as text. */
export const OBJECT_ID = /^[a-f0-9]{24}$/i;
/** "Asha Works!" becomes "asha-works" (workspace web address). */
export const webSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
