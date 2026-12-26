// Local comparison only. Wall time is too machine-dependent for a CI threshold.
import { createHash } from 'node:crypto';
import { defaultSettings } from '../src/lib/core/index.ts';
import { EngineSession } from '../src/lib/engine-task.ts';
import { exportData, exportText } from '../src/lib/export/index.ts';

const settings = {
  ...defaultSettings(),
  pointCount: 999999,
  minimum: -30000,
  maximum: 30000,
  mix: true,
};
Object.assign(settings.pattern1, { phases: 17, randomize: true, randomPercent: 13, seed: -42 });
Object.assign(settings.pattern2, { patternId: 'Oscilloscope', phases: 11 });
/** @satisfies {import('../src/lib/export').ExportSettings} */
const binary = { format: 'binary', elementType: 'int32', numberBase: 'decimal' };
const session = new EngineSession();
const samples = session.run(settings, binary).generation.values;
const cases = {
  toggleDelta() {
    settings.delta = !settings.delta;
    return session.run(settings, binary).exported.bytes;
  },
  binary32: () => exportData(samples, binary).bytes,
  binary16: () => exportData(samples, { ...binary, elementType: 'int16' }).bytes,
  binaryPreview: () => exportText(samples, binary),
};

for (const [name, run] of Object.entries(cases)) {
  const times = [];
  const digest = createHash('sha256');
  for (let i = 0; i < 9; i++) {
    const start = performance.now();
    const result = run();
    if (i >= 2) times.push(performance.now() - start);
    digest.update(result);
  }
  const medianMs = times.sort((a, b) => a - b)[3];
  console.log(JSON.stringify({ name, medianMs, sha256: digest.digest('hex') }));
}
