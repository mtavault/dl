import type { Context, Next } from 'hono';
import { getMimeType } from 'hono/utils/mime';
import sharp, { type Sharp } from 'sharp';
import { limitRequests } from './limit-requests';
import { WorkQueue } from './work-queue';

/** Only images that are not in the cache of Cloudflare get here */
const RESIZES_PER_MINUTE = 600;

/** Everything in between uses the next larger one, otherwise every number would be another image to create. Contains all sizes of the website. */
const SIZES = [40, 50, 64, 80, 90, 112, 128, 144, 150, 160, 180, 189, 200, 224, 240, 256, 288, 300, 320, 336, 378, 400, 450, 480, 500, 512, 600, 640, 672, 720, 900, 960, 1280, 1440, 1920, 2560];
const QUALITY_STEP = 10;
const MAX_BLUR = 50;
/** The default of 80 turns dark places and fog into blotches, which looks like grain in small images */
const WEBP_OPTIONS = { quality: 90, smartSubsample: true };

type ImageOptions = { width?: number; height?: number; quality?: number; blur?: number };

const queue = new WorkQueue(4, 200);
const limitResizes = limitRequests('resize', RESIZES_PER_MINUTE);

const supportedTypes = new Set(
  Object.values(sharp.format)
    .flatMap((format) => format?.input?.fileSuffix ?? [])
    .map((suffix) => getMimeType(suffix)),
);

/** Changes an image if the address has options for it. Invalid and unknown ones are ignored. */
export const resizeImages = (getCacheControl: (path: string) => string) => async (c: Context, next: Next) => {
  const options = parseOptions(c.req.query());
  if (!Object.values(options).some((value) => value !== undefined)) return next();

  return limitResizes(c, async () => {
    await next();

    const type = c.res.headers.get('content-type') ?? '';
    if (c.res.status !== 200 || !type.startsWith('image/') || !supportedTypes.has(type)) return;

    const original = c.res;
    const image = await queue.run(async () => convert(await original.arrayBuffer(), type, options));

    const headers = new Headers(original.headers);
    headers.delete('Content-Length');
    headers.set('Cache-Control', getCacheControl(c.req.path));

    // Hono would add the old headers again otherwise
    c.res = undefined;
    c.res = new Response(new Uint8Array(image), { headers });
  });
};

function parseOptions({ width, height, quality, blur }: Record<string, string>): ImageOptions {
  return { width: parseSize(width), height: parseSize(height), quality: parseQuality(quality), blur: parseBlur(blur) };
}

function parseSize(value?: string) {
  const size = parseInt(value);
  if (!(size > 0)) return;

  return SIZES.find((entry) => entry >= size) ?? SIZES.at(-1);
}

function parseQuality(value?: string) {
  const quality = parseInt(value);
  if (!(quality > 0)) return;

  return Math.min(100, Math.ceil(quality / QUALITY_STEP) * QUALITY_STEP);
}

function parseBlur(value?: string) {
  const blur = parseFloat(value);
  if (!(blur > 0)) return;

  return Math.min(MAX_BLUR, Math.ceil(blur));
}

async function convert(image: ArrayBuffer, type: string, { width, height, quality, blur }: ImageOptions) {
  let result = sharp(image, { animated: true });

  if (quality) result = setQuality(result, type, quality);
  // Animations would get far larger
  else if (type === 'image/webp' && !(await isAnimated(result))) result = result.webp(WEBP_OPTIONS);

  if (width || height) result = result.resize({ width, height, fit: sharp.fit.cover, withoutEnlargement: true });
  if (blur) result = result.blur(blur);

  return result.toBuffer();
}

const isAnimated = async (image: Sharp) => ((await image.metadata()).pages ?? 1) > 1;

function setQuality(image: Sharp, type: string, quality: number) {
  switch (type) {
    case 'image/avif':
      return image.avif({ quality });
    case 'image/jpeg':
      return image.jpeg({ quality, mozjpeg: true });
    case 'image/png':
      return image.png({ quality });
    case 'image/gif':
      return image;
    default:
      return image.webp({ quality });
  }
}
