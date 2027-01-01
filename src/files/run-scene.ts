import { Worker } from 'node:worker_threads';
import { HTTPException } from 'hono/http-exception';
import { WorkQueue } from '../work-queue';
import type { MapScene } from './map-scene';
import type { DetailsRequest, SceneDetails } from './scene-details';

const MAX_DURATION = 15_000;
const UNREADABLE = 'This map could not be read';

/** There already is a process for every core */
const queue = new WorkQueue(1, 10);

/** Without `details`, it's the whole scene */
export type SceneJob = { zipPath: string; details?: DetailsRequest };
export type SceneResult = { result: MapScene | SceneDetails } | { error: string };

/** The build puts the worker next to the server, see package.json */
const workerUrl = new URL(import.meta.url.endsWith('.ts') ? './scene-worker.ts' : './scene-worker.js', import.meta.url);

export async function runScene(job: SceneJob) {
  const answer = await queue.run(() => runWorker(job).catch((): SceneResult => ({ error: UNREADABLE })));
  if ('error' in answer) throw new HTTPException(400, { message: answer.error });

  return answer.result;
}

/** In its own thread, so a map that was made to be slow can't block the downloads and can be stopped */
async function runWorker(job: SceneJob) {
  const worker = new Worker(workerUrl, { workerData: job });
  let timer: NodeJS.Timeout | undefined;

  try {
    return await new Promise<SceneResult>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The map took too long')), MAX_DURATION);

      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('The worker stopped without a result')));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
