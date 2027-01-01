import { HTTPException } from 'hono/http-exception';
import type { SceneLook } from './scene-look';
import type { SceneModel } from './map-scene';

/** Far more than any real map has */
const MAX_MODELS = 800;
const MAX_LOOKS = 50;

/** What the scripts of a map use, which only the browser knows after running them */
export type DetailsRequest = { ids: number[]; looks: { weather: number; hour: number }[] };

/** In the order of the request. Models that don't exist are left out. */
export type SceneDetails = { models: SceneModel[]; looks: SceneLook[] };

/** `ids` are the ones of objects, like "3458,1337". `looks` are weathers with the hour, like "76_0,3_12.5", and the first one is how the map starts. */
export function parseDetails(ids: unknown, looks: unknown): DetailsRequest {
  const request = {
    ids: splitList(ids).map(Number),
    looks: splitList(looks).map((look) => {
      const [weather, hour] = look.split('_').map(Number);

      return { weather: weather!, hour: hour! };
    }),
  };

  const areNumbers = [...request.ids, ...request.looks.flatMap(({ weather, hour }) => [weather, hour])].every((value) => Number.isFinite(value) && value >= 0);
  if (!areNumbers || request.ids.length > MAX_MODELS || request.looks.length > MAX_LOOKS) throw new HTTPException(400, { message: 'Invalid details' });

  return request;
}

const splitList = (value: unknown) => (typeof value === 'string' && value ? value.split(',') : []);
