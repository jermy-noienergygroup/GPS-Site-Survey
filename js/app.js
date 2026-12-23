import {
  newProject, addStyle, addLot, uid, toFt, pinItemsText, pinQty, pinHeads, summaryText, toCSV, toKML,
  matchPhotos, readExif, fmtTime, safeFileName, styleName, styleById, migrateProject, guessStyleMeta,
  clampHeads, oddText, plural, assignPhotos, isPhotoSpot, fixturePins,
  styleCards, countsHeads, itemHeads, needsHeadTotal, styleUnit, pinUnit,
} from './logic.js';
import { cardInner, lampTag, lampButtons } from './cards.js';
import { buildBackup, readBackup, mergeBackup, needsBackup, diffProjects, undoEntry, localDate, buildCurrentState } from './backup.js';
import { addEntry, listEntries } from './history.js';
import * as od from './onedrive.js';
import { joinName, splitName, checkAddress, hintFor, nearestAddress } from './address-check.js';

const KEY = 'gss.projects.v1';
const FULL_BACKUP_KEY = 'gss.lastFullBackup';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------- Storage ----------------
let projects = [];
let cur = null; // current project

function load() {
  try { projects = JSON.parse(localStorage.getItem(KEY)) || []; } catch { projects = []; }
  if (!Array.isArray(projects)) projects = [];
  projects = projects.filter((p) => p && p.id).map(migrateProject);
  lastSaved = JSON.stringify(projects);
}
let lastSaved = '[]'; // surveys as last saved, compared on each save to record what was edited or deleted
let historyChain = Promise.resolve();
function save() {
  const json = JSON.stringify(projects);
  try {
    localStorage.setItem(KEY, json);
  } catch (e) {
    toast('Could not save! Phone storage may be full. Export a backup now.', 6000);
    return;
  }
  const entry = diffProjects(JSON.parse(lastSaved), projects);
  lastSaved = json;
  od.queueSave();
  if (entry) historyChain = historyChain.then(() => addEntry(entry)).catch((e) => console.warn('history', e));
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// ---------------- UI helpers ----------------
function show(view) {
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== view;
  if (view === 'view-survey') {
    requestWake();
    setTimeout(() => map && map.invalidateSize(), 50);
  } else {
    releaseWake();
  }
}

let toastTimer;
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function askText(title, placeholder = '', value = '') {
  return new Promise((resolve) => {
    const d = $('#dialog');
    d.innerHTML = `<div class="box"><h3>${esc(title)}</h3>
      <input type="text" id="dlg-in" placeholder="${esc(placeholder)}" value="${esc(value)}" autocomplete="off">
      <div class="btns"><button class="btn" id="dlg-no">Cancel</button><button class="btn primary" id="dlg-ok">OK</button></div></div>`;
    d.hidden = false;
    const inp = $('#dlg-in');
    setTimeout(() => inp.focus(), 50);
    const done = (v) => { d.hidden = true; d.innerHTML = ''; resolve(v); };
    $('#dlg-no').onclick = () => done(null);
    $('#dlg-ok').onclick = () => done(inp.value.trim() || null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value.trim() || null); };
  });
}

// New style: name, heads per unit, lamp type. Heads and lamp are pre-filled from the name as you type.
function styleDialog() {
  return new Promise((resolve) => {
    const d = $('#dialog');
    let heads = 1;
    let lamp = '';
    let touched = false;
    d.innerHTML = `<div class="box"><h3>New fixture or pole style</h3>
      <input type="text" id="dlg-in" placeholder="30ft square pole, 2 head, MH, right angle arm" autocomplete="off">
      <div class="muted small">Size, heads or bulbs, bulb type, mounting</div>
      <div class="sr-ctrl" style="margin-bottom:12px"><span class="muted small">Usual heads</span>
        <button class="step sm" id="dlg-hm">−</button><b class="hv" id="dlg-h">1</b><button class="step sm" id="dlg-hp">+</button>
        <span class="seg tight" id="dlg-lamp">${lampButtons((l) => `data-l="${l}"`, '')}</span></div>
      <div class="btns"><button class="btn" id="dlg-no">Cancel</button><button class="btn primary" id="dlg-ok">Add</button></div></div>`;
    d.hidden = false;
    const inp = $('#dlg-in');
    const paint = () => {
      $('#dlg-h').textContent = heads;
      d.querySelectorAll('#dlg-lamp button').forEach((b) => b.classList.toggle('on', b.dataset.l === lamp));
    };
    setTimeout(() => inp.focus(), 50);
    inp.oninput = () => { if (!touched) { ({ heads, lamp } = guessStyleMeta(inp.value)); paint(); } };
    $('#dlg-hm').onclick = () => { touched = true; heads = clampHeads(heads - 1); paint(); };
    $('#dlg-hp').onclick = () => { touched = true; heads = clampHeads(heads + 1); paint(); };
    d.querySelectorAll('#dlg-lamp button').forEach((b) => { b.onclick = () => { touched = true; lamp = lamp === b.dataset.l ? '' : b.dataset.l; paint(); }; });
    const done = (v) => { d.hidden = true; d.innerHTML = ''; resolve(v); };
    $('#dlg-no').onclick = () => done(null);
    const ok = () => { const name = inp.value.trim(); if (name) done({ name, heads, lamp }); else inp.focus(); };
    $('#dlg-ok').onclick = ok;
    inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
  });
}

function confirmBox(msg, okLabel = 'OK', danger = false) {
  return new Promise((resolve) => {
    const d = $('#dialog');
    d.innerHTML = `<div class="box"><h3>${esc(msg)}</h3>
      <div class="btns"><button class="btn" id="dlg-no">Cancel</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" style="width:auto" id="dlg-ok">${esc(okLabel)}</button></div></div>`;
    d.hidden = false;
    const done = (v) => { d.hidden = true; d.innerHTML = ''; resolve(v); };
    $('#dlg-no').onclick = () => done(false);
    $('#dlg-ok').onclick = () => done(true);
  });
}

function chooseFrom(title, options) {
  // options: [{label, value}] -> value or null
  return new Promise((resolve) => {
    const d = $('#dialog');
    d.innerHTML = `<div class="box"><h3>${esc(title)}</h3>
      ${options.map((o, i) => `<button class="menu-item" data-i="${i}">${esc(o.label)}</button>`).join('')}
      <div class="btns"><button class="btn" id="dlg-no">Cancel</button></div></div>`;
    d.hidden = false;
    const done = (v) => { d.hidden = true; d.innerHTML = ''; resolve(v); };
    $('#dlg-no').onclick = () => done(null);
    d.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => done(options[+b.dataset.i].value); });
  });
}

function openSheet(html) {
  $('#sheet').innerHTML = html;
  $('#sheet').hidden = false;
  $('#scrim').hidden = false;
}
function closeSheet() {
  $('#sheet').hidden = true;
  $('#scrim').hidden = true;
  $('#sheet').innerHTML = '';
}
$('#scrim').onclick = () => { /* tapping outside does nothing on purpose: no lost pins */ };

// ---------------- Projects screen ----------------
function renderProjects() {
  const list = $('#project-list');
  const sorted = [...projects].sort((a, b) => (b.updated || b.created) - (a.updated || a.created));
  list.innerHTML = sorted.length ? sorted.map((p) => {
    const fixtures = p.pins.reduce((a, x) => a + pinQty(x), 0);
    const heads = p.pins.reduce((a, x) => a + pinHeads(p, x), 0);
    const warn = od.connected() ? cloudLine(p) : p.changesSinceBackup > 0 && p.pins.length
      ? `<span class="warn small">Not backed up: ${plural(p.changesSinceBackup, 'change')}</span>` : '';
    return `<button class="project" data-id="${p.id}"><b>${esc(p.name)}</b>
      <span class="muted small">${plural(fixturePins(p).length, 'pin')}, ${fixtures}pcs, ${plural(heads, 'head')} · started ${new Date(p.created).toLocaleDateString()}</span>${warn}</button>`;
  }).join('') : '<p class="muted center gap-top">No surveys yet.</p>';
  list.querySelectorAll('.project').forEach((b) => { b.onclick = () => openSurvey(b.dataset.id); });
  show('view-projects');
  renderStorageStatus();
  renderBackupCard();
}

async function renderStorageStatus() {
  const el = $('#storage-status');
  if (!el) return;
  let persisted = null;
  let used = '';
  try { if (navigator.storage && navigator.storage.persisted) persisted = await navigator.storage.persisted(); } catch { persisted = null; }
  try {
    const bytes = new Blob([localStorage.getItem(KEY) || '']).size;
    used = `${bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'} of about 5 MB used`;
  } catch { used = ''; }
  el.className = `storage small ${persisted ? 'ok' : 'warn'}`;
  el.textContent = persisted === true
    ? `Storage: kept permanently on this phone. ${used}.`
    : persisted === false
      ? `Storage: the phone may clear it if space runs low. Install the app to your home screen and keep backups. ${used}.`
      : `Storage: unknown on this browser. Keep backups. ${used}.`;
}
$('#btn-new-project').onclick = () => openSetup(null);
$('#btn-restore').onclick = () => $('#file-restore').click();
$('#file-restore').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const incoming = readBackup(data);
    if (!incoming) throw new Error('not a backup');
    if (!(await confirmBox(`Restore ${plural(incoming.length, 'survey')} from this backup? Surveys and pins missing on this phone are added, including any you deleted since. Nothing on this phone is changed or removed.`, 'Restore'))) return;
    const got = mergeBackup(projects, incoming);
    save();
    renderProjects();
    toast(got.surveys || got.pins
      ? `Restored: ${plural(got.surveys, 'survey')} added, ${plural(got.pins, 'pin')} added to existing surveys`
      : 'Everything in that backup is already on this phone', 4000);
  } catch {
    toast('That file is not a survey backup');
  }
};

