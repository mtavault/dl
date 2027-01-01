import gameData from './game-objects.json';
import { blankComments, normalizeLines } from './lua-code';
import { readElements, readScriptCoronas, readScriptObjects, type MapMarker, type MapObject, type MapPickup, type MapSpawn } from './map-elements';
import { normalizePath, parseHour, parseWeather, readMeta, readSettings, readZip, type MetaXml } from './map-zip';
import { readReplacements, type Replacements } from './replacements';
import type { DetailsRequest, SceneDetails } from './scene-details';
import { getLook, type SceneLook } from './scene-look';
import { openZip } from './zip';

const { objects: gameObjects, textures: gameTextures } = gameData as unknown as {
  /** Model, textures, size in KB, flags, 1 if it has moving parts, and the hours it appears and disappears */
  objects: Record<string, [string, string, number, number, number?, number?, number?]>;
  /** Size in KB and the file with the textures it is missing */
  textures: Record<string, [number, string?]>;
};

const idsByName = new Map(Object.entries(gameObjects).map(([id, [name]]) => [name, Number(id)]));

const KB = 1024;

/** What a compiled script starts with */
const COMPILED_BYTES = [0x1b, 0x1c];

/** Characters of all scripts together, real ones are far smaller */
const MAX_SCRIPT_SIZE = 1_000_000;

const Flag = { ADDITIVE: 0x8, NO_DEPTH: 0x40, DOUBLE_SIDED: 0x200000 };

/** Without a checksum, it is a file of the game */
export type SceneFile = { path: string; checksum?: number };

export type SceneModel = {
  id: number;
  name: string;
  dff: SceneFile;
  /** Later ones replace the textures of the ones before */
  txds: SceneFile[];
  isDoubleSided: boolean;
  isAdditive: boolean;
  hasNoDepth: boolean;
  /** The game only looks at the place of the parts in these */
  hasParts: boolean;
  /** Found in the text of a script, running it can find out more */
  isFromScript?: boolean;
  /** Position, rotation, scale and opacity of every object */
  places: number[];
};

/** Without its comments */
export type MapScript = { code: string; type: 'client' | 'server' | 'shared' };

export type MapScene = {
  look: SceneLook;
  weather: number;
  /** For the browser, which runs them on its own. Without the ones that were compiled. */
  scripts: MapScript[];
  /** With the files of the map for this vehicle, if there are any */
  spawns: (MapSpawn & { dff?: SceneFile; txd?: SceneFile })[];
  models: SceneModel[];
  markers: MapMarker[];
  pickups: MapPickup[];
  /** Everything that has to be loaded, in bytes */
  size: number;
  /** Custom files that are used by a script, but it is not clear for which object */
  unknownFiles: number;
  /** Compiled, so nobody but the game can run them */
  hasProtectedScripts: boolean;
};

type ZipFileInfo = SceneFile & { size: number };

export async function readMapScene(zipPath: string): Promise<MapScene> {
  const { meta, scripts: sources, custom, readText } = await openMap(zipPath);
  const scripts = sources.map(({ code }) => code);
  const elements = readElements((meta.map ?? []).map(({ src }) => readText(src)).join('\n'));
  const settings = readSettings(meta);
  const weather = parseWeather(settings.get('weather'));
  const look = getLook(parseHour(settings.get('time')), weather, scripts);

  const vehicles = new Set(elements.spawns.map(({ vehicle }) => vehicle));
  const replacements = readReplacements(scripts, new Set(custom.keys()), (id) => id in gameObjects || vehicles.has(id));

  const getFile = (path?: string) => custom.get(path ?? '');
  const toModels = (objects: MapObject[]) =>
    createModels(
      objects,
      look.hour,
      (id) => getFile(replacements.dff.get(id)),
      (name) => getCustomTextures(replacements, name, getFile),
    );

  const visibleModels = toModels([...elements.objects, ...scripts.flatMap(readScriptObjects)]);
  // Some maps hide all of their objects and draw them with a shader instead
  const models = visibleModels.length ? visibleModels : toModels(elements.invisibleObjects);

  const spawns = elements.spawns.map((spawn) => ({
    ...spawn,
    dff: toFile(getFile(replacements.dff.get(spawn.vehicle))),
    txd: toFile(getFile(replacements.txd.get(spawn.vehicle))),
  }));

  return {
    look,
    weather,
    scripts: getReadableScripts(sources),
    spawns,
    models,
    markers: [...elements.markers, ...scripts.flatMap(readScriptCoronas)],
    pickups: elements.pickups,
    size: getSize(models, spawns, custom),
    unknownFiles: countUnknownFiles([...custom.keys()], replacements, scripts),
    hasProtectedScripts: scripts.some(isCompiled),
  };
}

