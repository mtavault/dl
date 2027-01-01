import { join } from 'node:path';
import type { Context } from 'hono';
import appConfig from '../app.config';
import { verifyToken } from './token';

type Download = { scope?: string; id: string; version: string; name: string };

/** File names can have any character, but headers can't */
export const encodeFileName = (name: string) => encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** Sends the zip of a version. The API checked the permissions already, and signed the token. */
export const sendDownload = async (c: Context) => {
  // Also for errors, a shared cache would skip the token
  c.header('Cache-Control', 'private, no-store');

  const { scope, id, version, name } = await verifyToken<Download>(c.req.param('token'));
  // The ones for single files last longer
  if (scope) return c.text('Invalid link', 403);

  const zip = Bun.file(join(appConfig.storage_location, 'private', id, 'versions', `${version}.zip`));
  if (!(await zip.exists())) return c.text('File not found', 404);

  c.header('Content-Type', 'application/zip');
  c.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeFileName(name)}`);

  return c.body(zip as any);
};
