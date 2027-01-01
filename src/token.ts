import { HTTPException } from 'hono/http-exception';
import { verify } from 'hono/jwt';
import { JwtTokenExpired } from 'hono/utils/jwt/types';
import { config } from './config';

/** The API signs the links, as it knows who is allowed to do what */
export async function verifyToken<T>(token: string): Promise<T> {
  if (!config.downloadSecret) throw new HTTPException(500, { message: 'Downloads are not set up' });

  try {
    return (await verify(token, config.downloadSecret, 'HS256')) as T;
  } catch (err) {
    if (err instanceof JwtTokenExpired) throw new HTTPException(410, { message: 'This link has expired' });

    throw new HTTPException(403, { message: 'Invalid link' });
  }
}
