import { HTTPException } from 'hono/http-exception';

/** Only does a few things at once, so many requests can't use up the whole server. Counted for each worker. */
export class WorkQueue {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly maxRunning: number,
    private readonly maxWaiting: number,
  ) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    await this.start();

    try {
      return await work();
    } finally {
      this.finish();
    }
  }

  private async start() {
    if (this.running < this.maxRunning) {
      this.running++;
      return;
    }

    if (this.waiting.length >= this.maxWaiting) throw new HTTPException(503, { message: 'The server is busy. Please try again.' });

    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  /** The next one takes over the place, so nobody else can get in between */
  private finish() {
    const next = this.waiting.shift();

    if (next) next();
    else this.running--;
  }
}
