import type { Context, Next } from 'hono';

/** For each worker, so the real limit is higher. Maps with many own objects load hundreds of files. */
const REQUESTS_PER_MINUTE = 1000;

const requests = new Map<string, number>();
setInterval(() => requests.clear(), 60_000).unref();

/** Limits how often an address can use what takes more work than sending a file */
export async function limitRequests(c: Context, next: Next) {
  const address = getAddress(c);
  const count = (requests.get(address) ?? 0) + 1;
  requests.set(address, count);

  if (count > REQUESTS_PER_MINUTE) return c.text('Too many requests', 429, { 'Retry-After': '60' });

  await next();
}

/** Cloudflare replaces this header, so visitors can't make one up. Without it, nginx adds the address at the end of the other one. */
const getAddress = (c: Context) => c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For')?.split(',').at(-1)?.trim() ?? '';
