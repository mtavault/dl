import { pipeline, Transform, type Readable } from 'node:stream';
import { openPromise, type Entry, type ZipFile } from 'yauzl';

const STORED = 0;

/**
 * Some old programs save a size for folders, which is wrong but harmless.
 * The library would refuse the whole zip because of that, so the sizes are only checked for files that are opened.
 */
export const openZip = (path: string): Promise<ZipFile> => openPromise(path, { lazyEntries: true, autoClose: false, validateEntrySizes: false });

/** Fails if the file doesn't have the size it claims to have, the limits for uploads rely on it */
export async function openZipEntry(zip: ZipFile, entry: Entry): Promise<Readable> {
  if (entry.compressionMethod === STORED && entry.compressedSize !== entry.uncompressedSize) throw new Error(`The size of ${entry.fileName} is wrong`);

  const stream = await zip.openReadStreamPromise(entry);

  // Errors reach whoever reads the result, and stopping early also closes the zip
  return pipeline(stream, checkSize(entry), () => {});
}

function checkSize({ fileName, uncompressedSize }: Entry) {
  let size = 0;

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > uncompressedSize) return callback(new Error(`${fileName} is larger than it claims to be`));

      callback(null, chunk);
    },
    flush(callback) {
      callback(size < uncompressedSize ? new Error(`${fileName} is smaller than it claims to be`) : null);
    },
  });
}

export async function readStream(stream: Readable) {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);

  return Buffer.concat(chunks);
}
