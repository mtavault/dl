import weathers from './game-weather.json';

type Color = [number, number, number];

/** Colors from 0 to 255 and distances in meters */
export type SceneLook = { hour: number; ambient: Color; skyTop: Color; skyBottom: Color; water: Color; farClip: number; fogStart: number };

/** The game stores a look for each of these hours and mixes the ones in between */
const HOURS = [0, 5, 6, 7, 12, 19, 20, 22];

const SKY_GRADIENT = /\bsetSkyGradient\s*\(\s*(\d+(?:\s*,\s*\d+){5})\s*\)/;
const FAR_CLIP = /\bsetFarClipDistance\s*\(\s*(\d+)/;
const FOG_START = /\bsetFogDistance\s*\(\s*(-?\d+)/;

export function getLook(time: number, weather: number, scripts: string[] = []): SceneLook {
  const hour = time % 24;
  // Higher numbers show random colors in the game
  const values = mixHours(weathers[weather] ?? weathers[0]!, hour);
  const pick = (start: number) => values.slice(start, start + 3).map(Math.round) as Color;
  const find = (pattern: RegExp) => scripts.map((script) => script.match(pattern)?.[1]).find((value) => value !== undefined);

  const gradient = find(SKY_GRADIENT)
    ?.split(',')
    .map((value) => Math.min(Number(value), 255));

  return {
    hour,
    ambient: pick(0),
    skyTop: (gradient?.slice(0, 3) as Color) ?? pick(3),
    skyBottom: (gradient?.slice(3) as Color) ?? pick(6),
    farClip: Number(find(FAR_CLIP) ?? values[9]),
    fogStart: Number(find(FOG_START) ?? values[10]),
    water: pick(11),
  };
}

function mixHours(looks: number[][], hour: number) {
  const index = HOURS.filter((start) => start <= hour).length - 1;
  const start = HOURS[index]!;
  const end = HOURS[index + 1] ?? 24;
  const progress = (hour - start) / (end - start);
  const next = looks[(index + 1) % HOURS.length]!;

  return looks[index]!.map((value, position) => value + (next[position]! - value) * progress);
}
