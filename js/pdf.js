// Map PDF export.
// Page 1: a poster-style map (NOI branding, numbered pins, shaded lots, photo icons and callouts,
// legend, scale bar, north arrow), drawn on a canvas.
// Then: summary pages, a pin table and photo pages, built as real PDF text with pdf-lib (vendored).
import {
  buildReport, pinItemsText, pinHeads, oddText, rowLabel, plural, toFt, distanceM,
  spreadPoints, assignSlots, fmtTime, fmtDate, styleById, isPhotoSpot, lampLabel,
} from './logic.js';

const BRAND = {
  navy: '#0a2540', blue: '#0071bc', sky: '#5cb0ee', green: '#39b54a', yellow: '#ffd23f',
  tile: '#dbe8f2', paper: '#f6f9fc', ink: '#0a2540', muted: '#4a6074', red: '#d50000',
};
const HEAD = 'Sora, "Helvetica Neue", Arial, sans-serif';
const BODY = 'Figtree, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const TILE_URLS = {
  sat: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  street: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
};
const ATTRIB = { sat: 'Imagery © Esri, Maxar, Earthstar Geographics', street: '© OpenStreetMap contributors' };
const LOT_COLORS = ['#ffb300', '#00acc1', '#8e24aa', '#43a047', '#e53935', '#3949ab', '#f4511e', '#6d4c41'];
const BAD = new Set(['Out', 'Damaged']);
const DPI = 200;
const MERGE_M = 25 / 3.28084; // a photo within 25ft of its pin merges into the pin
const MAX_CALLOUTS = 6;

// ---------------- Small helpers ----------------
function worldX(lng, z) { return ((lng + 180) / 360) * 256 * 2 ** z; }
function worldY(lat, z) {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z;
}
function metresPerWorldPx(lat, z) { return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z; }

function withTimeout(promise, ms, fallback) {
  return Promise.race([promise, new Promise((res) => setTimeout(() => res(fallback), ms))]);
}

function loadImage(url, ms = 9000, cors = true) {
  return new Promise((resolve) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), ms);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = url;
  });
}

async function ensureFonts() {
  if (!document.fonts || !document.fonts.load) return;
  const faces = ['800 40px Sora', '700 40px Sora', '400 30px Figtree', '600 30px Figtree', '700 30px Figtree'];
  await withTimeout(Promise.all(faces.map((f) => document.fonts.load(f).catch(() => null))), 3000, null);
}

function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function wrapCanvas(ctx, text, maxW) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width <= maxW || !line) line = t;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines;
}

// The NOI "light bars" accent: short rounded bars in green and sky blue.
function drawBars(ctx, x, y, scale = 1) {
  const bars = [[40, BRAND.green], [14, BRAND.sky], [26, BRAND.green], [52, BRAND.green], [12, BRAND.sky], [24, BRAND.green]];
  let cx = x;
  for (const [w, c] of bars) {
    roundRect(ctx, cx, y, w * scale, 10 * scale, 5 * scale);
    ctx.fillStyle = c;
    ctx.fill();
    cx += (w + 6) * scale;
  }
  return cx - x;
}

// Simple camera glyph centred at (x, y).
function drawCamera(ctx, x, y, s, color = '#fff') {
  const off = document.createElement('canvas');
  const size = Math.ceil(s * 1.2) + 4;
  off.width = size; off.height = size;
  const o = off.getContext('2d');
  const c = size / 2;
  o.fillStyle = color;
  roundRect(o, c - s * 0.5, c - s * 0.3, s, s * 0.66, s * 0.12); o.fill();
  roundRect(o, c - s * 0.18, c - s * 0.42, s * 0.36, s * 0.16, s * 0.05); o.fill();
  o.globalCompositeOperation = 'destination-out';
  o.beginPath(); o.arc(c, c + s * 0.03, s * 0.2, 0, Math.PI * 2); o.fill();
  o.globalCompositeOperation = 'source-over';
  o.beginPath(); o.arc(c, c + s * 0.03, s * 0.11, 0, Math.PI * 2); o.fill();
  ctx.drawImage(off, x - c, y - c);
}

function line(ctx, x1, y1, x2, y2, color, width, dash = []) {
  ctx.save();
  ctx.setLineDash(dash);
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = width + 4;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.restore();
}

// ---------------- Photos ----------------
// Decode each picked photo once: a small canvas for map callouts and a JPEG for the photo pages.
async function preparePhotos(photos, onProgress) {
  const out = [];
  let i = 0;
  for (const ph of photos) {
    i++;
    if (onProgress) onProgress(`Preparing photos ${i}/${photos.length}`);
    let src = null;
    try {
      src = await createImageBitmap(ph.file, { imageOrientation: 'from-image' });
    } catch {
      const url = URL.createObjectURL(ph.file);
      src = await loadImage(url, 15000, false);
      URL.revokeObjectURL(url);
    }
    if (!src || !src.width) { out.push({ ...ph, ok: false }); continue; }
    const sw = src.width; const sh = src.height;
    const big = Math.min(1, 1400 / Math.max(sw, sh));
    const c = document.createElement('canvas');
    c.width = Math.round(sw * big); c.height = Math.round(sh * big);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
    const small = Math.min(1, 420 / Math.max(sw, sh));
    const t = document.createElement('canvas');
    t.width = Math.round(sw * small); t.height = Math.round(sh * small);
    t.getContext('2d').drawImage(src, 0, 0, t.width, t.height);
    if (src.close) src.close();
    out.push({ ...ph, ok: true, jpeg: new Uint8Array(await blob.arrayBuffer()), thumb: t });
  }
  return out;
}

