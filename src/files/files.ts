import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { config } from '../config';
import { encodeFileName } from '../download';
import { limitRequests } from '../limit-requests';
import { verifyToken } from '../token';
import { openFile } from './open-file';
import { runScene } from './run-scene';
import { parseDetails } from './scene-details';

/** Either a version of an upload, or one that is not submitted yet */
type FilesToken = { scope?: string; id: string; version?: string };

/** The address changes with the token. Only for this visitor, as a shared cache would skip it. */
const CACHE = 'private, max-age=86400';

/** Maps with many own objects load hundreds of files */
const FILES_PER_MINUTE = 1000;
/** Each one reads the whole map, which takes far longer than sending a file */
const SCENES_PER_MINUTE = 60;

/** What is inside of a zip. The API checked the permissions already, and signed the token. */
export const files = new Hono<{ Variables: { zipPath: string } }>();

files.use('/:token/*', limitRequests('files', FILES_PER_MINUTE), async (c, next) => {
  // Also for errors, until something is found
  c.header('Cache-Control', 'private, no-store');

  const { scope, id, version } = await verifyToken<FilesToken>(c.req.param('token'));
  if (scope !== 'files') throw new HTTPException(403, { message: 'Invalid link' });

  const zipPath = getZipPath(id, version);
  if (!existsSync(zipPath)) throw new HTTPException(404, { message: 'File not found' });

  c.set('zipPath', zipPath);
  await next();
});

files.use('/:token/scene/*', limitRequests('scenes', SCENES_PER_MINUTE));

/** What a map looks like, for the 3D view */
files.get('/:token/scene', async (c) => {
  const scene = await runScene({ zipPath: c.get('zipPath') });
  c.header('Cache-Control', CACHE);

  return c.json(scene);
});

/** What only the scripts of the map create */
files.get('/:token/scene/details', async (c) => {
  const { ids, looks } = c.req.query();
  const details = await runScene({ zipPath: c.get('zipPath'), details: parseDetails(ids, looks) });
  c.header('Cache-Control', CACHE);

  return c.json(details);
});

files.get('/:token/content', async (c) => {
  const acceptsGzip = /\bgzip\b/.test(c.req.header('Accept-Encoding') ?? '');
  const file = await openFile(c.get('zipPath'), c.req.query(), acceptsGzip);

  // The file is from a user, so the browser must never open it as a page
  c.header('Content-Type', file.type);
  c.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeFileName(file.name)}`);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Content-Length', String(file.size));
  c.header('Vary', 'Accept-Encoding');
  c.header('Cache-Control', CACHE);
  if (file.isGzip) c.header('Content-Encoding', 'gzip');

  // Nobody reads the content, so the zip would stay open
  if (c.req.method === 'HEAD') {
    file.stream.destroy();

    return c.body(null);
  }

  return c.body(Readable.toWeb(file.stream) as any);
});

function getZipPath(id: string, version?: string) {
  const folder = join(config.storageLocation, 'private');

  return version ? join(folder, id, 'versions', `${version}.zip`) : join(folder, '.uploads', `${id}.zip`);
}
