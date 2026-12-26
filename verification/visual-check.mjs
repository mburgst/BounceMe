import assert from 'node:assert/strict';

const states = {
  initial: async () => {},
  'single-point': async page => {
    await page.locator('#point-count').fill('1');
  },
  'flat-negative': async page => {
    await page.locator('#element-type').selectOption('int32');
    await page.locator('#minimum').fill('-100');
    await page.locator('#maximum').fill('-100');
    await page.locator('#point-count').fill('16385');
  },
  'large-delta': async page => {
    await page.locator('#export-format').selectOption('binary');
    await page.locator('#element-type').selectOption('int32');
    await page.locator('#minimum').fill('-999999');
    await page.locator('#maximum').fill('999999');
    await page.locator('#mixer-toggle').click();
    await page.locator('#mix-mode').selectOption('add');
    await page.getByRole('checkbox', { name: /Delta values/ }).check();
    await page.locator('#point-count').fill('999999');
  },
  'resized-spikes': async page => {
    await page.locator('#pattern1-pattern').selectOption('Square');
    await page.getByRole('checkbox', { name: /Delta values/ }).check();
    await page.locator('#point-count').fill('65537');
    await page.locator('.live-status', { hasText: 'Ready' }).waitFor();
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: viewport.width === 375 ? 1440 : 375, height: viewport.height });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.setViewportSize(viewport);
  },
  'square-csv': async page => {
    await page.locator('#pattern1-pattern').selectOption('Square');
    await page.locator('#export-format').selectOption('csv');
    await page.locator('#point-count').fill('512');
  },
  crossfade: async page => {
    await page.locator('#mixer-toggle').click();
    await page.locator('#mix-mode').selectOption('crossfade');
    await page.locator('#mix-crossfade').evaluate(slider => {
      slider.value = '35';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
  },
  'binary-delta': async page => {
    await page.getByRole('checkbox', { name: /Delta values/ }).check();
    await page.locator('#export-format').selectOption('binary');
  },
  'invalid-input': async page => page.locator('#point-count').fill('0'),
  'invalid-export': async page => {
    await page.locator('#element-type').selectOption('uint8');
    await page.locator('#maximum').fill('1023');
  },
};

async function capture(browser, url, viewport, state, path) {
  const page = await browser.newPage({
    viewport,
    locale: 'en-US',
    reducedMotion: 'reduce',
    deviceScaleFactor: state === 'resized-spikes' ? 2 : 1,
  });
  try {
    await page.goto(url);
    const ready = page.locator('.live-status', { hasText: 'Ready' });
    await ready.waitFor();
    await states[state](page);
    if (state.startsWith('invalid')) await page.getByRole('alert').waitFor();
    else await ready.waitFor();
    await page.mouse.move(0, 0);
    await page.evaluate(async () => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      window.scrollTo(0, 0);
      await document.fonts.ready;
      const version = document.querySelector('.version-label');
      const time = document.querySelector('.plot-caption span:last-child');
      if (!version || !time) throw Error('Missing version or calculation time in screenshot');
      version.textContent = 'WEB / 2.0.00';
      if (time.textContent.includes('ms')) time.textContent = '0.0 ms';
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      state + ' overflow',
    );
    const counts = {
      'single-point': '1',
      'flat-negative': '16,385',
      'large-delta': '999,999',
      'resized-spikes': '65,537',
    };
    if (counts[state]) {
      const count = await page.locator('.signal-metrics strong').first().innerText();
      assert.equal(count.trim(), counts[state], state);
      const charts = await page
        .locator('.wave-plot canvas')
        .evaluateAll(nodes =>
          nodes.map(
            canvas =>
              canvas.width === canvas.parentElement.clientWidth * devicePixelRatio &&
              canvas.height === canvas.parentElement.clientHeight * devicePixelRatio &&
              canvas.width > 0,
          ),
        );
      assert.equal(charts.length, state === 'large-delta' ? 4 : 3);
      assert.ok(charts.every(Boolean), state + ' chart dimensions');
    }
    if (state === 'crossfade' || state === 'large-delta') {
      assert.ok(
        await page.locator('.mixer').evaluate(panel => {
          const chart = panel.querySelector('canvas');
          return chart?.width > 0 && chart.height > 0 && panel.scrollWidth <= panel.clientWidth;
        }),
        'Mixer layout or preview invalid',
      );
    }
    return await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide', path });
  } finally {
    await page.close();
  }
}

export async function compareScreens(browser, current, reference) {
  const compared = [];
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 375, height: 812 },
  ]) {
    for (const state of Object.keys(states)) {
      const label = `${viewport.width}-${state}`;
      const path = `coverage/${label}`;
      const expected = await capture(browser, reference, viewport, state, path + '-reference.png');
      const actual = await capture(browser, current, viewport, state, path + '-current.png');
      assert.ok(actual.equals(expected), `Visual change at ${label}. Compare ${path}-*.png`);
      compared.push(label);
    }
  }
  return compared;
}
