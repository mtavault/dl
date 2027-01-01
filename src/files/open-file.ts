import type { Readable } from 'node:stream';
import { HTTPException } from 'hono/http-exception';
import type { Entry, ZipFile } from 'yauzl';
import { getGzipSize, wrapInGzip } from './gzip';
import { openZip, openZipEntry } from './zip';

const DEFLATE = 8;

/** Browsers could warn about the whole website if it sends a harmful program. The API has the same rules for its file list. */
const PROGRAM_FILE = /\.(?:exe|dll|so|msi|com|scr|bat|cmd|ps1|vbs|sh|jar|lnk|asi|cs)$/i;
const MAX_FILE_SIZE = 256 * 1024 * 1024;

/** SVG is missing on purpose, as it can contain scripts */
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
const OTHER_TYPE = 'application/octet-stream';

/** Usually the path is enough, but two files in a zip can have the same one. The index is the position in the zip. */
export type FileQuery = { path?: string; index?: string };
type OpenedFile = { name: string; type: string; stream: Readable; size: number; isGzip: boolean };

/** Takes a single file out of a zip */
export async function openFile(zipPath: string, query: FileQuery, acceptsGzip: boolean): Promise<OpenedFile> {
  let zip: ZipFile | undefined;

  try {
    zip = await openZip(zipPath);
    const entry = await findEntry(zip, query);
    if (PROGRAM_FILE.test(entry.fileName) || entry.uncompressedSize > MAX_FILE_SIZE) throw new HTTPException(400, { message: 'This file is only available in the .zip file' });

    const name = entry.fileName.split('/').at(-1)!;
    const type = IMAGE_TYPES[name.split('.').at(-1)!.toLowerCase()] ?? OTHER_TYPE;

    return { name, type, ...(await openContent(zip, entry, acceptsGzip)) };
  } catch (err) {
    if (err instanceof HTTPException) throw err;

    throw new HTTPException(400, { message: 'This file is damaged and could not be read' });
  } finally {
    // An open stream can still be read to its end
    zip?.close();
  }
}

async function findEntry(zip: ZipFile, { path, index }: FileQuery) {
  let position = 0;

  for await (const entry of zip.eachEntry()) {
    const isWanted = index === undefined ? entry.fileName === path : String(position) === index;
    if (isWanted && !entry.fileName.endsWith('/')) return entry;

    position++;
  }

  throw new HTTPException(404, { message: 'File not found' });
}

/** Most files are already compressed, sending them like that is faster than unpacking them first */
async function openContent(zip: ZipFile, entry: Entry, acceptsGzip: boolean) {
  const isGzip = acceptsGzip && entry.compressionMethod === DEFLATE && !entry.isEncrypted();
  if (!isGzip) return { stream: await openZipEntry(zip, entry), size: entry.uncompressedSize, isGzip };

  const compressed = await zip.openReadStreamPromise(entry, { decompress: false });

  return { stream: wrapInGzip(compressed, entry.crc32, entry.uncompressedSize), size: getGzipSize(entry.compressedSize), isGzip };
}
