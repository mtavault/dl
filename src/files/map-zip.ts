import { XMLParser } from 'fast-xml-parser';
import type { Entry, ZipFile } from 'yauzl';
import { openZip, openZipEntry, readStream } from './zip';

const MB = 1024 * 1024;
const MAX_FILES = 5000;
const MAX_META_SIZE = 1 * MB;
const MAX_MAP_SIZE = 50 * MB;

/** These can be in the meta.xml any number of times */
const LIST_TAGS = ['map', 'setting', 'script'];

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', parseAttributeValue: false, isArray: (name) => LIST_TAGS.includes(name) });

/** Only what the 3D view needs */
export type MetaXml = {
  map?: { src?: string }[];
  script?: { src?: string; type?: string }[];
  settings?: { setting?: { name?: string; value?: string }[] };
};

/** The reason is shown to the visitor */
export class MapError extends Error {}

export function readMeta(files: Map<string, Buffer | undefined>): MetaXml {
  const file = files.get('meta.xml');
  if (!file) throw new MapError('There is no meta.xml in this zip');

  try {
    return parser.parse(file.toString('utf8')).meta || {};
  } catch {
    throw new MapError('The meta.xml could not be read');
  }
}

/** Settings can be public or private, which the first character tells */
export const readSettings = (meta: MetaXml) => new Map((meta.settings?.setting ?? []).map(({ name, value }) => [name?.replace('#', ''), value ?? '']));

/** From "12:30" to 12.5. Values can also look like [ "12:0" ]. */
export function parseHour(value = '') {
  const [, hours = '12', minutes = '0'] = value.match(/(\d{1,2}):(\d{1,2})/) ?? [];

  return (Number(hours) + Number(minutes) / 60) % 24;
}

/** Weather of a map, 0 if there is none */
export const parseWeather = (value = '') => Number(value.match(/\d{1,3}/)?.[0] ?? 0);

export const normalizePath = (path: string) =>
  path
    .replaceAll('\\', '/')
    .replace(/^\.?\//, '')
    .toLowerCase();

/** Names of all files, with the content of the meta.xml and the ones asked for */
export async function readZip(path: string, isNeeded: (name: string) => boolean) {
  const zip = await openZip(path);

  try {
    return await readEntries(zip, isNeeded);
  } finally {
    zip.close();
  }
}

async function readEntries(zip: ZipFile, isNeeded: (name: string) => boolean) {
  const files = new Map<string, Buffer | undefined>();
  let totalSize = 0;

  for await (const entry of zip.eachEntry()) {
    if (files.size >= MAX_FILES) throw new MapError('There are too many files in this zip');

    const content = await readEntry(zip, entry, isNeeded);
    totalSize += content?.length ?? 0;
    if (totalSize > MAX_MAP_SIZE) throw new MapError('The map files in this zip are too large');

    files.set(normalizePath(entry.fileName), content);
  }

  return files;
}

async function readEntry(zip: ZipFile, entry: Entry, isNeeded: (name: string) => boolean) {
  const name = normalizePath(entry.fileName);
  const isMeta = name === 'meta.xml';
  if (!isMeta && !isNeeded(name)) return;

  // Reading stops when a file is larger than it claims to be
  if (entry.uncompressedSize > (isMeta ? MAX_META_SIZE : MAX_MAP_SIZE)) throw new MapError(`${entry.fileName} is too large`);

  return readStream(await openZipEntry(zip, entry));
}
