// Run with: TZ=America/New_York node tests/test-logic.mjs
import assert from 'node:assert/strict';
import { joinName, splitName, judge, hintFor } from '../js/address-check.js';
import { cardInner, heightShade } from '../js/cards.js';
import { readFileSync } from 'node:fs';
import {
  newProject, addStyle, summaryText, toCSV, toKML, matchPhotos, readExif, tally, distanceM, buildReport,
  lampCounts, migrateProject, guessStyleMeta, spreadPoints, assignSlots, assignPhotos, rowLabel, SCHEMA,
  styleCard, styleCards, countsHeads,
} from '../js/logic.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

// A fake survey: 2-head LED poles, a 3-head MH pole with 1 LED head swapped in, wall packs, a flood.
const p = newProject('Test Mall', [
  'Pole 2 Head LED', 'Pole 3 Head MH', { name: 'Wall pack', heads: 1, lamp: 'LED' }, '2 Head MH Flood',
], ['Lot A', 'Lot B']);
const [pole2, pole3, wall, flood] = p.styles;
const t0 = Date.parse('2026-11-20T10:00:00-05:00');
let n = 1;
const pin = (lot, items, extra = {}, minute = 0, dLat = 0) => {
  const x = { id: 'p' + n, n: n++, lat: 40.08 + dLat, lng: -74.21, acc: 4, t: t0 + minute * 60000, lot, items, watt: '', height: '', cond: '', notes: '', photoFlag: false, photos: [], odd: null, ...extra };
  p.pins.push(x);
  return x;
};
pin('Lot A', [{ s: pole2.id, q: 1 }], { watt: '150W' }, 0);
pin('Lot A', [{ s: pole2.id, q: 1 }], { watt: '150W' }, 2, 0.0003);
pin('Lot A', [{ s: pole3.id, q: 1 }, { s: flood.id, q: 1 }], { cond: 'Out', notes: 'arm bent, "check"', odd: { q: 1, lamp: 'LED' } }, 4, 0.0006);
pin('Lot B', [{ s: wall.id, q: 1 }], {}, 10, 0.002);
pin('Lot B', [{ s: wall.id, q: 1 }], { photoFlag: true }, 12, 0.0023);

test('style meta is guessed from names', () => {
  assert.deepEqual(guessStyleMeta('38ft Round Pole 3 Head MH'), { heads: 3, lamp: 'MH' });
  assert.deepEqual(guessStyleMeta('Double shoebox LED'), { heads: 2, lamp: 'LED' });
  assert.deepEqual(guessStyleMeta('Wall pack'), { heads: 1, lamp: '' });
  assert.equal(pole2.heads, 2);
  assert.equal(flood.lamp, 'MH');
  assert.equal(wall.lamp, 'LED');
});

test('tally counts units, heads and locations', () => {
  const rows = tally(p, p.pins);
  assert.deepEqual(rows.map((r) => [r.name, r.qty, r.heads, r.pins]), [
    ['Pole 2 Head LED', 2, 4, 2], ['Pole 3 Head MH', 1, 3, 1], ['Wall pack', 2, 2, 2], ['2 Head MH Flood', 1, 2, 1]]);
  assert.equal(rowLabel(rows[0]), '2pcs, Pole 2 Head LED (4 heads)');
  assert.equal(rowLabel(rows[2]), '2pcs, Wall pack');
});

test('lamp counts move odd heads to their real lamp', () => {
  // LED: 4 (poles) + 2 (wall) + 1 (odd) = 7. MH: 3 - 1 + 2 (flood) = 4.
  assert.deepEqual(lampCounts(p, p.pins), [{ lamp: 'LED', qty: 7 }, { lamp: 'MH', qty: 4 }]);
});

test('report totals', () => {
  const r = buildReport(p);
  assert.equal(r.pinCount, 5);
  assert.equal(r.units, 6);
  assert.equal(r.heads, 11);
  assert.equal(r.lots.length, 2);
  assert.deepEqual(r.mixed.map((x) => x.n), [3]);
  assert.deepEqual(r.notes.map((x) => x.n), [3]);
  assert.deepEqual(r.bad.map((x) => x.n), [3]);
});

