import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { withTestDirectory } from '../scripts/test-temp.mjs';

const runner = fileURLToPath(new URL('../scripts/test-temp.mjs', import.meta.url));

test('a completed or failed run removes only its own files while another run is still active', async () => {
  const outer = await withTestDirectory(async active => {
    const marker = join(active, 'in-use');
    writeFileSync(marker, 'running');
    let failed = '';
    await assert.rejects(
      withTestDirectory(async directory => {
        failed = directory;
        assert.notEqual(directory, active);
        await Promise.resolve();
        writeFileSync(join(directory, 'release.zip'), 'partial download');
        throw new Error('test failed');
      }),
      /test failed/,
    );
    assert.ok(failed && !existsSync(failed));
    assert.equal(readFileSync(marker, 'utf8'), 'running');
    return active;
  });
  assert.ok(!existsSync(outer));
});

test('test commands clean nested output, preserve exit status and leave tools, coverage and siblings alone', async () => {
  await withTestDirectory(root => {
    const keep = ['bounceme-tools', 'coverage', 'bounceme-test-unrelated', 'BounceMe-series-64-68-b7225'];
    for (const name of keep) {
      mkdirSync(join(root, name));
      writeFileSync(join(root, name, 'keep'), name);
    }
    const options = { cwd: root, env: { ...process.env, TMP: root, TEMP: root, TMPDIR: root } };
    const command = `
      const fs = require('node:fs'), path = require('node:path');
      const dir = process.env.BOUNCEME_TEST_DIR;
      require('node:assert/strict').equal(require('node:os').tmpdir(), dir);
      fs.mkdirSync(path.join(dir, 'browsers', 'webkit'), {recursive: true});
      fs.writeFileSync(path.join(dir, 'browsers', 'webkit', 'data'), 'test');
      console.log(dir);
      process.exitCode = Number(process.argv[1]);
    `;
    for (const status of [0, 17]) {
      const result = spawnSync(process.execPath, [runner, 'node', '-e', command, String(status)], options);
      assert.equal(result.status, status, result.stderr.toString());
      const directory = result.stdout.toString().trim();
      assert.ok(directory.startsWith(join(root, 'bounceme-test-')));
      assert.ok(!existsSync(directory));
    }
    const missing = spawnSync(process.execPath, [runner, join(root, 'missing-tool')], options);
    assert.notEqual(missing.status, 0);
    assert.deepEqual(readdirSync(root).sort(), keep.sort());
    for (const name of keep) assert.equal(readFileSync(join(root, name, 'keep'), 'utf8'), name);
  });
});

test('cleanup does not follow directory links or remove a replacement at the same path', async () => {
  await withTestDirectory(async root => {
    const keep = join(root, 'coverage');
    mkdirSync(keep);
    writeFileSync(join(keep, 'report'), 'saved');
    await withTestDirectory(directory => {
      symlinkSync(keep, join(directory, 'output'), 'junction');
    });
    assert.equal(readFileSync(join(keep, 'report'), 'utf8'), 'saved');

    let link = '';
    try {
      await assert.rejects(
        withTestDirectory(directory => {
          renameSync(directory, join(root, 'moved'));
          symlinkSync(keep, directory, 'junction');
          link = directory;
        }),
        /was replaced/,
      );
      assert.deepEqual(readdirSync(link), ['report']);
    } finally {
      if (link) unlinkSync(link);
    }
    assert.equal(readFileSync(join(keep, 'report'), 'utf8'), 'saved');
  });
});
