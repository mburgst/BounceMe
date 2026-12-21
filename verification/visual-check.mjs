import assert from 'node:assert/strict';

const states = {
  initial: async () => {},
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
  const page = await browser.newPage({ viewport, locale: 'en-US', reducedMotion: 'reduce' });
  try {
    await page.goto(url);
    const ready = page.locator('.live-status', { hasText: 'Ready' });
    await ready.waitFor();
    await states[state](page);
    if (state.startsWith('invalid')) await page.getByRole('alert').waitFor();
    else await ready.waitFor();
    await page.mouse.move(0, 0);
    await page.evaluate(async () => {
      document.activeElement.blur();
      window.scrollTo(0, 0);
      await document.fonts.ready;
      document.querySelector('.version-label').textContent = 'WEB / 2.0.00';
      const time = document.querySelector('.plot-caption span:last-child');
      if (time.textContent.includes('ms')) time.textContent = '0.0 ms';
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      state + ' overflow',
    );
    if (state === 'crossfade') {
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
