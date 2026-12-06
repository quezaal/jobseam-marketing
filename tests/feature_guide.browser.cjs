const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

(async () => {
  const server = spawn('python3', ['-u', 'serve.py', '0'], { cwd: require('node:path').resolve(__dirname, '..') });
  let browser;
  try {
    const base = await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.once('exit', code => reject(new Error('Preview server exited with code ' + code)));
      server.stdout.on('data', data => {
        const match = String(data).match(/http:\/\/localhost:\d+/);
        if (match) resolve(match[0]);
      });
    });
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(base + '/jobseam-feature-guide-detailed#compliance');
      const sections = page.getByRole('tablist', { name: 'Feature guide sections' });
      const compliance = page.getByRole('tabpanel', { name: 'Compliance' });
      await compliance.getByRole('heading', { name: 'LCA and worksite records' }).waitFor();
      const panel = await compliance.boundingBox();
      const bar = await page.getByRole('navigation', { name: 'Feature guide sections' }).boundingBox();
      assert.ok(Math.abs(panel.x - bar.x) < 2);
      assert.ok(Math.abs(panel.width - bar.width) < 2);
      await sections.getByRole('tab', { name: 'Compliance', exact: true }).press('ArrowRight');
      const plans = page.getByRole('tablist', { name: 'Plan options' });
      await plans.getByRole('tab', { name: 'Standard plans', exact: true }).waitFor();
      await plans.getByRole('tab', { name: 'Optional modules', exact: true }).click();
      await page.getByRole('link', { name: 'Explore optional modules' }).waitFor();
      await page.goto(base + '/jobseam-feature-guide-detailed#custom-services');
      await page.getByRole('link', { name: 'Contact Sales for a quote' }).waitFor();
      assert.ok(await page.locator('body').evaluate(el => el.scrollWidth <= innerWidth + 1));
      await page.goto(base + '/pricing#optional-modules');
      assert.equal(await page.getByRole('tab', { name: 'Optional modules', exact: true }).getAttribute('aria-selected'), 'true');
      assert.ok(await page.locator('body').evaluate(el => el.scrollWidth <= innerWidth + 1));
    }
    console.log('PASS guide alignment, plan tabs, deep links and pricing layout at both viewport sizes.');
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
