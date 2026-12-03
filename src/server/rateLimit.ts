import { AppError } from './api';

/** Limits how often one address may call a route. Counts are kept in memory, per server process. */
export function rateLimit(max: number, windowMs: number, message: string) {
  const hits = new Map<string, { n: number; t: number }>();
  return (req: Request) => {
    const ip = req.headers.get('x-forwarded-for') || 'local';
    const h = hits.get(ip), now = Date.now();
    if (!h || now - h.t >= windowMs) { hits.set(ip, { n: 1, t: now }); return; }
    if (h.n >= max) throw new AppError(429, 'RATE_LIMIT', message);
    h.n++;
  };
}
