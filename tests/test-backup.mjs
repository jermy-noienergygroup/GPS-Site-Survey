// Run: node tests/test-backup.mjs
import assert from 'node:assert/strict';
import { newProject, addStyle } from '../js/logic.js';
import { buildBackup, readBackup, mergeBackup, needsBackup, diffProjects, undoEntry } from '../js/backup.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };
const pin = (p, id, n, extra = {}) => {
  p.pins.push({ id, n, kind: 'fixture', t: 1, lat: 40, lng: -74, acc: 3, lot: p.lots[0], items: [{ s: p.styles[0].id, q: 1 }], watt: '', height: '', cond: '', notes: '', photoFlag: false, photos: [], odd: null, ...extra });
  p.nextN = n + 1;
};
const make = () => { const p = newProject('Site', ['Wall pack', 'Flood'], ['Lot A']); pin(p, 'a', 1); pin(p, 'b', 2); p.changesSinceBackup = 2; return p; };

test('all-surveys, single and list files are read; other files are refused', () => {
  const p = make();
  assert.equal(readBackup(clone(buildBackup([p, make()]))).length, 2);
  assert.equal(readBackup(clone(p)).length, 1);
  assert.equal(readBackup([clone(p)]).length, 1);
  assert.equal(readBackup({ hello: 1 }), null);
  assert.equal(readBackup(null), null);
});
test('needsBackup', () => { const p = make(); assert.ok(needsBackup([p])); p.changesSinceBackup = 0; assert.ok(!needsBackup([p])); });
test('restore adds a missing survey', () => {
  const list = []; assert.deepEqual(mergeBackup(list, [make()]), { surveys: 1, pins: 0 }); assert.equal(list[0].changesSinceBackup, 0);
});
test('restore of an older backup keeps newer edits and only adds missing pins', () => {
  const p = make(); const old = clone(p);
  p.pins[0].notes = 'newer'; p.pins.splice(1, 1); pin(p, 'c', 3);
  assert.deepEqual(mergeBackup([p], [old]), { surveys: 0, pins: 1 });
  assert.equal(p.pins.find((x) => x.id === 'a').notes, 'newer');
  assert.deepEqual(p.pins.map((x) => x.n), [1, 2, 3]);
  assert.equal(p.nextN, 4);
  assert.deepEqual(mergeBackup([p], [old]), { surveys: 0, pins: 0 });
});
test('clashing pin numbers are renumbered; missing styles and lots come along', () => {
  const p = make(); const other = clone(p);
  pin(p, 'c', 3);
  const st = addStyle(other, 'Bollard'); pin(other, 'd', 3, { lot: 'Lot Z', items: [{ s: st.id, q: 1 }] });
  mergeBackup([p], [other]);
  const d = p.pins.find((x) => x.id === 'd');
  assert.equal(d.n, 4); assert.equal(p.nextN, 5);
  assert.ok(p.lots.includes('Lot Z')); assert.ok(p.styles.some((s) => s.id === st.id));
});
test('adding pins, styles and lots, and backup marks, are not history', () => {
  const p = make(); const before = [clone(p)];
  pin(p, 'c', 3); addStyle(p, 'New'); p.lots.push('B'); p.lastBackup = 5; p.changesSinceBackup = 0; p.curLot = 'B';
  assert.equal(diffProjects(before, [p]), null);
});
test('undo a pin deletion, with its style removed afterwards', () => {
  const p = make(); const before = [clone(p)];
  p.pins.splice(0, 1);
  const e = diffProjects(before, [p]);
  assert.equal(e.title, 'Deleted pin #1 in Site');
  p.pins = []; p.styles.splice(0, 1);
  assert.deepEqual(undoEntry([p], e), { done: 1, missing: 0 });
  assert.deepEqual(p.pins[0], before[0].pins[0]);
  assert.equal(p.styles.at(-1).name, 'Wall pack');
});
test('undo a pin edit', () => {
  const p = make(); const before = [clone(p)];
  p.pins[1].items[0].q = 9;
  const e = diffProjects(before, [p]); undoEntry([p], e);
  assert.equal(p.pins[1].items[0].q, 1);
});
test('undo a survey deletion; pins of a deleted survey report missing', () => {
  const p = make(); const before = [clone(p)]; p.pins.pop();
  const pinEntry = diffProjects(before, [p]);
  const e = diffProjects([clone(p)], []); const list = [];
  assert.deepEqual(undoEntry(list, pinEntry), { done: 0, missing: 1 });
  undoEntry(list, e); assert.equal(list[0].pins.length, 1);
  undoEntry(list, e); assert.equal(list.length, 1);
});
test('undo a setup edit keeps later styles and lots', () => {
  const p = make(); const before = [clone(p)];
  p.name = 'Renamed'; p.styles[0].heads = 4; p.styles.splice(1, 1);
  const e = diffProjects(before, [p]);
  addStyle(p, 'Later'); p.lots.push('Later lot');
  undoEntry([p], e);
  assert.equal(p.name, 'Site'); assert.equal(p.styles[0].heads, 1);
  assert.deepEqual(p.styles.map((s) => s.name).sort(), ['Flood', 'Later', 'Wall pack']);
  assert.ok(p.lots.includes('Later lot'));
});
console.log(`\n${passed} tests passed`);