// ---------------- Back up all surveys ----------------
function lastFullBackup() {
  try { return Number(localStorage.getItem(FULL_BACKUP_KEY)) || 0; } catch { return 0; }
}
function renderBackupCard() {
  const last = lastFullBackup();
  const need = needsBackup(projects);
  $('#bk-banner').hidden = od.connected() || !need || (last && localDate(last) === localDate());
  $('#bk-banner-text').textContent = last
    ? `Last full backup ${fmtTime(last)}. There are changes since then.`
    : 'No full backup yet. One tap saves every survey to a file.';
  $('#bk-last').textContent = last ? `Last full backup: ${fmtTime(last)}${need ? '. There are changes that aren\'t backed up.' : ''}` : 'No full backup yet.';
  $('#bk-all').disabled = !projects.length;
}
async function backupAll() {
  const f = { name: `GPS surveys backup ${localDate()}.json`, type: 'application/json', text: JSON.stringify(buildBackup(projects)) };
  if (canShareFiles()) {
    const r = await share(f);
    if (r === 'failed') toast('Sharing did not open. Try again.', 4000);
    if (r !== 'shared') return;
  } else download(f);
  const t = Date.now();
  projects.forEach((p) => { p.lastBackup = t; p.changesSinceBackup = 0; });
  save();
  try { localStorage.setItem(FULL_BACKUP_KEY, String(t)); } catch { /* the reminder just shows again */ }
  renderProjects();
  toast(`Backed up ${plural(projects.length, 'survey')}`);
}
$('#bk-all').onclick = backupAll;
$('#bk-banner-btn').onclick = backupAll;

// ---------------- OneDrive ----------------
function cloudLine(p) {
  const rec = od.recordOf(p.id);
  const saved = od.isSaved(p) ? `<span class="saved small">✓ Saved to OneDrive ${fmtTime(rec.at)}</span>` : '<span class="warn small">Waiting to save to OneDrive</span>';
  if (!rec.finishedU) return saved;
  return saved + (rec.finishedU !== p.updated ? '<span class="warn small">Changed since it was finished</span>'
    : rec.finishedAt ? '<span class="saved small">✓ Finished, all files saved</span>' : '<span class="warn small">Finished files waiting to save</span>');
}
const CLOUD = {
  ok: 'Everything is saved to OneDrive. You can close the app.',
  wait: 'Saving to OneDrive…',
  offline: 'No connection. Your changes are on this phone and will save to OneDrive when you\'re back online.',
  auth: 'Sign in again to finish saving. Your changes are on this phone meanwhile.',
  error: 'OneDrive had a problem and will try again. Your changes are on this phone meanwhile.',
};
function renderCloud() {
  if (!od.configured()) return;
  const { status, error } = od.state();
  const on = od.connected();
  document.querySelectorAll('.od-dot').forEach((d) => { d.hidden = !on; d.className = `od-dot ${status}`; });
  $('#od-card').hidden = false;
  $('#od-banner').hidden = !on || (status !== 'auth' && od.signedInToday());
  $('#od-banner-text').textContent = status === 'auth' ? 'Your sign-in ran out. New changes wait on this phone until you sign in.'
    : 'Yesterday\'s sign-in can run out during the day. Sign in now, before you\'re on site.';
  $('#od-text').textContent = on ? (status === 'auth' && od.allSaved() ? 'Everything so far is saved. Sign in again so new changes save too.' : CLOUD[status] || '') + (status === 'error' ? ` (${error})` : '') : 'Keep every survey saved to your work OneDrive, automatically.';
  $('#od-main').textContent = !on ? 'Sign in with Microsoft' : status === 'auth' ? 'Sign in again' : 'Save now';
  $('#od-main').hidden = on && status === 'ok';
  $('#od-open').hidden = !on;
  $('#od-account').hidden = !on;
  $('#od-email').textContent = od.email();
  if (!$('#view-projects').hidden) renderProjects();
}
$('#od-banner-btn').onclick = () => od.signIn();
$('#od-main').onclick = () => (!od.connected() || od.state().status === 'auth' ? od.signIn() : od.saveNow());
document.querySelectorAll('.od-dot').forEach((d) => {
  d.onclick = async () => {
    const { status } = od.state();
    if (status === 'auth') { if (await confirmBox(CLOUD.auth, 'Sign in')) od.signIn(); return; }
    toast(CLOUD[status] || '', 4000);
    if (status !== 'ok') od.saveNow();
  };
});
$('#od-off').onclick = async () => {
  if (await confirmBox('Stop saving to OneDrive? Nothing is deleted, on this phone or in OneDrive.', 'Stop')) { od.disconnect(); renderProjects(); }
};
$('#od-open').onclick = async () => {
  openSheet('<div class="sheet-head"><h2>Open from OneDrive</h2><button class="btn" id="o-close">Close</button></div><div class="scroll pad" id="o-list"><p class="muted center">Loading…</p></div>');
  $('#o-close').onclick = closeSheet;
  let files;
  try { files = await od.listSurveys(); } catch (e) { if ($('#o-list')) $('#o-list').innerHTML = `<p class="muted center">${esc(e.message)}</p>`; return; }
  if (!$('#o-list')) return;
  const here = new Set(projects.map((p) => od.recordOf(p.id).path));
  $('#o-list').innerHTML = files.map((f, i) => `<button class="menu-item" data-f="${i}" ${here.has(`Current surveys/${f.name}`) ? 'disabled' : ''}>${esc(f.name.replace(/\.json$/, ''))}
    <small>${here.has(`Current surveys/${f.name}`) ? 'Already on this phone' : `Saved ${fmtTime(Date.parse(f.modified))}`}</small></button>`).join('') || '<p class="muted center">No surveys saved yet.</p>';
  $('#o-list').querySelectorAll('[data-f]').forEach((b) => {
    b.onclick = async () => {
      const f = files[+b.dataset.f];
      b.disabled = true;
      try {
        const data = await od.readSurvey(f);
        const p = (readBackup(data) || [])[0];
        if (!p) throw new Error('That file is not a survey');
        if (projects.some((x) => x.id === p.id)) {
          if (!(await confirmBox(`"${p.name}" is already on this phone. Add any pins it's missing? Nothing on this phone is changed or removed.`, 'Add'))) { b.disabled = false; return; }
        } else od.adopt(p, f, data.finished);
        const got = mergeBackup(projects, [p]);
        save();
        closeSheet();
        renderProjects();
        toast(got.surveys ? 'Survey is back on this phone' : `${plural(got.pins, 'pin')} added`);
      } catch (e) { b.disabled = false; toast(e.message, 4000); }
    };
  });
};

