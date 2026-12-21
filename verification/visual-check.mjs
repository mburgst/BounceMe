import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withSite } from './measure-browser.mjs';

// The last release before the component split. Render both builds with the same fonts and browser.
const baseline = 'https://github.com/mburgst/BounceMe/releases/download/v2.0.20/BounceMe-Web-2.0.20.zip';
const digest = '091f3e80f87d5feab1e1c049f5ea0d20f0b2f73359cae194ce31ca42179d1eab';

async function capture(browser, url, viewport, modified, path) {
  const page = await browser.newPage({ viewport, locale: 'en-US', reducedMotion: 'reduce' });
  try {
    await page.goto(url);
    const ready = page.locator('.live-status', { hasText: 'Ready' });
    await ready.waitFor();
    if (modified) {
      await page.locator('#pattern1-pattern').selectOption('Square');
      await page.locator('#export-format').selectOption('csv');
      await page.locator('#point-count').fill('512');
      await ready.waitFor();
    }
    await page.evaluate(async () => {
      document.activeElement.blur();
      window.scrollTo(0, 0);
      await document.fonts.ready;
      // Only the version and elapsed time vary between builds.
      document.querySelector('.version-label').textContent = 'WEB / 2.0.00';
      document.querySelector('.plot-caption span:last-child').textContent = '0.0 ms';
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    const options = { fullPage: true, animations: 'disabled', caret: 'hide' };
    const mixer = page.locator('#mixer-toggle');
    if (await mixer.count()) {
      // Keep the entire real layout for review. The previous release has no mixer row.
      await page.screenshot({ ...options, path: path.replace('-current.png', '-layout.png') });
    }
    const comparison = await page.screenshot({ ...options, path, style: '.mixer { display:none !important; }' });
    if ((await mixer.count()) && !modified) {
      await mixer.click();
      await page.locator('#mix-mode').selectOption('crossfade');
      await page.locator('#mix-crossfade').press('Home');
      await ready.waitFor();
      assert.ok(
        await page.locator('.mixer').evaluate(panel => {
          const chart = panel.querySelector('canvas');
          return (
            chart?.width > 0 &&
            chart.height > 0 &&
            panel.scrollWidth <= panel.clientWidth &&
            document.documentElement.scrollWidth <= window.innerWidth
          );
        }),
        'Mixer layout or preview invalid',
      );
      await page.screenshot({ ...options, path: path.replace('-current.png', '-mixer.png') });
    }
    return comparison;
  } finally {
    await page.close();
  }
}

export async function compareScreens(browser, current, archive) {
  const temp = await mkdtemp(join(tmpdir(), 'bounceme-reference-'));
  try {
    if (!archive) {
      archive = join(temp, 'reference.zip');
      execFileSync('curl', [
        '--fail',
        '--silent',
        '--show-error',
        '--location',
        '--retry',
        '3',
        '--max-time',
        '60',
        '--output',
        archive,
        baseline,
      ]);
    }
    assert.equal(
      createHash('sha256')
        .update(await readFile(archive))
        .digest('hex'),
      digest,
      'Unexpected v2.0.20 ZIP',
    );
    const site = join(temp, 'site');
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'zipfile', '-e', archive, site]);
    const compared = [];
    await withSite(site, async reference => {
      for (const viewport of [
        { width: 1440, height: 1000 },
        { width: 375, height: 812 },
      ]) {
        for (const modified of [false, true]) {
          const label = `${viewport.width}-${modified ? 'square-csv' : 'initial'}`;
          const path = `coverage/${label}`;
          const expected = await capture(browser, reference, viewport, modified, path + '-reference.png');
          const actual = await capture(browser, current, viewport, modified, path + '-current.png');
          assert.ok(actual.equals(expected), `Visual change at ${label}. Compare ${path}-*.png`);
          compared.push(label);
        }
      }
    });
    return compared;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
