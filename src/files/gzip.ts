import { pipeline, Transform, type Readable } from 'node:stream';

const HEADER = Buffer.from([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0xff]);
const FOOTER_SIZE = 8;

/** Zip and gzip compress in the same way, so compressed data from a zip only needs another header and footer */
export function wrapInGzip(compressed: Readable, crc32: number, uncompressedSize: number): Readable {
  const footer = Buffer.alloc(FOOTER_SIZE);
  footer.writeUInt32LE(crc32, 0);
  footer.writeUInt32LE(uncompressedSize, 4);

  const gzip = new Transform({
    construct(callback) {
      this.push(HEADER);
      callback();
    },
    transform(chunk, _encoding, callback) {
      callback(null, chunk);
    },
    flush(callback) {
      callback(null, footer);
    },
  });

  // Errors reach whoever reads the result, and stopping early also closes the zip
  return pipeline(compressed, gzip, () => {});
}

export const getGzipSize = (compressedSize: number) => HEADER.length + compressedSize + FOOTER_SIZE;
