import assert from 'node:assert/strict';
import test from 'node:test';
import { verifiedBuild } from '../scripts/verified-build.mjs';

const request = { repository: 'owner/site', sha: 'a'.repeat(40), version: '2.0.93', tag: 'v2.0.93' };
const repo = { id: 8, full_name: request.repository };
const run = {
  id: 42,
  event: 'push',
  path: '.github/workflows/verify.yml',
  head_sha: request.sha,
  head_branch: 'main',
  repository: repo,
  head_repository: repo,
  status: 'completed',
  conclusion: 'success',
};
const source = { id: 42, head_sha: request.sha, head_branch: 'main', repository_id: 8, head_repository_id: 8 };
const archive = {
  id: 900,
  name: 'BounceMe-Web-Static',
  expired: false,
  digest: 'sha256:' + 'b'.repeat(64),
  workflow_run: source,
};
const result = { run: run.id, artifact: archive.id, digest: archive.digest };
const noWait = async () => {};
const api = (runs: unknown[], artifacts: unknown[]) => (path: string) => {
  if (path.endsWith('/runs/42/artifacts?name=BounceMe-Web-Static')) return { artifacts };
  assert.ok(path.endsWith('/workflows/verify.yml/runs?event=push&branch=main&head_sha=' + request.sha));
  return { workflow_runs: runs };
};

test('only an exact tag and a verified main archive allow reuse', async () => {
  for (const tag of [request.tag, request.version]) {
    assert.deepEqual(await verifiedBuild({ ...request, tag }, api([run], [archive]), noWait), result);
  }
  assert.equal(await verifiedBuild({ ...request, tag: 'v2.0.94' }, assert.fail, noWait), undefined);
  for (const change of [
    { event: 'pull_request' },
    { head_branch: 'feature' },
    { head_sha: 'other' },
    { head_repository: { full_name: 'fork/site' } },
    { path: '.github/workflows/other.yml' },
    { conclusion: 'failure' },
    { conclusion: 'cancelled' },
  ]) {
    assert.equal(await verifiedBuild(request, api([{ ...run, ...change }], [archive]), noWait), undefined);
  }
});

test('missing, ambiguous, expired or unbound archives fall back to normal verification', async () => {
  const invalid = [
    { expired: true },
    { digest: 'missing' },
    { name: 'other' },
    { id: 0 },
    { workflow_run: null },
    ...[{ id: 2 }, { head_repository_id: 5 }, { head_sha: 'other' }, { head_branch: 'other' }].map(change => ({
      workflow_run: { ...source, ...change },
    })),
  ];
  for (const files of [[], [archive, archive], ...invalid.map(change => [{ ...archive, ...change }])]) {
    assert.equal(await verifiedBuild(request, api([run], files), noWait), undefined);
  }
});

test('concurrent pushes wait for main and fall back when a run never completes', async () => {
  let polls = 0;
  const waits: number[] = [];
  const next = (path: string) => {
    const runs = polls === 0 ? [] : polls === 1 ? [{ ...run, status: 'in_progress', conclusion: null }] : [run];
    polls++;
    return api(runs, [archive])(path);
  };
  const pause = async (ms = 0) => {
    waits.push(ms);
  };
  assert.deepEqual(await verifiedBuild(request, next, pause), result);
  assert.deepEqual(waits, [5000, 15000]);
  const pending = { ...run, status: 'queued', conclusion: null };
  assert.equal(await verifiedBuild(request, api([pending], [archive]), noWait), undefined);
});
