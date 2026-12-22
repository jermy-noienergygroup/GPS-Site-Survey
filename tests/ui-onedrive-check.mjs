// OneDrive saving against simulated Microsoft servers: sign-in, current state, offline, expiry, finish, open, conflict.
// Run: python3 -m http.server 8765 & node tests/ui-onedrive-check.mjs
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { readFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const FAKE_L = readFileSync(new URL('./fake-leaflet.js', import.meta.url), 'utf8');
mkdirSync('/tmp/shots4', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });

const drive = new Map(); // path -> { body, cTag, id }
let seq = 0; let online = true; let refreshOk = true; let challenge = ''; const errors = []; let bearerOnDownload = false;
const root = '/v1.0/me/drive/special/approot:/';
const item = (path) => { const f = drive.get(path); return { id: f.id, name: path.split('/').pop(), size: f.body.length, cTag: f.cTag, file: {}, lastModifiedDateTime: new Date(1e12 + f.n * 1000).toISOString(), '@microsoft.graph.downloadUrl': `https://files.example/${f.id}` }; };

async function phone() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true, serviceWorkers: 'block',
    geolocation: { latitude: 40.08, longitude: -74.21, accuracy: 4 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/js/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "export const ONEDRIVE = { clientId: 'test-client', tenant: 'example.com' };" }));
  await page.route(/^https:/, async (r) => {
    const q = r.request(); const u = new URL(q.url()); const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const json = (o, status = 200) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(o) });
    if (u.host === 'unpkg.com') return r.fulfill(u.pathname.endsWith('.js') ? { contentType: 'text/javascript', body: FAKE_L } : { contentType: 'text/css', body: '' });
    if (!/microsoft|files\.example/.test(u.host)) return r.abort();
    if (!online) return r.abort();
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (u.pathname.endsWith('/authorize')) {
      assert.equal(u.searchParams.get('code_challenge_method'), 'S256'); assert.ok(u.searchParams.get('scope').includes('Files.ReadWrite.AppFolder'));
      challenge = u.searchParams.get('code_challenge');
      return r.fulfill({ status: 302, headers: { location: `${u.searchParams.get('redirect_uri')}#code=abc&state=${u.searchParams.get('state')}` } });
    }
    if (u.pathname.endsWith('/token')) {
      const b = new URLSearchParams(q.postData());
      if (b.get('grant_type') === 'authorization_code') { assert.equal(createHash('sha256').update(b.get('code_verifier')).digest('base64url'), challenge); refreshOk = true; }
      else if (!refreshOk) return json({ error: 'invalid_grant' }, 400);
      return json({ access_token: 'T', refresh_token: 'R', expires_in: 3600, id_token: `x.${Buffer.from('{"preferred_username":"jt@example.com"}').toString('base64url')}.x` });
    }
    if (u.host === 'files.example') { if (q.headers().authorization) bearerOnDownload = true; const f = [...drive.values()].find((x) => `/${x.id}` === u.pathname); return r.fulfill({ headers: cors, contentType: 'application/json', body: f.body }); }
    assert.equal(q.headers().authorization, 'Bearer T');
    const p = decodeURIComponent(u.pathname);
    if (p.startsWith('/v1.0/me/drive/items/')) return json(item([...drive].find(([, f]) => f.id === p.split('/')[5])[0]));
    const path = p.slice(root.length);
    if (path.endsWith(':/children')) { const dir = path.slice(0, -10) + '/'; return json({ value: [...drive.keys()].filter((k) => k.startsWith(dir)).map(item) }); }
    if (q.method() === 'PUT') { const k = path.slice(0, -9); const id = drive.has(k) ? drive.get(k).id : `F${++seq}`; drive.set(k, { body: q.postDataBuffer(), cTag: `c${++seq}`, id, n: seq }); return json(item(k)); }
    if (q.method() === 'DELETE') { drive.delete(path); return r.fulfill({ status: 204, headers: cors }); }
    return drive.has(path) ? json(item(path)) : json({ error: {} }, 404);
  });
  await page.goto('http://localhost:8765/');
  return page;
}
const dot = (page, s) => page.waitForSelector(`.view:not([hidden]) .od-dot.${s}`, { timeout: 15000 });
const current = () => [...drive.keys()].filter((k) => k.startsWith('Current surveys/'));
const read = (k) => JSON.parse(drive.get(k).body.toString());
const addPin = async (page) => { await page.click('#btn-pin'); await page.click('.style-btn >> text=Wall pack'); await page.click('#ps-save'); };

