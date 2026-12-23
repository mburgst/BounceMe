import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { clientScript, effect_root, flush } from './svelte-harness';
import { summarize } from '../src/components/plot-data';

test('immutable charts share exact summaries by buffer and retain only three widths', () => {
  const samples = new Int32Array(999999);
  samples[1] = -999999;
  samples[samples.length - 2] = 999999;
  const initial = summarize(samples, 200);
  assert.equal(summarize(samples, 200), initial);
  assert.notEqual(summarize(samples.slice(), 200), initial);
  for (const width of [400, 600, 800]) {
    const data = summarize(samples, width);
    assert.equal(data.min, -999999);
    assert.equal(data.max, 999999);
    assert.equal(data.buckets.length, width);
    assert.equal(data.buckets[0]!.first, 0);
    assert.equal(data.buckets.at(-1)!.last, 0);
  }
  const resized = summarize(samples, 200);
  assert.notEqual(resized, initial);
  assert.deepEqual(resized, initial);
});

test('active resolutions survive cache churn and mounted plots can restore an evicted width', () => {
  const values = new Int32Array(16_384);
  const active = summarize(values, 40);
  const old = summarize(values, 50);
  summarize(values, 60);
  assert.equal(summarize(values, 40), active);
  summarize(values, 70);
  assert.equal(summarize(values, 40, active), active);
  assert.notEqual(summarize(values, 50), old);
  for (const width of [80, 90, 100]) summarize(values, width);
  assert.equal(summarize(values, 40, active), active);
  assert.equal(summarize(values, 40), active);
  assert.notEqual(summarize(values.slice(), 40, active), active);
});

interface PlotScript {
  testAttach(host: unknown, canvas: unknown): void;
  testPending(next: boolean): void;
  testValues(values: Int32Array | null): void;
  testCompact(compact: boolean): void;
  testColor(color: string): void;
  testCachedSource(): Int32Array | undefined;
}

const componentUrl = new URL('../src/components/WavePlot.svelte', import.meta.url);
const PlotLogic = await clientScript<PlotScript>(
  componentUrl,
  `
  export function testAttach(nextHost: HTMLDivElement, nextCanvas: HTMLCanvasElement) { host = nextHost; canvas = nextCanvas; }
  export function testPending(next:boolean){pending = next;}
  export function testValues(next: Int32Array | null) { values = next; }
  export function testCompact(next: boolean) { compact = next; }
  export function testColor(next: string) { color = next; }
  export function testCachedSource() { return cached?.source; }
`,
);

class Gradient {
  stops: Array<[number, string]> = [];
  constructor(readonly coordinates: number[]) {}
  addColorStop(offset: number, color: string) {
    this.stops.push([offset, color]);
  }
}

type PathCommand = Array<string | number>;
type DrawCommand = Record<string, unknown>;

/** Record effective drawing state, including the defaults restored by a resize. */
class RecordingContext {
  frames: DrawCommand[][] = [];
  private path: PathCommand[] = [];
  private transform = [1, 0, 0, 1, 0, 0];
  private dash: number[] = [];
  lineWidth = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  strokeStyle = '#000000';
  fillStyle: string | Gradient = '#000000';
  font = '10px sans-serif';
  textAlign = 'start';
  textBaseline = 'alphabetic';

  reset() {
    this.path = [];
    this.transform = [1, 0, 0, 1, 0, 0];
    this.dash = [];
    this.lineWidth = 1;
    this.lineCap = 'butt';
    this.lineJoin = 'miter';
    this.strokeStyle = '#000000';
    this.fillStyle = '#000000';
    this.font = '10px sans-serif';
    this.textAlign = 'start';
    this.textBaseline = 'alphabetic';
  }

  private record(command: DrawCommand) {
    this.frames.at(-1)!.push(structuredClone({ ...command, transform: this.transform }));
  }
  private fillColor() {
    return typeof this.fillStyle === 'string'
      ? this.fillStyle
      : { coordinates: this.fillStyle.coordinates, stops: this.fillStyle.stops };
  }
  setTransform(...values: number[]) {
    this.transform = values;
  }
  clearRect(...rectangle: number[]) {
    this.frames.push([]);
    this.record({ operation: 'clear', rectangle });
  }
  setLineDash(values: number[]) {
    this.dash = values.slice();
  }
  beginPath() {
    this.path = [];
  }
  moveTo(...values: number[]) {
    this.path.push(['move', ...values]);
  }
  lineTo(...values: number[]) {
    this.path.push(['line', ...values]);
  }
  closePath() {
    this.path.push(['close']);
  }
  arc(...values: number[]) {
    this.path.push(['arc', ...values]);
  }
  createLinearGradient(...coordinates: number[]) {
    return new Gradient(coordinates);
  }
  stroke() {
    this.record({
      operation: 'stroke',
      path: this.path,
      color: this.strokeStyle,
      width: this.lineWidth,
      cap: this.lineCap,
      join: this.lineJoin,
      dash: this.dash,
    });
  }
  fill() {
    this.record({ operation: 'fill', path: this.path, color: this.fillColor() });
  }
  fillText(text: string, ...position: number[]) {
    this.record({
      operation: 'text',
      text,
      position,
      color: this.fillColor(),
      font: this.font,
      align: this.textAlign,
      baseline: this.textBaseline,
    });
  }
}

