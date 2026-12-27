import { join } from 'node:path';
import type { Context } from 'hono';
import { verify } from 'hono/jwt';
import { JwtTokenExpired } from 'hono/utils/jwt/types';
import appConfig from '../app.config';

/** Created by the API (src/resource/download-link.ts) */
type Download = { id: string; version: string; name: string };

/** File names can have any character, but headers can't */
const encodeFileName = (name: string) => encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** Sends the zip of a version. The API checked the permissions already, and signed the token. */
export const sendDownload = async (c: Context) => {
  // Also for errors, a shared cache would skip the token
  c.header('Cache-Control', 'private, no-store');

  if (!appConfig.download_secret) return c.text('Downloads are not set up', 500);

  let download: Download;

  try {
    download = (await verify(c.req.param('token'), appConfig.download_secret, 'HS256')) as Download;
  } catch (err) {
    if (err instanceof JwtTokenExpired) return c.text('This download link has expired', 410);

    return c.text('Invalid download link', 403);
  }

  const { id, version, name } = download;
  const zip = Bun.file(join(appConfig.storage_location, 'private', id, 'versions', `${version}.zip`));
  if (!(await zip.exists())) return c.text('File not found', 404);

  c.header('Content-Type', 'application/zip');
  c.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeFileName(name)}`);

  return c.body(zip as any);
};