// Finish a survey, in one go: make the PDF if there isn't a current one, then save it, its photos and every other
// export to OneDrive. Without OneDrive it stops after the PDF, ready to share.
async function finishSurvey() {
  const p = cur;
  if (!p.pins.length) { toast('No pins yet'); return; }
  const photos = pdfPhotos.projectId === p.id ? pdfPhotos.list : [];
  // Photos are only held while the app is open, so a later finish could replace a PDF that had them.
  const flagged = p.pins.filter((x) => x.photoFlag || (x.photos && x.photos.length)).length;
  if (!photos.length && flagged && !(await confirmBox(`${plural(flagged, 'pin')} should have photos, but none are added right now. Finish without photos? The PDF won't show any.`, 'Finish without'))) return;
  if (!(await ensurePdf())) return;
  if (!od.connected()) { openExport(); return; }
  const files = [readyPdf.f, ...['txt', 'kml', 'csv', 'json'].map(fileFor)];
  try { files.push(...await photoFiles(photos)); } catch { toast('A photo could not be read. Add the photos again, then finish.', 5000); return; }
  try { await od.finishSurvey(p, surveyFileName(p), files); } catch { toast('Could not keep the files on this phone. Free some space and try again.', 5000); return; }
  save();
  openExport();
  toast('Saving to OneDrive…');
  await od.saveNow();
  if (cur === p && $('#x-finish')) openExport();
}
// Full-size photos, named by the pin they belong to.
async function photoFiles(photos) {
  const used = new Set();
  const out = [];
  for (const m of photos) {
    const pin = m.pinId && cur.pins.find((p) => p.id === m.pinId);
    const label = pin ? `${isPhotoSpot(pin) ? 'Photo spot' : 'Pin'} ${pin.n}` : 'Not linked';
    const [, base, ext] = m.name.replace(/["*:<>?/\\|#%]/g, '_').match(/^(.*?)(\.[^.]*)?$/);
    let name = `${label} - ${base}${ext || ''}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${label} - ${base} (${n})${ext || ''}`;
    used.add(name.toLowerCase());
    out.push({ name: `Photos/${name}`, type: m.file.type || 'image/jpeg', bytes: await m.file.arrayBuffer() });
  }
  return out;
}
const surveyFileName = (p) => `${safeFileName(p.name)} ${p.id.slice(-6)}`;

// ---------------- Recent changes ----------------
let changesFrom = null; // survey to go back to, or null for the first screen
async function openChanges(fromId = null) {
  changesFrom = fromId;
  show('view-changes');
  const box = $('#ch-list');
  let list = [];
  try { await historyChain; list = await listEntries(fromId); } catch { box.innerHTML = '<p class="muted center">This browser can\'t keep a change history.</p>'; return; }
  box.innerHTML = list.length ? list.map((e, i) => `<div class="change"><div><b>${esc(e.title)}</b><span class="muted small">${fmtTime(e.t)}</span></div>
    <button class="btn" data-undo="${i}">Undo</button></div>`).join('') : '<p class="muted center">No recent edits or deletions.</p>';
  box.querySelectorAll('[data-undo]').forEach((b) => {
    b.onclick = async () => {
      const e = list[+b.dataset.undo];
      if (!(await confirmBox(`Undo "${e.title}"? It goes back to how it was before that change. Later changes to the same items are replaced.`, 'Undo'))) return;
      const r = undoEntry(projects, e);
      if (r.done) save();
      toast(r.missing ? 'That survey was deleted. Undo the survey deletion first.' : r.done ? 'Done. It\'s back the way it was.' : 'That survey is already on this phone.', 3500);
      openChanges(changesFrom);
    };
  });
}
$('#bk-changes').onclick = () => openChanges();
$('#ch-back').onclick = () => (changesFrom ? openSurvey(changesFrom) : renderProjects());

// ---------------- Setup screen ----------------
let setupDraft = null;

function openSetup(project) {
  setupDraft = project
    ? { editing: project, name: project.name, styles: project.styles.map((s) => ({ ...s })), lots: [...project.lots] }
    : { editing: null, name: '', styles: [], lots: [] };
  $('#setup-title').textContent = project ? 'Edit survey' : 'New survey';
  const parts = splitName(setupDraft.name);
  $('#setup-name').value = parts.site;
  $('#setup-address').value = parts.address;
  addrAsked = parts.address; // an existing address isn't checked again until it changes
  setAddrHint(null);
  $('#setup-save').textContent = project ? 'Save' : 'Start surveying';
  $('#setup-delete').hidden = !project;
  renderSetupChips();
  show('view-setup');
}

// ---------------- Address box ----------------
let addrAsked = '';
function setAddrHint(h) {
  const el = $('#addr-hint');
  el.hidden = !h || !h.text;
  if (el.hidden) return;
  el.className = `addr-hint ${h.tone}`;
  el.innerHTML = `<span>${esc(h.text)}</span>${h.use ? '<button class="btn" id="addr-use">Use this</button>' : ''}`;
  if (h.use) $('#addr-use').onclick = () => { $('#setup-address').value = h.use; addrAsked = h.use; setAddrHint({ tone: 'ok', text: '✓ Address found' }); };
}
$('#setup-address').onchange = async () => {
  const a = $('#setup-address').value.trim();
  if (a === addrAsked) return;
  addrAsked = a;
  if (a.length < 5) { setAddrHint(null); return; }
  setAddrHint({ tone: 'none', text: 'Checking the address…' });
  const c = await checkAddress(a);
  if (addrAsked === a) setAddrHint(hintFor(c)); // unless it changed while we waited
};
$('#setup-address').oninput = () => { if ($('#setup-address').value.trim() !== addrAsked) { addrAsked = ''; setAddrHint(null); } };
$('#addr-here').onclick = async () => {
  const b = $('#addr-here');
  b.disabled = true;
  setAddrHint({ tone: 'none', text: 'Finding the closest address…' });
  try {
    const at = fix && Date.now() - fix.t < 60000 ? fix : await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), no, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }));
    const a = await nearestAddress(at.lat, at.lng);
    if (a) { $('#setup-address').value = a; addrAsked = a; setAddrHint({ tone: 'warn', text: 'This is the closest address to you. Check the number.' }); }
    else setAddrHint({ tone: 'warn', text: 'No address found near you. Type it instead.' });
  } catch { setAddrHint({ tone: 'warn', text: "Couldn't find your address right now. Type it instead." }); }
  b.disabled = false;
};

function usedStyleIds(p) {
  return new Set(p ? p.pins.flatMap((x) => x.items.map((i) => i.s)) : []);
}

function renderSetupChips() {
  const used = usedStyleIds(setupDraft.editing);
  const usedLots = new Set(setupDraft.editing ? setupDraft.editing.pins.map((x) => x.lot) : []);
  $('#setup-styles').innerHTML = setupDraft.styles.map((s, i) => `<div class="style-row">
      <div class="sr-top"><span class="dot" style="background:${s.color || '#9aa5ae'}"></span>
        <button class="sr-name" data-rn="${i}">${esc(s.name)}</button>
        ${used.has(s.id) ? '' : `<button class="x" data-si="${i}" aria-label="Remove">×</button>`}</div>
      <div class="sr-ctrl"><span class="muted small">Usual heads</span>
        <button class="step sm" data-hm="${i}">−</button><b class="hv">${s.heads}</b><button class="step sm" data-hp="${i}">+</button>
        <span class="seg tight">${lampButtons((l) => `data-lamp="${i}|${l}"`, s.lamp)}</span>
      </div>
      ${s.headsGuessed ? '<div class="small warn">Guessed from the name. Check heads and lamp, then save.</div>' : ''}
    </div>`).join('') ||
    '<span class="muted small">No styles yet. Add the ones you expect. Heads and bulb type are filled in from the name.</span>';
  document.querySelectorAll('[data-hm]').forEach((b) => { b.onclick = () => { const st = setupDraft.styles[+b.dataset.hm]; st.heads = clampHeads(st.heads - 1); renderSetupChips(); }; });
  document.querySelectorAll('[data-hp]').forEach((b) => { b.onclick = () => { const st = setupDraft.styles[+b.dataset.hp]; st.heads = clampHeads(st.heads + 1); renderSetupChips(); }; });
  document.querySelectorAll('[data-lamp]').forEach((b) => {
    b.onclick = () => { const [i, l] = b.dataset.lamp.split('|'); const st = setupDraft.styles[+i]; st.lamp = st.lamp === l ? '' : l; renderSetupChips(); };
  });
  document.querySelectorAll('[data-rn]').forEach((b) => {
    b.onclick = async () => {
      const st = setupDraft.styles[+b.dataset.rn];
      const name = await askText('Rename style', '', st.name);
      if (!name || setupDraft.styles.some((x) => x !== st && x.name.toLowerCase() === name.toLowerCase())) return;
      // Heads and lamp follow the new name unless you had set them by hand.
      const before = guessStyleMeta(st.name);
      const after = guessStyleMeta(name);
      const changed = [];
      if (st.heads === before.heads && after.heads !== st.heads) { st.heads = after.heads; changed.push(plural(after.heads, 'head')); }
      if ((st.lamp || '') === before.lamp && after.lamp !== (st.lamp || '')) { st.lamp = after.lamp; changed.push(after.lamp || 'no lamp type'); }
      st.name = name;
      renderSetupChips();
      if (changed.length) toast(`Updated to match the new name: ${changed.join(', ')}. Check, then Save.`, 4000);
    };
  });
  $('#setup-lots').innerHTML = setupDraft.lots.map((l, i) => `<span class="chip">${esc(l)}${usedLots.has(l) ? '' :
    `<button class="x" data-li="${i}" aria-label="Remove">×</button>`}</span>`).join('') ||
    '<span class="muted small">None: everything goes under "Main lot".</span>';
  document.querySelectorAll('[data-si]').forEach((b) => { b.onclick = () => { setupDraft.styles.splice(+b.dataset.si, 1); renderSetupChips(); }; });
  document.querySelectorAll('[data-li]').forEach((b) => { b.onclick = () => { setupDraft.lots.splice(+b.dataset.li, 1); renderSetupChips(); }; });
}

function setupAddStyle() {
  const inp = $('#setup-style-input');
  // One entry is one style: commas are part of the name.
  {
    const n = inp.value.trim();
    if (n && !setupDraft.styles.some((s) => s.name.toLowerCase() === n.toLowerCase())) setupDraft.styles.push({ id: null, name: n, ...guessStyleMeta(n) });
  }
  inp.value = '';
  inp.focus();
  renderSetupChips();
}
function setupAddLot() {
  const inp = $('#setup-lot-input');
  for (const part of inp.value.split(',')) {
    const n = part.trim();
    if (n && !setupDraft.lots.includes(n)) setupDraft.lots.push(n);
  }
  inp.value = '';
  inp.focus();
  renderSetupChips();
}
$('#setup-style-add').onclick = setupAddStyle;
$('#setup-lot-add').onclick = setupAddLot;
$('#setup-style-input').onkeydown = (e) => { if (e.key === 'Enter') setupAddStyle(); };
$('#setup-lot-input').onkeydown = (e) => { if (e.key === 'Enter') setupAddLot(); };
$('#setup-back').onclick = () => (setupDraft.editing ? openSurvey(setupDraft.editing.id) : renderProjects());