class RecordingCanvas {
  readonly context = new RecordingContext();
  widthWrites = 0;
  heightWrites = 0;
  bitmapWidth = 300;
  bitmapHeight = 150;

  constructor(private readonly resetEveryDraw = false) {}
  // The reference forces both dimension assignments on every draw, reproducing
  // the previous unconditional-reset behavior without copying the drawing code.
  get width() {
    return this.resetEveryDraw ? -1 : this.bitmapWidth;
  }
  set width(value: number) {
    this.widthWrites++;
    this.bitmapWidth = value;
    this.context.reset();
  }
  get height() {
    return this.resetEveryDraw ? -1 : this.bitmapHeight;
  }
  set height(value: number) {
    this.heightWrites++;
    this.bitmapHeight = value;
    this.context.reset();
  }
  getContext() {
    return this.context;
  }
}

function harness(context: TestContext, width = 800, height = 223, ratio = 3) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  const listeners = new Set<() => void>();
  const observers: Observer[] = [];
  const frames = new Map<number, () => void>();
  let nextFrame = 0;
  function paint() {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(callback => callback());
    flush();
  }
  const browser = {
    devicePixelRatio: ratio,
    requestAnimationFrame(callback: () => void) {
      frames.set(nextFrame, callback);
      return nextFrame++;
    },
    cancelAnimationFrame(id: number) {
      frames.delete(id);
    },
    addEventListener(_type: string, callback: () => void) {
      listeners.add(callback);
    },
    removeEventListener(_type: string, callback: () => void) {
      listeners.delete(callback);
    },
  };
  class Observer {
    disconnected = false;
    constructor(private readonly callback: () => void) {
      observers.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
    deliver() {
      if (!this.disconnected) this.callback();
    }
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: Observer });
  const plots = [false, true].map(reference => {
    const host = { clientWidth: width, clientHeight: height };
    const canvas = new RecordingCanvas(reference);
    let script!: PlotScript;
    const stop = effect_root(() => {
      script = PlotLogic(undefined, { values: new Int32Array([0, -2, 4, 1]) });
      script.testAttach(host, canvas);
    });
    return { host, canvas, script, stop };
  });
  flush();
  let destroyed = false;
  function unmount() {
    if (destroyed) return;
    destroyed = true;
    plots.forEach(plot => plot.stop());
    flush();
  }
  context.after(() => {
    unmount();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousObserver) Object.defineProperty(globalThis, 'ResizeObserver', previousObserver);
    else Reflect.deleteProperty(globalThis, 'ResizeObserver');
  });
  return {
    actual: plots[0]!,
    reference: plots[1]!,
    listeners,
    observers,
    frames,
    paint,
    unmount,
    values(values: Int32Array | null) {
      plots.forEach(plot => plot.script.testValues(values));
      flush();
    },
    compact(compact: boolean) {
      plots.forEach(plot => plot.script.testCompact(compact));
      flush();
    },
    color(color: string) {
      plots.forEach(plot => plot.script.testColor(color));
      flush();
    },
    resize(nextWidth: number, nextHeight: number, nextRatio = browser.devicePixelRatio) {
      plots.forEach(plot => Object.assign(plot.host, { clientWidth: nextWidth, clientHeight: nextHeight }));
      browser.devicePixelRatio = nextRatio;
      observers.forEach(observer => observer.deliver());
      paint();
    },
    equivalent() {
      assert.deepEqual(
        plots[0]!.canvas.context.frames,
        plots[1]!.canvas.context.frames,
        'effective drawing commands and state match the previous reset-on-every-draw behavior',
      );
      for (const frame of plots[0]!.canvas.context.frames) {
        assert.equal(frame.filter(command => command.operation === 'clear').length, 1);
      }
    },
  };
}

test('pending plots preserve the last drawing through edits and resizing, and discard it after failure', context => {
  const view = harness(context, 480, 215, 1);
  const { script, canvas } = view.actual;
  const original = script.testCachedSource();
  assert.ok(original);
  const frames = canvas.context.frames.length;
  script.testPending(true);
  script.testValues(null);
  flush();
  assert.equal(script.testCachedSource(), original);
  assert.equal(canvas.context.frames.length, frames, 'no intermediate empty canvas');
  view.resize(600, 205);
  assert.equal(script.testCachedSource(), original);
  assert.equal(canvas.context.frames.length, frames + 1);
  const current = Int32Array.of(0, 4, -3, 1);
  script.testValues(current);
  script.testPending(false);
  flush();
  assert.equal(script.testCachedSource(), current);
  script.testPending(true);
  script.testValues(null);
  flush();
  assert.equal(script.testCachedSource(), current);
  script.testPending(false);
  flush();
  assert.equal(script.testCachedSource(), undefined, 'invalid input or a failed update clears the chart');
  script.testPending(true);
  flush();
  assert.equal(script.testCachedSource(), undefined, 'a fresh request must not revive obsolete data');
});

