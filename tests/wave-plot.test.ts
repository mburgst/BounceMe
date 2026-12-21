import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test, { type TestContext } from 'node:test';
import { compile } from 'svelte/compiler';

interface PlotScript {
  testAttach(host: unknown, canvas: unknown): void;
  testValues(values: Int32Array | null): void;
  testCompact(compact: boolean): void;
  testColor(color: string): void;
  testCachedSource(): Int32Array | undefined;
}

/** Compile the real drawing effect and resize lifecycle; only markup is omitted. */
async function compilePlotScript() {
  const componentUrl = new URL('../src/components/WavePlot.svelte', import.meta.url);
  const match = readFileSync(componentUrl, 'utf8').match(/<script lang="ts">([\s\S]*?)<\/script>/);
  assert.ok(match);
  const script = match[1]! + `
    export function testAttach(nextHost: HTMLDivElement, nextCanvas: HTMLCanvasElement) { host = nextHost; canvas = nextCanvas; }
    export function testValues(next: Int32Array | null) { values = next; }
    export function testCompact(next: boolean) { compact = next; }
    export function testColor(next: string) { color = next; }
    export function testCachedSource() { return cached?.source; }
  `;
  const compiled = compile(`<script lang="ts">${script}</script>`, {
    filename: fileURLToPath(componentUrl), generate: 'client', dev: false,
  }).js.code;
  const resolveImport = (specifier: string): string => specifier === 'svelte'
    ? new URL('./index-client.js', import.meta.resolve('svelte')).href : import.meta.resolve(specifier);
  const code = compiled
    .replace(/from (['"])([^'"]+)\1/g, (_match, _quote, specifier: string) =>
      `from ${JSON.stringify(resolveImport(specifier))}`)
    .replace(/import (['"])(svelte\/[^'"]+)\1/g, (_match, _quote, specifier: string) =>
      `import ${JSON.stringify(resolveImport(specifier))}`);
  const module = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  return module.default as (anchor: unknown, props: object) => PlotScript;
}

// Use the same client runtime emitted by the pinned Svelte compiler.
const { effect_root, flush } = await import(import.meta.resolve('svelte/internal/client')) as {
  effect_root(callback: () => void): () => void;
  flush(): void;
};
const PlotLogic = await compilePlotScript();

class Gradient {
  stops: Array<[number, string]> = [];
  constructor(readonly coordinates: number[]) {}
  addColorStop(offset: number, color: string) { this.stops.push([offset, color]); }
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
    return typeof this.fillStyle === 'string' ? this.fillStyle
      : { coordinates: this.fillStyle.coordinates, stops: this.fillStyle.stops };
  }
  setTransform(...values: number[]) { this.transform = values; }
  clearRect(...rectangle: number[]) {
    this.frames.push([]);
    this.record({ operation: 'clear', rectangle });
  }
  setLineDash(values: number[]) { this.dash = values.slice(); }
  beginPath() { this.path = []; }
  moveTo(...values: number[]) { this.path.push(['move', ...values]); }
  lineTo(...values: number[]) { this.path.push(['line', ...values]); }
  closePath() { this.path.push(['close']); }
  arc(...values: number[]) { this.path.push(['arc', ...values]); }
  createLinearGradient(...coordinates: number[]) { return new Gradient(coordinates); }
  stroke() {
    this.record({ operation: 'stroke', path: this.path, color: this.strokeStyle,
      width: this.lineWidth, cap: this.lineCap, join: this.lineJoin, dash: this.dash });
  }
  fill() { this.record({ operation: 'fill', path: this.path, color: this.fillColor() }); }
  fillText(text: string, ...position: number[]) {
    this.record({ operation: 'text', text, position, color: this.fillColor(),
      font: this.font, align: this.textAlign, baseline: this.textBaseline });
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
  get width() { return this.resetEveryDraw ? -1 : this.bitmapWidth; }
  set width(value: number) { this.widthWrites++; this.bitmapWidth = value; this.context.reset(); }
  get height() { return this.resetEveryDraw ? -1 : this.bitmapHeight; }
  set height(value: number) { this.heightWrites++; this.bitmapHeight = value; this.context.reset(); }
  getContext() { return this.context; }
}

function harness(context: TestContext, width = 800, height = 223, ratio = 3) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  const listeners = new Set<() => void>();
  const observers: Observer[] = [];
  const browser = {
    devicePixelRatio: ratio,
    addEventListener(_type: string, callback: () => void) { listeners.add(callback); },
    removeEventListener(_type: string, callback: () => void) { listeners.delete(callback); },
  };
  class Observer {
    disconnected = false;
    constructor(private readonly callback: () => void) { observers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
    deliver() { if (!this.disconnected) this.callback(); }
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
    actual: plots[0]!, reference: plots[1]!, listeners, observers, unmount,
    values(values: Int32Array | null) { plots.forEach(plot => plot.script.testValues(values)); flush(); },
    compact(compact: boolean) { plots.forEach(plot => plot.script.testCompact(compact)); flush(); },
    color(color: string) { plots.forEach(plot => plot.script.testColor(color)); flush(); },
    resize(nextWidth: number, nextHeight: number, nextRatio = browser.devicePixelRatio) {
      plots.forEach(plot => Object.assign(plot.host, { clientWidth: nextWidth, clientHeight: nextHeight }));
      browser.devicePixelRatio = nextRatio;
      observers.forEach(observer => observer.deliver());
      flush();
    },
    equivalent() {
      assert.deepEqual(plots[0]!.canvas.context.frames, plots[1]!.canvas.context.frames,
        'effective drawing commands and state match the previous reset-on-every-draw behavior');
      for (const frame of plots[0]!.canvas.context.frames) {
        assert.equal(frame.filter(command => command.operation === 'clear').length, 1);
      }
    },
  };
}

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
  assert.deepEqual([actual.widthWrites, actual.heightWrites], [1, 1], 'no dimension writes on four data-only redraws');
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
  assert.deepEqual([canvas.bitmapWidth, canvas.bitmapHeight, canvas.widthWrites, canvas.heightWrites], [500, 223, 2, 1]);
  view.resize(500, 245);
  assert.deepEqual([canvas.bitmapWidth, canvas.bitmapHeight, canvas.widthWrites, canvas.heightWrites], [500, 245, 2, 2]);
  view.resize(500, 245, 2);
  assert.deepEqual([canvas.bitmapWidth, canvas.bitmapHeight, canvas.widthWrites, canvas.heightWrites], [1000, 490, 3, 3]);
  view.resize(500, 245, 4);
  assert.deepEqual([canvas.bitmapWidth, canvas.bitmapHeight, canvas.widthWrites, canvas.heightWrites], [1500, 735, 4, 4]);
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