$('#setup-save').onclick = () => {
  // Pick up anything typed but not yet added.
  if ($('#setup-style-input').value.trim()) setupAddStyle();
  if ($('#setup-lot-input').value.trim()) setupAddLot();
  const name = joinName($('#setup-name').value, $('#setup-address').value);
  if (!name) { toast('Enter the address, or a name'); $('#setup-address').focus(); return; }
  if (setupDraft.editing) {
    const p = setupDraft.editing;
    p.name = name;
    const keep = setupDraft.styles.filter((s) => s.id).map((s) => s.id);
    p.styles = p.styles.filter((s) => keep.includes(s.id));
    for (const d of setupDraft.styles.filter((x) => x.id)) {
      const st = p.styles.find((x) => x.id === d.id);
      Object.assign(st, { name: d.name, heads: clampHeads(d.heads), lamp: d.lamp || '' });
      delete st.headsGuessed;
    }
    setupDraft.styles.filter((s) => !s.id).forEach((s) => addStyle(p, s.name, { heads: s.heads, lamp: s.lamp }));
    p.lots = p.lots.filter((l) => setupDraft.lots.includes(l));
    setupDraft.lots.forEach((l) => addLot(p, l));
    if (!p.lots.length) addLot(p, 'Main lot');
    if (!p.lots.includes(p.curLot)) p.curLot = p.lots[0];
    p.updated = Date.now();
    p.changesSinceBackup = (p.changesSinceBackup || 0) + 1;
    save();
    openSurvey(p.id);
  } else {
    const p = newProject(name, setupDraft.styles.map((s) => ({ name: s.name, heads: s.heads, lamp: s.lamp })), setupDraft.lots);
    p.updated = Date.now();
    projects.push(p);
    save();
    openSurvey(p.id);
  }
};
$('#setup-delete').onclick = async () => {
  const p = setupDraft.editing;
  if (!p) return;
  if (!(await confirmBox(`Delete "${p.name}" and all ${p.pins.length} pins? You can undo this for 30 days under Recent changes on the first screen${od.connected() ? ', and its OneDrive file stays' : ''}.`, 'Delete', true))) return;
  projects = projects.filter((x) => x.id !== p.id);
  save();
  renderProjects();
};

// ---------------- Map and GPS ----------------
let map = null;
let baseSat;
let baseStreet;
let meMarker;
let accCircle;
let pinLayer;
let follow = true;
let popupOpen = false;
let fix = null; // {lat, lng, acc, t}
let gpsError = null;
let watchId = null;

function initMap() {
  if (map || !window.L) return;
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView([40.08, -74.2], 17);
  baseSat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 21, maxNativeZoom: 19, attribution: 'Imagery © Esri',
  });
  baseStreet = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap',
  });
  baseSat.addTo(map);
  pinLayer = L.layerGroup().addTo(map);
  accCircle = L.circle([0, 0], { radius: 1, color: '#0071bc', weight: 1, fillOpacity: 0.12, interactive: false });
  meMarker = L.marker([0, 0], { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, zIndexOffset: 1000 });

  const Ctl = L.Control.extend({
    onAdd() {
      const div = L.DomUtil.create('div', 'map-btns');
      div.innerHTML = '<button class="map-btn on" id="btn-follow" title="Follow me">◎</button>' +
        '<button class="map-btn" id="btn-layer" title="Street / satellite">MAP</button>' +
        '<button class="map-btn" id="btn-zin">+</button><button class="map-btn" id="btn-zout">−</button>';
      L.DomEvent.disableClickPropagation(div);
      return div;
    },
  });
  new Ctl({ position: 'topright' }).addTo(map);
  $('#btn-follow').onclick = () => { setFollow(true); if (fix) map.setView([fix.lat, fix.lng], Math.max(map.getZoom(), 19)); };
  $('#btn-layer').onclick = () => {
    if (map.hasLayer(baseSat)) { map.removeLayer(baseSat); baseStreet.addTo(map); $('#btn-layer').textContent = 'SAT'; } else { map.removeLayer(baseStreet); baseSat.addTo(map); $('#btn-layer').textContent = 'MAP'; }
  };
  $('#btn-zin').onclick = () => map.zoomIn();
  $('#btn-zout').onclick = () => map.zoomOut();
  map.on('dragstart', () => setFollow(false));
  // Following you would slide an open popup off the screen, so it waits until the popup is closed.
  map.on('popupopen', () => { popupOpen = true; });
  map.on('popupclose', () => { popupOpen = false; });

  // Buttons inside pin popups.
  map.getContainer().addEventListener('click', (e) => {
    const mv = e.target.closest('[data-move]');
    if (mv) { map.closePopup(); startMove(mv.dataset.move); return; }
    const b = e.target.closest('[data-edit]');
    if (b) {
      map.closePopup();
      const pin = cur && cur.pins.find((x) => x.id === b.dataset.edit);
      if (pin) openPinSheet(pin);
    }
  });
}

function setFollow(on) {
  follow = on;
  const b = $('#btn-follow');
  if (b) b.classList.toggle('on', on);
}

