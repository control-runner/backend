import type { MiddlewareHandler } from 'hono';

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 60;

export function rateLimit(now: () => number = Date.now): MiddlewareHandler {
  const requestsByIp = new Map<string, number>();
  let windowEndsAt = 0;

  return async (c, next) => {
    const currentTime = now();
    if (currentTime >= windowEndsAt) {
      requestsByIp.clear();
      windowEndsAt = currentTime + WINDOW_MS;
    }

    const ip = c.req.header('x-real-ip') ?? 'local';
    const requests = (requestsByIp.get(ip) ?? 0) + 1;
    requestsByIp.set(ip, requests);

    if (requests > MAX_REQUESTS) {
      c.header(
        'Retry-After',
        String(Math.ceil((windowEndsAt - currentTime) / 1000)),
      );
      return c.json({ error: 'Demasiadas peticiones' }, 429);
    }
    await next();
  };
}