test('observer and window bursts use the final layout once and cancel outstanding frames on removal', context => {
  const view = harness(context, 400, 200, 1);
  const { host, canvas } = view.actual;
  for (let width = 410; width <= 600; width += 10) {
    host.clientWidth = width;
    view.listeners.forEach(callback => callback());
    view.observers.forEach(observer => observer.deliver());
  }
  assert.equal(view.frames.size, 2, 'one scheduled measurement per mounted plot');
  assert.equal(canvas.context.frames.length, 1);
  view.paint();
  assert.equal(canvas.bitmapWidth, 600);
  assert.equal(canvas.context.frames.length, 2);
  view.listeners.forEach(callback => callback());
  view.paint();
  assert.equal(canvas.context.frames.length, 2, 'unchanged layout retained');
  view.resize(0, 0);
  const next = new Int32Array([1, 2]);
  view.values(next);
  assert.equal(view.actual.script.testCachedSource(), undefined);
  view.resize(500, 200);
  assert.equal(view.actual.script.testCachedSource(), next);
  view.observers.forEach(observer => observer.deliver());
  assert.equal(view.frames.size, 2);
  view.unmount();
  assert.equal(view.frames.size, 0);
});

test('data-only plot redraws preserve drawing commands while avoiding redundant bitmap resets', context => {
  const view = harness(context);
  const actual = view.actual.canvas;
  const reference = view.reference.canvas;
  assert.deepEqual([actual.bitmapWidth, actual.bitmapHeight], [2400, 669]);
  assert.deepEqual([actual.widthWrites, actual.heightWrites], [1, 1]);
  for (const values of [[1, -2, 4, 0], [2, 2, 2], [0], [0, -1, 0, 1]]) {
    view.values(Int32Array.from(values));
  }
  view.equivalent();
  assert.deepEqual(
    [actual.widthWrites, actual.heightWrites],
    [1, 1],
    'no dimension writes on four data-only redraws',
  );
  assert.deepEqual([reference.widthWrites, reference.heightWrites], [5, 5], 'eight redundant writes are avoided');
  assert.equal(actual.context.frames.length, 5, 'initial draw plus one explicit clear per redraw');
});

test('normal, empty, compact and color transitions preserve grid and waveform state without resizing', context => {
  const view = harness(context);
  view.values(null);
  view.compact(true);
  view.values(new Int32Array([1, 9, -1]));
  view.color('#c7e885');
  view.compact(false);
  view.values(new Int32Array([0]));
  view.values(null);
  view.equivalent();
  assert.deepEqual([view.actual.canvas.widthWrites, view.actual.canvas.heightWrites], [1, 1]);
  assert.equal(view.actual.script.testCachedSource(), undefined);
  for (const frame of view.actual.canvas.context.frames) {
    const gridStroke = frame.find(command => command.operation === 'stroke')!;
    assert.equal(gridStroke.cap, 'butt');
    assert.equal(gridStroke.join, 'miter');
  }
});

test('real size and DPR changes resize only changed dimensions and hidden/removed plots stay safe', context => {
  const view = harness(context, 400, 223, 1);
  const canvas = view.actual.canvas;
  view.resize(500, 223);
  assert.deepEqual(
    [canvas.bitmapWidth, canvas.bitmapHeight, canvas.widthWrites, canvas.heightWrites],
    [500, 223, 2, 1],
  );
  view.resize(500, 245);
  assert.deepEqual(
    [canvas.bitmapWidth, canvas.bitmapHeight, canvas.widthWrites, canvas.heightWrites],
    [500, 245, 2, 2],
  );
  view.resize(500, 245, 2);
  assert.deepEqual(
    [canvas.bitmapWidth, canvas.bitmapHeight, canvas.widthWrites, canvas.heightWrites],
    [1000, 490, 3, 3],
  );
  view.resize(500, 245, 4);
  assert.deepEqual(
    [canvas.bitmapWidth, canvas.bitmapHeight, canvas.widthWrites, canvas.heightWrites],
    [1500, 735, 4, 4],
  );
  const visibleFrames = canvas.context.frames.length;
  view.resize(500, 245, 3.5);
  assert.equal(canvas.context.frames.length, visibleFrames, 'DPR remains capped at three');
  view.resize(0, 0);
  view.values(null);
  assert.equal(canvas.context.frames.length, visibleFrames);
  assert.equal(view.actual.script.testCachedSource(), undefined, 'hidden empty plots release their old source');
  view.resize(500, 245, 3);
  assert.deepEqual([canvas.widthWrites, canvas.heightWrites], [4, 4]);
  assert.equal(canvas.context.frames.length, visibleFrames + 1);
  view.equivalent();
  view.unmount();
  assert.equal(view.listeners.size, 0);
  assert.ok(view.observers.every(observer => observer.disconnected));
});