const page = await phone();
await page.click('#btn-new-project'); await page.fill('#setup-name', '12 Main St'); await page.fill('#setup-style-input', 'Wall pack'); await page.click('#setup-style-add'); await page.click('#setup-save');
await page.waitForFunction(() => !document.querySelector('#btn-pin').disabled);
await addPin(page); await page.click('#survey-back');
assert.ok(await page.isVisible('#bk-banner'));

// Sign in: the existing survey is saved, the reminder goes away.
await page.click('#od-main'); await dot(page, 'ok');
assert.equal(new URL(page.url()).hash, '');
assert.equal(current().length, 1); assert.equal(read(current()[0]).projects[0].pins.length, 1);
assert.ok(!(await page.isVisible('#bk-banner')));
await page.screenshot({ path: '/tmp/shots4/1-home.png' });

// A change saves by itself.
await page.click('.project'); await addPin(page); await dot(page, 'wait'); await dot(page, 'ok');
assert.equal(read(current()[0]).projects[0].pins.length, 2);

// No signal, app closed and reopened: it waits, then saves.
online = false; await addPin(page); await dot(page, 'offline'); await page.reload(); await dot(page, 'offline');
assert.equal(read(current()[0]).projects[0].pins.length, 2);
online = true; await page.evaluate(() => window.dispatchEvent(new Event('online'))); await dot(page, 'ok');
assert.equal(read(current()[0]).projects[0].pins.length, 3);

// Sign-in expired: finished files wait on the phone and go up after signing in again.
await page.click('.project'); await page.click('#survey-menu'); await page.click('#m-list'); await page.click('.pin-row >> text=#1');
await page.click('#ps-more summary'); await page.click('#ps-del'); await page.click('#dlg-ok'); await dot(page, 'ok');
assert.ok(read(current()[0]).recentChanges[0].includes('Deleted pin #1'));
refreshOk = false; await page.reload(); await dot(page, 'auth'); // shows on opening, before anything needs saving
assert.ok(await page.isVisible('#od-banner'));
await page.click('.project'); await page.waitForFunction(() => !document.querySelector('#btn-pin').disabled);
await addPin(page); await dot(page, 'auth');
await page.click('#survey-menu'); await page.click('#m-export');
await page.screenshot({ path: '/tmp/shots4/4-notfinished.png' });
await page.setInputFiles('#file-pdf-photos', ['tests/fixtures/gps.jpg', 'tests/fixtures/nogps.jpg']); await page.waitForSelector('details.review');
const pinId = await page.evaluate(() => window.__gss.cur.pins[0].id); await page.click('details.review summary');
await page.selectOption('[data-pi="0"]', pinId); await page.selectOption('[data-pi="1"]', '');
// One tap: makes the PDF and queues everything. Signed out, so it waits on the phone.
await page.click('#x-finish-btn'); await page.waitForSelector('#x-pdf-send', { timeout: 60000 });
const dl = page.waitForEvent('download'); await page.click('#x-pdf-send'); const pdf = readFileSync(await (await dl).path());
await page.waitForSelector('#x-finish .warnbox');
assert.equal([...drive.keys()].filter((k) => k.startsWith('Completed/')).length, 0);
await page.click('#x-close'); await page.click('#survey-back'); await page.click('#od-main'); await dot(page, 'ok');
const done = [...drive.keys()].filter((k) => k.startsWith('Completed/')).sort();
console.log(done.join('\n'));
assert.equal(done.length, 7);
const photos = done.filter((k) => k.includes('/Photos/'));
assert.ok(photos.some((k) => /\/Pin \d+ - /.test(k)) && photos.some((k) => k.includes('/Not linked - ')));
const originals = ['gps', 'nogps'].map((n) => readFileSync(new URL(`./fixtures/${n}.jpg`, import.meta.url)));
assert.ok(photos.every((k) => originals.some((o) => o.equals(drive.get(k).body))), 'photos are the untouched originals');
assert.ok(drive.get(done.find((k) => k.endsWith('.pdf'))).body.equals(pdf), 'finished PDF is identical to the exported one');
assert.ok((await page.textContent('.project')).includes('Finished, all files saved'));
await page.click('.project'); await page.click('#survey-menu'); await page.click('#m-export'); await page.locator('#x-finish').scrollIntoViewIfNeeded();
await page.screenshot({ path: '/tmp/shots4/2-finish.png' });
await page.click('#x-close');

