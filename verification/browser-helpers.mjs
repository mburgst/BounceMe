import assert from 'node:assert/strict';

export const ready = page => page.locator('.live-status', { hasText: 'Ready' }).waitFor();
export const requests = page => page.evaluate(() => window.workerRequests);

export async function resumePreview(page) {
  await page.evaluate(() => {
    if (!window.resumePreview) throw Error('Missing suspended worker reply');
    window.resumePreview();
  });
}

export async function edit(page, action) {
  await action;
  await ready(page);
}

/** Browser timing trials use odd-sized batches. Preserve the sample order. */
export function median(values) {
  assert.ok(values.length % 2 === 1, 'Expected an odd number of observations');
  return Math.round(values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] * 10) / 10;
}

export async function timedEdit(page, action, bytes = 999999 * Int32Array.BYTES_PER_ELEMENT) {
  const before = await requests(page);
  await edit(page, action());
  const sample = await page.evaluate(() => window.samples.at(-1));
  assert.equal(await requests(page), before + 1);
  assert.equal(sample.transferred, bytes, 'Expected just one changed waveform');
  assert.ok(sample.deferred && sample.fileBytes === 0);
  return sample.calculation;
}