test('summary uses pcs-first style with heads and sections', () => {
  const s = summaryText(p);
  console.log('\n' + s + '\n');
  assert.match(s, /Surveyed Nov 20, 2026, 5 pins, 6pcs, 11 heads/);
  assert.match(s, /Lot A\n- 2pcs, Pole 2 Head LED \(4 heads\)\n    - 2pcs, 150W/);
  assert.match(s, /Lot B\n2pcs, Wall pack\./);
  assert.match(s, /Heads: 11pcs total\n- 7pcs, LED fixture\n- 4pcs, MH/);
  assert.match(s, /Mixed lamps\n- #3, Lot A: 1 head LED fixture \(style is MH\) on 1pcs, Pole 3 Head MH\. 1pcs, 2 Head MH Flood/);
  assert.match(s, /Pins with notes\n- #3, Lot A: "arm bent, "check""/);
  assert.doesNotMatch(s, /Wall pack: \d/);
});

test('single lot, single style', () => {
  const q = newProject('One', [{ name: 'A', heads: 1, lamp: 'LED' }]);
  q.pins.push({ id: 'x', n: 1, lat: 1, lng: 1, acc: 3, t: t0, lot: q.lots[0], items: [{ s: q.styles[0].id, q: 3 }], photos: [], odd: null, notes: '', watt: '', height: '', cond: '' });
  const s = summaryText(q);
  assert.match(s, /Totals, Main lot\n- 3pcs, A \(1 location\)/);
  assert.match(s, /Heads: 3pcs, LED fixture\./);
  assert.match(s, /1 pin, 3pcs, 3 heads/);
});

test('photo spots are migrated, listed and left out of counts', () => {
  const q = newProject('Spots', [{ name: 'Pole 2 Head LED', heads: 2, lamp: 'LED' }, { name: 'Wallpack Old', heads: 1, lamp: '' }]);
  const base = { lat: 1, lng: 1, acc: 3, t: t0, lot: q.lots[0], photos: [], odd: null, watt: '', height: '', cond: '', notes: '' };
  q.pins.push({ ...base, id: 'a', n: 1, items: [{ s: q.styles[0].id, q: 1 }] });
  q.pins.push({ ...base, id: 'b', n: 2, items: [{ s: q.styles[1].id, q: 3 }] });
  q.pins.push({ ...base, id: 'c', n: 3, items: [], notes: 'Lot photo', photos: [{ name: 'IMG_1.jpeg', t: t0 }] });
  migrateProject(q);
  assert.equal(q.pins[2].kind, 'photo');
  assert.equal(q.pins[0].kind, 'fixture');
  const r = buildReport(q);
  assert.equal(r.pinCount, 2);
  assert.equal(r.heads, 5);
  assert.deepEqual(r.lamps, [{ lamp: 'LED', qty: 2 }]);
  const s = summaryText(q);
  assert.match(s, /2 pins, 4pcs, 5 heads, 1 photo spot/);
  assert.match(s, /Heads: 5pcs total\n- 2pcs, LED/);
  assert.doesNotMatch(s, /Lamp not set/);
  assert.match(s, /Photo spots\n- #3 \| "Lot photo" \| photos: IMG_1\.jpeg/);
  assert.doesNotMatch(s.split('Pin details')[1], /#3/);
  assert.match(toCSV(q), /\n3,Main lot,0,Photo spot,/);
  assert.match(toKML(q), /#3 Photo spot/);
});

test('no lamp types set -> no heads-by-lamp line', () => {
  const q = newProject('NoLamp', [{ name: 'Thing', heads: 1, lamp: '' }]);
  q.pins.push({ id: 'x', n: 1, lat: 1, lng: 1, acc: 3, t: t0, lot: q.lots[0], items: [{ s: q.styles[0].id, q: 1 }], photos: [], odd: null, notes: '', watt: '', height: '', cond: '' });
  assert.doesNotMatch(summaryText(q), /Heads:/);
});

test('CSV has one row per style per pin with heads', () => {
  const csv = toCSV(p).split('\r\n');
  assert.equal(csv.length, 1 + 6);
  assert.ok(csv[0].startsWith('pin,lot,qty,style,heads_per,heads,lamp,odd_heads,odd_lamp'));
  assert.ok(csv.some((r) => r.includes('"arm bent, ""check"""')));
  const col = (name) => csv[0].split(',').indexOf(name);
  const sum = (c) => csv.slice(1).reduce((a, r) => a + Number(r.split(',')[col(c)]), 0);
  assert.equal(sum('qty'), 6);
  assert.equal(sum('heads'), 11);
});

test('KML is well formed with folders per lot', () => {
  const k = toKML(p);
  assert.equal((k.match(/<Placemark>/g) || []).length, 5);
  assert.equal((k.match(/<Folder>/g) || []).length, 2);
  assert.match(k, /Mixed lamps: 1 head LED/);
});

test('migration from schema 1', () => {
  const old = {
    id: 'o', name: 'Old', created: t0, styles: [{ id: 'a', name: '38ft Round Pole 2 Head LED', color: '#f00' }],
    lots: ['Main lot'], curLot: 'Main lot', nextN: 2, lastBackup: t0,
    pins: [{ id: 'z', n: 1, lat: 1, lng: 1, acc: 3, t: t0, lot: 'Main lot', items: [{ s: 'a', q: 28 }], watt: '', height: '', cond: '', notes: '', photoFlag: false, photos: [] }],
  };
  const m = migrateProject(JSON.parse(JSON.stringify(old)));
  assert.equal(m.schema, SCHEMA);
  assert.equal(m.styles[0].heads, 2);
  assert.equal(m.styles[0].lamp, 'LED');
  assert.equal(m.styles[0].headsGuessed, true);
  assert.equal(m.pins[0].odd, null);
  assert.equal(buildReport(m).heads, 56);
  assert.deepEqual(migrateProject(JSON.parse(JSON.stringify(m))), m);
});

test('photo matching: no GPS -> latest pin before photo', () => {
  const m = matchPhotos([{ name: 'a.jpg', t: t0 + 12.5 * 60000 }], p.pins);
  assert.equal(m[0].pinId, 'p5');
});

test('photo matching: time wins when GPS roughly agrees', () => {
  const near = p.pins[0]; // 33m from p2, the pin dropped just before the photo
  const m = matchPhotos([{ name: 'b.jpg', t: t0 + 3 * 60000, lat: near.lat, lng: near.lng }], p.pins);
  assert.equal(m[0].pinId, 'p2');
});

test('photo matching: GPS overrides time when clearly elsewhere', () => {
  const far = p.pins[3]; // ~220m from p2
  const m = matchPhotos([{ name: 'b2.jpg', t: t0 + 3 * 60000, lat: far.lat, lng: far.lng }], p.pins);
  assert.equal(m[0].pinId, 'p4');
});

test('photo matching: far in time and space -> unmatched', () => {
  const m = matchPhotos([{ name: 'c.jpg', t: t0 + 300 * 60000, lat: 41, lng: -75 }], p.pins);
  assert.equal(m[0].pinId, null);
});

test('assignPhotos prefers earlier links by file name', () => {
  p.pins[3].photos = [{ name: 'linked.jpg', t: t0 }];
  const out = assignPhotos([{ name: 'linked.jpg', t: t0 + 999 * 60000 }, { name: 'new.jpg', t: t0 + 2.5 * 60000 }], p);
  assert.equal(out[0].pinId, 'p4');
  assert.equal(out[0].how, 'linked earlier');
  assert.equal(out[1].pinId, 'p2');
  p.pins[3].photos = [];
});

test('spreadPoints separates overlaps and leaves spaced points alone', () => {
  const pts = [{ x: 100, y: 100 }, { x: 105, y: 100 }, { x: 300, y: 300 }];
  const out = spreadPoints(pts, 40);
  assert.ok(Math.hypot(out[0].x - out[1].x, out[0].y - out[1].y) >= 39);
  assert.ok(Math.hypot(out[2].x - 300, out[2].y - 300) < 0.01);
});

test('assignSlots gives each target its own nearest slot', () => {
  const a = assignSlots([{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 11, y: 0 }, { x: -1, y: 0 }, { x: 50, y: 50 }]);
  assert.deepEqual(a, [1, 0]);
});

test('EXIF reader: time with offset and GPS', () => {
  const b = readFileSync(new URL('./fixtures/gps.jpg', import.meta.url));
  const ex = readExif(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  assert.equal(ex.t, Date.parse('2026-11-20T10:15:30-05:00'));
  assert.ok(Math.abs(ex.lat - (40 + 4 / 60 + 48 / 3600)) < 1e-9);
  assert.ok(Math.abs(ex.lng + (74 + 12 / 60 + 36 / 3600)) < 1e-9);
});

test('EXIF reader: time only, local time', () => {
  const b = readFileSync(new URL('./fixtures/nogps.jpg', import.meta.url));
  const ex = readExif(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  assert.equal(ex.t, new Date('2026-11-20T10:20:00').getTime());
  assert.equal(ex.lat, undefined);
});

test('EXIF reader: non-JPEG returns empty', () => {
  assert.deepEqual(readExif(new Uint8Array([1, 2, 3, 4, 5]).buffer), {});
});

test('distance sanity', () => {
  const d = distanceM(40, -74, 40.001, -74);
  assert.ok(d > 110 && d < 112);
});

test('addStyle de-duplicates', () => {
  const before = p.styles.length;
  addStyle(p, 'wall PACK');
  assert.equal(p.styles.length, before);
});

test('style cards: title says what it is, details move below', () => {
  const card = (name, meta = guessStyleMeta(name)) => { const c = styleCard({ name, ...meta }); return [c.title, c.lamp, ...c.details].join(' | '); };
  assert.equal(card('38ft Round Pole 2 Head LED'), 'Round Pole | LED | 38ft | 2 heads');
  assert.equal(card('Wall pack MH'), 'Wall pack | MH');
  assert.equal(card('Knuckle flood LED'), 'Flood | LED | Knuckle');
  assert.equal(card('Flood'), 'Flood | ');
  assert.equal(card('LED flood light 150W'), 'Flood light | LED | 150W');
  assert.equal(card('2 Head MH Flood'), 'Flood | MH | 2 heads');
  assert.equal(card('LED'), 'LED | LED');
  assert.equal(card('Double shoebox - LED'), 'Shoebox | LED | 2 heads');
  assert.equal(card("25' square pole, metal halide"), 'Square pole | MH | 25ft');
  assert.equal(card('Pole LED', { heads: 1, lamp: '' }), 'Pole LED | ');
  assert.equal(card('Spotted canopy'), 'Spotted canopy | ');
});
test('cards that would look the same keep their full names', () => {
  const q = newProject('X', ['Round pole', 'Round pole 1 head', 'Wall pack']);
  assert.deepEqual([...styleCards(q).values()].map((c) => c.title), ['Round pole', 'Round pole 1 head', 'Wall pack']);
});
test('heads set on a pin override the usual count everywhere', () => {
  const q = newProject('H', ['Round Pole 2 Head LED', 'Wall pack']);
  const [pole, wall] = q.styles;
  assert.ok(countsHeads(pole)); assert.ok(!countsHeads(wall));
  const add = (n, items) => q.pins.push({ id: 'h' + n, n, kind: 'fixture', t: 1, lat: 40, lng: -74, acc: 3, lot: 'Main lot', items, watt: '', height: '', cond: '', notes: '', photos: [], odd: null });
  add(1, [{ s: pole.id, q: 1, h: 2 }]); add(2, [{ s: pole.id, q: 1, h: 3 }]); add(3, [{ s: pole.id, q: 1 }]); add(4, [{ s: wall.id, q: 2 }]);
  const r = buildReport(q);
  assert.equal(r.units, 5); assert.equal(r.heads, 9);
  assert.deepEqual(r.rows[0].byHeads, [{ h: 2, qty: 2 }, { h: 3, qty: 1 }]);
  assert.deepEqual(r.rows[1].byHeads, []);
  assert.deepEqual(r.lamps, [{ lamp: 'LED', qty: 7 }]);
  const text = summaryText(q);
  assert.match(text, /- 3pcs, Round Pole 2 Head LED \(7 heads\)\n    - 2pcs, 2 heads\n    - 1pcs, 3 heads/);
  assert.match(text, /- #2 \| 1pcs, Round Pole 2 Head LED \(3 heads\)\n/);
  const rows = toCSV(q).split('\r\n').map((l) => l.split(','));
  assert.equal(rows.slice(1).reduce((a, l) => a + Number(l[5]), 0), 9);
});

test('LED fixture, LED bulb and LED retrofit are told apart', () => {
  const lamp = (n) => guessStyleMeta(n).lamp;
  assert.equal(lamp('LED Wallpacks'), 'LED');
  assert.equal(lamp('Shoebox LED fixture'), 'LED');
  assert.equal(lamp('Shoebox LED bulb wall mount'), 'LED bulb');
  assert.equal(lamp('30ft square pole 2 head LED retrofit'), 'LED retrofit');
  assert.equal(lamp('4ft 2 bulb LED'), 'LED'); // a count, not a type
  assert.equal(lamp('MH bulb'), 'MH');
});
test('a survey from before the split is sorted out once, by name, and later choices are kept', () => {
  const q = newProject('Old', ['LED Wallpacks', 'Shoebox LED bulb wall mount', '30ft square pole 2 head LED retrofit', 'Knuckle Flood']);
  q.styles.forEach((s) => { if (s.lamp) s.lamp = 'LED'; }); delete q.ledTypes; q.styles[3].lamp = 'MH';
  q.styles.forEach((s, i) => q.pins.push({ id: 'o' + i, n: i + 1, kind: 'fixture', t: 1, lat: 40, lng: -74, acc: 3, lot: 'Main lot', items: [{ s: s.id, q: 1 }], watt: '', height: '', cond: '', notes: '', photos: [], odd: null }));
  migrateProject(q);
  assert.deepEqual(q.styles.map((s) => s.lamp), ['LED', 'LED bulb', 'LED retrofit', 'MH']);
  assert.match(summaryText(q), /Heads: 5pcs total\n- 1pcs, LED fixture\n- 1pcs, LED bulb\n- 2pcs, LED retrofit\n- 1pcs, MH/);
  q.styles[1].lamp = 'LED'; migrateProject(q);
  assert.equal(q.styles[1].lamp, 'LED');
});
test('cards from a real survey', () => {
  const card = (name) => { const c = styleCard({ name, ...guessStyleMeta(name) }); return [c.title, c.lamp, ...c.details].join(' | '); };
  assert.equal(card('15ft square pole LED bulb post top 1 head'), 'Square pole | LED bulb | 15ft | Post top');
  assert.equal(card('30ft square pole 2 head LED retrofit'), 'Square pole | LED retrofit | 30ft | 2 heads');
  assert.equal(card('LED Wallpacks'), 'Wallpacks | LED');
  assert.equal(card('Shoebox LED bulb wall mount'), 'Shoebox | LED bulb | Wall mount');
  assert.equal(card('Knuckle Flood'), 'Flood |  | Knuckle');
  assert.equal(card('Pole, square, 30ft, LED, 2 head'), 'Pole, square | LED | 30ft | 2 heads');
});
test('cards keep one order and one color per height', () => {
  const text = (n) => cardInner(styleCard({ name: n, ...guessStyleMeta(n) })).replace(/<[^>]+>/g, '|').split('|').filter(Boolean);
  assert.deepEqual(text('2 head 400W MH flood on 30ft round pole'), ['MH', 'On round pole', '30ft', '2 heads', '400W', 'Flood']);
  assert.deepEqual(text('Wall pack'), ['Bulb not set', 'Wall pack']);
  assert.deepEqual([12, 15, 20, 25, 30, 38].map(heightShade), [0, 1, 2, 3, 4, 4]);
});

test('fixtures described as size, heads or bulbs, bulb type, mounting', () => {
  const card = (name) => { const c = styleCard({ name, ...guessStyleMeta(name) }); return [c.title, c.lamp, ...c.details].join(' | '); };
  assert.equal(card('30ft square pole, 2 square head shoebox, MH, right angle arm'), 'Square pole, square shoebox | MH | 30ft | 2 heads | Right angle arm');
  assert.equal(card('8ft, 2bulb, fluorescent fixture, surface mount'), 'Fixture | Fluorescent | 8ft | 2 bulbs | Surface mount');
  assert.equal(card('2x4, 3 bulb, T8, recessed'), 'T8 | Fluorescent | 2x4 | 3 bulbs | Recessed');
  assert.equal(card('4ft 2 bulb LED tube strip'), 'Tube strip | LED bulb | 4ft | 2 bulbs');
  assert.equal(card('Recessed'), 'Recessed | ');
});
test('counts say bulbs when the name does', () => {
  const q = newProject('B', ['8ft, 2bulb, fluorescent fixture, surface mount']);
  q.pins.push({ id: 'b1', n: 1, kind: 'fixture', t: 1, lat: 40, lng: -74, acc: 3, lot: 'Main lot', items: [{ s: q.styles[0].id, q: 3 }], watt: '', height: '', cond: '', notes: '', photos: [], odd: null });
  assert.match(summaryText(q), /3pcs, 8ft, 2bulb, fluorescent fixture, surface mount \(6 bulbs, 1 location\)/);
});
test('survey names: address, or name - address, and back', () => {
  assert.equal(joinName('', '12 Main St, Lakewood NJ, 08701'), '12 Main St, Lakewood NJ, 08701');
  assert.equal(joinName(' Ocean Mall ', '12 Main St'), 'Ocean Mall - 12 Main St');
  for (const n of ['34-38 Industrial Wy E, Eatontown NJ 07724', 'Ocean Mall - 12 Main St', 'Ocean Mall exterior', '7-Eleven - 12 Main St', '7-Eleven', 'A - B - 12 Main St']) {
    const p = splitName(n); assert.equal(joinName(p.site, p.address), n);
  }
  assert.deepEqual(splitName('34-38 Industrial Wy E, Eatontown'), { site: '', address: '34-38 Industrial Wy E, Eatontown' });
  assert.deepEqual(splitName('7-Eleven - 12 Main St'), { site: '7-Eleven', address: '12 Main St' });
});
test('address check: confirms, corrects, keeps number ranges, and never guesses from a street alone', () => {
  const c = (type, StAddr, City = 'Eatontown', Postal = '07724', score = 98) => ({ score, address: `${StAddr}, ${City}`, attributes: { Addr_type: type, StAddr, City, Postal } });
  const hit = [c('StreetAddress', '38 Industrial Way East'), c('StreetName', 'Industrial Way East')];
  assert.deepEqual(judge('38 Industrial Wy E, Eatontown NJ, 07724', hit).differs, false);
  let r = judge('34-38 Industrial Way E, Eatontown NJ', hit);
  assert.deepEqual([r.differs, r.suggestion], [true, '34-38 Industrial Way East, Eatontown NJ, 07724']);
  assert.equal(judge(r.suggestion, hit).differs, false);
  assert.equal(judge('999 Industrial Way E, Eatontown', [hit[1]]).status, 'street');
  assert.equal(judge('1 Nowhere', [c('StreetAddress', '1 Now Ave', 'X', '08000', 60)]).status, 'missing');
  assert.equal(hintFor({ status: 'unavailable' }).tone, 'none');
});

console.log(`\n${passed} tests passed`);
