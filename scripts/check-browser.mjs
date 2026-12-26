import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { preview } from 'vite';
import metadata from '../package.json' with { type: 'json' };
import { releaseProfile } from './release-profile.mjs';
import { checkClipboardDownload } from './check-clipboard.mjs';

// Serve the extracted ZIP in isolation, the local build, or check a deployed URL.
const args = process.argv.slice(2);
const all = args[0] === '--all';
if (all) args.shift();
const [target, directory, version] = args;
const engines = all ? [chromium, firefox, webkit] : [chromium];
const extracted = target === '--site';
if (extracted && (!directory || !version)) throw new Error('Expected --site <directory> <version>');
const remote = extracted ? undefined : target;
const expectedVersion = extracted ? version : metadata.version;
const profile = releaseProfile(expectedVersion);
const server = remote
  ? null
  : await preview({
      ...(extracted && {
        root: dirname(resolve(directory)),
        configFile: false,
        publicDir: false,
        build: { outDir: resolve(directory) },
      }),
      base: '/BounceMe/',
      preview: { host: '127.0.0.1', port: 0, open: false },
    });
const url = remote ?? server?.resolvedUrls?.local[0];
assert.ok(url, 'Missing preview URL');
const axePath = fileURLToPath(import.meta.resolve('axe-core/axe.min.js'));

async function checkAccessibility(page, state) {
  const { violations, count } = await page.evaluate(async () => {
    const results = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    });
    return {
      count: results.passes.length,
      violations: results.violations.map(rule => ({
        rule: rule.id,
        details: rule.nodes.map(node => ({ target: node.target, reason: node.failureSummary })),
      })),
    };
  });
  assert.ok(count > 0, 'No accessibility checks ran');
  assert.deepEqual(violations, [], 'Accessibility violations in ' + state);
  console.log('Accessibility ' + state + ' - ' + count + ' rules passed, zero violations');
}

