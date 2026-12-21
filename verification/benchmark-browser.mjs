import { chromium } from 'playwright';
import { benchmark, preparePage, withSite } from './measure-browser.mjs';

// Compare local or extracted builds independently of the current CI budgets.
const browser = await chromium.launch({ channel: process.env.BOUNCEME_BROWSER_CHANNEL });
try {
  await withSite(process.argv[2] ?? 'dist', async url => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await preparePage(page, url);
    console.log(browser.version(), await page.locator('.version-label').innerText());
    console.log(await benchmark(page));
  });
} finally {
  await browser.close();
}