function startGps() {
  if (watchId !== null) return;
  if (!('geolocation' in navigator)) { gpsError = 'This browser has no GPS access'; updateGpsUi(); return; }
  watchId = navigator.geolocation.watchPosition((pos) => {
    gpsError = null;
    fix = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, t: Date.now() };
    if (map) {
      meMarker.setLatLng([fix.lat, fix.lng]);
      accCircle.setLatLng([fix.lat, fix.lng]).setRadius(fix.acc);
      if (!map.hasLayer(meMarker)) { meMarker.addTo(map); accCircle.addTo(map); map.setView([fix.lat, fix.lng], 19); }
      else if (follow && !moving && !popupOpen) map.panTo([fix.lat, fix.lng], { animate: true });
    }
    updateGpsUi();
  }, (err) => {
    gpsError = err.code === 1 ? 'Location blocked: allow location for this site' : 'GPS error: ' + err.message;
    updateGpsUi();
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}
setInterval(() => updateGpsUi(), 5000);

function gpsQuality(accM) {
  const ft = toFt(accM);
  return ft <= 16 ? 'good' : ft <= 40 ? 'ok' : 'bad';
}

function updateGpsUi() {
  const s = $('#gps-status');
  const btn = $('#btn-pin');
  const sub = $('#pin-sub');
  if (!s) return;
  if (gpsError) {
    s.className = 'gps bad'; s.textContent = 'No GPS';
    btn.disabled = true; sub.textContent = gpsError;
    return;
  }
  if (!fix) { s.className = 'gps bad'; s.textContent = 'Waiting for GPS…'; btn.disabled = true; sub.textContent = 'waiting for GPS'; return; }
  const age = (Date.now() - fix.t) / 1000;
  const ft = toFt(fix.acc);
  if (age > 30) { s.className = 'gps bad'; s.textContent = `GPS stale (${Math.round(age)}s)`; } else {
    s.className = `gps ${gpsQuality(fix.acc)}`; s.textContent = `±${ft} ft`;
  }
  btn.disabled = false;
  sub.textContent = cur ? `${cur.curLot} · ±${ft} ft` : '';
}

function pinIcon(pin) {
  if (isPhotoSpot(pin)) {
    return L.divIcon({ className: '', html: `<div class="spot-pin"><span>📷</span><b>${pin.n}</b></div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
  }
  const style = pin.items.length && cur.styles.find((s) => s.id === pin.items[0].s);
  const color = style ? style.color : '#777';
  const size = pin.n >= 100 ? 28 : 24;
  return L.divIcon({ className: '', html: `<div class="pin-num" style="background:${color};width:${size}px;height:${size}px">${pin.n}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}

function popupHtml(pin) {
  const heads = pinHeads(cur, pin);
  return `<span class="popup-x"></span><b>#${pin.n}</b> · ${esc(pin.lot)}<br>${isPhotoSpot(pin) ? '📷 Photo spot' : esc(pinItemsText(cur, pin)) || '<i>no fixture</i>'}` +
    `${needsHeadTotal(cur, pin) ? `<br>${plural(heads, pinUnit(cur, pin))}` : ''}${pin.odd && pin.odd.q ? `<br>Mixed: ${esc(oddText(cur, pin))}` : ''}` +
    `${pin.watt ? `<br>${esc(pin.watt)}` : ''}${pin.height ? `<br>Height ${esc(pin.height)}` : ''}` +
    `${pin.cond ? `<br>${esc(pin.cond)}` : ''}${pin.notes ? `<br>${esc(pin.notes)}` : ''}` +
    `${pin.photos && pin.photos.length ? `<br>📷 ${pin.photos.map((p) => esc(p.name)).join(', ')}` : pin.photoFlag ? '<br>📷 photo taken' : ''}` +
    `<br><span style="color:#666">${fmtTime(pin.t)} · ±${toFt(pin.acc)} ft</span>` +
    `<div class="popup-btns"><button class="btn" data-edit="${pin.id}">Edit</button><button class="btn" data-move="${pin.id}">Move</button></div>`;
}

function drawPins() {
  if (!cur) return;
  if (map) {
    pinLayer.clearLayers();
    for (const pin of cur.pins) {
      if (pin.id === moving) continue; // it is under the crosshair
      L.marker([pin.lat, pin.lng], { icon: pinIcon(pin) }).bindPopup(popupHtml(pin), { maxWidth: 270, minWidth: 200, autoPanPaddingTopLeft: [10, 10], autoPanPaddingBottomRight: [64, 10] }).addTo(pinLayer);
    }
  }
  const n = fixturePins(cur).length;
  const h = cur.pins.reduce((a, p) => a + pinHeads(cur, p), 0);
  const spots = cur.pins.length - n;
  $('#pin-count').textContent = `${plural(n, 'pin')} · ${plural(h, 'head')}${spots ? ` · ${spots}📷` : ''}`;
  $('#survey-menu').classList.toggle('dot', cur.changesSinceBackup > 0 && cur.pins.length > 0);
}

// ---------------- Survey screen ----------------
function openSurvey(id) {
  cur = projects.find((p) => p.id === id);
  if (!cur) { renderProjects(); return; }
  $('#survey-title').textContent = cur.name;
  $('#lot-chip').textContent = cur.curLot;
  show('view-survey');
  initMap();
  startGps();
  drawPins();
  if (map && !fix && cur.pins.length) {
    map.fitBounds(L.latLngBounds(cur.pins.map((p) => [p.lat, p.lng])), { maxZoom: 19, padding: [30, 30] });
  }
  updateGpsUi();
}
$('#survey-back').onclick = () => {
  endMove(false);
  closeSheet();
  if (od.connected()) od.saveNow();
  else if (cur && cur.changesSinceBackup > 0 && cur.pins.length) toast(`Reminder: ${plural(cur.changesSinceBackup, 'change')} not backed up yet (☰ → Finish and share)`, 4000);
  renderProjects();
};

$('#lot-chip').onclick = async () => {
  const v = await chooseFrom('Pins go to which lot?', [
    ...cur.lots.map((l) => ({ label: (l === cur.curLot ? '✓ ' : '') + l, value: l })),
    { label: '+ New lot', value: '__new' },
  ]);
  if (!v) return;
  let lot = v;
  if (v === '__new') {
    lot = await askText('New lot name', 'e.g. Lot C');
    if (!lot) return;
    addLot(cur, lot);
  }
  cur.curLot = lot;
  $('#lot-chip').textContent = lot;
  touch();
  updateGpsUi();
};

function touch() {
  cur.updated = Date.now();
  cur.changesSinceBackup = (cur.changesSinceBackup || 0) + 1;
  save();
}

$('#btn-pin').onclick = () => {
  if (!fix) return;
  // Snapshot the position at the moment of the tap.
  const draft = {
    id: null, lat: fix.lat, lng: fix.lng, acc: fix.acc, t: Date.now(), lot: cur.curLot,
    kind: 'fixture', items: [], watt: '', height: '', cond: '', notes: '', photoFlag: false, odd: null,
  };
  openPinSheet(draft);
};

// ---------------- Pin sheet ----------------
let draft = null;

function recentValues(field) {
  const seen = [];
  for (let i = cur.pins.length - 1; i >= 0 && seen.length < 6; i--) {
    const v = (cur.pins[i][field] || '').trim();
    if (v && !seen.includes(v)) seen.push(v);
  }
  return seen;
}

function openPinSheet(pin) {
  const isNew = !pin.id;
  draft = JSON.parse(JSON.stringify(pin));
  const accFt = toFt(draft.acc);
  const lowAcc = accFt > 40;
  const title = isNew ? `New pin #${cur.nextN}` : `Pin #${draft.n}`;
  openSheet(`
    <div class="sheet-head"><h2>${title}<span class="sub">${esc(draft.lot)} · ±${accFt} ft${draft.moved ? ' (moved by hand)' : ''}</span></h2>
      ${isNew ? '' : '<button class="btn" id="ps-lot">Lot</button>'}</div>
    <div class="scroll pad">
      ${lowAcc && isNew ? `<p class="small" style="color:var(--red);margin-top:0">Low accuracy (±${accFt} ft). </p><button class="btn" id="ps-place" style="width:100%;margin-bottom:12px" disabled>Save and place it on the map</button>` : ''}
      <div id="ps-grid" class="style-grid"></div>
      <div id="ps-picked" class="picked"></div>
      <div class="more-wrap">
      <label class="photo-check"><input type="checkbox" id="ps-photo" ${draft.photoFlag ? 'checked' : ''}> 📷 Photo taken</label>
      <details class="more" id="ps-more" ${draft.watt || draft.height || draft.cond || draft.notes || (draft.odd && draft.odd.q) ? 'open' : ''}>
        <summary>More details</summary>
        <div class="inner">
          <div class="fixture-only" id="ps-other"></div>
          <label class="field fixture-only">Wattage / lamp
            <input type="text" id="ps-watt" value="${esc(draft.watt)}" placeholder="e.g. 400W MH" autocomplete="off">
            <div class="seg" id="ps-watt-recent"></div>
          </label>
          <label class="field fixture-only">Pole or mount height
            <input type="text" id="ps-height" value="${esc(draft.height)}" placeholder="e.g. 25ft" autocomplete="off">
            <div class="seg" id="ps-height-recent"></div>
          </label>
          <div class="field fixture-only">Heads with a different lamp
            <div class="muted small" style="font-weight:400">Changes the lamp on heads you already counted. For an extra fixture on the same pole, tap its card too.</div>
            <div class="row" style="align-items:center"><button class="step" id="ps-odd-m">−</button><b class="qty" id="ps-odd-q">${draft.odd ? draft.odd.q : 0}</b><button class="step" id="ps-odd-p">+</button>
              <span class="seg tight" id="ps-odd-lamp">${lampButtons((l) => `data-l="${l}"`, draft.odd ? draft.odd.lamp : '')}</span></div>
          </div>
          <div class="field fixture-only">Condition
            <div class="seg" id="ps-cond">${['Working', 'Out', 'Damaged'].map((c) => `<button data-c="${c}" class="${draft.cond === c ? 'on' : ''}">${c}</button>`).join('')}</div>
          </div>
          <label class="field">Notes
            <textarea id="ps-notes" rows="3" placeholder="Anything else (use the keyboard mic to dictate)">${esc(draft.notes)}</textarea>
          </label>
          ${isNew ? '' : `<button class="btn" id="ps-move" style="width:100%">Move pin on map</button>
          <button class="btn" id="ps-here" style="width:100%;margin-top:8px">Re-pin at my current location</button>
          <button class="btn danger" id="ps-del" style="margin-top:8px">Delete pin</button>`}
        </div>
      </details>
      </div>
    </div>
    <div class="sheet-foot"><button class="btn" id="ps-cancel">Cancel</button><button class="btn primary" id="ps-save">Save</button></div>`);
  renderStylePicker();
  renderRecent('watt', '#ps-watt', '#ps-watt-recent');
  renderRecent('height', '#ps-height', '#ps-height-recent');

  $('#ps-watt').oninput = (e) => { draft.watt = e.target.value; };
  $('#ps-height').oninput = (e) => { draft.height = e.target.value; };
  $('#ps-notes').oninput = (e) => { draft.notes = e.target.value; updateSaveBtn(); };
  $('#ps-photo').onchange = (e) => { draft.photoFlag = e.target.checked; };
  const renderOdd = () => {
    $('#ps-odd-q').textContent = draft.odd ? draft.odd.q : 0;
    $('#ps-odd-lamp').querySelectorAll('button').forEach((x) => x.classList.toggle('on', !!(draft.odd && draft.odd.lamp === x.dataset.l)));
  };
  const maxOdd = () => Math.max(0, pinHeads(cur, draft));
  const setOdd = (q, lamp) => {
    q = Math.max(0, Math.min(q, maxOdd()));
    if (!q) { draft.odd = null; renderOdd(); return; }
    const base = draft.items.length ? styleById(cur, draft.items[0].s) : null;
    const guess = lamp || (draft.odd && draft.odd.lamp) || (base && base.lamp.startsWith('LED') ? 'MH' : base && base.lamp === 'MH' ? 'LED' : '');
    draft.odd = { q, lamp: guess };
    renderOdd();
  };
  $('#ps-odd-m').onclick = () => setOdd((draft.odd ? draft.odd.q : 0) - 1);
  $('#ps-odd-p').onclick = () => { if (!draft.items.length) { toast('Pick a style first'); return; } setOdd((draft.odd ? draft.odd.q : 0) + 1); };
  $('#ps-odd-lamp').querySelectorAll('button').forEach((b) => {
    b.onclick = () => { if (!draft.odd) setOdd(1, b.dataset.l); else { draft.odd.lamp = b.dataset.l; renderOdd(); } };
  });
  $('#ps-cond').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      draft.cond = draft.cond === b.dataset.c ? '' : b.dataset.c;
      $('#ps-cond').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.c === draft.cond));
    };
  });
  $('#ps-cancel').onclick = async () => {
    if (isNew && (draft.items.length || draft.notes) && !(await confirmBox('Discard this pin?', 'Discard', true))) return;
    closeSheet();
  };
  $('#ps-save').onclick = () => savePin(isNew);
  if ($('#ps-place')) $('#ps-place').onclick = () => { savePin(true, true); startMove(draft.id); };
  if (!isNew) {
    $('#ps-del').onclick = async () => {
      if (!(await confirmBox(`Delete pin #${draft.n}?`, 'Delete', true))) return;
      cur.pins = cur.pins.filter((p) => p.id !== draft.id);
      touch(); drawPins(); closeSheet(); toast(`Pin #${draft.n} deleted`);
    };
    $('#ps-move').onclick = () => { const id = draft.id; savePin(false, true); startMove(id); };
    $('#ps-here').onclick = async () => {
      if (!fix) { toast('No GPS fix yet'); return; }
      if (!(await confirmBox(`Move pin #${draft.n} to where you are standing now (±${toFt(fix.acc)} ft)?`, 'Move'))) return;
      draft.lat = fix.lat; draft.lng = fix.lng; draft.acc = fix.acc; draft.moved = false;
      savePin(false);
    };
    $('#ps-lot').onclick = async () => {
      const v = await chooseFrom(`Pin #${draft.n} belongs to`, cur.lots.map((l) => ({ label: (l === draft.lot ? '✓ ' : '') + l, value: l })));
      if (v) { draft.lot = v; $('.sheet-head .sub').textContent = `${v} · ±${accFt} ft`; }
    };
  }
  updateSaveBtn();
}

