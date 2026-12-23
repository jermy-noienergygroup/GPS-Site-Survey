// Pure logic: no DOM, no Leaflet. Shared by the app, the PDF builder and tests/test-logic.mjs.
//
// Data format (schema 2)
// Project: { schema, id, name, created, updated, styles[], lots[], curLot, pins[], nextN,
//            lastBackup, changesSinceBackup, ledTypes (true once LED bulb and retrofit are told apart) }
// Style:   { id, name, color, heads (the usual number per unit, >=1), lamp (one of LAMPS | other text | '') }
// Pin:     { id, n, kind ('fixture' | 'photo'), t, lat, lng, acc, lot, items: [{ s: styleId, q }], watt, height,
//            cond, notes, photoFlag, photos: [{ name, t }], moved, odd: { q, lamp } | null }
// A 'photo' pin (photo spot) marks where photos or notes were taken; it has no fixtures and is left out of counts.
// An item can carry its own head count, `h` (per unit). Without it the style's usual count applies.
// `odd` = heads on this pin whose lamp differs from the style's lamp (e.g. 1 MH head on an LED pole).

export const SCHEMA = 2;
export const FT_PER_M = 3.28084;
// 'LED' means a full LED fixture (nothing to replace). A bulb or a retrofit kit in an older fixture is its own type.
export const LAMPS = ['LED', 'LED bulb', 'LED retrofit', 'MH', 'HPS', 'Fluorescent'];
export const lampLabel = (l) => (l === 'LED' ? 'LED fixture' : l);

export const PALETTE = [
  '#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4',
  '#f032e6', '#9a6324', '#469990', '#808000', '#000075', '#e6a700',
];

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function toFt(m) {
  return Math.round(m * FT_PER_M);
}

export function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// Distance in metres between two lat/lng points (haversine).
export function distanceM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ---------------- Project and styles ----------------

// Best guess of heads per unit and lamp type from a style name like "38ft Round Pole 2 Head LED".
export function guessStyleMeta(name) {
  const n = String(name || '');
  const m = n.match(/(\d+)\s*-?\s*(?:(?:square|round|shoebox|cobra|flood|spot|small|large)\s+)?(head|heads|hd|lamp|lamps|bulb|bulbs)\b/i) ||
    n.match(/\b(single|double|twin|triple|quad)\b/i);
  let heads = 1;
  if (m) {
    const words = { single: 1, double: 2, twin: 2, triple: 3, quad: 4 };
    heads = words[m[1].toLowerCase()] || parseInt(m[1], 10) || 1;
  }
  let lamp = '';
  const noCounts = n.replace(/\d+\s*-?\s*bulbs?\b/gi, ' '); // "2 bulb" is a count, not a lamp type
  if (/\bLED\b/i.test(n) && /\b(?:bulbs?|tubes?|T5(?:HO)?|T8|T12)\b/i.test(noCounts)) lamp = 'LED bulb'; // LED tubes in an older fixture
  else if (/\bretro\s*-?\s*fit(?:s|ted)?\b/i.test(n)) lamp = 'LED retrofit';
  else if (/\bLED\b/i.test(n)) lamp = 'LED';
  else if (/\bMH\b|metal\s*halide/i.test(n)) lamp = 'MH';
  else if (/\bfluor\w*|\bT5(?:HO)?\b|\bT8\b|\bT12\b/i.test(n)) lamp = 'Fluorescent';
  else if (/\bHPS\b|high\s*pressure\s*sodium/i.test(n)) lamp = 'HPS';
  return { heads: Math.max(1, Math.min(heads, 12)), lamp };
}

export function newProject(name, styleDefs = [], lotNames = []) {
  const p = {
    schema: SCHEMA,
    id: uid(),
    name: String(name || '').trim() || 'Untitled survey',
    created: Date.now(),
    updated: Date.now(),
    styles: [],
    lots: [],
    curLot: null,
    pins: [],
    nextN: 1,
    lastBackup: null,
    changesSinceBackup: 0,
    ledTypes: true,
  };
  for (const d of styleDefs) {
    if (typeof d === 'string') addStyle(p, d);
    else addStyle(p, d.name, d);
  }
  lotNames.map((l) => l.trim()).filter(Boolean).forEach((l) => addLot(p, l));
  if (!p.lots.length) addLot(p, 'Main lot');
  p.curLot = p.lots[0];
  return p;
}

export function addStyle(project, name, meta = {}) {
  const n = String(name || '').trim();
  if (!n) return null;
  const existing = project.styles.find((s) => s.name.toLowerCase() === n.toLowerCase());
  if (existing) return existing;
  const guess = guessStyleMeta(n);
  const style = {
    id: uid(),
    name: n,
    color: PALETTE[project.styles.length % PALETTE.length],
    heads: clampHeads(meta.heads ?? guess.heads),
    lamp: meta.lamp !== undefined ? String(meta.lamp).trim() : guess.lamp,
  };
  project.styles.push(style);
  return style;
}