// ---------------- Page 1: the map poster ----------------
async function drawPoster(project, report, base, photos, logo, onProgress) {
  const pins = project.pins;
  const iconPhotos = photos.filter((p) => p.mapIcon && p.pinId);
  const lats = pins.map((p) => p.lat).concat(iconPhotos.map((p) => p.lat));
  const lngs = pins.map((p) => p.lng).concat(iconPhotos.map((p) => p.lng));
  let minLat = Math.min(...lats); let maxLat = Math.max(...lats);
  let minLng = Math.min(...lngs); let maxLng = Math.max(...lngs);
  const midLat = (minLat + maxLat) / 2;
  const minSpanLat = 80 / 111320;
  const minSpanLng = 80 / (111320 * Math.cos((midLat * Math.PI) / 180));
  if (maxLat - minLat < minSpanLat) { const c = (maxLat + minLat) / 2; minLat = c - minSpanLat / 2; maxLat = c + minSpanLat / 2; }
  if (maxLng - minLng < minSpanLng) { const c = (maxLng + minLng) / 2; minLng = c - minSpanLng / 2; maxLng = c + minSpanLng / 2; }

  const bw0 = worldX(maxLng, 0) - worldX(minLng, 0);
  const bh0 = worldY(minLat, 0) - worldY(maxLat, 0);
  const landscape = bw0 >= bh0;
  const W = landscape ? 11 * DPI : 8.5 * DPI;
  const H = landscape ? 8.5 * DPI : 11 * DPI;
  const M = 60;
  const headH = 230;
  let map; let legend;
  if (landscape) {
    map = { x: M, y: headH + 40, w: W - 2 * M - 640, h: H - headH - 40 - M };
    legend = { x: map.x + map.w + 36, y: map.y, w: 604, h: map.h };
  } else {
    map = { x: M, y: headH + 40, w: W - 2 * M, h: 1280 };
    legend = { x: M, y: map.y + map.h + 36, w: W - 2 * M, h: H - (map.y + map.h + 36) - M };
  }

  // Leave room around the pins for photo callouts at the map edges.
  const fill = photos.some((p) => p.ok) ? 0.66 : 0.84;
  let zc = Math.log2(Math.min((map.w * fill) / bw0, (map.h * fill) / bh0));
  zc = Math.min(zc, 20.5);
  let zt = Math.min(19, Math.ceil(zc));
  let k = 2 ** (zc - zt);
  const cxw = (z) => (worldX(minLng, z) + worldX(maxLng, z)) / 2;
  const cyw = (z) => (worldY(minLat, z) + worldY(maxLat, z)) / 2;
  const tileRange = (z, kk) => {
    const x0 = Math.floor((cxw(z) - map.w / 2 / kk) / 256); const x1 = Math.floor((cxw(z) + map.w / 2 / kk) / 256);
    const y0 = Math.floor((cyw(z) - map.h / 2 / kk) / 256); const y1 = Math.floor((cyw(z) + map.h / 2 / kk) / 256);
    return { x0, x1, y0, y1, n: (x1 - x0 + 1) * (y1 - y0 + 1) };
  };
  let tr = tileRange(zt, k);
  while (tr.n > 160 && zt > 3) { zt -= 1; k *= 2; tr = tileRange(zt, k); }
  const toCanvas = (lat, lng) => ({
    x: map.x + map.w / 2 + (worldX(lng, zt) - cxw(zt)) * k,
    y: map.y + map.h / 2 + (worldY(lat, zt) - cyw(zt)) * k,
  });

  const jobs = [];
  for (let x = tr.x0; x <= tr.x1; x++) {
    for (let y = tr.y0; y <= tr.y1; y++) {
      const max = 2 ** zt;
      if (y < 0 || y >= max) continue;
      jobs.push({ x, y, url: TILE_URLS[base](zt, ((x % max) + max) % max, y) });
    }
  }
  let done = 0;
  const tiles = await Promise.all(jobs.map(async (j) => {
    const img = await loadImage(j.url);
    done++;
    if (onProgress) onProgress(`Loading map ${done}/${jobs.length}`);
    return { ...j, img };
  }));

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Page and header band.
  ctx.fillStyle = BRAND.paper;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = BRAND.navy;
  ctx.fillRect(0, 0, W, headH);
  ctx.fillStyle = BRAND.green;
  ctx.fillRect(0, headH - 8, W, 8);
  let tx = M;
  if (logo) {
    const lh = 150; const lw = lh * ((logo.width / logo.height) || 0.8);
    ctx.drawImage(logo, M, (headH - 8 - lh) / 2, lw, lh);
    tx = M + lw + 40;
  }
  const rightW = 430;
  drawBars(ctx, W - M - 260, 62, 1.2);
  ctx.fillStyle = '#fff';
  ctx.font = `700 34px ${HEAD}`;
  ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
  ctx.fillText('NOI Energy Group', W - M, 140);
  ctx.font = `400 26px ${BODY}`;
  ctx.fillStyle = '#b8cde0';
  ctx.fillText('Exterior lighting survey', W - M, 180);
  ctx.textAlign = 'left';

  // Title: up to two lines, shrinking to fit.
  const titleW = W - tx - rightW - M;
  let ts = 72; let tl = [];
  for (; ts >= 44; ts -= 2) {
    ctx.font = `800 ${ts}px ${HEAD}`;
    tl = wrapCanvas(ctx, project.name, titleW);
    if (tl.length <= 2) break;
  }
  ts = Math.max(ts, 44);
  ctx.font = `800 ${ts}px ${HEAD}`;
  if (tl.length > 2) { tl = tl.slice(0, 2); tl[1] = fitText(ctx, tl[1] + ' …', titleW); }
  ctx.fillStyle = '#fff';
  const subY = 194;
  let ty = subY - 52 - (tl.length - 1) * ts * 1.05;
  for (const l of tl) { ctx.fillText(l, tx, ty); ty += ts * 1.05; }
  let subSize = 30;
  ctx.font = `600 ${subSize}px ${BODY}`;
  ctx.fillStyle = '#cfe0ee';
  const sub = [fmtDate(report.date), plural(report.pinCount, 'pin'), `${report.units}pcs`, plural(report.heads, 'head')]
    .concat(report.spots.length ? [plural(report.spots.length, 'photo spot')] : [])
    .concat(report.photoUsed ? [plural(report.photoUsed, 'photo')] : []).join('   ·   ');
  // Shrink the subtitle to fit rather than cutting it off.
  while (subSize > 20 && ctx.measureText(sub).width > titleW) { subSize -= 1; ctx.font = `600 ${subSize}px ${BODY}`; }
  ctx.fillText(fitText(ctx, sub, titleW), tx, subY);

  // Map background (tiles, or a plain grid when offline).
  const drawMapBackground = (withTiles) => {
    ctx.save();
    roundRect(ctx, map.x, map.y, map.w, map.h, 28);
    ctx.clip();
    ctx.fillStyle = '#e9eef1';
    ctx.fillRect(map.x, map.y, map.w, map.h);
    if (withTiles) {
      for (const t of tiles) {
        if (!t.img) continue;
        ctx.drawImage(t.img, map.x + map.w / 2 + (t.x * 256 - cxw(zt)) * k, map.y + map.h / 2 + (t.y * 256 - cyw(zt)) * k, 256 * k + 0.6, 256 * k + 0.6);
      }
      if (base === 'sat') { ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(map.x, map.y, map.w, map.h); }
    } else {
      ctx.strokeStyle = '#d3dbe0'; ctx.lineWidth = 2;
      for (let gx = map.x; gx < map.x + map.w; gx += 100) { ctx.beginPath(); ctx.moveTo(gx, map.y); ctx.lineTo(gx, map.y + map.h); ctx.stroke(); }
      for (let gy = map.y; gy < map.y + map.h; gy += 100) { ctx.beginPath(); ctx.moveTo(map.x, gy); ctx.lineTo(map.x + map.w, gy); ctx.stroke(); }
    }
    ctx.restore();
  };
  let imagery = tiles.some((t) => t.img);
  drawMapBackground(imagery);
  if (imagery) { try { ctx.getImageData(map.x + 5, map.y + 5, 1, 1); } catch { imagery = false; drawMapBackground(false); } }

  ctx.save();
  roundRect(ctx, map.x, map.y, map.w, map.h, 28);
  ctx.clip();

  // Lot areas.
  const lotColor = (l) => LOT_COLORS[project.lots.indexOf(l) % LOT_COLORS.length];
  const showLots = report.lots.length > 1;
  const r = pins.length > 150 ? 15 : pins.length > 60 ? 19 : 22;
  const anchors = pins.map((p) => toCanvas(p.lat, p.lng));
  const labels = [];
  if (showLots) {
    const pad = 46;
    for (const lot of report.lots.map((l) => l.name)) {
      const pts = pins.map((p, i) => (p.lot === lot ? [anchors[i].x, anchors[i].y] : null)).filter(Boolean);
      const h = hull(pts);
      const off = document.createElement('canvas');
      off.width = W; off.height = H;
      const o = off.getContext('2d');
      o.fillStyle = lotColor(lot); o.strokeStyle = lotColor(lot);
      o.lineJoin = 'round'; o.lineCap = 'round'; o.lineWidth = pad * 2;
      o.beginPath();
      h.forEach(([x, y], i) => (i ? o.lineTo(x, y) : o.moveTo(x, y)));
      if (h.length === 1) o.lineTo(h[0][0] + 0.1, h[0][1]);
      if (h.length > 2) o.closePath();
      o.stroke();
      if (h.length > 2) o.fill();
      ctx.globalAlpha = 0.3;
      ctx.drawImage(off, 0, 0);
      ctx.globalAlpha = 1;
      const top = h.reduce((a, b) => (b[1] < a[1] ? b : a), h[0]);
      const bottom = h.reduce((a, b) => (b[1] > a[1] ? b : a), h[0]);
      labels.push({ text: lot, x: h.reduce((a, b) => a + b[0], 0) / h.length, top: top[1] - pad - 6, bottom: bottom[1] + pad + 70, color: lotColor(lot) });
    }
  }

  // Pin positions: nudge overlapping pins apart; the exact spot keeps a small dot and a short line.
  const shown = spreadPoints(anchors, r * 2 + 8);
  const pinPos = new Map(pins.map((p, i) => [p.id, shown[i]]));
  let nudged = 0;
  pins.forEach((p, i) => {
    if (Math.hypot(shown[i].x - anchors[i].x, shown[i].y - anchors[i].y) > 3) {
      nudged++;
      line(ctx, anchors[i].x, anchors[i].y, shown[i].x, shown[i].y, BRAND.navy, 3);
      ctx.beginPath(); ctx.arc(anchors[i].x, anchors[i].y, 6, 0, Math.PI * 2);
      ctx.fillStyle = BRAND.navy; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    }
  });

  // Photo icons: merged into the pin when within 25ft, otherwise a camera icon at the photo's GPS spot, lined to its pin.
  const pinBadge = new Map();
  const icons = [];
  for (const ph of photos) {
    ph.mapPos = null;
    const pin = ph.pinId ? pins.find((p) => p.id === ph.pinId) : null;
    const badge = (p) => { if (!isPhotoSpot(p)) pinBadge.set(p.id, (pinBadge.get(p.id) || 0) + 1); };
    if (!ph.mapIcon) { if (pin) badge(pin); continue; }
    if (pin && distanceM(ph.lat, ph.lng, pin.lat, pin.lng) <= MERGE_M) { badge(pin); continue; }
    const near = icons.find((ic) => ic.pinId === (pin ? pin.id : null) && distanceM(ic.lat, ic.lng, ph.lat, ph.lng) <= MERGE_M);
    if (near) { near.count++; near.photos.push(ph); continue; }
    const pt = toCanvas(ph.lat, ph.lng);
    if (!pin && (pt.x < map.x + 20 || pt.x > map.x + map.w - 20 || pt.y < map.y + 20 || pt.y > map.y + map.h - 20)) continue;
    icons.push({ ...pt, lat: ph.lat, lng: ph.lng, count: 1, pinId: pin ? pin.id : null, photos: [ph] });
  }
  for (const ic of icons) {
    if (!ic.pinId) continue;
    const pp = pinPos.get(ic.pinId);
    line(ctx, ic.x, ic.y, pp.x, pp.y, BRAND.blue, 3, [10, 8]);
  }
  for (const ic of icons) {
    const s = r * 1.5;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    roundRect(ctx, ic.x - s * 0.62, ic.y - s * 0.62, s * 1.24, s * 1.24, s * 0.3);
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.restore();
    roundRect(ctx, ic.x - s * 0.52, ic.y - s * 0.52, s * 1.04, s * 1.04, s * 0.24);
    ctx.fillStyle = ic.pinId ? BRAND.blue : '#6b7b8a'; ctx.fill();
    drawCamera(ctx, ic.x, ic.y + 1, s * 0.72);
    if (ic.count > 1) {
      ctx.beginPath(); ctx.arc(ic.x + s * 0.6, ic.y - s * 0.6, 15, 0, Math.PI * 2); ctx.fillStyle = BRAND.navy; ctx.fill();
      ctx.font = `800 18px ${BODY}`; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(ic.count), ic.x + s * 0.6, ic.y - s * 0.6 + 1);
    }
    for (const ph of ic.photos) ph.mapPos = { x: ic.x, y: ic.y };
  }

  // Pins.
  const styleColor = (id) => (styleById(project, id) || { color: '#777' }).color;
  const order = pins.map((p, i) => i).sort((a, b) => pins[a].n - pins[b].n);
  for (const i of order) {
    const p = pins[i];
    const { x, y } = shown[i];
    if (isPhotoSpot(p)) {
      const s2 = r * 2.1;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
      roundRect(ctx, x - s2 / 2 - 3, y - s2 / 2 - 3, s2 + 6, s2 + 6, 10); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.restore();
      roundRect(ctx, x - s2 / 2, y - s2 / 2, s2, s2, 8); ctx.fillStyle = BRAND.blue; ctx.fill();
      drawCamera(ctx, x, y + 1, s2 * 0.62);
      const tag = String(p.n);
      ctx.font = `800 ${r * 0.8}px ${BODY}`;
      const tw = ctx.measureText(tag).width + 12;
      roundRect(ctx, x + s2 / 2 - tw / 2, y + s2 / 2 - r * 0.55, tw, r * 1.05, r * 0.5); ctx.fillStyle = BRAND.navy; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(tag, x + s2 / 2, y + s2 / 2 - r * 0.02);
      continue;
    }
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    if (BAD.has(p.cond)) { ctx.beginPath(); ctx.arc(x, y, r + 8, 0, Math.PI * 2); ctx.fillStyle = BRAND.red; ctx.fill(); }
    ctx.beginPath(); ctx.arc(x, y, r + 3.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.restore();
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = p.items.length ? styleColor(p.items[0].s) : '#777'; ctx.fill();
    if (p.items.length > 1) {
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, -Math.PI / 2, Math.PI / 2); ctx.closePath();
      ctx.fillStyle = styleColor(p.items[1].s); ctx.fill();
    }
    const label = String(p.n);
    ctx.font = `800 ${label.length >= 3 ? r * 0.85 : r * 1.05}px ${BODY}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.strokeText(label, x, y + 1);
    ctx.fillStyle = '#fff'; ctx.fillText(label, x, y + 1);
    if (pinBadge.has(p.id)) {
      const bx = x + r * 0.85; const by = y - r * 0.85; const br = r * 0.62;
      ctx.beginPath(); ctx.arc(bx, by, br + 3, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fillStyle = BRAND.blue; ctx.fill();
      drawCamera(ctx, bx, by + 1, br * 1.15);
    }
  }
  for (const ph of photos) if (!ph.mapPos && ph.pinId && pinPos.has(ph.pinId)) ph.mapPos = pinPos.get(ph.pinId);

  // Lot banners.
  const placed = [];
  for (const l of labels) {
    ctx.font = `800 40px ${HEAD}`;
    const bw = ctx.measureText(l.text).width + 50; const bh = 64;
    const bx = Math.max(map.x + 12, Math.min(l.x - bw / 2, map.x + map.w - bw - 12));
    const covers = (by) => shown.filter((p) => p.x > bx - r && p.x < bx + bw + r && p.y > by - r && p.y < by + bh + r).length +
      placed.filter((q) => bx < q.x + q.w && bx + bw > q.x && by < q.y + q.h && by + bh > q.y).length * 5;
    const options = [l.top - bh, l.bottom - bh].map((v) => Math.max(map.y + 12, Math.min(v, map.y + map.h - bh - 12)));
    const by = covers(options[0]) <= covers(options[1]) ? options[0] : options[1];
    placed.push({ x: bx, y: by, w: bw, h: bh });
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    roundRect(ctx, bx, by, bw, bh, 32); ctx.fillStyle = l.color; ctx.fill();
    ctx.restore();
    roundRect(ctx, bx, by, bw, bh, 32); ctx.lineWidth = 5; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(l.text, bx + bw / 2, by + bh / 2 + 2);
  }

  // Photo callouts around the map edge.
  const callouts = pickCallouts(project, photos.filter((p) => p.ok && p.mapPos && p.pinId), MAX_CALLOUTS);
  if (callouts.length) {
    const cw = 250; const ch = Math.round(cw * 0.75) + 40;
    const inset = 18;
    const slots = [];
    const cols = Math.max(2, Math.floor((map.w - 2 * inset) / (cw + 30)));
    for (let i = 0; i < cols; i++) {
      const x = map.x + inset + cw / 2 + i * ((map.w - 2 * inset - cw) / Math.max(1, cols - 1));
      slots.push({ x, y: map.y + inset + ch / 2 }, { x, y: map.y + map.h - inset - ch / 2 });
    }
    const rows = Math.max(1, Math.floor((map.h - 2 * inset - 2 * ch) / (ch + 30)));
    for (let j = 0; j < rows; j++) {
      const span = map.h - 2 * inset - 2 * ch;
      const y = map.y + inset + ch + (span / rows) * (j + 0.5);
      slots.push({ x: map.x + inset + cw / 2, y }, { x: map.x + map.w - inset - cw / 2, y });
    }
    // Keep clear of the north arrow (top left), scale bar (bottom left) and attribution (bottom right).
    const blocked = [
      { x: map.x, y: map.y, w: 140, h: 160 },
      { x: map.x, y: map.y + map.h - 120, w: 520, h: 120 },
      { x: map.x + map.w - 560, y: map.y + map.h - 50, w: 560, h: 50 },
    ];
    const hits = (s, b) => s.x - cw / 2 < b.x + b.w && s.x + cw / 2 > b.x && s.y - ch / 2 < b.y + b.h && s.y + ch / 2 > b.y;
    const free = slots.filter((s) => !blocked.some((b) => hits(s, b)));
    const things = shown.concat(icons);
    const cover = free.map((s) => things.filter((p) => Math.abs(p.x - s.x) < cw / 2 + r && Math.abs(p.y - s.y) < ch / 2 + r).length);
    const pick = assignSlots(callouts.map((c) => c.mapPos), free, (t, s) => Math.hypot(t.x - s.x, t.y - s.y) + 600 * cover[free.indexOf(s)]);
    callouts.forEach((c, i) => { const s = free[pick[i]]; if (s) line(ctx, s.x, s.y, c.mapPos.x, c.mapPos.y, BRAND.navy, 3); });
    callouts.forEach((c, i) => {
      const s = free[pick[i]];
      if (!s) return;
      const x = s.x - cw / 2; const y = s.y - ch / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 5;
      roundRect(ctx, x, y, cw, ch, 16); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.restore();
      const iw = cw - 16; const ih = ch - 50;
      ctx.save();
      roundRect(ctx, x + 8, y + 8, iw, ih, 10); ctx.clip();
      const t = c.thumb; const sc = Math.max(iw / t.width, ih / t.height);
      ctx.drawImage(t, x + 8 + (iw - t.width * sc) / 2, y + 8 + (ih - t.height * sc) / 2, t.width * sc, t.height * sc);
      ctx.restore();
      const pin = c.pinId ? pins.find((p) => p.id === c.pinId) : null;
      ctx.fillStyle = BRAND.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = `800 24px ${BODY}`;
      const tag = pin ? `#${pin.n}` : 'Photo';
      ctx.fillText(tag, x + 12, y + ch - 21);
      const tw = ctx.measureText(tag).width;
      ctx.font = `400 20px ${BODY}`; ctx.fillStyle = BRAND.muted;
      ctx.fillText(fitText(ctx, new Date(c.t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), cw - tw - 30), x + 20 + tw, y + ch - 20);
    });
  }
  ctx.restore();

  // Map frame, north arrow, scale bar, attribution.
  roundRect(ctx, map.x, map.y, map.w, map.h, 28);
  ctx.lineWidth = 8; ctx.strokeStyle = BRAND.navy; ctx.stroke();
  const nx = map.x + 70; const ny = map.y + 80;
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 8;
  ctx.beginPath(); ctx.arc(nx, ny, 46, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
  ctx.beginPath(); ctx.moveTo(nx, ny - 34); ctx.lineTo(nx + 18, ny + 18); ctx.lineTo(nx, ny + 8); ctx.lineTo(nx - 18, ny + 18); ctx.closePath();
  ctx.fillStyle = BRAND.navy; ctx.fill();
  ctx.font = `800 26px ${HEAD}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = BRAND.green; ctx.fillText('N', nx, ny + 34);

  const ftPerPx = (metresPerWorldPx(midLat, zt) / k) * 3.28084;
  const nice = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000];
  let ft = nice[0];
  for (const n of nice) if (n / ftPerPx <= 300) ft = n;
  const len = ft / ftPerPx;
  const sx = map.x + 34; const sy = map.y + map.h - 40;
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowBlur = 8;
  roundRect(ctx, sx - 14, sy - 66, len + 140, 86, 18); ctx.fillStyle = 'rgba(255,255,255,0.94)'; ctx.fill(); ctx.restore();
  for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? '#fff' : BRAND.navy; ctx.fillRect(sx + (len / 4) * i, sy - 20, len / 4, 14); }
  ctx.strokeStyle = BRAND.navy; ctx.lineWidth = 2; ctx.strokeRect(sx, sy - 20, len, 14);
  ctx.fillStyle = BRAND.navy; ctx.font = `700 30px ${BODY}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText('0', sx - 6, sy - 30);
  ctx.textAlign = 'center'; ctx.fillText(`${ft} ft`, sx + len, sy - 30);
  if (imagery) {
    ctx.font = `500 20px ${BODY}`; ctx.textAlign = 'right';
    const at = ATTRIB[base]; const aw = ctx.measureText(at).width;
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(map.x + map.w - aw - 30, map.y + map.h - 38, aw + 20, 30);
    ctx.fillStyle = '#333'; ctx.fillText(at, map.x + map.w - 20, map.y + map.h - 16);
  }

  drawLegend(ctx, project, report, legend, {
    landscape, showLots, lotColor, imagery, nudged,
    spots: pins.some(isPhotoSpot), photoBadges: pinBadge.size > 0, photoIcons: icons.some((i) => i.pinId), loosePhotos: icons.some((i) => !i.pinId),
  });
  return { canvas, landscape };
}