function renderRecent(field, inputSel, boxSel) {
  const vals = recentValues(field);
  const box = $(boxSel);
  box.innerHTML = vals.map((v) => `<button type="button">${esc(v)}</button>`).join('');
  box.querySelectorAll('button').forEach((b) => {
    b.onclick = (e) => { e.preventDefault(); $(inputSel).value = b.textContent; draft[field] = b.textContent; };
  });
}

const stepper = (it, unit, min) => {
  const n = unit === 'h' ? itemHeads(cur, it) : it.q;
  return `<button class="step" data-step="${it.s}|${unit}|-1" aria-label="Fewer" ${n <= min ? 'disabled' : ''}>−</button><span class="qty">${unit === 'h' ? plural(n, styleUnit(styleById(cur, it.s))) : `${n}pcs`}</span><button class="step" data-step="${it.s}|${unit}|1" aria-label="More">+</button>`;
};

function renderStylePicker() {
  const picked = new Set(draft.items.map((it) => it.s));
  const cards = styleCards(cur);
  const spot = draft.kind === 'photo';
  $('#ps-grid').innerHTML = `<button class="style-btn spot ${spot ? 'sel' : ''}" style="--c:#0071bc" id="ps-spot">📷 Photo spot<small>Notes and photos only, not counted</small></button>` + cur.styles.map((s) => {
    return `<button class="style-btn ${picked.has(s.id) ? 'sel' : ''}" style="--c:${s.color}" data-s="${s.id}" aria-pressed="${picked.has(s.id)}">${cardInner(cards.get(s.id))}${picked.has(s.id) ? '<span class="badge">✓</span>' : ''}</button>`;
  }).join('') + '<button class="style-btn add" id="ps-newstyle">+ New style</button>';
  $('#ps-grid').querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => { draft.kind = 'fixture'; toggleStyle(b.dataset.s); }; });
  $('#ps-spot').onclick = () => {
    draft.kind = draft.kind === 'photo' ? 'fixture' : 'photo';
    if (draft.kind === 'photo') { draft.items = []; draft.odd = null; draft.cond = ''; const more = $('#ps-more'); if (more) more.open = true; }
    renderStylePicker();
    updateSaveBtn();
  };
  $('#ps-newstyle').onclick = async () => {
    const def = await styleDialog();
    if (!def) return;
    const s = addStyle(cur, def.name, def);
    touch();
    draft.kind = 'fixture';
    if (!draft.items.some((it) => it.s === s.id)) toggleStyle(s.id); else renderStylePicker();
  };
  const card = (it) => cards.get(it.s) || { title: styleName(cur, it.s), lamp: '', details: [], notes: [], mounts: [], heads: 1 };
  const isPole = (it) => countsHeads(styleById(cur, it.s));
  // Main row: heads for a pole, pieces for anything else. The other number shows beside the name when it isn't 1.
  $('#ps-picked').innerHTML = draft.items.length ? draft.items.map((it) => {
    const other = isPole(it) ? (it.q > 1 ? `${it.q}pcs` : '') : (itemHeads(cur, it) > 1 ? `${plural(itemHeads(cur, it), styleUnit(styleById(cur, it.s)))} each` : '');
    const c = card(it);
    const tags = lampTag(c.lamp) + (other ? `<i class="tag">${other}</i>` : '');
    return `<div class="picked-row"><span class="name">${c.height ? `${c.height}ft ` : ''}${esc(c.title)}${tags ? `<span class="sc-tags">${tags}</span>` : ''}</span>${isPole(it) ? stepper(it, 'h', 1) : stepper(it, 'q', 1)}</div>`;
  }).join('')
    : spot ? '<p class="muted small center">Photo spot: add a note under More details if you like. Photos get linked when you export.</p>'
      : '<p class="muted small center">Tap a style to select it. Tap it again to unselect.</p>';
  // The rarely needed other number, under More details.
  $('#ps-other').innerHTML = draft.items.map((it) => `<div class="picked-row"><span class="name">${esc(card(it).title)}<small>${isPole(it) ? 'How many at this spot' : `${styleUnit(styleById(cur, it.s)) === 'bulb' ? 'Bulbs' : 'Heads'} on each one`}</small></span>${isPole(it) ? stepper(it, 'q', 1) : stepper(it, 'h', 1)}</div>`).join('');
  document.querySelectorAll('.fixture-only').forEach((el) => { el.hidden = spot; });
  $('#sheet').querySelectorAll('[data-step]').forEach((b) => {
    b.onclick = () => { const [id, unit, d] = b.dataset.step.split('|'); step(id, unit, +d); };
  });
}

function toggleStyle(styleId) {
  const i = draft.items.findIndex((x) => x.s === styleId);
  if (i >= 0) draft.items.splice(i, 1);
  else {
    const st = styleById(cur, styleId);
    // A pole keeps the head count seen on site, even if the style's usual count is changed later.
    draft.items.push({ s: styleId, q: 1, ...(countsHeads(st) ? { h: st.heads } : {}) });
  }
  itemsChanged();
}

function step(styleId, unit, d) {
  const it = draft.items.find((x) => x.s === styleId);
  if (!it) return;
  if (unit === 'h') it.h = clampHeads(itemHeads(cur, it) + d);
  else it.q = Math.max(1, it.q + d);
  itemsChanged();
}

function itemsChanged() {
  if (draft.odd) {
    const max = pinHeads(cur, draft);
    if (!max) draft.odd = null; else draft.odd.q = Math.min(draft.odd.q, max);
    const q = $('#ps-odd-q');
    if (q) q.textContent = draft.odd ? draft.odd.q : 0;
  }
  renderStylePicker();
  updateSaveBtn();
}

function updateSaveBtn() {
  for (const b of [$('#ps-save'), $('#ps-place')]) if (b) b.disabled = draft.kind !== 'photo' && !draft.items.length && !draft.notes.trim();
}

function savePin(isNew, keepOpen = false) {
  if (draft.kind === 'photo') { draft.items = []; draft.odd = null; draft.cond = ''; draft.watt = ''; draft.height = ''; }
  if (!draft.kind) draft.kind = 'fixture';
  draft.notes = draft.notes.trim();
  draft.watt = draft.watt.trim();
  draft.height = draft.height.trim();
  if (isNew) {
    draft.id = uid();
    draft.n = cur.nextN++;
    draft.photos = [];
    cur.pins.push(draft);
  } else {
    const i = cur.pins.findIndex((p) => p.id === draft.id);
    if (i >= 0) cur.pins[i] = draft;
  }
  touch();
  drawPins();
  if (!keepOpen) closeSheet();
  if (isNew) toast(`Pin #${draft.n} saved: ${draft.kind === 'photo' ? 'photo spot' : pinItemsText(cur, draft) || 'note only'}`);
}

