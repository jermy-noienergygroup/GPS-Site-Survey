// Builds map PDFs from a fake mall survey with test photos, with stand-in map tiles and with none.
// Optional: SEAVIEW=/path/to/backup.json also builds a PDF from a real backup (kept out of the repo).
// Run: python3 -m http.server 8765 & node tests/pdf-check.mjs
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const OUT = '/tmp/pdf2';
mkdirSync(`${OUT}/photos`, { recursive: true });
const tilePng = readFileSync(`${OUT}/tile.png`);
const FAKE_L = readFileSync(new URL('./fake-leaflet.js', import.meta.url), 'utf8');
const t0 = Date.parse('2026-11-20T09:30:00-05:00');

function fakeProject() {
  const styles = [
    { id: 's1', name: 'Shoebox 2 Head LED', color: '#e6194b', heads: 2, lamp: 'LED' },
    { id: 's2', name: 'Wall pack', color: '#3cb44b', heads: 1, lamp: 'LED' },
    { id: 's3', name: '3 Head MH pole', color: '#4363d8', heads: 3, lamp: 'MH' },
    { id: 's4', name: 'Decorative post top', color: '#f58231', heads: 1, lamp: 'MH' },
  ];
  const pins = [];
  let n = 1;
  const add = (lot, lat, lng, items, extra = {}) => {
    pins.push({ id: 'p' + n, n, lat, lng, acc: 3 + (n % 5), t: t0 + n * 70000, lot, items, watt: '', height: '', cond: '', notes: '', photoFlag: false, photos: [], odd: null, ...extra });
    n++;
  };
  for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {
    add('Lot A', 40.0850 + r * 0.00035, -74.2060 + c * 0.00045, [{ s: 's1', q: 1 }], { watt: '150W', cond: r === 2 && c === 3 ? 'Out' : '' });
  }
  for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) {
    const extra = r === 1 && c === 2 ? { odd: { q: 1, lamp: 'LED' }, notes: 'One LED retrofit head already' } : {};
    add('Lot B', 40.0850 + r * 0.00035, -74.2030 + c * 0.00040, [{ s: 's3', q: 1 }], { cond: r === 0 && c === 5 ? 'Damaged' : '', ...extra });
  }
  for (let c = 0; c < 9; c++) add('Building', 40.08665, -74.2058 + c * 0.0005, [{ s: 's2', q: 1 }], { height: '14ft' });
  // Entrance: two pins almost on top of each other (overlap test) + a combo pole.
  add('Entrance', 40.08460, -74.2040, [{ s: 's4', q: 1 }]);
  add('Entrance', 40.084605, -74.20398, [{ s: 's4', q: 1 }]);
  add('Entrance', 40.08455, -74.2032, [{ s: 's3', q: 1 }, { s: 's2', q: 2 }], { notes: 'Sign lights on pole' });
  pins[44].photos = [{ name: 'linked-earlier.jpg', t: t0 }];
  // Two photo spots (no fixtures): one with a note.
  add('Lot A', 40.08515, -74.2049, [], { kind: 'photo', notes: 'Lot overview' });
  add('Building', 40.08690, -74.2040, [], { kind: 'photo' });
  pins.forEach((p) => { if (!p.kind) p.kind = 'fixture'; });
  return { schema: 2, id: 'demo', name: 'Ocean County Mall Exterior, 1201 Hooper Ave, Toms River, NJ 08753', created: t0, updated: t0, styles, lots: ['Lot A', 'Lot B', 'Building', 'Entrance'], curLot: 'Lot A', pins, nextN: n, lastBackup: null, changesSinceBackup: 12 };
}