// Choose which photos get a callout: pins that need attention first, then spread across the site.
function pickCallouts(project, photos, max) {
  const byPin = new Map();
  for (const ph of photos) { const key = ph.pinId || ph.name; if (!byPin.has(key)) byPin.set(key, ph); }
  const cands = [...byPin.values()];
  const score = (ph) => {
    const p = project.pins.find((x) => x.id === ph.pinId);
    if (!p) return 0;
    if (isPhotoSpot(p)) return 5 + (p.notes ? 1 : 0);
    return (BAD.has(p.cond) ? 4 : 0) + (p.odd && p.odd.q ? 3 : 0) + (p.notes ? 2 : 0) + 1;
  };
  cands.sort((a, b) => score(b) - score(a));
  const chosen = cands.filter((c) => score(c) > 1).slice(0, max);
  const rest = cands.filter((c) => !chosen.includes(c));
  while (chosen.length < max && rest.length) {
    // Farthest-point pick keeps callouts spread across the map.
    let best = 0; let bestD = -1;
    rest.forEach((c, i) => {
      const d = chosen.length ? Math.min(...chosen.map((x) => Math.hypot(x.mapPos.x - c.mapPos.x, x.mapPos.y - c.mapPos.y))) : 0;
      if (d > bestD) { bestD = d; best = i; }
    });
    chosen.push(rest.splice(best, 1)[0]);
  }
  return chosen;
}