// ---------------- Move a pin ----------------
// The pin stays under a crosshair in the middle of the map and the map slides beneath it, so a finger never covers the spot.
let moving = null; // id of the pin being moved
function startMove(id) {
  closeSheet();
  if (moving) endMove(false); // only one pin moves at a time
  const pin = cur.pins.find((p) => p.id === id);
  if (!pin) return;
  if (!map) { toast('Map is not loaded, so pins cannot be moved right now'); return; }
  setFollow(false);
  moving = id;
  setMoveMode(true);
  map.setView([pin.lat, pin.lng], Math.max(map.getZoom(), 20), { animate: false });
  $('#cross-n').textContent = `#${pin.n}`;
  drawPins();
}
// Zooming keeps the middle of the map still, so it never shifts the chosen spot. The big pin button makes room for the map.
function setMoveMode(on) {
  $('#view-survey').classList.toggle('moving', on);
  $('#move-bar').hidden = !on;
  $('#crosshair').hidden = !on;
  for (const k of ['touchZoom', 'doubleClickZoom', 'scrollWheelZoom']) map.options[k] = on ? 'center' : true;
  map.invalidateSize({ animate: false });
}
function endMove(apply) {
  if (!moving) return;
  const pin = cur.pins.find((p) => p.id === moving);
  const ll = map.getCenter(); // before the map changes size
  moving = null;
  setMoveMode(false);
  if (apply && pin) { pin.lat = ll.lat; pin.lng = ll.lng; pin.moved = true; touch(); toast(`Pin #${pin.n} moved`); }
  drawPins();
}
$('#move-done').onclick = () => endMove(true);
$('#move-cancel').onclick = () => endMove(false);

// ---------------- Menu ----------------
$('#survey-menu').onclick = () => {
  endMove(false);
  openSheet(`<div class="sheet-head"><h2>${esc(cur.name)}</h2><button class="btn" id="m-close">Close</button></div>
    <div class="scroll pad">
      <button class="menu-item" id="m-list">List and totals<small>Counts by lot, every pin, tap to edit</small></button>
      <button class="menu-item" id="m-export">Finish and share<small>${od.connected() ? 'Save the PDF, photos and all files to OneDrive, or send one file' : 'Map PDF with photos, or send one file'}</small>
        ${!od.connected() && cur.changesSinceBackup > 0 && cur.pins.length ? `<small class="warn">${plural(cur.changesSinceBackup, 'change')} since the last backup</small>` : ''}</button>
      <button class="menu-item" id="m-changes">Recent changes<small>Undo an edit or deletion</small></button>
      <button class="menu-item" id="m-setup">Edit survey<small>Name, styles, lots, delete</small></button>
    </div>`);
  $('#m-close').onclick = closeSheet;
  $('#m-list').onclick = openList;
  $('#m-export').onclick = openExport;
  $('#m-changes').onclick = () => { closeSheet(); openChanges(cur.id); };
  $('#m-setup').onclick = () => { closeSheet(); openSetup(cur); };
};

// ---------------- List ----------------
function openList() {
  const text = summaryText(cur);
  const totalsPart = text.split('\nPin details')[0];
  const lotOrder = (l) => cur.lots.indexOf(l);
  const pins = [...cur.pins].sort((a, b) => lotOrder(a.lot) - lotOrder(b.lot) || b.n - a.n);
  openSheet(`<div class="sheet-head"><h2>List and totals</h2><button class="btn" id="l-close">Close</button></div>
    <div class="scroll pad">
      <pre class="summary">${esc(totalsPart)}</pre>
      <h3>Pins (${pins.length})</h3>
      ${pins.map((p) => `<button class="pin-row" data-id="${p.id}"><b>#${p.n}</b> ${isPhotoSpot(p) ? '📷 Photo spot' : esc(pinItemsText(cur, p) || 'note only')}
        <div class="t">${esc(p.lot)} · ${fmtTime(p.t)}${p.cond ? ' · ' + esc(p.cond) : ''}${p.watt ? ' · ' + esc(p.watt) : ''}${p.odd && p.odd.q ? ' · mixed: ' + esc(oddText(cur, p)) : ''}${p.notes ? ' · ' + esc(p.notes) : ''}${p.photos && p.photos.length ? ' · 📷' + p.photos.length : p.photoFlag ? ' · 📷?' : ''}</div></button>`).join('')}
    </div>`);
  $('#l-close').onclick = closeSheet;
  $('#sheet').querySelectorAll('.pin-row').forEach((b) => {
    b.onclick = () => {
      const pin = cur.pins.find((p) => p.id === b.dataset.id);
      closeSheet();
      if (map) { setFollow(false); map.setView([pin.lat, pin.lng], Math.max(map.getZoom(), 19)); }
      openPinSheet(pin);
    };
  });
}

// ---------------- Export ----------------
function fileFor(kind) {
  const base = safeFileName(cur.name);
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === 'kml') return { name: `${base}-${stamp}.kml`, type: 'application/vnd.google-earth.kml+xml', text: toKML(cur) };
  if (kind === 'csv') return { name: `${base}-${stamp}.csv`, type: 'text/csv', text: toCSV(cur) };
  if (kind === 'txt') return { name: `${base}-${stamp}.txt`, type: 'text/plain', text: summaryText(cur) };
  return { name: `${base}-backup-${stamp}.json`, type: 'application/json', text: JSON.stringify(cur) };
}

function download(f) {
  const blob = new Blob([f.bytes || f.text], { type: f.type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// Returns 'shared', 'cancelled' (share sheet closed) or 'failed' (it never opened).
async function share(f) {
  // Some apps reject unusual types; plain text is the safest for sharing.
  const file = new File([f.bytes || f.text], f.name, { type: f.type === 'application/vnd.google-earth.kml+xml' ? 'application/octet-stream' : f.type });
  try {
    // Files only: on iPhone, adding a title or text makes WhatsApp and others post the blob: address as a caption.
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (e) {
    return e && e.name === 'AbortError' ? 'cancelled' : 'failed';
  }
}

function canShareFiles() {
  try {
    return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] }));
  } catch { return false; }
}

// The last built PDF, kept until the survey, map type or photo choice changes.
let readyPdf = null;
function pdfStamp() {
  const n = pdfPhotos.projectId === cur.id ? pdfPhotos.list.map((m) => m.name + ':' + (m.pinId || '')).join(',') : '';
  return `${cur.id}|${cur.updated}|${pdfBase}|${n}`;
}
const pdfIsReady = () => !!readyPdf && readyPdf.stamp === pdfStamp();

// Photos picked for the PDF are kept only in memory, for the current survey, until the app closes.
let pdfPhotos = { projectId: null, list: [] };
let pdfBase = 'sat';

function pdfPhotoStatus() {
  const list = pdfPhotos.projectId === cur.id ? pdfPhotos.list : [];
  if (!list.length) return 'No photos chosen. Pick this survey\'s photos to show them on the map and on photo pages.';
  const linked = list.filter((p) => p.how === 'linked earlier').length;
  const matched = list.filter((p) => p.pinId && p.how !== 'linked earlier').length;
  const none = list.length - linked - matched;
  const gps = list.filter((p) => Number.isFinite(p.lat)).length;
  return `${plural(list.length, 'photo')}: ${linked} linked earlier, ${matched} matched by time or GPS, ${none} not matched. ${gps} with GPS. Links are saved to the pins.`;
}

// Save the current photo links onto the pins (names and times only; the photos stay in the camera roll).
function applyPhotoLinks(list) {
  const names = new Set(list.map((m) => m.name));
  for (const p of cur.pins) p.photos = (p.photos || []).filter((x) => !names.has(x.name));
  for (const m of list) {
    const pin = m.pinId && cur.pins.find((p) => p.id === m.pinId);
    if (pin) pin.photos.push({ name: m.name, t: m.t });
  }
  touch();
  drawPins();
}

function photoReviewHtml() {
  const list = pdfPhotos.projectId === cur.id ? pdfPhotos.list : [];
  if (!list.length) return '';
  const label = (p) => `#${p.n} ${isPhotoSpot(p) ? 'Photo spot' + (p.notes ? ': ' + p.notes : '') : pinItemsText(cur, p)}`;
  const pins = [...cur.pins].sort((a, b) => a.n - b.n);
  return `<details class="review"><summary>Review matches</summary>
    ${list.map((m, i) => `<div class="photo-row"><b>${esc(m.name)}</b> <span class="muted small">${fmtTime(m.t)}${m.fromFile ? ' (file date)' : ''}</span>
      <div class="how">${m.pinId ? 'Matched by ' : ''}${esc(m.how)}</div>
      <select data-pi="${i}"><option value="">Not linked</option>${pins.map((p) => `<option value="${p.id}" ${p.id === m.pinId ? 'selected' : ''}>${esc(label(p))} (${fmtTime(p.t)})</option>`).join('')}</select></div>`).join('')}
  </details>`;
}

async function readPhotoMeta(files) {
  const out = [];
  for (const f of files) {
    let ex = {};
    try { ex = readExif(await f.slice(0, 256 * 1024).arrayBuffer()); } catch { ex = {}; }
    out.push({ name: f.name, t: ex.t ?? f.lastModified, fromFile: ex.t === undefined, lat: ex.lat, lng: ex.lng, file: f });
  }
  return out.sort((a, b) => a.t - b.t);
}

