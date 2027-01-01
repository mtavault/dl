import cluster from 'node:cluster';
import { availableParallelism } from 'node:os';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { poweredBy } from 'hono/powered-by';
import { config } from './config';
import { join } from 'node:path';
import pino from 'pino';
import { serveStatic } from '@hono/bun';
import { cors } from 'hono/cors';
import { sendDownload } from './download';
import { files } from './files/files';
import { resizeImages } from './resize-image';

const RESIZED_CACHE = 'public, immutable, max-age=31536000';
const ORIGINAL_CACHE = 'public, max-age=2592000';

/** Avatars keep their address when they change */
const AVATAR_CACHE = 'public, max-age=3600, stale-while-revalidate=86400';

const getCacheControl = (path: string, fallback: string) => (path.startsWith('/.avatars/') ? AVATAR_CACHE : fallback);

const logger = pino({
  timestamp: pino.stdTimeFunctions.isoTime,
  name: cluster.isWorker ? `worker ${cluster.worker?.id}` : 'primary',
  transport: {
    target: 'pino-pretty',
  },
});

if (cluster.isPrimary) {
  const instances = availableParallelism();
  logger.info(`starting ${instances} workers`);
  for (let i = 0; i < instances; i++) {
    cluster.fork();
  }
} else {
  const app = new Hono();

  app.use(poweredBy());
  app.use(
    compress({
      threshold: 1024,
    }),
  );

  app.use(
    cors({
      origin: '*',
      credentials: false,
      maxAge: 86400,
    }),
  );

  // Before the images, their options would be mixed up with the ones of a file
  app.route('/files', files);

  app.use(
    '*',
    resizeImages((path) => getCacheControl(path, RESIZED_CACHE)),
  );

  app.get('/', (c) => c.text('ok'));

  app.get('/download/:token', sendDownload);

  app.use(
    '*',
    serveStatic({
      root: join(config.storageLocation, 'public'),
      // rewriteRequestPath: (path) => path.replace(/^\/media/, ''),
      onFound: (_path, c) => {
        c.header('Cache-Control', getCacheControl(c.req.path, ORIGINAL_CACHE));
      },
    }),
  );

  Bun.serve({
    port: config.port,
    fetch: app.fetch,
  });
}
