import { parentPort, workerData } from 'node:worker_threads';
import { readMapScene, readSceneDetails } from './map-scene';
import { MapError } from './map-zip';
import type { SceneJob, SceneResult } from './run-scene';

const read = async ({ zipPath, details }: SceneJob): Promise<SceneResult> => {
  try {
    return { result: details ? await readSceneDetails(zipPath, details) : await readMapScene(zipPath) };
  } catch (err) {
    return { error: err instanceof MapError ? err.message : 'This map could not be read' };
  }
};

parentPort!.postMessage(await read(workerData as SceneJob));
