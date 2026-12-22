// Checks the v2 screens: style editor (heads/lamp), new-style dialog, mixed-lamp counter, backup reminder.
// Run: python3 -m http.server 8765 & node tests/ui-v2-check.mjs
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { readFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const FAKE_L = readFileSync(new URL('./fake-leaflet.js', import.meta.url), 'utf8');
mkdirSync('/tmp/shots2', { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true,
  geolocation: { latitude: 40.08, longitude: -74.21, accuracy: 4 }, permissions: ['geolocation'],
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('https://unpkg.com/**', (r) => (r.request().url().endsWith('.js')
  ? r.fulfill({ contentType: 'text/javascript', body: FAKE_L }) : r.fulfill({ contentType: 'text/css', body: '' })));
await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ contentType: 'text/css', body: '' }));
await page.goto('http://localhost:8765/');

await page.click('#btn-new-project');
await page.fill('#setup-name', 'Test site');
await page.fill('#setup-style-input', '38ft pole 2 Head LED'); await page.click('#setup-style-add'); await page.fill('#setup-style-input', '3 Head MH pole'); await page.click('#setup-style-add'); await page.fill('#setup-style-input', 'Wall pack'); await page.click('#setup-style-add');
await page.click('#setup-style-add');
await page.click('[data-lamp="2|LED"]'); // wall pack -> LED
await page.screenshot({ path: '/tmp/shots2/1-setup.png' });
const heads = await page.$$eval('#setup-styles .hv', (els) => els.map((e) => e.textContent));
assert.deepEqual(heads, ['2', '3', '1']);
// Renaming a style updates its head count when it was only guessed from the old name.
await page.fill('#setup-style-input', '2 Head Knuckle flood'); await page.click('#setup-style-add');
await page.click('#setup-style-add');
assert.equal((await page.$$eval('#setup-styles .hv', (els) => els.map((e) => e.textContent)))[3], '2');
await page.click('[data-rn="3"]');
await page.fill('#dlg-in', 'Knuckle flood bulb');
await page.click('#dlg-ok');
assert.equal((await page.$$eval('#setup-styles .hv', (els) => els.map((e) => e.textContent)))[3], '1');
// ...but a head count set by hand is kept.
await page.click('[data-hp="3"]');
await page.click('[data-rn="3"]');
await page.fill('#dlg-in', 'Knuckle flood');
await page.click('#dlg-ok');
assert.equal((await page.$$eval('#setup-styles .hv', (els) => els.map((e) => e.textContent)))[3], '2');
await page.click('#setup-save');
await page.waitForFunction(() => !document.querySelector('#btn-pin').disabled);

// Pin with the MH pole and 1 LED head swapped in.
await page.click('#btn-pin');
await page.click('.style-btn:has-text("MH")');
await page.click('#ps-more summary');
await page.click('#ps-odd-p');
await page.screenshot({ path: '/tmp/shots2/2-pin-mixed.png' });
assert.equal(await page.textContent('#ps-odd-q'), '1');
assert.ok(await page.$eval('#ps-odd-lamp button[data-l="LED"]', (b) => b.classList.contains('on')));
await page.click('#ps-save');

// New style mid-survey: name should pre-fill heads and lamp.
await page.click('#btn-pin');
await page.click('#ps-newstyle');
await page.fill('#dlg-in', 'Double flood MH');
assert.equal(await page.textContent('#dlg-h'), '2');
await page.screenshot({ path: '/tmp/shots2/3-new-style.png' });
await page.click('#dlg-ok');
await page.click('#ps-save');

// Backup reminder dot, then cleared by a backup download.
assert.ok(await page.$eval('#survey-menu', (b) => b.classList.contains('dot')));
await page.click('#survey-menu');
await page.screenshot({ path: '/tmp/shots2/4-menu.png' });
await page.click('#m-export');
const dl = page.waitForEvent('download');
await page.click('#x-files summary'); await page.click('[data-file="json"]');
const backup = JSON.parse(readFileSync(await (await dl).path(), 'utf8'));
assert.equal(backup.schema, 2);
assert.equal(backup.pins[0].odd.q, 1);
await page.click('#x-close');
assert.ok(!(await page.$eval('#survey-menu', (b) => b.classList.contains('dot'))));
const summary = await page.evaluate(() => window.__gss.cur && window.__gss.cur.pins.length);
assert.equal(summary, 2);

await page.click('#survey-back');
await page.screenshot({ path: '/tmp/shots2/5-projects.png' });
console.log('project row:', (await page.textContent('.project')).replace(/\s+/g, ' ').trim());
console.log('Errors:', errors.length ? errors : 'none');
await browser.close();
