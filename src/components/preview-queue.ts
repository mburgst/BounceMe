import type { Engine } from '../lib/engine';

type Preview = () => Promise<void>;

/** One active preview and one replaceable edit per mounted calculator. */
export class PreviewQueue {
  private running = 0;
  private nextId = 0;
  private waiting?: Preview;
  private timer?: ReturnType<typeof setTimeout>;

  schedule(
    engine: Pick<Engine, 'cancel' | 'supersedePreview'>,
    plan: { cancel: boolean; delay: number },
    rangeInput: boolean,
    run: Preview,
  ) {
    this.clear();
    const follow = plan.cancel && rangeInput && !!this.running;
    if (follow) engine.supersedePreview();
    else if (plan.cancel) engine.cancel();
    this.timer = setTimeout(() => {
      if (follow && this.running) this.waiting = run;
      else void this.start(run);
    }, plan.delay);
  }

  /** Discard unsent work. The caller decides whether the worker can finish. */
  clear() {
    clearTimeout(this.timer);
    this.waiting = undefined;
  }

  private async start(run: Preview) {
    const id = ++this.nextId;
    this.running = id;
    try {
      await run();
    } finally {
      // A hard cancellation can already have started a replacement.
      if (this.running === id) {
        this.running = 0;
        const next = this.waiting;
        this.waiting = undefined;
        if (next) void this.start(next);
      }
    }
  }
}
