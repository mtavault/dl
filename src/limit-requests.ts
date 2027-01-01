import type { Context, Next } from 'hono';
import { getAddress } from './address';

const requests = new Map<string, number>();
setInterval(() => requests.clear(), 60_000).unref();

/** Limits how often an address can use what takes more work than sending a file. Counted for each worker, so the real limit is higher. */
export const limitRequests = (name: string, requestsPerMinute: number) => async (c: Context, next: Next) => {
  const key = `${name}:${getAddress(c)}`;
  const count = (requests.get(key) ?? 0) + 1;
  requests.set(key, count);

  if (count > requestsPerMinute) return c.text('Too many requests', 429, { 'Retry-After': '60', 'Cache-Control': 'private, no-store' });

  await next();
};
