import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const staticSite = 'BounceMe-Web-Static';

function matchingPush(run, sha, repository) {
  return (
    Number.isSafeInteger(run.id) &&
    run.id > 0 &&
    run.path === '.github/workflows/verify.yml' &&
    run.event === 'push' &&
    run.head_branch === 'main' &&
    run.head_sha === sha &&
    run.repository?.full_name === repository &&
    run.head_repository?.full_name === repository
  );
}

function matchingArchive(asset, run) {
  const source = asset.workflow_run;
  return (
    asset.name === staticSite &&
    asset.expired === false &&
    Number.isSafeInteger(asset.id) &&
    asset.id > 0 &&
    /^sha256:[0-9a-f]{64}$/.test(asset.digest) &&
    source?.id === run.id &&
    source.head_sha === run.head_sha &&
    source.head_branch === 'main' &&
    source.repository_id === run.repository.id &&
    source.head_repository_id === run.repository.id
  );
}

/** A missing or unsuitable build falls back to the full tag verification matrix. */
export async function verifiedBuild({ repository, sha, tag, version }, api, wait = ms => sleep(ms)) {
  const valid = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
  if (!valid.test(version) || tag.replace(/^v/, '') !== version) return;
  const root = 'repos/' + repository + '/actions/';
  const query = root + 'workflows/verify.yml/runs?event=push&branch=main&head_sha=' + sha;
  // A branch and its tag can arrive in either order. Give main a short window to appear.
  for (let attempt = 0; attempt <= 40; attempt++) {
    const { workflow_runs } = await api(query);
    const runs = workflow_runs.filter(run => matchingPush(run, sha, repository));
    const verified = runs.find(run => run.status === 'completed' && run.conclusion === 'success');
    if (verified) {
      const { artifacts } = await api(root + 'runs/' + verified.id + '/artifacts?name=' + staticSite);
      if (artifacts.length !== 1 || !matchingArchive(artifacts[0], verified)) return;
      return { run: verified.id, artifact: artifacts[0].id, digest: artifacts[0].digest };
    }
    if (runs.length && runs.every(run => run.status === 'completed')) return;
    if (!runs.length && attempt >= 2) return;
    if (attempt === 40) return;
    await wait(runs.length ? 15000 : 5000);
  }
}

function github(endpoint) {
  return JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8', timeout: 15000 }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY: repository, GITHUB_SHA: sha, GITHUB_REF_NAME: tag } = process.env;
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const verified = await verifiedBuild({ repository, sha, tag, version }, github).catch(() => undefined);
  if (verified) {
    const { GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
    if (!GITHUB_OUTPUT || !GITHUB_STEP_SUMMARY) throw new Error('Missing GitHub Actions output paths');
    appendFileSync(
      GITHUB_OUTPUT,
      Object.entries(verified)
        .map(([k, v]) => k + '=' + v + '\n')
        .join(''),
    );
    const url = process.env.GITHUB_SERVER_URL + '/' + repository + '/actions/runs/' + verified.run;
    appendFileSync(GITHUB_STEP_SUMMARY, 'Reusing [verified main build](' + url + ') for ' + sha + '.\n');
    console.log('Reusing the verified static archive from run ' + verified.run);
  } else console.log('No suitable verified main build. Running all tag checks.');
}
