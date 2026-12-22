// How a fixture style is drawn: a small picture plus labels, so two styles can be told apart at a glance.
// Strings only (no DOM), so it can be tested. The words come from styleCard in logic.js.
import { lampLabel, plural } from './logic.js';

const esc = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
const LAMP_CLASS = { LED: 'led', 'LED bulb': 'led-bulb', 'LED retrofit': 'led-retro', MH: 'mh', HPS: 'hps' };
export const lampClass = (lamp) => LAMP_CLASS[lamp] || 'other';

const H = 64; // drawing height; the ground is at 60
const GROUND = 60;
const FULL = 40; // a 40ft pole fills the drawing

// Pole height in drawing units: to scale up to 40ft, never too short to see.
export function poleUnits(ft) {
  return ft ? Math.max(9, Math.min(ft, FULL) / FULL * 48) : 28;
}

const box = (x, y, w = 12, h = 7) => `<rect class="lampbox" x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5"/>`;

function pole(c) {
  const top = GROUND - poleUnits(c.height);
  const n = c.heads;
  let s = `<path class="ground" d="M8 ${GROUND}H40"/><path class="pole${c.height ? '' : ' unknown'}" d="M24 ${GROUND}V${top}"/>`;
  if (c.postTop && n === 1) return s + box(17, top - 8, 14, 8); // one box sitting on top
  const pairs = Math.min(3, Math.floor(n / 2));
  if (n === 1) s += `<path class="arm" d="M24 ${top + 1}H34"/>${box(31, top - 3)}`;
  for (let i = 0; i < pairs; i++) {
    const y = top + 1 + i * 9;
    s += `<path class="arm" d="M12 ${y}H36"/>${box(4, y - 4)}${box(32, y - 4)}`;
  }
  if (n > 1 && n % 2) s += box(18, top - 9);
  return s;
}

const WALL = '<path class="wall" d="M9 8V60"/>';
const PICTURES = {
  wallbox: () => `${WALL}<path class="arm" d="M9 34H20"/>${box(18, 26, 18, 15)}`,
  wall: () => `${WALL}<path class="lampbox" d="M10 22H26L36 42H10Z"/>`,
  flood: () => `<path class="arm" d="M14 50V40L22 34"/><path class="ground" d="M6 50H22"/><g transform="rotate(-28 28 28)">${box(18, 19, 20, 15)}</g>`,
  spot: () => '<path class="arm" d="M14 50V40L22 34"/><path class="ground" d="M6 50H22"/><path class="lampbox" d="M18 30L34 14L40 26L26 38Z"/>',
  canopy: () => `<path class="wall" d="M4 16H44"/>${box(12, 18, 24, 10)}`,
  bollard: () => `<path class="ground" d="M8 ${GROUND}H40"/><path class="pole" d="M24 ${GROUND}V40"/>${box(18, 30, 12, 11)}`,
  other: () => box(10, 24, 28, 18),
};

export function styleSvg(c) {
  const draw = c.kind === 'pole' ? pole(c) : (PICTURES[c.kind] || PICTURES.other)();
  return `<svg class="fig ${lampClass(c.lamp)}" viewBox="0 0 48 ${H}" aria-hidden="true">${draw}</svg>`;
}

// Labels under the title. Lamp type first, always in its own colour.
export function tagsHtml(c) {
  return [c.lamp ? `<i class="tag ${lampClass(c.lamp)}">${esc(c.lamp)}</i>` : '',
    c.heads > 1 ? `<i class="tag">${plural(c.heads, 'head')}</i>` : '',
    c.watts ? `<i class="tag">${esc(c.watts)}</i>` : '',
    ...c.notes.map((n) => `<i class="tag">${esc(n)}</i>`)].join('');
}

export function cardInner(c) {
  const tags = tagsHtml(c);
  return `<span class="sc-main"><span class="sc-title">${esc(c.title)}</span>${tags ? `<span class="sc-tags">${tags}</span>` : ''}</span>` +
    `<span class="sc-fig">${styleSvg(c)}${c.height ? `<b>${c.height}ft</b>` : ''}</span>`;
}

export const lampButtons = (attr, on) => ['LED', 'LED bulb', 'LED retrofit', 'MH', 'HPS']
  .map((l) => `<button type="button" ${attr(l)} class="${on === l ? 'on' : ''}">${esc(lampLabel(l))}</button>`).join('');