// ---------------- Cards ----------------

// Details that move from a style's name to the small line on its card. Display only: the saved name never changes.
// How fixtures are usually described: size, heads or bulbs, bulb type, mounting style. For example
// "30ft square pole, 2 square head shoebox, MH, right angle arm" or "8ft, 2bulb, fluorescent fixture, surface mount".
const HEAD_WORDS = /\b(?:\d+\s*-?\s*(?:heads?|hd|lamps?|bulbs?)|single|double|twin|triple|quad)\b(?:\s*-?\s*heads?\b)?/gi;
const SHAPED_HEADS = /\b\d+\s*-?\s*((?:square|round|shoebox|cobra|flood|spot|small|large)\s+)heads?\b/gi; // the shape stays in the name
const LAMP_WORDS = /\bLED\b(?:\s*fixtures?\b)?|\bMH\b|\bHPS\b|\bmetal\s*halide\b|\bhigh\s*pressure\s*sodium\b|\bfluor\w*/gi;
const LED_KIND_WORDS = { 'LED bulb': /\bbulbs?\b/gi, 'LED retrofit': /\bretro\s*-?\s*fit(?:s|ted)?\b/gi };

const HEIGHT = /\b(\d+(?:\.\d+)?)\s*-?\s*(?:ft\b|feet\b|foot\b|')/i;
const WATTS = /\b(\d+)\s*-?\s*w(?:atts?)?\b/i;
const PANEL = /\b([124])\s*x\s*([1248])\b/i; // 2x4, 2x2, 1x4
const MOUNTS = [
  [/\bsurface\s*mount(?:ed)?\b/i, 'Surface mount'], [/\bwall\s*mount(?:ed)?\b/i, 'Wall mount'], [/\bceiling\s*mount(?:ed)?\b/i, 'Ceiling mount'],
  [/\bpole\s*mount(?:ed)?\b/i, 'Pole mount'], [/\brecessed(?:\s*mount(?:ed)?)?\b/i, 'Recessed'], [/\bpendant(?:\s*mount(?:ed)?)?\b/i, 'Pendant'],
  [/\b(?:suspended|hanging|chain\s*(?:hung|mount(?:ed)?))\b/i, 'Hanging'], [/\bright\s*angle(?:\s*arms?)?\b/i, 'Right angle arm'],
  [/\bstraight\s*arms?\b/i, 'Straight arm'], [/\bbull\s*horns?\b/i, 'Bullhorn'], [/\bslip\s*fitt?ers?\b/i, 'Slip fitter'],
  [/\byoke(?:\s*mount)?\b/i, 'Yoke'], [/\btrunnion(?:\s*mount)?\b/i, 'Trunnion'], [/\bknuckle(?:\s*mount)?\b/i, 'Knuckle'], [/\bpost\s*top\b/i, 'Post top'],
];
const NOTE_WORDS = [[/\bflood\s*(?:lights?)?\b/i, 'Flood'], [/\bspot\s*(?:lights?)?\b/i, 'Spot']]; // add more here

const tidy = (s) => s.replace(/\(\s*\)/g, ' ').replace(/(?:\s*,)+\s*/g, ', ').replace(/\s+/g, ' ').replace(/^[\s,\-/·.]+|[\s,\-/·.]+$/g, '');

// { title, lamp, details[] } plus the same details as separate parts: "38ft Round Pole 2 Head LED" -> Round Pole / LED / 2 heads, 38ft
export function styleCard(style) {
  let t = style.name;
  const take = (re, label) => {
    const m = t.match(re);
    if (!m) return [];
    t = t.replace(re, ' ');
    return [label(m)];
  };
  if (style.lamp) t = t.replace(LAMP_WORDS, ' '); // no lamp set: leave the word where it can be seen
  t = t.replace(SHAPED_HEADS, '$1').replace(HEAD_WORDS, ' ');
  if (LED_KIND_WORDS[style.lamp]) t = t.replace(LED_KIND_WORDS[style.lamp], ' ');
  const height = take(HEIGHT, (m) => `${m[1]}ft`);
  const watts = take(WATTS, (m) => `${m[1]}W`);
  const panel = take(PANEL, (m) => `${m[1]}x${m[2]}`);
  const beforeMount = tidy(t);
  let mounts = MOUNTS.flatMap(([re, label]) => take(re, () => label));
  if (!/[a-z]/i.test(tidy(t))) { t = beforeMount; mounts = []; } // the mounting style is the only name it has
  const beforeNotes = tidy(t);
  let notes = NOTE_WORDS.flatMap(([re, label]) => take(re, () => label));
  let title = tidy(t);
  if (!/[a-z]/i.test(title)) { title = beforeNotes; notes = []; } // the note is the only name it has
  const parts = {
    heads: style.heads || 1,
    height: height.length ? parseFloat(height[0]) : null, watts: watts[0] || '', notes, mounts,
    panel: panel[0] || '', unit: styleUnit(style),
  };
  if (!/[a-z]/i.test(title)) return { ...parts, title: style.name, lamp: style.lamp || '', details: [], watts: '', notes: [], mounts: [], panel: '' };
  return {
    ...parts,
    title: title[0].toUpperCase() + title.slice(1),
    lamp: style.lamp || '',
    details: [...height, ...panel, style.heads > 1 ? plural(style.heads, parts.unit) : '', ...watts, ...notes, ...mounts].filter(Boolean),
  };
}

// Cards for every style in a survey, by style id. Two that would look the same keep their full names.
export function styleCards(project) {
  const cards = new Map(project.styles.map((s) => [s.id, styleCard(s)]));
  const look = (c) => [c.title.toLowerCase(), c.lamp, ...c.details].join('|');
  const seen = new Map();
  for (const c of cards.values()) seen.set(look(c), (seen.get(look(c)) || 0) + 1);
  for (const s of project.styles) {
    const c = cards.get(s.id);
    if (seen.get(look(c)) > 1) cards.set(s.id, { ...c, title: s.name });
  }
  return cards;
}

// Poles vary by how many heads they carry, so their - / + buttons count heads. Everything else counts pieces.
export function countsHeads(style) {
  return !!style && /\bpoles?\b/i.test(style.name);
}

// What the count on a fixture is called: "2bulb" in the name means bulbs, everything else is heads.
export function styleUnit(style) {
  const n = style ? style.name : '';
  return /\d+\s*-?\s*bulbs?\b/i.test(n) && !/\bheads?\b/i.test(n) ? 'bulb' : 'head';
}
// The word for a whole pin: bulbs only when everything on it is counted in bulbs.
export function pinUnit(project, pin) {
  return pin.items.length && pin.items.every((it) => styleUnit(styleById(project, it.s)) === 'bulb') ? 'bulb' : 'head';
}

// Heads per unit for one item on a pin.
export function itemHeads(project, it) {
  return it.h || (styleById(project, it.s) || { heads: 1 }).heads;
}

export function clampHeads(h) {
  const v = Math.round(Number(h));
  return Number.isFinite(v) ? Math.max(1, Math.min(v, 12)) : 1;
}

export function addLot(project, name) {
  const n = String(name || '').trim();
  if (!n) return null;
  if (!project.lots.includes(n)) project.lots.push(n);
  return n;
}

// Bring any saved project (schema 1 or 2) up to the current format. Returns the same object.
// Schema 1 had no heads/lamp on styles and no odd-lamp field on pins.
export function migrateProject(p) {
  if (!p || typeof p !== 'object') return p;
  if (!Array.isArray(p.styles)) p.styles = [];
  if (!Array.isArray(p.pins)) p.pins = [];
  if (!Array.isArray(p.lots) || !p.lots.length) p.lots = ['Main lot'];
  for (const s of p.styles) {
    if (s.heads === undefined || s.lamp === undefined) {
      const g = guessStyleMeta(s.name);
      if (s.heads === undefined) { s.heads = g.heads; s.headsGuessed = true; }
      if (s.lamp === undefined) s.lamp = g.lamp;
    }
    s.heads = clampHeads(s.heads);
    // Once only: surveys from before the split had plain LED for all three. The name says which one it is.
    if (!p.ledTypes && s.lamp === 'LED' && guessStyleMeta(s.name).lamp.startsWith('LED ')) s.lamp = guessStyleMeta(s.name).lamp;
  }
  p.ledTypes = true;
  for (const pin of p.pins) {
    if (pin.odd === undefined) pin.odd = null;
    if (pin.kind !== 'fixture' && pin.kind !== 'photo') pin.kind = pin.items && pin.items.length ? 'fixture' : 'photo';
    if (!Array.isArray(pin.photos)) pin.photos = [];
    if (!Array.isArray(pin.items)) pin.items = [];
    for (const k of ['watt', 'height', 'cond', 'notes']) if (typeof pin[k] !== 'string') pin[k] = pin[k] ? String(pin[k]) : '';
    for (const it of pin.items) if (it.h !== undefined) it.h = clampHeads(it.h);
    if (!p.lots.includes(pin.lot)) p.lots.push(pin.lot || 'Main lot');
  }
  if (!p.curLot || !p.lots.includes(p.curLot)) p.curLot = p.lots[0];
  if (!p.nextN) p.nextN = p.pins.reduce((m, x) => Math.max(m, x.n || 0), 0) + 1;
  if (p.changesSinceBackup === undefined) p.changesSinceBackup = p.lastBackup ? 0 : p.pins.length;
  if (!p.updated) p.updated = p.created || Date.now();
  p.schema = SCHEMA;
  return p;
}

export function isPhotoSpot(pin) {
  return pin.kind === 'photo';
}

export function fixturePins(project) {
  return project.pins.filter((p) => !isPhotoSpot(p));
}

export function styleById(project, id) {
  return project.styles.find((x) => x.id === id) || null;
}

export function styleName(project, id) {
  const s = styleById(project, id);
  return s ? s.name : '(deleted style)';
}

export function pinQty(pin) {
  return pin.items.reduce((a, it) => a + it.q, 0);
}

export function pinHeads(project, pin) {
  return pin.items.reduce((a, it) => a + it.q * itemHeads(project, it), 0);
}

// True when this pin's head count differs from the style's usual one, so it has to be spelled out.
function ownHeads(project, it) {
  const st = styleById(project, it.s);
  return !!it.h && !!st && it.h !== st.heads;
}

// Show a pin's head total? Not when it equals the pieces, or when the item's own text already says it.
export function needsHeadTotal(project, pin) {
  return pinHeads(project, pin) !== pinQty(pin) && !(pin.items.length === 1 && pin.items[0].q === 1 && ownHeads(project, pin.items[0]));
}

// "2pcs, Shoebox. 1pcs, Flood" for one pin.
export function pinItemsText(project, pin) {
  return pin.items.map((it) => `${it.q}pcs, ${styleName(project, it.s)}${ownHeads(project, it) ? ` (${plural(it.h, styleUnit(styleById(project, it.s)))}${it.q > 1 ? ' each' : ''})` : ''}`).join('. ');
}

export function oddText(project, pin) {
  if (!pin.odd || !pin.odd.q) return '';
  const base = pin.items.length ? styleById(project, pin.items[0].s) : null;
  const baseLamp = base && base.lamp ? ` (style is ${lampLabel(base.lamp)})` : '';
  return `${plural(pin.odd.q, pinUnit(project, pin))} ${lampLabel(pin.odd.lamp) || 'different lamp'}${baseLamp}`;
}

// ---------------- Counting ----------------

// Count per style for a set of pins. Rows follow the project's style order.
// Row: { styleId, name, qty, pins, heads, watts: [{ w, qty }], byHeads: [{ h, qty }] }
// byHeads is filled only when the same style was found with different head counts.
export function tally(project, pins) {
  const rows = new Map();
  for (const pin of pins) {
    for (const it of pin.items) {
      if (!rows.has(it.s)) {
        rows.set(it.s, { styleId: it.s, name: styleName(project, it.s), qty: 0, pins: 0, heads: 0, unit: styleUnit(styleById(project, it.s)), watts: new Map(), byHeads: new Map() });
      }
      const r = rows.get(it.s);
      r.qty += it.q;
      r.pins += 1;
      const h = itemHeads(project, it);
      r.heads += it.q * h;
      r.byHeads.set(h, (r.byHeads.get(h) || 0) + it.q);
      const w = (pin.watt || '').trim();
      if (w) r.watts.set(w, (r.watts.get(w) || 0) + it.q);
    }
  }
  const order = project.styles.map((s) => s.id);
  return [...rows.values()]
    .sort((a, b) => {
      const ia = order.indexOf(a.styleId);
      const ib = order.indexOf(b.styleId);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    })
    .map((r) => ({ ...r, watts: [...r.watts.entries()].map(([w, qty]) => ({ w, qty })),
      byHeads: r.byHeads.size > 1 ? [...r.byHeads.entries()].sort((a, b) => a[0] - b[0]).map(([h, qty]) => ({ h, qty })) : [] }));
}

// Heads per lamp type, with each pin's odd heads moved from the style's lamp to the odd lamp.
// Returns [{ lamp, qty }] in LAMPS order, then others, then 'Lamp not set'.
export function lampCounts(project, pins) {
  const m = new Map();
  const add = (lamp, q) => { const k = lamp || 'Lamp not set'; m.set(k, (m.get(k) || 0) + q); };
  for (const pin of pins) {
    pin.items.forEach((it) => {
      const st = styleById(project, it.s);
      add(st ? st.lamp : '', it.q * itemHeads(project, it));
    });
    if (pin.odd && pin.odd.q > 0 && pin.items.length) {
      const st = styleById(project, pin.items[0].s);
      const baseHeads = pin.items[0].q * itemHeads(project, pin.items[0]);
      const q = Math.min(pin.odd.q, baseHeads);
      add(st ? st.lamp : '', -q);
      add(pin.odd.lamp, q);
    }
  }
  // Lamp type is optional: heads with no lamp set are left out of this breakdown (they stay in the head total).
  const rank = (k) => (LAMPS.includes(k) ? LAMPS.indexOf(k) : 50);
  return [...m.entries()].filter(([k, q]) => q > 0 && k !== 'Lamp not set').sort((a, b) => rank(a[0]) - rank(b[0])).map(([lamp, qty]) => ({ lamp, qty }));
}

export function rowLabel(r) {
  const extra = [];
  if (r.heads !== r.qty) extra.push(plural(r.heads, r.unit));
  if (r.pins !== r.qty) extra.push(plural(r.pins, 'location'));
  return `${r.qty}pcs, ${r.name}${extra.length ? ` (${extra.join(', ')})` : ''}`;
}

// Everything a report needs, computed once. Used by the text summary and the PDF.
export function buildReport(project) {
  const pins = fixturePins(project);
  const spotsAll = project.pins.filter(isPhotoSpot);
  const lotOrder = (l) => project.lots.indexOf(l);
  const lotsUsed = project.lots.filter((l) => pins.some((p) => p.lot === l));
  const sum = (ps, f) => ps.reduce((a, p) => a + f(p), 0);
  const lots = lotsUsed.map((name) => {
    const ps = pins.filter((p) => p.lot === name);
    return { name, pins: ps.length, units: sum(ps, pinQty), heads: sum(ps, (p) => pinHeads(project, p)), rows: tally(project, ps), lamps: lampCounts(project, ps) };
  });
  const sorted = [...pins].sort((a, b) => lotOrder(a.lot) - lotOrder(b.lot) || a.n - b.n);
  const times = project.pins.map((p) => p.t);
  return {
    name: project.name,
    date: times.length ? new Date(Math.min(...times)) : null,
    pinCount: pins.length,
    units: sum(pins, pinQty),
    heads: sum(pins, (p) => pinHeads(project, p)),
    multiLot: lots.length > 1,
    lots,
    rows: tally(project, pins),
    lamps: lampCounts(project, pins),
    bad: sorted.filter((p) => p.cond === 'Out' || p.cond === 'Damaged'),
    mixed: sorted.filter((p) => p.odd && p.odd.q > 0),
    notes: sorted.filter((p) => p.notes),
    photoCount: sum(project.pins, (p) => (p.photos ? p.photos.length : 0)),
    sorted,
    spots: [...spotsAll].sort((a, b) => a.n - b.n),
  };
}

// ---------------- Text summary ----------------

export function fmtTime(t) {
  const d = new Date(t);
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function fmtClock(t) {
  return new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function fmtDate(d) {
  return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}

// Rows as text: a single line when there are few simple styles, bullets otherwise.
function rowsText(rows) {
  if (!rows.length) return ['(nothing pinned)'];
  const simple = rows.length <= 3 && rows.every((r) => r.pins === r.qty && r.heads === r.qty && r.watts.length === 0);
  if (simple) return [rows.map((r) => `${r.qty}pcs, ${r.name}.`).join(' ')];
  const out = [];
  for (const r of rows) {
    out.push(`- ${rowLabel(r)}`);
    for (const x of r.byHeads) out.push(`    - ${x.qty}pcs, ${plural(x.h, r.unit)}`);
    const unknown = r.qty - r.watts.reduce((a, x) => a + x.qty, 0);
    if (r.watts.length) {
      for (const x of r.watts) out.push(`    - ${x.qty}pcs, ${x.w}`);
      if (unknown > 0) out.push(`    - ${unknown}pcs, wattage not noted`);
    }
  }
  return out;
}

function lampsText(lamps, heads) {
  if (!lamps.length) return [];
  if (lamps.length === 1 && lamps[0].qty === heads) return [`Heads: ${heads}pcs, ${lampLabel(lamps[0].lamp)}.`];
  return [`Heads: ${heads}pcs total`, ...lamps.map((l) => `- ${l.qty}pcs, ${lampLabel(l.lamp)}`)];
}

export function spotLine(pin) {
  const parts = [`#${pin.n}`];
  if (pin.notes) parts.push(`"${pin.notes}"`);
  if (pin.photos && pin.photos.length) parts.push(`photos: ${pin.photos.map((p) => p.name).join(', ')}`);
  return parts.join(' | ');
}

export function pinDetailLine(project, pin) {
  const parts = [`#${pin.n}`, pinItemsText(project, pin) || '(no fixture)'];
  const h = pinHeads(project, pin);
  if (needsHeadTotal(project, pin)) parts.push(plural(h, pinUnit(project, pin)));
  if (pin.odd && pin.odd.q) parts.push(oddText(project, pin));
  if (pin.watt) parts.push(pin.watt);
  if (pin.height) parts.push(`height ${pin.height}`);
  if (pin.cond) parts.push(pin.cond);
  if (pin.notes) parts.push(`"${pin.notes}"`);
  if (pin.photos && pin.photos.length) parts.push(`photos: ${pin.photos.map((p) => p.name).join(', ')}`);
  else if (pin.photoFlag) parts.push('photo taken (not matched yet)');
  return parts.join(' | ');
}

// Full text summary in the pcs-first house style.
export function summaryText(project) {
  const r = buildReport(project);
  const lines = [project.name];
  if (r.pinCount || r.spots.length) {
    lines.push(`Surveyed ${fmtDate(r.date)}, ${plural(r.pinCount, 'pin')}, ${r.units}pcs, ${plural(r.heads, 'head')}` +
      (r.spots.length ? `, ${plural(r.spots.length, 'photo spot')}` : ''));
  }
  lines.push('');
  if (r.multiLot) {
    for (const lot of r.lots) {
      lines.push(lot.name);
      lines.push(...rowsText(lot.rows));
      lines.push('');
    }
  }
  lines.push(r.multiLot ? 'Totals, all lots' : `Totals${r.lots[0] ? `, ${r.lots[0].name}` : ''}`);
  lines.push(...rowsText(r.rows));
  const lt = lampsText(r.lamps, r.heads);
  if (lt.length) { lines.push(''); lines.push(...lt); }

  const lotTag = (p) => (r.multiLot ? `, ${p.lot}` : '');
  if (r.bad.length) {
    lines.push('', 'Not working or damaged');
    for (const p of r.bad) lines.push(`- #${p.n}${lotTag(p)}: ${pinItemsText(project, p)} (${p.cond})`);
  }
  if (r.mixed.length) {
    lines.push('', 'Mixed lamps');
    for (const p of r.mixed) lines.push(`- #${p.n}${lotTag(p)}: ${oddText(project, p)} on ${pinItemsText(project, p)}`);
  }
  if (r.notes.length) {
    lines.push('', 'Pins with notes');
    for (const p of r.notes) lines.push(`- #${p.n}${lotTag(p)}: "${p.notes}"`);
  }

  if (r.spots.length) {
    lines.push('', 'Photo spots');
    for (const p of r.spots) lines.push(`- ${spotLine(p)}`);
  }

  lines.push('', 'Pin details');
  let cur = null;
  for (const p of r.sorted) {
    if (r.multiLot && p.lot !== cur) { cur = p.lot; lines.push(cur); }
    lines.push(`- ${pinDetailLine(project, p)}`);
  }
  return lines.join('\n');
}

// ---------------- CSV and KML ----------------

function csvCell(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// One row per fixture style per pin, so a spreadsheet SUM on qty or heads gives real counts.
export function toCSV(project) {
  const head = ['pin', 'lot', 'qty', 'style', 'heads_per', 'heads', 'lamp', 'odd_heads', 'odd_lamp', 'lat', 'lng', 'accuracy_ft',
    'time', 'wattage', 'height', 'condition', 'notes', 'photos'];
  const rows = [head];
  for (const p of project.pins) {
    const common = (it, first) => {
      const st = it ? styleById(project, it.s) : null;
      const hp = it ? itemHeads(project, it) : 1;
      return [
        p.n, p.lot, it ? it.q : 0, it ? styleName(project, it.s) : '', it ? hp : '', it ? it.q * hp : 0, st ? lampLabel(st.lamp) : '',
        first && p.odd ? p.odd.q : '', first && p.odd ? lampLabel(p.odd.lamp) : '',
        p.lat.toFixed(7), p.lng.toFixed(7), toFt(p.acc), new Date(p.t).toISOString(),
        p.watt || '', p.height || '', p.cond || '', p.notes || '', (p.photos || []).map((x) => x.name).join(' '),
      ];
    };
    if (!p.items.length) {
      const row = common(null, true);
      if (isPhotoSpot(p)) row[3] = 'Photo spot';
      rows.push(row);
    }
    p.items.forEach((it, i) => rows.push(common(it, i === 0)));
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

function xml(s) {
  return String(s ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

// KML colour is aabbggrr.
function kmlColor(hex) {
  const h = hex.replace('#', '');
  return `ff${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`;
}

export function toKML(project) {
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push('<kml xmlns="http://www.opengis.net/kml/2.2"><Document>');
  out.push(`<name>${xml(project.name)}</name>`);
  for (const s of project.styles) {
    out.push(`<Style id="s${s.id}"><IconStyle><color>${kmlColor(s.color)}</color><scale>1.0</scale>` +
      '<Icon><href>http://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon></IconStyle></Style>');
  }
  out.push('<Style id="empty"><IconStyle><Icon><href>http://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon></IconStyle></Style>');
  for (const lot of project.lots) {
    const pins = project.pins.filter((p) => p.lot === lot);
    if (!pins.length) continue;
    out.push(`<Folder><name>${xml(lot)}</name>`);
    for (const p of pins) {
      const styleRef = p.items.length ? `s${p.items[0].s}` : 'empty';
      const h = pinHeads(project, p);
      const desc = [
        isPhotoSpot(p) ? 'Photo spot' : pinItemsText(project, p) || '(no fixture)',
        h !== pinQty(p) && `Heads: ${h}`,
        p.odd && p.odd.q && `Mixed lamps: ${oddText(project, p)}`,
        p.watt && `Wattage: ${p.watt}`,
        p.height && `Height: ${p.height}`,
        p.cond && `Condition: ${p.cond}`,
        p.notes && `Notes: ${p.notes}`,
        p.photos && p.photos.length && `Photos: ${p.photos.map((x) => x.name).join(', ')}`,
        `GPS accuracy: ±${toFt(p.acc)}ft`,
        `Time: ${fmtTime(p.t)}`,
      ].filter(Boolean).map(xml).join('<br/>');
      const title = isPhotoSpot(p) ? 'Photo spot' : p.items.map((it) => `${it.q}pcs ${styleName(project, it.s)}`).join(', ');
      out.push(`<Placemark><name>#${p.n} ${xml(title)}</name>` +
        `<description><![CDATA[${desc}]]></description><styleUrl>#${styleRef}</styleUrl>` +
        `<Point><coordinates>${p.lng.toFixed(7)},${p.lat.toFixed(7)},0</coordinates></Point></Placemark>`);
    }
    out.push('</Folder>');
  }
  out.push('</Document></kml>');
  return out.join('\n');
}

// ---------------- Layout helpers for the map PDF (pure geometry, tested) ----------------

// Push overlapping circles apart so every number is readable. Points: [{x, y}] (anchors).
// Returns [{x, y}] display positions; each stays as close to its anchor as possible.
export function spreadPoints(points, minDist, iterations = 60) {
  const pos = points.map((p) => ({ x: p.x, y: p.y }));
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (let i = 0; i < pos.length; i++) {
      for (let j = i + 1; j < pos.length; j++) {
        let dx = pos[j].x - pos[i].x;
        let dy = pos[j].y - pos[i].y;
        let d = Math.hypot(dx, dy);
        if (d >= minDist) continue;
        if (d < 1e-6) { dx = Math.cos(i + j); dy = Math.sin(i + j); d = 1; }
        const push = (minDist - d) / 2 + 0.01;
        const ux = dx / d; const uy = dy / d;
        pos[i].x -= ux * push; pos[i].y -= uy * push;
        pos[j].x += ux * push; pos[j].y += uy * push;
        moved = true;
      }
    }
    // Gentle pull back toward anchors keeps the layout honest (skipped in the final passes so overlaps fully clear).
    if (it < iterations - 25) for (let i = 0; i < pos.length; i++) {
      pos[i].x += (points[i].x - pos[i].x) * 0.05;
      pos[i].y += (points[i].y - pos[i].y) * 0.05;
    }
    if (!moved && it >= iterations - 25) break;
    if (!moved) it = Math.max(it, iterations - 26);
  }
  return pos;
}

// Assign each target to a distinct slot, greedily by lowest cost (default: distance).
// Returns the slot index per target (-1 if none left).
export function assignSlots(targets, slots, cost = (t, s) => Math.hypot(t.x - s.x, t.y - s.y)) {
  const pairs = [];
  targets.forEach((t, i) => slots.forEach((s, j) => pairs.push([cost(t, s), i, j])));
  pairs.sort((a, b) => a[0] - b[0]);
  const out = targets.map(() => -1);
  const used = new Set();
  for (const [, i, j] of pairs) {
    if (out[i] !== -1 || used.has(j)) continue;
    out[i] = j;
    used.add(j);
  }
  return out;
}

// ---------------- Photos ----------------

// Link photos picked at export time to pins: by file name if already linked, otherwise by time/GPS.
// photos: [{ name, t, lat?, lng? }] -> [{ ...photo, pinId|null, how }]
export function assignPhotos(photos, project, windowMin = 20) {
  const byName = new Map();
  for (const p of project.pins) for (const ph of p.photos || []) byName.set(ph.name, p.id);
  const rest = photos.filter((ph) => !byName.has(ph.name));
  const matched = new Map(matchPhotos(rest, project.pins, windowMin).map((m) => [m.name + '|' + m.t, m]));
  return photos.map((ph) => (byName.has(ph.name)
    ? { ...ph, pinId: byName.get(ph.name), how: 'linked earlier' }
    : matched.get(ph.name + '|' + ph.t)));
}

// Match photos (from the camera roll) to pins.
// The usual workflow is "drop a pin, then take photos", so the main signal is time: the latest pin at or
// before the photo. GPS only overrides that when the time match is clearly wrong (more than ~165ft away),
// or when no pin is close in time.
// photos: [{name, t, lat?, lng?}]  -> [{name, t, pinId|null, how}]
export const GPS_OVERRIDE_M = 50;
export function matchPhotos(photos, pins, windowMin = 20) {
  const win = windowMin * 60000;
  return photos.map((ph) => {
    const near = pins.filter((p) => Math.abs(p.t - ph.t) <= win);
    const hasGps = Number.isFinite(ph.lat) && Number.isFinite(ph.lng);
    let timePick = null;
    if (near.length) {
      const before = near.filter((p) => p.t <= ph.t).sort((a, b) => b.t - a.t);
      timePick = before[0] || [...near].sort((a, b) => Math.abs(a.t - ph.t) - Math.abs(b.t - ph.t))[0];
    }
    const mins = (p) => { const m = Math.round(Math.abs(p.t - ph.t) / 60000); return m < 1 ? '<1' : m; };
    if (timePick && (!hasGps || distanceM(ph.lat, ph.lng, timePick.lat, timePick.lng) <= GPS_OVERRIDE_M)) {
      return { ...ph, pinId: timePick.id, how: `time, ${mins(timePick)} min apart` };
    }
    if (hasGps) {
      const pool = near.length ? near : pins;
      let best = null;
      let bestD = Infinity;
      for (const p of pool) {
        const d = distanceM(ph.lat, ph.lng, p.lat, p.lng);
        if (d < bestD) { bestD = d; best = p; }
      }
      if (best && (near.length || bestD <= 30)) return { ...ph, pinId: best.id, how: `GPS, ${toFt(bestD)}ft away` };
    }
    return { ...ph, pinId: null, how: 'No pin nearby in time. Pick one below if you know it.' };
  });
}

// ---- Minimal EXIF reader for JPEG: DateTimeOriginal, OffsetTimeOriginal, GPS. ----
// Returns {t?: ms, lat?, lng?}. Anything missing is left out.
export function readExif(buffer) {
  const v = new DataView(buffer);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return {};
  let off = 2;
  while (off + 4 <= v.byteLength) {
    const marker = v.getUint16(off);
    if ((marker & 0xff00) !== 0xff00) return {};
    const len = v.getUint16(off + 2);
    if (marker === 0xffe1 && off + 10 <= v.byteLength &&
        v.getUint32(off + 4) === 0x45786966 /* Exif */) {
      return parseTiff(v, off + 10);
    }
    if (marker === 0xffda) return {}; // start of scan, no EXIF found
    off += 2 + len;
  }
  return {};
}

function parseTiff(v, start) {
  const le = v.getUint16(start) === 0x4949;
  const u16 = (o) => v.getUint16(start + o, le);
  const u32 = (o) => v.getUint32(start + o, le);
  const inRange = (o, n) => start + o + n <= v.byteLength;

  function readIfd(o) {
    const tags = {};
    if (!inRange(o, 2)) return tags;
    const count = u16(o);
    for (let i = 0; i < count; i++) {
      const e = o + 2 + i * 12;
      if (!inRange(e, 12)) break;
      tags[u16(e)] = { type: u16(e + 2), count: u32(e + 4), valOff: e + 8 };
    }
    return tags;
  }
  function ascii(tag) {
    if (!tag) return null;
    const o = tag.count > 4 ? u32(tag.valOff) : tag.valOff;
    if (!inRange(o, tag.count)) return null;
    let s = '';
    for (let i = 0; i < tag.count; i++) {
      const c = v.getUint8(start + o + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  }
  function rationals(tag) {
    if (!tag) return null;
    const o = u32(tag.valOff);
    if (!inRange(o, tag.count * 8)) return null;
    const out = [];
    for (let i = 0; i < tag.count; i++) {
      const den = u32(o + i * 8 + 4);
      out.push(den ? u32(o + i * 8) / den : 0);
    }
    return out;
  }

  const result = {};
  const ifd0 = readIfd(u32(4));
  if (ifd0[0x8769]) {
    const exif = readIfd(u32(ifd0[0x8769].valOff));
    const dt = ascii(exif[0x9003]) || ascii(ifd0[0x0132]);
    const tz = ascii(exif[0x9011]);
    const m = dt && dt.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
    if (m) {
      const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
      const t = tz && /^[+-]\d{2}:\d{2}$/.test(tz) ? Date.parse(iso + tz) : new Date(iso).getTime();
      if (Number.isFinite(t)) result.t = t;
    }
  }
  if (ifd0[0x8825]) {
    const gps = readIfd(u32(ifd0[0x8825].valOff));
    const lat = rationals(gps[2]);
    const lng = rationals(gps[4]);
    const latRef = ascii(gps[1]);
    const lngRef = ascii(gps[3]);
    if (lat && lng && lat.length === 3 && lng.length === 3) {
      let la = lat[0] + lat[1] / 60 + lat[2] / 3600;
      let lo = lng[0] + lng[1] / 60 + lng[2] / 3600;
      if (latRef === 'S') la = -la;
      if (lngRef === 'W') lo = -lo;
      if (la !== 0 || lo !== 0) { result.lat = la; result.lng = lo; }
    }
  }
  return result;
}

export function safeFileName(s) {
  return (s || 'survey').replace(/[^a-z0-9-_ ]/gi, '').trim().replace(/\s+/g, '-') || 'survey';
}