function drawLegend(ctx, project, report, box, o) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.12)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
  roundRect(ctx, box.x, box.y, box.w, box.h, 28); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.restore();
  roundRect(ctx, box.x, box.y, box.w, box.h, 28); ctx.lineWidth = 4; ctx.strokeStyle = BRAND.navy; ctx.stroke();

  const keyRows = 1 + (o.spots ? 1.6 : 0) + (report.bad.length ? 1 : 0) + (o.nudged ? 1 : 0) + (o.photoBadges ? 1 : 0) + (o.photoIcons ? 1.6 : 0) + (o.loosePhotos ? 1 : 0);
  const lineCount = report.rows.length * 1.6 + 3.5 + (o.showLots ? report.lots.length * 1.6 + 1.6 : 0) + keyRows + 3.2;
  const cols = o.landscape ? 1 : 2;
  const colW = (box.w - 60) / cols;
  const usable = o.landscape ? box.h - 50 : (box.h - 50) * cols;
  let fs = Math.max(20, Math.min(34, Math.floor(usable / (lineCount * 1.55))));
  const widest = (size) => {
    ctx.font = `600 ${size}px ${BODY}`;
    return Math.max(0, ...report.rows.map((s) => ctx.measureText(`${s.qty}pcs, ${s.name}`).width));
  };
  while (fs > 20 && widest(fs) > colW - fs * 1.3 - 10) fs -= 1;
  const lh = fs * 1.55;
  let col = 0;
  let x = box.x + 32;
  let y = box.y + 22;
  const next = (n = 1) => {
    y += lh * n;
    if (!o.landscape && y > box.y + box.h - 40 && col === 0) { col = 1; x = box.x + 32 + colW; y = box.y + 22 + lh; }
  };
  const heading = (t) => {
    next(0.55);
    ctx.font = `800 ${fs * 1.1}px ${HEAD}`; ctx.fillStyle = BRAND.navy; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    next(); ctx.fillText(t, x, y);
    drawBars(ctx, x + ctx.measureText(t).width + 16, y - 3, fs / 44);
  };
  const subLine = (t) => {
    ctx.font = `400 ${fs * 0.8}px ${BODY}`; ctx.fillStyle = BRAND.muted; ctx.textAlign = 'left';
    y += fs * 0.95; ctx.fillText(fitText(ctx, t, colW - fs * 1.4), x + fs * 1.3, y);
  };
  const swatch = (draw, text, sub) => {
    next();
    draw(x + fs * 0.5, y);
    ctx.fillStyle = BRAND.ink; ctx.font = `600 ${fs}px ${BODY}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, text, colW - fs * 1.4), x + fs * 1.3, y);
    if (sub) subLine(sub);
  };
  const dot = (color, ring) => (cx, cy) => {
    const rr = fs * 0.4;
    if (ring) { ctx.beginPath(); ctx.arc(cx, cy, rr + 6, 0, Math.PI * 2); ctx.fillStyle = BRAND.red; ctx.fill(); }
    ctx.beginPath(); ctx.arc(cx, cy, rr + 3, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.stroke();
  };

  const cam = (color) => (cx, cy) => {
    roundRect(ctx, cx - fs * 0.45, cy - fs * 0.45, fs * 0.9, fs * 0.9, fs * 0.2); ctx.fillStyle = color; ctx.fill();
    drawCamera(ctx, cx, cy + 1, fs * 0.62);
  };
  heading('Fixtures');
  for (const s of report.rows) {
    const st = styleById(project, s.styleId);
    const extra = [s.heads !== s.qty ? plural(s.heads, 'head') : '', s.pins !== s.qty ? plural(s.pins, 'location') : ''].filter(Boolean).join(', ');
    swatch(dot(st ? st.color : '#777'), `${s.qty}pcs, ${s.name}`, extra);
  }
  next(0.5);
  ctx.font = `800 ${fs * 1.02}px ${HEAD}`; ctx.fillStyle = BRAND.navy; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  next(); ctx.fillText(`${report.units}pcs · ${plural(report.heads, 'head')}`, x, y);
  if (report.lamps.length) {
    ctx.font = `600 ${fs * 0.85}px ${BODY}`; ctx.fillStyle = BRAND.muted;
    next(0.85); ctx.fillText(fitText(ctx, 'Heads: ' + report.lamps.map((l) => `${l.qty}pcs, ${lampLabel(l.lamp)}`).join('. '), colW), x, y);
  }

  if (o.showLots) {
    heading('Lots');
    for (const l of report.lots) {
      swatch((cx, cy) => { ctx.fillStyle = o.lotColor(l.name); roundRect(ctx, cx - fs * 0.45, cy - fs * 0.42, fs * 0.9, fs * 0.84, 7); ctx.fill(); },
        l.name, `${l.units}pcs, ${plural(l.heads, 'head')}, ${plural(l.pins, 'pin')}`);
    }
  }

  heading('Key');
  swatch(dot('#9aa5ae'), 'Number = pin #', 'details in the pin table');
  if (report.bad.length) swatch(dot('#9aa5ae', true), `Red ring = out/damaged (${report.bad.length})`);
  if (o.nudged) {
    swatch((cx, cy) => {
      line(ctx, cx - fs * 0.45, cy + fs * 0.3, cx + fs * 0.35, cy - fs * 0.25, BRAND.navy, 3);
      ctx.beginPath(); ctx.arc(cx - fs * 0.45, cy + fs * 0.3, 6, 0, Math.PI * 2); ctx.fillStyle = BRAND.navy; ctx.fill();
    }, 'Dot = exact spot of a shifted pin');
  }
  if (o.spots) swatch(cam(BRAND.blue), 'Blue tile = photo spot', 'notes and photos only, not counted');
  if (o.photoBadges) swatch((cx, cy) => { ctx.beginPath(); ctx.arc(cx, cy, fs * 0.42, 0, Math.PI * 2); ctx.fillStyle = BRAND.blue; ctx.fill(); drawCamera(ctx, cx, cy + 1, fs * 0.5); }, 'Badge = photo taken at the pin');
  if (o.photoIcons) swatch(cam(BRAND.blue), 'Camera + line = photo taken here', 'more than 25ft from its pin');
  if (o.loosePhotos) swatch(cam('#6b7b8a'), 'Grey camera = photo not matched');
  if (!o.imagery) {
    next();
    ctx.font = `600 ${fs * 0.8}px ${BODY}`; ctx.fillStyle = BRAND.red; ctx.textAlign = 'left';
    ctx.fillText(fitText(ctx, 'Map imagery unavailable (offline?)', colW), x, y);
  }
}

// ---------------- PDF text pages ----------------
function makeSafe(font) {
  const cache = new Map();
  return (s) => [...String(s ?? '')].map((ch) => {
    if (!cache.has(ch)) { try { font.encodeText(ch); cache.set(ch, ch); } catch { cache.set(ch, '?'); } }
    return cache.get(ch);
  }).join('');
}

function wrapPdf(text, font, size, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const w of para.split(' ')) {
      const t = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) <= maxW || !line) line = t;
      else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}

export async function buildMapPdf(project, { base = 'sat', photos = [], onProgress } = {}) {
  if (!project.pins.length) throw new Error('No pins yet');
  const { PDFDocument, StandardFonts, rgb } = await import('./vendor/pdf-lib.esm.min.js');
  await ensureFonts();
  const logo = await loadImage('assets/noi-mark-on-dark.svg', 5000, false);

  const prepared = await preparePhotos(photos, onProgress);
  for (const ph of prepared) ph.mapIcon = Number.isFinite(ph.lat) && Number.isFinite(ph.lng);
  const report = buildReport(project);
  report.photoUsed = prepared.length;

  if (onProgress) onProgress('Drawing map…');
  const poster = await drawPoster(project, report, base, prepared, logo, onProgress);
  if (onProgress) onProgress('Building PDF…');

  const doc = await PDFDocument.create();
  doc.setTitle(`${project.name} - exterior lighting survey`);
  doc.setAuthor('NOI Energy Group');
  doc.setCreator('GPS Site Survey');
  const jpgBlob = await new Promise((res) => poster.canvas.toBlob(res, 'image/jpeg', 0.9));
  const posterImg = await doc.embedJpg(new Uint8Array(await jpgBlob.arrayBuffer()));
  const pw = poster.landscape ? 792 : 612;
  const ph = poster.landscape ? 612 : 792;
  doc.addPage([pw, ph]).drawImage(posterImg, { x: 0, y: 0, width: pw, height: ph });

  let logoPng = null;
  if (logo) {
    const c = document.createElement('canvas');
    c.width = 120; c.height = Math.round(120 * ((logo.height / logo.width) || 1.26));
    c.getContext('2d').drawImage(logo, 0, 0, c.width, c.height);
    const b = await new Promise((res) => c.toBlob(res, 'image/png'));
    if (b) logoPng = await doc.embedPng(new Uint8Array(await b.arrayBuffer()));
  }

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const safe = makeSafe(font);
  const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  const C = { navy: hex(BRAND.navy), green: hex(BRAND.green), sky: hex(BRAND.sky), ink: hex('#14202c'), muted: hex(BRAND.muted), zebra: hex('#eef4f9'), red: hex('#b3261e'), white: rgb(1, 1, 1) };
  const PW = 612; const PH = 792; const M = 46;
  let page; let y; let pageTitle = '';

  const newPage = (title) => {
    pageTitle = title;
    page = doc.addPage([PW, PH]);
    page.drawRectangle({ x: 0, y: PH - 58, width: PW, height: 58, color: C.navy });
    page.drawRectangle({ x: 0, y: PH - 61, width: PW, height: 3, color: C.green });
    let lx = M;
    if (logoPng) { const h = 38; const w = h * (logoPng.width / logoPng.height); page.drawImage(logoPng, { x: M, y: PH - 48, width: w, height: h }); lx = M + w + 12; }
    page.drawText(safe(title), { x: lx, y: PH - 30, size: 15, font: bold, color: C.white });
    const nm = wrapPdf(safe(project.name), font, 9, PW - lx - 150)[0];
    page.drawText(nm, { x: lx, y: PH - 45, size: 9, font, color: hex('#b8cde0') });
    page.drawText('NOI Energy Group', { x: PW - M - bold.widthOfTextAtSize('NOI Energy Group', 10), y: PH - 34, size: 10, font: bold, color: C.white });
    y = PH - 90;
  };
  const ensure = (h) => { if (y - h < M + 20) newPage(pageTitle); };
  const text = (t, { x = M, size = 10, f = font, color = C.ink, lh = size * 1.38 } = {}) => {
    for (const l of wrapPdf(safe(t), f, size, PW - M - x)) { ensure(lh); page.drawText(l, { x, y, size, font: f, color }); y -= lh; }
  };
  const sectionTitle = (t) => {
    ensure(50);
    y -= 8;
    page.drawText(safe(t), { x: M, y, size: 13, font: bold, color: C.navy });
    let bx = M + bold.widthOfTextAtSize(safe(t), 13) + 10;
    for (const [bw, c] of [[16, C.green], [6, C.sky], [11, C.green]]) { page.drawRectangle({ x: bx, y: y + 3, width: bw, height: 4, color: c }); bx += bw + 3; }
    y -= 20;
  };
  const bullet = (t, indent = 0) => {
    const x = M + 4 + indent;
    const lines = wrapPdf(safe(t), font, 10, PW - M - x - 12);
    ensure(lines.length * 14);
    page.drawCircle({ x: x + 2, y: y + 3.4, size: 1.9, color: C.navy });
    lines.forEach((l, i) => { page.drawText(l, { x: x + 10, y: y - i * 14, size: 10, font, color: C.ink }); });
    y -= lines.length * 14;
  };

  // ---- Summary
  newPage('Survey summary');
  text(`${fmtDate(report.date)}  ·  ${plural(report.pinCount, 'pin')}  ·  ${report.units}pcs  ·  ${plural(report.heads, 'head')}${report.spots.length ? `  ·  ${plural(report.spots.length, 'photo spot')}` : ''}${prepared.length ? `  ·  ${plural(prepared.length, 'photo')}` : ''}`, { size: 10.5, color: C.muted });
  const skipped = prepared.filter((p) => !p.ok);
  if (skipped.length) {
    text(`${plural(skipped.length, 'photo')} could not be opened and are left out (often HEIC files): ${skipped.map((p) => p.name).join(', ')}`, { size: 9, color: C.red });
  }
  y -= 4;
  const rowsBlock = (rows) => {
    for (const r of rows) {
      bullet(rowLabel(r));
      for (const x of r.byHeads) bullet(`${x.qty}pcs, ${plural(x.h, 'head')}`, 14);
      const unknown = r.qty - r.watts.reduce((a, x) => a + x.qty, 0);
      if (r.watts.length) {
        for (const w of r.watts) bullet(`${w.qty}pcs, ${w.w}`, 14);
        if (unknown > 0) bullet(`${unknown}pcs, wattage not noted`, 14);
      }
    }
  };
  if (report.multiLot) {
    for (const lot of report.lots) {
      sectionTitle(lot.name);
      rowsBlock(lot.rows);
      text(`${lot.units}pcs, ${plural(lot.heads, 'head')}, ${plural(lot.pins, 'pin')}`, { x: M + 14, size: 9.5, color: C.muted });
    }
  }
  sectionTitle(report.multiLot ? 'Totals, all lots' : `Totals${report.lots[0] ? `, ${report.lots[0].name}` : ''}`);
  rowsBlock(report.rows);
  if (report.lamps.length) {
    y -= 4;
    text(`Heads: ${report.heads}pcs total`, { f: bold, size: 10.5, color: C.navy });
    for (const l of report.lamps) bullet(`${l.qty}pcs, ${lampLabel(l.lamp)}`);
  }
  const lotTag = (p) => (report.multiLot ? `, ${p.lot}` : '');
  if (report.bad.length) {
    sectionTitle('Not working or damaged');
    for (const p of report.bad) bullet(`#${p.n}${lotTag(p)}: ${pinItemsText(project, p)} (${p.cond})`);
  }
  if (report.mixed.length) {
    sectionTitle('Mixed lamps');
    for (const p of report.mixed) bullet(`#${p.n}${lotTag(p)}: ${oddText(project, p)} on ${pinItemsText(project, p)}`);
  }
  if (report.notes.length) {
    sectionTitle('Pins with notes');
    for (const p of report.notes) bullet(`#${p.n}${lotTag(p)}: "${p.notes}"`);
  }

  const photoCount = new Map();
  for (const p of prepared) if (p.pinId) photoCount.set(p.pinId, (photoCount.get(p.pinId) || 0) + 1);
  if (report.spots.length) {
    sectionTitle('Photo spots');
    for (const p of report.spots) {
      const n = photoCount.get(p.id) || (p.photos ? p.photos.length : 0);
      bullet(`#${p.n}${lotTag(p)}: ${p.notes ? `"${p.notes}"` : 'no note'}${n ? ` (${plural(n, 'photo')})` : ''}`);
    }
  }

  // ---- Pin table
  const colsDef = [
    { key: 'n', label: '#', w: 30 },
    ...(report.multiLot ? [{ key: 'lot', label: 'Lot', w: 62 }] : []),
    { key: 'fix', label: 'Fixture', w: 0 },
    { key: 'heads', label: 'Heads', w: 38 },
    { key: 'det', label: 'Details', w: 170 },
    { key: 'ph', label: 'Photos', w: 40 },
  ];
  colsDef.find((c) => c.key === 'fix').w = PW - 2 * M - colsDef.reduce((a, c) => a + c.w, 0);
  const drawHead = () => {
    let x = M;
    page.drawRectangle({ x: M, y: y - 5, width: PW - 2 * M, height: 18, color: C.navy });
    for (const c of colsDef) { page.drawText(c.label, { x: x + 4, y, size: 8.5, font: bold, color: C.white }); x += c.w; }
    y -= 20;
  };
  newPage('Pin table');
  drawHead();
  report.sorted.forEach((p, i) => {
    const details = [p.odd && p.odd.q && `Mixed: ${oddText(project, p)}`, p.watt, p.height && `Height ${p.height}`, p.cond, p.notes && `"${p.notes}"`].filter(Boolean).join('. ');
    const nPhotos = photoCount.get(p.id) || (p.photos ? p.photos.length : 0);
    const cells = {
      n: String(p.n), lot: p.lot, fix: pinItemsText(project, p) || '(no fixture)', heads: String(pinHeads(project, p)),
      det: details, ph: nPhotos ? String(nPhotos) : p.photoFlag ? '?' : '',
    };
    const wrapped = colsDef.map((c) => wrapPdf(safe(cells[c.key]), c.key === 'n' ? bold : font, 8.5, c.w - 8));
    const h = Math.max(...wrapped.map((w) => w.length)) * 11 + 5;
    if (y - h < M + 20) { newPage('Pin table'); drawHead(); }
    if (i % 2 === 0) page.drawRectangle({ x: M, y: y - h + 9, width: PW - 2 * M, height: h, color: C.zebra });
    let x = M;
    colsDef.forEach((c, ci) => {
      wrapped[ci].forEach((l, li) => page.drawText(l, {
        x: x + 4, y: y - li * 11, size: 8.5, font: c.key === 'n' ? bold : font,
        color: c.key === 'det' && BAD.has(p.cond) ? C.red : C.ink,
      }));
      x += c.w;
    });
    y -= h;
  });
  const avgAcc = project.pins.reduce((a, p) => a + p.acc, 0) / project.pins.length;
  y -= 8;
  text(`Average GPS accuracy ±${toFt(avgAcc)} ft. Pin positions are approximate.`, { size: 8.5, color: C.muted });

  // ---- Photo pages: 6 per page, ordered by pin number.
  const okPhotos = prepared.filter((p) => p.ok);
  if (okPhotos.length) {
    const pinN = (x) => { const p = project.pins.find((q) => q.id === x.pinId); return p ? p.n : 1e9; };
    okPhotos.sort((a, b) => pinN(a) - pinN(b) || a.t - b.t);
    const gap = 14; const cellW = (PW - 2 * M - gap) / 2; const capH = 34;
    const cellH = (PH - 90 - M - 2 * gap) / 3;
    for (let i = 0; i < okPhotos.length; i++) {
      if (i % 6 === 0) newPage('Photos');
      const p = okPhotos[i];
      const col = i % 2; const row = Math.floor((i % 6) / 2);
      const x = M + col * (cellW + gap);
      const top = PH - 82 - row * (cellH + gap);
      const img = await doc.embedJpg(p.jpeg);
      const boxH = cellH - capH;
      const sc = Math.min(cellW / img.width, boxH / img.height);
      const iw = img.width * sc; const ih = img.height * sc;
      page.drawRectangle({ x, y: top - boxH, width: cellW, height: boxH, color: C.zebra });
      page.drawImage(img, { x: x + (cellW - iw) / 2, y: top - boxH + (boxH - ih) / 2, width: iw, height: ih });
      const pin = project.pins.find((q) => q.id === p.pinId);
      const head = !pin ? 'Not matched to a pin'
        : isPhotoSpot(pin) ? `#${pin.n}  Photo spot${pin.notes ? `: ${pin.notes}` : ''}` : `#${pin.n}  ${pinItemsText(project, pin)}`;
      page.drawText(wrapPdf(safe(head), bold, 9, cellW)[0], { x, y: top - boxH - 12, size: 9, font: bold, color: C.navy });
      const dist = pin && Number.isFinite(p.lat) ? ` · ${toFt(distanceM(p.lat, p.lng, pin.lat, pin.lng))} ft from pin` : '';
      page.drawText(wrapPdf(safe(`${fmtTime(p.t)}${dist} · ${p.name}`), font, 8, cellW)[0], { x, y: top - boxH - 24, size: 8, font, color: C.muted });
    }
  }
  // Page numbers.
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    if (i === 0) return;
    const t = `Page ${i + 1} of ${pages.length}`;
    pg.drawText(t, { x: PW - M - font.widthOfTextAtSize(t, 8.5), y: 24, size: 8.5, font, color: C.muted });
    pg.drawText('GPS Site Survey', { x: M, y: 24, size: 8.5, font, color: C.muted });
  });
  return doc.save();
}
