// How style cards look: one fixed layout for every job, so the eye learns where each keyword is and what its colour means.
//   strip across the top   lamp type, one colour each
//   below it               the fixture's name
//   under the name         size, heads or bulbs, wattage, notes (flood, spot), mounting style, always in that order
// A height has the same colour on every job. Strings only (no DOM), so it can be tested.
// The words come from styleCard in logic.js.
import { LAMPS, lampLabel, plural } from './logic.js';

const esc = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
const LAMP_CLASS = { LED: 'led', 'LED bulb': 'led-bulb', 'LED retrofit': 'led-retro', MH: 'mh', HPS: 'hps', Fluorescent: 'fluor' };
const lampClass = (lamp) => LAMP_CLASS[lamp] || 'other';

// 0 (under 15ft, outline only) to 4 (30ft and up, darkest).
export function heightShade(ft) {
  return ft < 15 ? 0 : ft < 20 ? 1 : ft < 25 ? 2 : ft < 30 ? 3 : 4;
}

export function cardInner(c) {
  const words = [
    c.height ? [`${c.height}ft`, `h${heightShade(c.height)}`] : null,
    c.panel ? [c.panel, 'size'] : null,
    c.heads > 1 ? [plural(c.heads, c.unit), 'heads'] : null,
    c.watts ? [c.watts, ''] : null,
    ...c.notes.map((n) => [n, '']),
    ...c.mounts.map((n) => [n, 'mount']),
  ].filter(Boolean);
  return `<span class="sc-lamp ${lampClass(c.lamp)}">${c.lamp ? esc(c.lamp) : 'Bulb not set'}</span>` +
    `<span class="sc-body"><span class="sc-title">${esc(c.title)}</span>` +
    `${words.length ? `<span class="sc-tags">${words.map(([t, k]) => `<i class="tag big ${k}">${esc(t)}</i>`).join('')}</span>` : ''}</span>`;
}

export const lampTag = (lamp) => (lamp ? `<i class="tag ${lampClass(lamp)}">${esc(lamp)}</i>` : '');

export const lampButtons = (attr, on) => LAMPS
  .map((l) => `<button type="button" ${attr(l)} class="${on === l ? 'on' : ''}">${esc(lampLabel(l))}</button>`).join('');