async function testBrowser(engine) {
  const name = engine === chromium ? 'Chromium' : engine === firefox ? 'Firefox' : 'WebKit';
  const browser = await engine.launch(
    engine === chromium ? { channel: process.env.BOUNCEME_BROWSER_CHANNEL } : {},
  );
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {
      if (!response.ok() && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
    });
    const ready = () => page.locator('.live-status', { hasText: 'Ready' }).waitFor();
    const download = page.getByRole('button', { name: 'Download', exact: true });
    const copy = page.getByRole('button', { name: 'Copy', exact: true });
    const data = page.locator('.code-preview');
    const count = page.locator('#point-count');
    const format = page.locator('#export-format');

    async function save(extension) {
      const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
      assert.ok(file.suggestedFilename().endsWith(extension));
      return readFile(await file.path());
    }

    await page.goto(url);
    await ready();
    assert.equal(await page.locator('.version-label').innerText(), `WEB / ${expectedVersion}`);
    assert.equal(await page.locator('#pattern1-pattern option').count(), 45);
    assert.equal(await format.locator('option').count(), 10);
    assert.match(await data.inputValue(), /^\.var sineTable = List\(\)/);
    assert.ok(page.workers().some(worker => worker.url().startsWith(new URL('assets/engine.worker-', url).href)));
    assert.equal(await page.locator('canvas').count(), 3);

    // Inject the local test library only into this page. The production ZIP stays dependency-free.
    if (profile.accessibility && engine === chromium) {
      await page.addScriptTag({ path: axePath });
      await checkAccessibility(page, 'desktop');
    }

    const tabA = page.locator('#pattern-tab-0');
    const tabB = page.locator('#pattern-tab-1');
    if (profile.mixer) {
      const mixer = page.locator('#mixer-toggle');
      const mode = page.locator('#mix-mode');
      const mixSwitch = page.getByRole('checkbox', { name: /Mix A \+ B/ });
      if (profile.exportRecovery) {
        const type = page.locator('#element-type');
        const maximum = page.locator('#maximum');
        for (const typeFirst of [true, false]) {
          if (typeFirst) await type.selectOption('uint8');
          else await maximum.fill('1023');
          await ready();
          if (typeFirst) await maximum.fill('1023');
          else await type.selectOption('uint8');
          await page.getByText('Choose a compatible export', { exact: true }).waitFor();
          assert.equal((await page.locator('.signal-metrics strong').nth(2).innerText()).trim(), '1,023');
          assert.ok((await copy.isDisabled()) && (await download.isDisabled()));
          await type.selectOption('auto');
          await ready();
          assert.ok(await download.isEnabled());
          await maximum.fill('255');
          await ready();
        }
      }
      async function setLevel(name, value) {
        await page.locator('#mix-' + name).evaluate((slider, percent) => {
          slider.value = String(percent);
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        }, value);
        await ready();
      }

      // Independent four-sample reference. Both square waves are bipolar, B leads by one sample.
      await count.fill('4');
      await page.locator('#minimum').fill('-100');
      await page.locator('#maximum').fill('100');
      await page.locator('#pattern1-pattern').selectOption('Square');
      await tabB.click();
      await page.locator('#pattern2-pattern').selectOption('Square');
      await page.locator('#pattern2-phase-shift').fill('45');
      await format.selectOption('csv');
      await mixer.click();
      await ready();
      assert.ok(await mixSwitch.isChecked());
      assert.equal(await mode.inputValue(), 'average');
      assert.equal(await data.inputValue(), '100,0,-100,0\n');
      assert.equal(await mode.locator('option').count(), 7);
      await setLevel('gainA', 80);
      await setLevel('gainB', 40);
      for (const [id, csv] of Object.entries({
        average: '60,20,-60,-20',
        crossfade: '70,50,-70,-50',
        add: '100,40,-100,-40',
        subtract: '40,100,-40,-100',
        multiply: '32,-32,32,-32',
        minimum: '40,-40,-80,-80',
        maximum: '80,80,-40,40',
      })) {
        await mode.selectOption(id);
        await ready();
        if (id === 'crossfade') {
          await setLevel('crossfade', 25);
          await tabA.click();
          await ready();
          if (profile.accessibility && engine === chromium) await checkAccessibility(page, 'mixer');
        }
        assert.equal(await data.inputValue(), csv + '\n', id);
        assert.equal((await save('.csv')).toString(), csv + '\n', id);
      }
      await mixSwitch.uncheck();
      await ready();
      assert.equal(await data.inputValue(), '100,100,-100,-100\n');
      await mixSwitch.check();
      await ready();
      assert.equal(await data.inputValue(), '80,80,-40,40\n');
      await mode.selectOption('crossfade');
      await page.getByRole('button', { name: 'Reset levels' }).click();
      await ready();
      assert.equal(await data.inputValue(), '100,0,-100,0\n');
      await page.setViewportSize({ width: 375, height: 812 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await page.locator('#mix-crossfade').press('Home');
      await ready();
      assert.equal(await data.inputValue(), '100,100,-100,-100\n');
      await page.locator('#mix-crossfade').press('End');
      await ready();
      assert.equal(await data.inputValue(), '100,-100,-100,100\n');
      await page.setViewportSize({ width: 1440, height: 1000 });
      if (profile.decimalMixer) {
        // At opposite polarities the exact mean is +/-1.5. Both modes must round to even.
        await tabB.click();
        await page.locator('#pattern2-phase-shift').fill('90');
        await setLevel('gainA', 2.2);
        await setLevel('gainB', 5.2);
        await setLevel('crossfade', 50);
        for (const id of ['average', 'crossfade']) {
          await mode.selectOption(id);
          await ready();
          assert.equal(await data.inputValue(), '-2,-2,2,2\n');
          assert.equal((await save('.csv')).toString(), '-2,-2,2,2\n');
        }
      }
      if (profile.independentLevels) {
        // The losing sine moves away from an axis while the winning input stays at +/-4.5.
        await page.locator('#pattern2-pattern').selectOption('SinusComplete');
        await tabA.click();
        await page.locator('#pattern1-pattern').selectOption('SinusComplete');
        await page.locator('#pattern1-phase-shift').fill('45');
        await page.locator('#pattern1-start').fill('9');
        await page.locator('#pattern1-end').fill('9');
        await setLevel('gainA', 50);
        await setLevel('gainB', 100);
        for (const [id, shift, expected] of [
          ['maximum', '125', '4,0,94,34\n'],
          ['minimum', '35', '-4,0,-94,-34\n'],
        ]) {
          if (id === 'minimum') {
            await tabA.click();
            await page.getByRole('checkbox', { name: 'Invert', exact: true }).check();
          }
          await mode.selectOption(id);
          await tabB.click();
          await page.locator('#pattern2-phase-shift').fill(shift);
          await ready();
          assert.equal(await data.inputValue(), expected);
          assert.equal((await save('.csv')).toString(), expected);
        }
      }
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      await ready();
      assert.ok(!(await mixSwitch.isChecked()));
      assert.equal(await mode.count(), 0);
      console.log(
        'Mixer passed on ' + name + ' for all seven modes, CSV downloads, both switches and keyboard controls',
      );
    }
    await tabA.press('ArrowRight');
    await ready();
    assert.equal(await tabB.getAttribute('aria-selected'), 'true');
    await page.locator('#pattern2-phases').fill('-1');
    await page.getByRole('alert').waitFor();
    assert.ok(await tabB.evaluate(tab => tab.classList.contains('tab-error')));
    await page.locator('#pattern2-phases').fill('1');
    await tabB.press('Home');
    await ready();
    assert.equal(await tabA.getAttribute('aria-selected'), 'true');

    await count.fill('0');
    await page.getByRole('alert').waitFor();
    assert.ok((await download.isDisabled()) && (await copy.isDisabled()));
    if (profile.accessibility && engine === chromium) await checkAccessibility(page, 'invalid input');
    await count.fill('8193');
    await page.locator('#pattern1-pattern').selectOption('Square');
    await format.selectOption('csv');
    await ready();
    const expected = Array.from({ length: 8193 }, (_, i) => (i < 4097 ? 255 : 0));
    assert.equal(await data.inputValue(), expected.slice(0, 8192).join(',') + '\n');
    assert.equal((await save('.csv')).toString(), expected.join(',') + '\n');

    await page.getByRole('checkbox', { name: /Delta values/ }).check();
    await format.selectOption('binary');
    await ready();
    assert.ok(await copy.isDisabled());
    const bytes = await save('.bin');
    assert.equal(bytes.length, expected.length * 2);
    for (let i = 0; i < expected.length; i++) {
      assert.equal(bytes.readInt16LE(2 * i), expected[i] - (expected[i - 1] ?? 0));
    }

    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await ready();
    assert.equal(await count.inputValue(), '256');
    assert.equal(await format.inputValue(), 'kick');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (profile.accessibility && engine === chromium) await checkAccessibility(page, '375px');
    assert.deepEqual(errors, []);
    if (profile.downloadDuringCopy) {
      await checkClipboardDownload(browser, url);
      console.log('Prepared download during pending clipboard write passed on ' + name);
    }
    console.log(`Passed BounceMe ${expectedVersion} on ${name} ${browser.version()} at ${url}`);
  } finally {
    await browser.close();
  }
}
try {
  for (const engine of engines) await testBrowser(engine);
} finally {
  await server?.close();
}
