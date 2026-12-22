// Backup file, add-only restore, and the change history behind "Recent changes".
// Pure logic: no DOM, no storage. Tested by tests/test-backup.mjs. History is stored by js/history.js.
//
// Nothing here changes the survey format (see js/logic.js): history lives in its own database.
//
// History entry: { t, title, items: [item] }
// Item: { op: 'survey-del', pid, project }                    the whole survey as it was
//       { op: 'pin-del' | 'pin-edit', pid, pin, styles }      the pin as it was, plus the styles it used
//       { op: 'setup', pid, name, styles, lots }              name, styles and lots as they were
import { migrateProject, plural, summaryText, fmtTime, PALETTE } from './logic.js';

export const HISTORY_DAYS = 30;
export const HISTORY_MAX = 20;
const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function localDate(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------------- Backup file ----------------

export function buildBackup(projects, t = Date.now()) {
  return { app: 'gps-site-survey', backup: 1, exported: new Date(t).toISOString(), projects };
}

// The one file per survey kept in OneDrive: readable at the top, and everything needed to carry on underneath.
// It is also a normal backup file, so "Restore from file" can open it.
export function buildCurrentState(project, changes = [], finishedAt = null, t = Date.now()) {
  return {
    app: 'gps-site-survey',
    survey: project.name,
    saved: fmtTime(t),
    finished: finishedAt,
    currentState: summaryText(project).split('\n'),
    recentChanges: changes.slice(0, HISTORY_MAX).map((e) => `${fmtTime(e.t)}: ${e.title}`),
    projects: [project],
  };
}

// Surveys inside a backup file: the all-surveys file, a single survey, or a plain list. Null if it is neither.
export function readBackup(data) {
  const list = data && Array.isArray(data.projects) ? data.projects : Array.isArray(data) ? data : [data];
  const ok = list.filter((p) => p && p.id && Array.isArray(p.pins) && Array.isArray(p.styles));
  return ok.length || (data && data.app === 'gps-site-survey') ? ok.map((p) => migrateProject(clone(p))) : null;
}

export function needsBackup(projects) {
  return projects.some((p) => p.pins.length && p.changesSinceBackup > 0);
}

// Add-only restore. Missing surveys are added; surveys already here only gain pins (and the styles and lots those
// pins use) that they lack. Nothing here is changed or removed. Mutates `projects`.
export function mergeBackup(projects, incoming) {
  const out = { surveys: 0, pins: 0 };
  for (const src of incoming) {
    const here = projects.find((p) => p.id === src.id);
    if (!here) {
      projects.push({ ...clone(src), changesSinceBackup: 0 });
      out.surveys++;
      continue;
    }
    const have = new Set(here.pins.map((p) => p.id));
    const add = src.pins.filter((p) => !have.has(p.id));
    for (const pin of add) putPin(here, clone(pin), src.styles);
    if (add.length) { bumpProject(here); out.pins += add.length; }
  }
  return out;
}

function bumpProject(p) {
  p.updated = Date.now();
  p.changesSinceBackup = (p.changesSinceBackup || 0) + 1;
}

// Put a pin into a survey, bringing along any style or lot it needs. Replaces a pin with the same id.
function putPin(p, pin, styles) {
  for (const it of pin.items) {
    if (p.styles.some((s) => s.id === it.s)) continue;
    const def = styles.find((s) => s.id === it.s);
    if (!def) continue;
    // A style with the same name, heads and lamp is the same thing under another id.
    const twin = p.styles.find((s) => s.name.toLowerCase() === def.name.toLowerCase() && s.heads === def.heads && (s.lamp || '') === (def.lamp || ''));
    if (twin) it.s = twin.id;
    else p.styles.push({ ...clone(def), color: def.color || PALETTE[p.styles.length % PALETTE.length] });
  }
  if (!p.lots.includes(pin.lot)) p.lots.push(pin.lot);
  const i = p.pins.findIndex((x) => x.id === pin.id);
  if (i >= 0) p.pins[i] = pin;
  else {
    if (p.pins.some((x) => x.n === pin.n)) pin.n = Math.max(p.nextN, ...p.pins.map((x) => x.n + 1));
    p.pins.push(pin);
    p.pins.sort((a, b) => a.n - b.n);
  }
  p.nextN = Math.max(p.nextN, pin.n + 1);
}

// ---------------- History ----------------

const setupOf = (p) => ({ name: p.name, styles: p.styles, lots: p.lots });

// Compare the surveys before and after a save. Returns an entry, or null when nothing was edited or deleted
// (new surveys, pins, styles and lots are not listed: there is nothing to get back).
export function diffProjects(before, after, t = Date.now()) {
  const items = [];
  const names = [];
  for (const old of before) {
    const now = after.find((p) => p.id === old.id);
    if (!now) {
      items.push({ op: 'survey-del', pid: old.id, project: clone(old) });
      names.push(`Deleted survey ${old.name} (${plural(old.pins.length, 'pin')})`);
      continue;
    }
    const pins = [];
    const byId = new Map(now.pins.map((p) => [p.id, p]));
    for (const pin of old.pins) {
      const cur = byId.get(pin.id);
      if (cur && same(cur, pin)) continue;
      const used = new Set(pin.items.map((it) => it.s));
      pins.push({ op: cur ? 'pin-edit' : 'pin-del', pid: old.id, pin: clone(pin), styles: clone(old.styles.filter((s) => used.has(s.id))) });
    }
    if (pins.length) {
      const word = pins.every((x) => x.op === 'pin-del') ? 'Deleted' : 'Changed';
      names.push(`${word} ${pins.length === 1 ? `pin #${pins[0].pin.n}` : plural(pins.length, 'pin')} in ${now.name}`);
      items.push(...pins);
    }
    const styleChanged = old.styles.some((s) => { const c = now.styles.find((x) => x.id === s.id); return !c || !same(c, s); });
    const lotGone = old.lots.some((l) => !now.lots.includes(l));
    if (old.name !== now.name || styleChanged || lotGone) {
      items.push({ op: 'setup', pid: old.id, ...clone(setupOf(old)) });
      names.push(`Edited survey setup of ${old.name}`);
    }
  }
  return items.length ? { t, title: names.join('; '), items } : null;
}

// Put the items of an entry back the way they were. Mutates `projects`.
// Returns how many were put back and how many could not be (their survey is gone).
export function undoEntry(projects, entry) {
  let done = 0;
  let missing = 0;
  const touched = new Set();
  for (const it of entry.items) {
    let p = projects.find((x) => x.id === it.pid);
    if (it.op === 'survey-del') {
      if (!p) { p = migrateProject(clone(it.project)); projects.push(p); done++; touched.add(p); }
      continue;
    }
    if (!p) { missing++; continue; }
    if (it.op === 'setup') {
      p.name = it.name;
      for (const s of it.styles) {
        const c = p.styles.find((x) => x.id === s.id);
        if (c) { for (const k of Object.keys(c)) delete c[k]; Object.assign(c, clone(s)); } else p.styles.push(clone(s));
      }
      for (const l of it.lots) if (!p.lots.includes(l)) p.lots.push(l); // lots added since are kept: pins may use them
    } else putPin(p, clone(it.pin), it.styles);
    done++;
    touched.add(p);
  }
  touched.forEach(bumpProject);
  return { done, missing };
}
