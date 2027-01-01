import cluster from 'node:cluster';
import { availableParallelism } from 'node:os';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { poweredBy } from 'hono/powered-by';
import appConfig from '../app.config';
import { join } from 'node:path';
import pino from 'pino';
import { serveStatic } from '@hono/bun';
import { cors } from 'hono/cors';
import sharp from 'sharp';
import { Readable } from 'node:stream';
import { getMimeType } from 'hono/utils/mime';
import { sendDownload } from './download';
import { files } from './files/files';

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

  const supportedTypes = [];
  Object.entries(sharp.format).forEach(([key, val]) => {
    if (!Array.isArray(val?.input?.fileSuffix)) return;

    val.input?.fileSuffix.forEach((suffix) => {
      const mimetype = getMimeType(suffix);
      if (!mimetype) return;

      supportedTypes.push(mimetype);
    });
  });

  // Image Middleware
  app.use('*', async (c, next) => {
    await next();

    const contentType = c.res.headers.get('content-type') || '';
    if (!contentType.startsWith('image/') || !supportedTypes.includes(contentType)) return;

    const options = c.req.query();
    if (!Object.keys(options).length) return;

    let pipeline = sharp({
      animated: true,
    });

    // Quality & Format
    if (options.quality) {
      const format = contentType.split('/')[1] || 'webp';
      const quality = options.quality ? parseInt(options.quality) : 100;
      switch (format) {
        case 'avif':
          pipeline = pipeline.avif({ quality });
          break;
        case 'webp':
          pipeline = pipeline.webp({ quality });
          break;
        case 'jpeg':
        case 'jpg':
          pipeline = pipeline.jpeg({ quality, mozjpeg: true });
          break;
        case 'png':
          pipeline = pipeline.png({ quality });
          break;
        default:
          pipeline = pipeline.webp({ quality });
      }
    }

    // Width & Height
    if (options.width || options.height) {
      pipeline = pipeline.resize({
        width: options?.width ? parseInt(options?.width) : undefined,
        height: options?.height ? parseInt(options?.height) : undefined,
        fit: sharp.fit.cover,
        withoutEnlargement: true,
      });
    }

    // Blur, sharp accepts a sigma between 0.3 and 1000
    const blur = parseFloat(options.blur);
    if (blur >= 0.3) pipeline = pipeline.blur(Math.min(blur, 50));

    const nodeStream = Readable.fromWeb(c.res.body as any);
    const processedNodeStream = nodeStream.pipe(pipeline);
    const webStream = Readable.toWeb(processedNodeStream) as any;

    c.res.headers.set('Cache-Control', getCacheControl(c.req.path, RESIZED_CACHE));

    c.res = new Response(webStream, {
      headers: c.res.headers,
      status: c.res.status,
    });
  });

  app.get('/', (c) => c.text('ok'));

  app.get('/download/:token', sendDownload);

  app.use(
    '*',
    serveStatic({
      root: join(appConfig.storage_location, 'public'),
      // rewriteRequestPath: (path) => path.replace(/^\/media/, ''),
      onFound: (_path, c) => {
        c.header('Cache-Control', getCacheControl(c.req.path, ORIGINAL_CACHE));
      },
    }),
  );

  Bun.serve({
    port: appConfig.port,
    fetch: app.fetch,
  });
}
