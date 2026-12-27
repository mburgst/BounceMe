import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmExports } from '../verification/browser-exports.mjs';
import { exportTrends, screenExports } from '../verification/export-trends.mjs';

const names = ['csv-hex', 'int16-kick-hex', 'int32-java-hex'];
const versions = [{ version: 'old' }, { version: 'new' }];

// Each worker increase is below 8 ms. Only the sum can trigger that signal.
function build(worker: number[], single = false, validation = worker.map(() => 20)) {
  const exports = Object.fromEntries(
    names.map(name => {
      const elapsed = worker.map(() => (single && name === names[1] ? 115 : 100));
      return [name, { bytes: 42, sha256: name, samples: { worker, elapsed, validation } }];
    }),
  );
  return { exports };
}

type Build = { version: string; rows: Record<string, unknown> };

// Exercise the real scheduler with deterministic measurements in both orders.
async function replay(worker: number[], single = false, validation?: number[]) {
  const input = {
    version: 'new',
    reference: { version: 'old' },
    previous: build([20, 20, 20]),
    ...build([23, 23, 23], single, validation && [23, 23, 23]),
  };
  const screen = screenExports(input);
  const visits: string[][] = Array.from({ length: 8 }, () => []);
  let lastType: string | undefined;
  const confirmation = await confirmExports(
    versions,
    screen.files,
    screen,
    async (sequence: Build[], active: string[], type: string, round: number, changed: boolean) => {
      assert.equal(changed, type !== lastType);
      lastType = type;
      assert.deepEqual(
        sequence.map(b => b.version),
        round % 2 ? ['new', 'old'] : ['old', 'new'],
      );
      visits[round]!.push(...active);
      for (const b of sequence) {
        const values = worker.slice(0, round + 1);
        const source =
          b.version === 'old' ? build(values.fill(20)) : build(values, single, validation?.slice(0, round + 1));
        for (const name of active) {
          assert.equal(name.startsWith('int') ? name.split('-')[0] : '', type);
          const { bytes, sha256, samples } = source.exports[name]!;
          b.rows[name] = { bytes, sha256, ...samples };
        }
      }
      return 0;
    },
  );
  const report = JSON.parse(JSON.stringify({ ...input, confirmation }));
  return { report, visits, trends: exportTrends(report) };
}

test('a group stops only after complete alternating cycles across all three element types', async () => {
  for (const [rounds, prefix] of [
    [2, [20, 19]],
    [4, [21, 19, 18, 19]],
    [6, [21, 23, 21, 23, 21, 23]],
  ] as const) {
    const { trends, visits } = await replay([...prefix, ...Array(8 - rounds).fill(23)]);
    assert.deepEqual(trends.groupCandidates, ['hex worker']);
    assert.deepEqual(trends.groupWarnings, []);
    assert.equal(trends.confirmationPairs, rounds * names.length);
    assert.partialDeepStrictEqual(trends, { skippedPairs: (8 - rounds) * names.length });
    visits.forEach((batch, i) => assert.deepEqual(batch, i < rounds ? names : []));
  }
});

test('an individual regression survives a group stop and never changes the shared group totals', async () => {
  const { trends, visits, report } = await replay([21, 19, 18, 19, 40, 40, 40, 40], true);
  assert.deepEqual(trends.warnings, ['int16-kick-hex elapsed']);
  assert.deepEqual(trends.groupWarnings, []);
  assert.equal(trends.confirmationPairs, 16);
  assert.partialDeepStrictEqual(trends.groups['hex worker'], { confirmation: { rounds: 4, after: 57 } });
  assert.deepEqual(report.confirmation.stopped, { 'csv-hex': 4, 'int32-java-hex': 4 });
  visits.forEach((batch, i) => assert.deepEqual(batch, i < 4 ? names : [names[1]]));
  // Neither a shortened individual confirmation nor a missing member is admissible.
  const file = 'int16-kick-hex';
  const batch = report.confirmation;
  batch.stopped[file] = 4;
  batch.order.length = 4;
  for (const side of [batch, batch.previous]) {
    const samples = side.exports[file].samples;
    for (const key of Object.keys(samples)) samples[key].length = 4;
  }
  assert.throws(() => exportTrends(report), /Premature/);
  delete batch.exports[file];
  assert.throws(() => exportTrends(report), /files/);
});

test('a second group metric that can still qualify at the last pair keeps every member active', async () => {
  const { report, trends } = await replay(Array(8).fill(20), false, [20, 21, 21, 23, 23, 23, 23, 23]);
  assert.deepEqual(trends.groupCandidates, ['hex worker', 'hex validation']);
  assert.deepEqual(trends.groupWarnings, ['hex validation']);
  assert.equal(trends.confirmationPairs, 24);
  assert.equal(report.confirmation.stopped, undefined);
  // A truncated member cannot turn a still-possible group warning into a pass.
  const file = 'csv-hex';
  const batch = report.confirmation;
  batch.stopped = { [file]: 6 };
  for (const side of [batch, batch.previous]) {
    const samples = side.exports[file].samples;
    for (const key of Object.keys(samples)) samples[key].length = 6;
  }
  assert.throws(() => exportTrends(report), /Premature/);
});
