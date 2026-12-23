import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings } from '../src/lib/core';
import { EngineSession } from '../src/lib/engine-task';
import { calculationDelay, createRequest } from '../src/components/result-state';
import { completedResult, planPreview } from '../src/components/preview-task';
import { ExportHistory } from '../src/components/export-history';
import { formatInteger, formatShort, formatPrecise } from '../src/components/number-format';

test('preview planning preserves debounce, cancels changed generations and rejects stale previews', () => {
  const settings = { ...defaultSettings(), pointCount: 9999 };
  const binary = { format: 'binary', elementType: 'auto', numberBase: 'decimal' } as const;
  const request = createRequest(settings, binary);
  const history = new ExportHistory();
  const full = new EngineSession().run(settings, binary);
  const completed = completedResult(request, full);
  assert.equal(completedResult(request, full, true).requestKey, '');
  assert.deepEqual(planPreview(history, request, null, null, false), {
    kind: 'run',
    request,
    cancel: true,
    delay: 0,
  });
  assert.deepEqual(planPreview(history, request, request, null, true), {
    kind: 'run',
    request,
    cancel: false,
    delay: 120,
  });
  history.remember(request.fileKey, full);
  const hit = planPreview(history, request, request, completed, false);
  assert.equal(hit.kind, 'reuse');
  assert.equal(hit.cached.exported.bytes, full.exported.bytes);
  const edited = createRequest({ ...settings, pattern2: { ...settings.pattern2, phases: 5 } }, binary);
  assert.equal(edited.outputKey, request.outputKey);
  assert.deepEqual(planPreview(history, edited, request, completed, true), {
    kind: 'run',
    request: edited,
    cancel: true,
    delay: 120,
  });
  assert.equal(planPreview(history, null, edited, completed, true).kind, 'clear');
  assert.equal(planPreview(history, request, null, completed, false).kind, 'run');
});

test('only range edits scale with table size, including crossfade stops and pattern controls', () => {
  for (const [pointCount, delay] of [
    [1, 0],
    [8192, 0],
    [8193, 24],
    [65536, 24],
    [65537, 64],
    [262144, 64],
    [262145, 120],
    [999999, 120],
  ] as const) {
    const before = { ...defaultSettings(), mix: true, mixMode: 'crossfade' as const, pointCount };
    for (const change of [{ crossfade: 0 }, { crossfade: 100 }, { gainA: 85 }, { gainB: 71.1 }]) {
      assert.equal(calculationDelay(before, { ...before, ...change }, false), delay);
    }
    const after = { ...before, pattern2: { ...before.pattern2, phaseShift: 45 } };
    assert.equal(calculationDelay(before, after, false, true), delay);
    assert.equal(calculationDelay(before, after, false), 120);
    assert.equal(calculationDelay(before, before, true, true), 120);
    assert.equal(calculationDelay(before, { ...before, delta: true }, false), 0);
    assert.equal(calculationDelay(before, { ...before, maximum: 456 }, false), 120);
  }
});

test('labels keep grouping, single decimal places and precise validation ranges', () => {
  assert.equal(formatInteger(-1999998), '-1,999,998');
  assert.equal(formatShort(35.75), '35.8');
  assert.equal(formatShort(50), '50');
  assert.equal(formatPrecise(0.000000000001), '0.000000000001');
});