/** For what only a script creates, which the browser finds out by running it */
export async function readSceneDetails(zipPath: string, { ids, looks }: DetailsRequest): Promise<SceneDetails> {
  const { scripts, custom } = await openMap(zipPath);
  const replacements = readReplacements(
    scripts.map(({ code }) => code),
    new Set(custom.keys()),
    (id) => id in gameObjects,
  );
  const getFile = (path?: string) => custom.get(path ?? '');
  const getModel = (id: number) => getFile(replacements.dff.get(id));
  const getTextures = (name: string) => getCustomTextures(replacements, name, getFile);
  const hour = looks[0]?.hour ?? 12;
  const usedIds = new Set(ids);

  return {
    models: ids.flatMap((id) => createModel(id, false, isHidden(id, hour, usedIds), getModel, getTextures) ?? []),
    looks: looks.map(({ weather, hour }) => getLook(hour, weather)),
  };
}

async function openMap(zipPath: string) {
  const files = await readZip(zipPath, (name) => /\.(?:map|luac?)$/.test(name));
  const meta = readMeta(files);
  const readText = (path = '') => files.get(normalizePath(path))?.toString('utf8') ?? '';

  const scripts = getScripts(meta).map(({ path, type }) => ({ type, code: blankComments(normalizeLines(readText(path))) }));

  return { meta, readText, scripts, custom: await listCustomFiles(zipPath) };
}

const isCompiled = (script: string) => COMPILED_BYTES.includes(script.charCodeAt(0));

function getReadableScripts(scripts: MapScript[]) {
  const readable = scripts.filter(({ code }) => code.trim() && !isCompiled(code));
  const size = readable.reduce((sum, { code }) => sum + code.length, 0);

  return size > MAX_SCRIPT_SIZE ? [] : readable;
}

/** Textures are shared, so all objects of the game with the same file change */
const getCustomTextures = ({ txd }: Replacements, name: string, getFile: (path?: string) => ZipFileInfo | undefined) =>
  [...txd].filter(([id]) => gameObjects[id]?.[1] === name).flatMap(([, path]) => getFile(path) ?? []);

/** Other scripts in the zip are never started. The ones of the map editor contain nothing about the map. */
const getScripts = ({ script = [] }: MetaXml) => script.flatMap(({ src: path, type }) => (path && !path.startsWith('mapEditorScriptingExtension') ? { path, type: toScriptType(type) } : []));

/** Like in the game, it is for the server if the meta.xml doesn't say anything else */
function toScriptType(type = ''): MapScript['type'] {
  const name = type.trim().toLowerCase();

  return name === 'client' || name === 'shared' ? name : 'server';
}

async function listCustomFiles(zipPath: string) {
  const zip = await openZip(zipPath);
  const files = new Map<string, ZipFileInfo>();

  try {
    for await (const { fileName, crc32, uncompressedSize } of zip.eachEntry()) {
      if (/\.(?:dff|txd)$/i.test(fileName)) files.set(normalizePath(fileName), { path: fileName, checksum: crc32, size: uncompressedSize });
    }
  } finally {
    zip.close();
  }

  return files;
}

