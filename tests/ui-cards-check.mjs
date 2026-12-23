// Style cards and the pin sheet's counters.
// Run: python3 -m http.server 8765 & node tests/ui-cards-check.mjs
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { readFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const FAKE_L = readFileSync(new URL('./fake-leaflet.js', import.meta.url), 'utf8');
mkdirSync('/tmp/shots5', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block',
  geolocation: { latitude: 40.08, longitude: -74.21, accuracy: 4 }, permissions: ['geolocation'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route(/^https:/, (r) => r.fulfill(r.request().url().endsWith('.js') ? { contentType: 'text/javascript', body: FAKE_L } : { contentType: 'text/css', body: '' }));
await page.goto('http://localhost:8765/');
// Address: a correction is offered, GPS fills in the closest one, and no service still works.
let down = false;
await page.route(/^https:\/\/geo\.nj\.gov/, (r) => {
  if (down) return r.abort();
  const back = r.request().url().includes('reverseGeocode');
  return r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(back
    ? { address: { Match_addr: '2-98 Christopher Way, Eatontown, New Jersey, 07724', Address: '10 Christopher Way', City: 'Eatontown', Postal: '07724' } }
    : { candidates: [{ score: 98.3, address: '38 Industrial Way East', attributes: { Addr_type: 'StreetAddress', StAddr: '38 Industrial Way East', City: 'Eatontown', Postal: '07724' } }] }) });
});
await page.click('#btn-new-project');
await page.fill('#setup-address', '34-38 Industrial Wy E, Eatontown'); await page.press('#setup-address', 'Tab');
await page.waitForSelector('#addr-use'); await page.fill('#setup-name', 'Test Plaza'); await page.screenshot({ path: '/tmp/shots5/8-address.png' });
await page.click('#addr-use'); assert.equal(await page.inputValue('#setup-address'), '34-38 Industrial Way East, Eatontown NJ, 07724');
await page.click('#addr-here'); await page.waitForSelector('#addr-hint.warn'); assert.equal(await page.inputValue('#setup-address'), '10 Christopher Way, Eatontown NJ, 07724');
down = true; await page.fill('#setup-address', '5 Main St'); await page.press('#setup-address', 'Tab'); await page.waitForFunction(() => document.querySelector('#addr-hint').textContent.includes('right now'));
await page.click('#setup-save'); assert.equal(await page.evaluate(() => window.__gss.cur.name), 'Test Plaza - 5 Main St');
await page.click('#survey-menu'); await page.click('#m-setup'); assert.equal(await page.inputValue('#setup-name'), 'Test Plaza'); assert.equal(await page.inputValue('#setup-address'), '5 Main St');
await page.click('#setup-delete'); await page.click('#dlg-ok');
await page.click('#btn-new-project');
await page.fill('#setup-name', 'Test site');
await page.fill('#setup-style-input', '38ft Round Pole 2 Head LED'); await page.click('#setup-style-add'); await page.fill('#setup-style-input', '25ft Square Pole MH'); await page.click('#setup-style-add'); await page.fill('#setup-style-input', 'Wall pack LED'); await page.click('#setup-style-add'); await page.fill('#setup-style-input', 'Knuckle flood LED'); await page.click('#setup-style-add'); await page.fill('#setup-style-input', 'Shoebox 400W MH'); await page.click('#setup-style-add');
await page.click('#setup-save');
await page.waitForFunction(() => !document.querySelector('#btn-pin').disabled);
const last = () => page.evaluate(() => { const c = window.__gss.cur; const p = c.pins[c.pins.length - 1]; return p.items.map((i) => ({ q: i.q, h: i.h })); });
const pole = '.style-btn >> text=Round Pole';

await page.click('#btn-pin');
await page.click(pole); assert.equal(await page.textContent('.picked .qty'), '2 heads');
await page.click(pole); assert.equal(await page.locator('.picked-row').count(), 0); // second tap unselects
assert.ok(await page.isDisabled('#ps-save'));
await page.click(pole); await page.click('#ps-picked [data-step$="|h|1"]');
await page.check('#ps-photo'); // reachable without opening More details
await page.screenshot({ path: '/tmp/shots5/1-pole.png' });
await page.click('#ps-save'); assert.deepEqual(await last(), [{ q: 1, h: 3 }]);
assert.equal(await page.evaluate(() => window.__gss.cur.pins[0].photoFlag), true);

await page.click('#btn-pin'); await page.click(pole);
await page.click('#ps-picked [data-step$="|h|-1"]'); assert.ok(await page.isDisabled('#ps-picked [data-step$="|h|-1"]')); // never below 1
await page.click('#ps-more summary'); await page.click('#ps-other [data-step$="|q|1"]');
await page.screenshot({ path: '/tmp/shots5/2-more.png' });
await page.click('#ps-save'); assert.deepEqual(await last(), [{ q: 2, h: 1 }]);

await page.click('#btn-pin'); await page.click('.style-btn >> text=Wall pack'); await page.click('#ps-picked [data-step$="|q|1"]');
await page.click('#ps-save'); assert.deepEqual(await last(), [{ q: 2, h: undefined }]);

// Move straight from a pin's popup (the stand-in map has no popups, so the popup is placed in the map by hand).
const openPopup = () => page.evaluate(() => { document.querySelector('#fake-popup')?.remove(); const d = document.createElement('div'); d.id = 'fake-popup'; d.style.cssText = 'position:absolute;z-index:999;top:8px;left:8px;background:#fff;width:300px;border-radius:12px'; d.innerHTML = `<div class="leaflet-popup-content">${window.__gss.popupHtml(window.__gss.cur.pins[0])}</div><a class="leaflet-popup-close-button" style="position:absolute;display:block">×</a>`; document.querySelector('#map').append(d); });
const pos = () => page.evaluate(() => { const p = window.__gss.cur.pins[0]; return [p.lat, p.lng, !!p.moved]; });
const before = await pos();
await openPopup(); await page.waitForTimeout(2300); await page.screenshot({ path: '/tmp/shots5/4-popup.png' });
await page.click('[data-move]'); assert.ok(await page.isVisible('#move-bar')); assert.ok(!(await page.isVisible('#sheet')));
assert.ok(await page.isVisible('#crosshair i')); assert.ok(!(await page.isVisible('#btn-pin')));
await page.screenshot({ path: '/tmp/shots5/5-move.png' });
await page.click('#move-cancel'); assert.ok(await page.isVisible('#btn-pin')); assert.deepEqual(await pos(), before);
await page.click('[data-move]'); await page.click('#move-done'); assert.deepEqual(await pos(), [40.0801, -74.2101, true]);
await page.click('[data-edit]'); assert.ok(await page.isVisible('#sheet')); await page.click('#ps-cancel');

// Three kinds of job, to look at: mixed, many heights, many lamp types.
const JOBS = { described: ['30ft square pole, 2 square head shoebox, MH, right angle arm', '8ft, 2bulb, fluorescent fixture, surface mount', '2x4, 3 bulb, fluorescent troffer, recessed', '15ft round pole, 1 head, HPS, post top', 'Shoebox, LED bulb, wall mount', '4ft, 2bulb, LED tube wrap, surface mount'],
   mixed: ['30ft square pole 2 head LED retrofit', '30ft square pole LED bulb post top 1 head', '15ft square pole LED bulb post top 1 head', 'LED Wallpacks', 'Knuckle flood LED', 'Shoebox LED bulb wall mount', 'Wallpack LED Bulb', 'Knuckle Flood MH'],
  heights: ['15ft square pole MH', '20ft square pole MH', '25ft square pole MH', '30ft square pole MH', '30ft square pole 2 head MH', '38ft square pole 4 head MH'],
  lamps: ['25ft round pole LED', '25ft round pole LED bulb', '25ft round pole LED retrofit', '25ft round pole MH', '25ft round pole HPS', 'Wall pack LED', 'Wall pack HPS'] };
await page.setViewportSize({ width: 390, height: 1000 });
for (const [k, names] of Object.entries(JOBS)) {
  await page.evaluate((n) => { const c = window.__gss.cur; c.__styles = c.__styles || c.styles; c.styles = []; window.__gss.addStyles(n); }, names);
  await page.click('#btn-pin'); await page.waitForTimeout(100);
  assert.equal(await page.locator('.sc-lamp').count(), names.length);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.style-btn[data-s]')].filter((b) => b.scrollWidth > b.clientWidth + 1).length), 0); // nothing cut off
  await page.locator('#ps-grid').screenshot({ path: `/tmp/shots5/job-${k}.png` });
  await page.click('#ps-cancel');
}
await page.evaluate(() => { const c = window.__gss.cur; c.styles = c.__styles; delete c.__styles; });
await page.setViewportSize({ width: 390, height: 844 });
await page.click('#survey-menu'); await page.click('#m-setup'); await page.fill('#setup-style-input', 'Bollard, black, 3ft'); await page.click('#setup-style-add');
assert.equal(await page.locator('.sr-name >> text=Bollard, black, 3ft').count(), 1); await page.click('#setup-back');

// Weak GPS: save and go straight to placing it.
assert.equal(await page.locator('#ps-place').count(), 0);
await page.evaluate(() => window.__gss.setFix({ lat: 40.08, lng: -74.21, acc: 30 }));
await page.click('#btn-pin'); assert.ok(await page.isDisabled('#ps-place'));
await page.click(pole); await page.screenshot({ path: '/tmp/shots5/6-weak.png' });
await page.click('#ps-place'); await page.click('#move-done');
assert.equal(await page.evaluate(() => window.__gss.cur.pins.at(-1).moved), true);
await page.evaluate(() => window.__gss.cur.pins.pop());

await page.click('#survey-menu'); await page.click('#m-list');
const text = await page.textContent('pre.summary');
assert.match(text, /- 3pcs, 38ft Round Pole 2 Head LED \(5 heads, 2 locations\)\n    - 2pcs, 1 head\n    - 1pcs, 3 heads/);
await page.screenshot({ path: '/tmp/shots5/3-list.png' });
console.log(text);
console.log('Errors:', errors.length ? errors : 'none'); assert.equal(errors.length, 0);
await browser.close();
