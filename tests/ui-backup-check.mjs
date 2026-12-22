// Backup controls: banner, back up all, cancelled share, restore, undo.
// Run: python3 -m http.server 8765 & node tests/ui-backup-check.mjs
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const FAKE_L = readFileSync(new URL('./fake-leaflet.js', import.meta.url), 'utf8');
mkdirSync('/tmp/shots3', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true, serviceWorkers: 'block',
  geolocation: { latitude: 40.08, longitude: -74.21, accuracy: 4 }, permissions: ['geolocation'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route(/^https:/, (r) => r.fulfill(r.request().url().endsWith('.js') ? { contentType: 'text/javascript', body: FAKE_L } : { contentType: 'text/css', body: '' }));
await page.addInitScript(() => {
  navigator.canShare = () => true;
  navigator.share = async () => { if (window.__cancel) throw new DOMException('closed', 'AbortError'); };
});
await page.goto('http://localhost:8765/');
const pins = () => page.evaluate(() => window.__gss.projects.map((p) => p.pins.length));
const changes = () => page.evaluate(() => window.__gss.projects[0].changesSinceBackup);

await page.click('#btn-new-project');
await page.fill('#setup-name', 'Test site');
await page.fill('#setup-style-input', 'Wall pack'); await page.click('#setup-style-add');
await page.click('#setup-save');
await page.waitForFunction(() => !document.querySelector('#btn-pin').disabled);
for (let i = 0; i < 2; i++) { await page.click('#btn-pin'); await page.click('.style-btn >> text=Wall pack'); await page.click('#ps-save'); }

// A cancelled share must not count as a backup, in the survey's own export or for all surveys.
await page.evaluate(() => { window.__cancel = true; });
await page.click('#survey-menu'); await page.click('#m-export'); await page.click('#x-files summary'); await page.click('[data-file="json"]');
await page.waitForTimeout(100); assert.ok(await changes() > 0);
await page.click('#x-close'); await page.click('#survey-back');
assert.ok(await page.isVisible('#bk-banner'));
await page.screenshot({ path: '/tmp/shots3/1-home.png' });
await page.click('#bk-card summary'); await page.click('#bk-all'); await page.waitForTimeout(100);
assert.ok(await changes() > 0); assert.ok(await page.isVisible('#bk-banner'));

await page.evaluate(() => { navigator.canShare = () => false; }); // a browser without a share sheet downloads instead
const dl = page.waitForEvent('download');
await page.click('#bk-banner-btn');
const f = await dl; const file = '/tmp/shots3/backup.json';
writeFileSync(file, readFileSync(await f.path()));
console.log('file:', f.suggestedFilename());
assert.equal(await changes(), 0); assert.ok(!(await page.isVisible('#bk-banner')));

// Delete a pin, then undo it.
await page.click('.project'); await page.click('#survey-menu'); await page.click('#m-list'); await page.click('.pin-row >> text=#1');
await page.click('#ps-more summary'); await page.click('#ps-del'); await page.click('#dlg-ok');
assert.deepEqual(await pins(), [1]);
await page.click('#survey-menu'); await page.click('#m-changes');
await page.screenshot({ path: '/tmp/shots3/2-changes.png' });
await page.click('[data-undo="0"]'); await page.click('#dlg-ok');
assert.deepEqual(await pins(), [2]);
await page.click('#ch-back');
assert.ok(await page.isVisible('#view-survey'));

// Delete the survey; it can be undone after a reload.
await page.click('#survey-menu'); await page.click('#m-setup'); await page.click('#setup-delete'); await page.click('#dlg-ok');
assert.deepEqual(await pins(), []);
await page.waitForTimeout(200); await page.reload();
await page.click('#bk-card summary'); await page.click('#bk-changes'); await page.click('[data-undo="0"]'); await page.click('#dlg-ok');
assert.deepEqual(await pins(), [2]);

// Restore on a clean phone, then again: nothing is doubled.
await page.evaluate(() => localStorage.clear()); await page.reload();
for (let i = 0; i < 2; i++) {
  await page.setInputFiles('#file-restore', file); await page.click('#dlg-ok'); await page.waitForTimeout(100);
  assert.deepEqual(await pins(), [2]);
}
console.log('Errors:', errors.length ? errors : 'none');
assert.equal(errors.length, 0);
await browser.close();