/** Many maps still contain files that no script uses anymore */
function countUnknownFiles(paths: string[], { dff, txd }: Replacements, scripts: string[]) {
  const known = new Set([...dff.values(), ...txd.values()]);
  const hasCompiled = scripts.some(isCompiled);
  const code = scripts.join('\n').toLowerCase();

  return paths.filter((path) => !known.has(path) && (hasCompiled || code.includes(path.slice(path.lastIndexOf('/') + 1)))).length;
}

type GetFile = (id: number) => SceneFile | undefined;
type GetTextures = (name: string) => SceneFile[];

function createModels(objects: MapObject[], hour: number, getCustomModel: GetFile, getCustomTextures: GetTextures): SceneModel[] {
  const models = new Map<string, SceneModel>();
  const usedIds = new Set(objects.map(({ id }) => id));

  for (const { id, place, isDoubleSided, isFromScript } of objects) {
    const key = `${id}/${isDoubleSided}/${isFromScript}`;
    const model = models.get(key) ?? createModel(id, isDoubleSided, isHidden(id, hour, usedIds), getCustomModel, getCustomTextures);
    if (!model) continue;

    if (isFromScript) model.isFromScript = true;
    models.set(key, model);
    model.places.push(...place);
  }

  return [...models.values()];
}

function createModel(id: number, isDoubleSided: boolean, isHidden: boolean, getCustomModel: GetFile, getCustomTextures: GetTextures): SceneModel | undefined {
  const object = gameObjects[id];
  if (!object || isHidden) return;

  const [name, textures, , flags, hasParts] = object;

  const customModel = getCustomModel(id);

  return {
    id,
    name,
    dff: toFile(customModel) ?? { path: `${name}.dff` },
    txds: [...getGameTextures(textures), ...getCustomTextures(textures).map((file) => toFile(file)!)],
    isDoubleSided: isDoubleSided || (flags & Flag.DOUBLE_SIDED) > 0,
    isAdditive: (flags & Flag.ADDITIVE) > 0,
    hasNoDepth: (flags & Flag.NO_DEPTH) > 0,
    hasParts: hasParts === 1,
    places: [],
  };
}

const toFile = (file?: SceneFile): SceneFile | undefined => file && { path: file.path, checksum: file.checksum };

/** Windows with light only exist at night. Some buildings have one version for the day and one for the night, the game only hides them if the other one is there too. */
function isHidden(id: number, hour: number, usedIds: Set<number>) {
  const [name = '', , , , , start, end] = gameObjects[id] ?? [];
  if (start === undefined || end === undefined || isBetween(hour, start, end)) return false;

  const otherName = name.endsWith('_dy') ? name.replace(/_dy$/, '_nt') : name.replace(/_nt$/, '_dy');
  const otherId = otherName === name ? undefined : idsByName.get(otherName);

  return otherId === undefined || usedIds.has(otherId);
}

const isBetween = (hour: number, start: number, end: number) => (start < end ? hour >= start && hour < end : hour >= start || hour < end);

/** The file itself comes last */
function getGameTextures(name: string): SceneFile[] {
  const textures = gameTextures[name];
  if (!textures) return [];

  const [, parent] = textures;

  return [...(parent ? getGameTextures(parent) : []), { path: `${name}.txd` }];
}

function getSize(models: SceneModel[], spawns: MapScene['spawns'], custom: Map<string, ZipFileInfo>) {
  const sizes = new Map<string, number>();

  for (const { id, dff, txds } of models) {
    for (const { path, checksum } of [dff, ...txds]) {
      const isTextures = path.endsWith('.txd');
      const gameSize = (isTextures ? gameTextures[path.slice(0, -4)]?.[0] : gameObjects[id]?.[2]) ?? 0;
      sizes.set(`${path}/${checksum}`, checksum === undefined ? gameSize * KB : (custom.get(normalizePath(path))?.size ?? 0));
    }
  }

  // The vehicles of the game are small
  for (const file of spawns.flatMap(({ dff, txd }) => [dff, txd])) {
    if (file) sizes.set(`${file.path}/${file.checksum}`, custom.get(normalizePath(file.path))?.size ?? 0);
  }

  return [...sizes.values()].reduce((sum, size) => sum + size, 0);
}
