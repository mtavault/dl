/** Far more than any real map has */
const MAX_OBJECTS = 40_000;
const MAX_MARKERS = 2000;

const MAX_PICKUPS = 1000;
const MAX_SPAWNPOINTS = 200;

/** Meters. Many maps have one spawnpoint for every player, all at the same place. */
const SPAWN_SPACING = 1;
const DEFAULT_VEHICLE = 411;

const PICKUPS = ['nitro', 'repair', 'vehiclechange'];

const ELEMENT = /<(object|spawnpoint|racepickup|marker|checkpoint)\s([^<>]*)>/g;
/** Only from the start of a name, very long ones would take forever otherwise */
const ATTRIBUTE = /(?<![\w:])([\w:]+)="([^"]*)"/g;
/** Only calls where all values are written out, like maps that were converted to a script */
const CREATE_OBJECT = /\bcreateObject\s*\(\s*(\d{3,5})((?:\s*,\s*-?\d+(?:\.\d+)?){3,6})\s*[,)]/g;

/** Only coronas, which are used as lights. All others are mostly invisible and wait for a player. */
const CREATE_CORONA = /\bcreateMarker\s*\(((?:\s*-?\d+(?:\.\d+)?\s*,){3})\s*["']corona["']((?:\s*,\s*\d+(?:\.\d+)?){1,5})\s*[,)]/g;

type Position = [number, number, number];

/** `isFromScript` is for what was found in the text of a script, running it can find out more */
export type MapObject = { id: number; /** Position, rotation, scale and opacity */ place: number[]; isDoubleSided: boolean; isFromScript?: boolean };
/** Scripts find the markers of the map by their name */
export type MapMarker = { type: string; position: Position; color: string; size: number; name?: string; isFromScript?: boolean };
/** `count` is how many spawnpoints are at this place */
export type MapSpawn = { position: Position; rotation: Position; vehicle: number; count: number };
/** Only a vehicle change has a vehicle */
export type MapPickup = { type: string; position: Position; vehicle?: number };
/** Invisible objects are often parts that can be touched but not seen */
export type MapElements = { objects: MapObject[]; invisibleObjects: MapObject[]; markers: MapMarker[]; pickups: MapPickup[]; spawns: MapSpawn[] };

/** Maps can have thousands of objects, a full XML parser would take too long */
export function readElements(map: string): MapElements {
  const elements: MapElements = { objects: [], invisibleObjects: [], markers: [], pickups: [], spawns: [] };

  for (const [, tag, text] of map.matchAll(ELEMENT)) {
    const attributes = new Map([...text!.matchAll(ATTRIBUTE)].map(([, name, value]) => [name!, value!]));
    const position = ['posX', 'posY', 'posZ'].map((name) => readNumber(attributes.get(name))) as Position;

    if (tag === 'object') addObject(elements, attributes, position);
    else if (tag === 'spawnpoint') addSpawn(elements, attributes, position);
    else if (tag === 'racepickup') addPickup(elements, attributes, position);
    else addMarker(elements, tag!, attributes, position);
  }

  return elements;
}

export function readScriptObjects(code: string): MapObject[] {
  const objects: MapObject[] = [];

  for (const [, id, values] of code.matchAll(CREATE_OBJECT)) {
    if (objects.length >= MAX_OBJECTS) break;

    const [x, y, z, rx = 0, ry = 0, rz = 0] = values!.split(',').slice(1).map(readNumber);
    objects.push({ id: Number(id), place: [x!, y!, z!, rx, ry, rz, 1, 1], isDoubleSided: false, isFromScript: true });
  }

  return objects;
}

export function readScriptCoronas(code: string): MapMarker[] {
  const markers: MapMarker[] = [];

  for (const [, place, values] of code.matchAll(CREATE_CORONA)) {
    if (markers.length >= MAX_MARKERS) break;

    const position = place!
      .split(',')
      .slice(0, 3)
      .map((value) => readNumber(value)) as Position;
    // The defaults of the game
    const [size = 4, red = 0, green = 0, blue = 255, alpha = 255] = values!
      .split(',')
      .slice(1)
      .map((value) => readNumber(value));
    if (alpha > 0) markers.push({ type: 'corona', position, color: toHex([red, green, blue, alpha]), size, isFromScript: true });
  }

  return markers;
}

function addObject({ objects, invisibleObjects }: MapElements, attributes: Map<string, string>, position: Position) {
  const id = readNumber(attributes.get('model'));
  const scale = readNumber(attributes.get('scale'), 1);
  const opacity = readNumber(attributes.get('alpha'), 255) / 255;
  const list = opacity > 0 ? objects : invisibleObjects;
  if (!id || scale <= 0 || list.length >= MAX_OBJECTS) return;

  const rotation = ['rotX', 'rotY', 'rotZ'].map((name) => readNumber(attributes.get(name)));

  // Invisible ones are only shown if there is nothing else, and then they have to be seen
  const shownOpacity = opacity > 0 ? Math.min(opacity, 1) : 1;
  list.push({ id, place: [...position, ...rotation, scale, shownOpacity].map(round), isDoubleSided: attributes.get('doublesided') === 'true' });
}

function addSpawn({ spawns }: MapElements, attributes: Map<string, string>, position: Position) {
  const existing = spawns.find((spawn) => Math.hypot(...spawn.position.map((value, axis) => value - position[axis]!)) < SPAWN_SPACING);

  if (existing) existing.count++;
  else if (spawns.length < MAX_SPAWNPOINTS) {
    const rotation = [attributes.get('rotX'), attributes.get('rotY'), attributes.get('rotZ') ?? attributes.get('rotation')].map((value) => readNumber(value)) as Position;
    spawns.push({ position, rotation, vehicle: readNumber(attributes.get('vehicle')) || DEFAULT_VEHICLE, count: 1 });
  }
}

function addPickup({ pickups }: MapElements, attributes: Map<string, string>, position: Position) {
  const type = attributes.get('type') ?? '';
  if (!PICKUPS.includes(type) || pickups.length >= MAX_PICKUPS) return;

  // The other ones have a vehicle too, but don't use it
  pickups.push({ type, position, vehicle: type === 'vehiclechange' ? readNumber(attributes.get('vehicle')) : undefined });
}

function addMarker({ markers }: MapElements, tag: string, attributes: Map<string, string>, position: Position) {
  if (markers.length >= MAX_MARKERS) return;

  const color = attributes.get('color') ?? '';
  markers.push({
    name: attributes.get('id'),
    type: attributes.get('type') ?? tag,
    position,
    color: /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(color) ? color : '#0000ff',
    size: Math.max(readNumber(attributes.get('size'), 4), 0),
  });
}

const toHex = (channels: number[]) => `#${channels.map((value) => Math.min(Math.round(value), 255).toString(16).padStart(2, '0')).join('')}`;

/** Everything else would be sent as null */
function readNumber(value: string | undefined, fallback = 0) {
  const number = Number.parseFloat(value ?? '');

  return Number.isFinite(number) ? number : fallback;
}

const round = (value: number) => Math.round(value * 1000) / 1000;