// Later, with the photos no longer loaded, finishing again warns before replacing the PDF that had them.
await page.reload(); await dot(page, 'ok'); await page.click('.project'); await page.click('#survey-menu'); await page.click('#m-export');
await page.click('#x-finish-btn'); assert.ok(await page.isVisible('#dialog')); await page.click('#dlg-no');
assert.ok(drive.get(done.find((k) => k.endsWith('.pdf'))).body.equals(pdf));
await page.click('#x-close'); await page.click('#survey-back');

// A sign-in from an earlier day asks again while it still works.
assert.ok(!(await page.evaluate(() => !document.querySelector('#od-banner').hidden)));
await page.evaluate(() => { const a = JSON.parse(localStorage.getItem('gss.od.auth')); a.at -= 864e5; localStorage.setItem('gss.od.auth', JSON.stringify(a)); });
await page.reload(); await dot(page, "ok"); assert.ok(await page.isVisible('#od-banner'));
await page.screenshot({ path: '/tmp/shots4/3-signin.png' });
await page.click('#od-banner-btn'); await dot(page, 'ok'); assert.ok(!(await page.isVisible('#od-banner')));
await page.click('.project'); await page.waitForFunction(() => !document.querySelector('#btn-pin').disabled);

// Renaming moves the file rather than leaving two.
await page.click('#survey-menu'); await page.click('#m-setup'); await page.fill('#setup-name', '14 Main St'); await page.click('#setup-save'); await dot(page, 'wait'); await dot(page, 'ok');
assert.equal(current().length, 1); assert.ok(current()[0].includes('14-Main-St'));

// A second phone opens it; then both edit. Neither overwrites the other.
const two = await phone();
await two.click('#od-main'); await dot(two, 'ok'); await two.click('#od-open'); await two.click('[data-f="0"]');
await two.waitForSelector('.project'); await dot(two, 'ok');
assert.equal(await two.evaluate(() => window.__gss.projects[0].pins.length), 3);
assert.equal(current().length, 1);
await two.click('.project'); await two.waitForFunction(() => !document.querySelector('#btn-pin').disabled); await addPin(two); await dot(two, 'wait'); await dot(two, 'ok');
assert.equal(current().length, 1);
await addPin(page); await addPin(page); await dot(page, 'wait'); await dot(page, 'ok');
assert.deepEqual(current().map((k) => read(k).projects[0].pins.length).sort(), [4, 5]);
assert.ok(!bearerOnDownload);

// Deleting the survey from the phone leaves its OneDrive files.
await page.click('#survey-menu'); await page.click('#m-setup'); await page.click('#setup-delete'); await page.click('#dlg-ok'); await page.waitForTimeout(3000);
assert.equal(current().length, 2);
console.log('Errors:', errors.length ? errors : 'none'); assert.equal(errors.length, 0);
await browser.close();