$('#file-pdf-photos').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length || !cur) return;
  toast('Reading photos…', 10000);
  const meta = await readPhotoMeta(files);
  pdfPhotos = { projectId: cur.id, list: assignPhotos(meta, cur).map((m, i) => ({ ...m, file: meta[i].file })) };
  applyPhotoLinks(pdfPhotos.list);
  const linkedN = pdfPhotos.list.filter((m) => m.pinId).length;
  toast(`${plural(files.length, 'photo')} ready for the PDF, ${linkedN} linked to pins${linkedN < files.length ? '. Check Review matches for the rest' : ''}`, 3500);
  openExport();
};

// Where this survey stands, for the top of the finish screen.
function finishStatus() {
  if (!od.connected()) return pdfIsReady() ? '<p class="fin ok">✓ PDF ready. Share it below.</p>' : '';
  const rec = od.recordOf(cur.id);
  if (!rec.finishedU) return '<p class="fin">Not finished yet. Your pins are saved as you go.</p>';
  if (rec.finishedU !== cur.updated) return '<p class="fin warnbox">Changed since you finished. Finish again to update the files.</p>';
  return rec.finishedAt ? `<p class="fin ok">✓ Finished ${fmtTime(rec.finishedAt)}. Everything is in OneDrive, in Completed.</p>`
    : '<p class="fin warnbox">Finished. The files are on this phone and will go to OneDrive when it connects.</p>';
}

function openExport() {
  const shareOk = canShareFiles();
  const on = od.connected();
  const list = pdfPhotos.projectId === cur.id ? pdfPhotos.list : [];
  const rec = od.recordOf(cur.id);
  const done = on ? rec.finishedU === cur.updated : pdfIsReady();
  const verb = shareOk ? 'Share' : 'Download';
  const openFiles = $('#x-files') ? $('#x-files').open : false;
  const rows = [
    ['txt', 'Summary', 'Your list with totals'],
    ['csv', 'Spreadsheet', 'One row per fixture'],
    ['kml', 'Google Earth map', 'Also opens in Google My Maps'],
    ['json', 'Backup of this survey', 'Restores it on any phone'],
  ];
  openSheet(`<div class="sheet-head"><h2>Finish and share</h2><button class="btn" id="x-close">Close</button></div>
    <div class="scroll pad" id="x-body">
      <div class="list-block" id="x-finish">
        ${finishStatus()}
        <div class="fin-step"><b>Photos</b><div id="x-photo-status" class="small">${pdfPhotoStatus()}</div>
          <div class="row"><button class="btn" id="x-photos" style="flex:1">${list.length ? 'Choose different photos' : 'Add photos'}</button>
          ${list.length ? '<button class="btn" id="x-photos-clear">Remove</button>' : ''}</div>
          ${photoReviewHtml()}</div>
        <div class="fin-step inline"><b>Map background</b>
          <div class="seg tight" id="x-base"><button data-b="sat">Satellite</button><button data-b="street">Street</button></div></div>
        <button class="btn big ${done ? '' : 'primary'}" id="x-finish-btn">${on ? (rec.finishedU ? 'Finish again' : 'Finish survey') : done ? 'Create PDF again' : 'Create PDF'}</button>
        ${done ? '' : `<div class="muted small center" style="margin-top:6px">${on ? 'Makes the PDF and saves everything to OneDrive' : 'Sign in to OneDrive on the first screen to save everything in one tap'}</div>`}
        ${pdfIsReady() ? `<button class="btn big primary gap-top" id="x-pdf-send">${verb} PDF</button>` : ''}
      </div>
      <details class="more" id="x-files" ${openFiles ? 'open' : ''}><summary>Send one file</summary><div class="inner">
        ${pdfIsReady() ? '' : `<div class="file-row"><span><b>Map PDF</b><small>Without finishing the survey</small></span><button class="btn" id="x-pdf-build">Create</button></div>`}
        ${rows.map(([k, label, sub]) => `<div class="file-row"><span><b>${label}</b><small>${sub}</small></span><button class="btn" data-file="${k}">${verb}</button></div>`).join('')}
        <div class="file-row"><span><b>Summary as text</b><small>To paste into a message</small></span><button class="btn" id="x-copy">Copy</button></div>
      </div></details>
    </div>`);
  $('#x-close').onclick = closeSheet;
  $('#x-finish-btn').onclick = finishSurvey;
  $('#x-photos').onclick = () => $('#file-pdf-photos').click();
  $('#sheet').querySelectorAll('[data-pi]').forEach((sel) => {
    sel.onchange = () => {
      const m = pdfPhotos.list[+sel.dataset.pi];
      m.pinId = sel.value || null;
      m.how = m.pinId ? 'your choice' : 'not linked';
      applyPhotoLinks(pdfPhotos.list);
      openExport(); // the PDF and the finished files no longer match
      $('#sheet details.review').open = true;
    };
  });
  if ($('#x-photos-clear')) $('#x-photos-clear').onclick = () => { pdfPhotos = { projectId: cur.id, list: [] }; openExport(); };
  // One button per file: the phone's share sheet also has Save to Files. Browsers without one download instead.
  const send = async (f) => {
    if (!shareOk) { download(f); return true; }
    const r = await share(f);
    if (r === 'failed') toast('Sharing did not open. Try again.', 4000);
    return r === 'shared';
  };
  $('#sheet').querySelectorAll('[data-file]').forEach((b) => {
    b.onclick = async () => {
      if (!(await send(fileFor(b.dataset.file))) || b.dataset.file !== 'json') return;
      cur.lastBackup = Date.now();
      cur.changesSinceBackup = 0;
      save();
      drawPins();
    };
  });
  $('#x-base').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.b === pdfBase);
    b.onclick = () => { if (pdfBase !== b.dataset.b) { pdfBase = b.dataset.b; openExport(); } };
  });
  if ($('#x-pdf-build')) $('#x-pdf-build').onclick = async () => { if (await ensurePdf()) openExport(); };
  if ($('#x-pdf-send')) $('#x-pdf-send').onclick = () => send(readyPdf.f);
  $('#x-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(summaryText(cur)); toast('Summary copied'); } catch { toast('Copy failed. Share the Summary file instead.', 4000); }
  };
}

// Make the PDF unless the current one still matches the survey. True when it is ready and the finish screen is still open.
async function ensurePdf() {
  if (pdfIsReady()) return true;
  const p = cur;
  if (!p.pins.length) { toast('No pins yet'); return false; }
  const body = $('#x-body');
  const b = $('#x-finish-btn');
  body.inert = true; // nothing may change while it is being made; Close still works and stops here
  const label = b.textContent;
  b.textContent = 'Creating the PDF…';
  b.classList.add('primary');
  try {
    const { buildMapPdf } = await import('./pdf.js');
    const stamp = pdfStamp();
    const photos = pdfPhotos.projectId === p.id ? pdfPhotos.list : [];
    const bytes = await buildMapPdf(p, { base: pdfBase, photos, onProgress: (m) => toast(m, 20000) });
    if (cur !== p || !body.isConnected) { toast('Stopped. The survey was not finished.', 3500); return false; }
    readyPdf = { stamp, f: { name: `${safeFileName(p.name)}-map-${new Date().toISOString().slice(0, 10)}.pdf`, type: 'application/pdf', bytes } };
    toast('PDF ready');
    return true;
  } catch (e) {
    console.error(e);
    toast('PDF failed: ' + (e && e.message ? e.message : e), 5000);
    return false;
  } finally {
    body.inert = false;
    b.textContent = label;
  }
}

// ---------------- Screen wake lock ----------------
let wake = null;
async function requestWake() {
  try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch { wake = null; }
}
function releaseWake() { if (wake) { wake.release().catch(() => {}); wake = null; } }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('#view-survey').hidden) requestWake();
});

// ---------------- Start ----------------
load();
if (!window.L) {
  document.body.insertAdjacentHTML('afterbegin', '<div style="background:#c62828;color:#fff;padding:8px;text-align:center;position:relative;z-index:5000">Map library did not load (no signal?). Pins still work; the map will show once online.</div>');
}
renderProjects();
od.start({
  projects: () => projects,
  build: async (p) => {
    await historyChain;
    const rec = od.recordOf(p.id);
    return { name: surveyFileName(p), text: JSON.stringify(buildCurrentState(p, await listEntries(p.id).catch(() => []), rec.finishedAt || null), null, 1) };
  },
  saved: (p, updated) => {
    if (p.updated !== updated) return;
    p.lastBackup = Date.now();
    p.changesSinceBackup = 0;
    save();
    if (cur === p) $('#survey-menu').classList.remove('dot');
  },
  changed: renderCloud,
}).then((err) => { if (err) toast(err, 6000); }).catch((e) => console.warn('onedrive', e));
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Expose for debugging/tests.
window.__gss = { popupHtml, addStyles(names) { names.forEach((n) => addStyle(cur, n)); }, get projects() { return projects; }, get cur() { return cur; }, setFix(f) { fix = { ...f, t: Date.now() }; updateGpsUi(); } };