// Test photos with EXIF, made with Python/PIL.
const proj = fakeProject();
const P = (i) => proj.pins[i - 1];
const specs = [
  { name: 'near-pin5.jpg', t: P(5).t + 20000, lat: P(5).lat + 0.00002, lng: P(5).lng, color: '#7a9' },
  { name: 'near-pin5b.jpg', t: P(5).t + 40000, lat: P(5).lat, lng: P(5).lng + 0.00002, color: '#79a' },
  { name: 'far-pin14.jpg', t: P(14).t + 25000, lat: P(14).lat - 0.00030, lng: P(14).lng + 0.0001, color: '#a97' },
  { name: 'far-pin30.jpg', t: P(30).t + 25000, lat: P(30).lat + 0.00028, lng: P(30).lng, color: '#97a' },
  { name: 'nogps-pin40.jpg', t: P(40).t + 15000, color: '#aa7' },
  { name: 'linked-earlier.jpg', t: t0 + 99 * 3600000, color: '#7aa' },
  { name: 'unmatched.jpg', t: t0 + 50 * 3600000, lat: 40.0838, lng: -74.2075, color: '#888' },
  { name: 'pin50.jpg', t: P(50).t + 10000, lat: P(50).lat, lng: P(50).lng, color: '#a7a' },
  { name: 'pin26.jpg', t: P(26).t + 10000, lat: P(26).lat, lng: P(26).lng, color: '#c88' },
  { name: 'spot51.jpg', t: P(51).t + 10000, lat: P(51).lat, lng: P(51).lng, color: '#6ab' },
];
writeFileSync(`${OUT}/photos/spec.json`, JSON.stringify(specs));
execFileSync('python3', ['-c', `
import json
from datetime import datetime, timezone, timedelta
from PIL import Image, ImageDraw
from PIL.ExifTags import IFD
specs=json.load(open('${OUT}/photos/spec.json'))
tz=timezone(timedelta(hours=-5))
def dms(v):
    v=abs(v); d=int(v); m=int((v-d)*60); s=round(((v-d)*60-m)*60,4); return (float(d),float(m),s)
for s in specs:
    im=Image.new('RGB',(1600,1200),s['color']); d=ImageDraw.Draw(im)
    d.rectangle([100,500,1500,700],fill='white'); d.text((140,560),s['name'],fill='black')
    ex=im.getexif(); e=ex.get_ifd(IFD.Exif)
    dt=datetime.fromtimestamp(s['t']/1000,tz); e[0x9003]=dt.strftime('%Y:%m:%d %H:%M:%S'); e[0x9011]='-05:00'
    if 'lat' in s:
        g=ex.get_ifd(IFD.GPSInfo); g[1]='N' if s['lat']>=0 else 'S'; g[2]=dms(s['lat']); g[3]='E' if s['lng']>=0 else 'W'; g[4]=dms(s['lng'])
    im.save('${OUT}/photos/'+s['name'],exif=ex,quality=80)
open('${OUT}/photos/broken.heic','wb').write(b'not really an image')
`]);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const errors = [];
async function makePage(tiles) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true, timezoneId: 'America/New_York', geolocation: { latitude: 40.085, longitude: -74.205, accuracy: 5 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|ERR_BLOCKED|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route('https://unpkg.com/**', (r) => (r.request().url().endsWith('.js')
    ? r.fulfill({ contentType: 'text/javascript', body: FAKE_L }) : r.fulfill({ contentType: 'text/css', body: '' })));
  await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('https://server.arcgisonline.com/**', (r) => (tiles
    ? r.fulfill({ contentType: 'image/png', body: tilePng, headers: { 'access-control-allow-origin': '*' } }) : r.abort()));
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await page.goto('http://localhost:8765/');
  return { ctx, page };
}

async function exportPdf(page, file, photoFiles = []) {
  await page.click('#survey-menu');
  await page.click('#m-export');
  if (photoFiles.length) {
    await page.setInputFiles('#file-pdf-photos', photoFiles);
    await page.waitForFunction(() => /photos?:/.test(document.querySelector('#x-photo-status')?.textContent || ''));
    console.log('photo status:', await page.textContent('#x-photo-status'));
  }
  await page.click('#x-finish-btn'); // no OneDrive here, so this only makes the PDF
  if (!photoFiles.length && await page.isVisible('#dialog')) await page.click('#dlg-ok'); // finishing without photos
  await page.waitForSelector('#x-pdf-send', { timeout: 90000 });
  const dl = page.waitForEvent('download', { timeout: 30000 });
  await page.click('#x-pdf-send');
  await (await dl).saveAs(file);
  await page.click('#x-close');
}

// 1. Fake mall with photos.
{
  const { ctx, page } = await makePage(true);
  await page.evaluate((p) => localStorage.setItem('gss.projects.v1', JSON.stringify([p])), proj);
  await page.reload();
  console.log('project list:', (await page.textContent('#project-list')).replace(/\s+/g, ' ').trim());
  console.log('storage:', await page.textContent('#storage-status'));
  await page.click('.project');
  const photoFiles = specs.map((s) => `${OUT}/photos/${s.name}`).concat(`${OUT}/photos/broken.heic`);
  await exportPdf(page, `${OUT}/mall.pdf`, photoFiles);
  await ctx.close();
}
// 2. No tiles, no photos.
{
  const { ctx, page } = await makePage(false);
  await page.evaluate((p) => localStorage.setItem('gss.projects.v1', JSON.stringify([p])), proj);
  await page.reload();
  await page.click('.project');
  await exportPdf(page, `${OUT}/offline.pdf`);
  await ctx.close();
}
// 3. Real schema-1 backup, restored through the UI.
if (process.env.SEAVIEW) {
  const { ctx, page } = await makePage(true);
  await page.setInputFiles('#file-restore', process.env.SEAVIEW);
  await page.waitForSelector('.project');
  await page.click('.project');
  await exportPdf(page, `${OUT}/seaview.pdf`);
  await ctx.close();
}
console.log('Errors:', errors.length ? errors : 'none');
await browser.close();
