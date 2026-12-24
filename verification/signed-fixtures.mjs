import { defaultSettings } from '../src/lib/core/types.ts';
import { EngineSession } from '../src/lib/engine-task.ts';

/** Use the same signed waves, widths and worker sessions for timing and profiling. */
export function* signedFixtures() {
  const input = { ...defaultSettings(), pointCount: 999999, mix: true, gainA: 72, gainB: 31 };
  input.pattern2.phases = 5;
  for (const [elementType, limit] of [
    ['int8', 125],
    ['int16', 30000],
    ['int32', 999999],
  ]) {
    const session = new EngineSession();
    const settings = { ...input, minimum: -limit, maximum: limit };
    for (const numberBase of ['decimal', 'hex']) {
      for (const format of ['csv', 'kick', 'turbo', 'acme', 'dasm', 'masm', 'c', 'java', 'javascript']) {
        if (format === 'turbo' && elementType !== 'int8') continue;
        const key = [elementType, format, numberBase].join('/');
        yield { session, settings, key, options: { format, elementType, numberBase } };
      }
    }
  }
}
