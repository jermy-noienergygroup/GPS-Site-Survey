// OneDrive: sign-in and saving. Two jobs only:
//   Current surveys/<survey> <id>.json    one file per survey, always its current state
//   Completed/<survey> <id>/...           the map PDF, its photos and every export, saved when a survey is finished
// Both live in the app's own folder (OneDrive > Apps), the only place its permission reaches.
// The phone's copy stays the master: anything not yet uploaded waits there.
import { ONEDRIVE } from './config.js';
import { outboxAll, outboxPut, outboxDelete } from './history.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const LOGIN = `https://login.microsoftonline.com/${ONEDRIVE.tenant}/oauth2/v2.0`;
const SCOPE = 'openid profile offline_access Files.ReadWrite.AppFolder';
const K_AUTH = 'gss.od.auth'; // { refresh, email, at (when you last signed in) }
const K_LOGIN = 'gss.od.login'; // sign-in in progress: { state, verifier }
const K_STATE = 'gss.od.state'; // { surveyId: { u, path, cTag, size, at, finishedU, finishedAt } }

const get = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const set = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export const configured = () => !!ONEDRIVE.clientId;
export const connected = () => configured() && !!get(K_AUTH);
export const email = () => (get(K_AUTH) || {}).email || '';
// Sign-ins last 24 hours, so one from an earlier day can run out in the middle of a survey.
export const signedInToday = () => new Date((get(K_AUTH) || {}).at || 0).toDateString() === new Date().toDateString();

let deps = null; // { projects(), build(project) -> { name, text }, saved(project, updated), changed() }
let status = 'off'; // off | ok | wait | offline | auth | error
let lastError = '';
let access = null; // { token, exp }
export const state = () => ({ status, error: lastError });
function setStatus(s, err = '') { status = s; lastError = err; deps.changed(); }

class AuthError extends Error {}
class NetError extends Error {}
async function net(url, opt) {
  try { return await fetch(url, opt); } catch { throw new NetError('No connection'); }
}

// ---------------- Sign-in (authorization code with PKCE: no secret in the app) ----------------
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

export async function signIn() {
  const login = { state: random(), verifier: random() };
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(login.verifier))));
  set(K_LOGIN, login);
  const q = new URLSearchParams({
    client_id: ONEDRIVE.clientId, response_type: 'code', response_mode: 'fragment', redirect_uri: redirectUri(),
    scope: SCOPE, state: login.state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  if (email()) q.set('login_hint', email());
  location.assign(`${LOGIN}/authorize?${q}`);
}

async function tokenRequest(params) {
  const r = await net(`${LOGIN}/token`, { method: 'POST', body: new URLSearchParams({ client_id: ONEDRIVE.clientId, scope: SCOPE, ...params }) });
  const j = await r.json().catch(() => ({}));
  if (r.status >= 500 || r.status === 429) throw new Error(`Microsoft sign-in is not responding (${r.status})`);
  if (!r.ok) throw new AuthError(j.error_description || j.error || 'Sign-in failed');
  access = { token: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
  const auth = get(K_AUTH) || {};
  if (params.grant_type === 'authorization_code') auth.at = Date.now();
  if (j.refresh_token) auth.refresh = j.refresh_token;
  if (j.id_token) {
    try { auth.email = JSON.parse(atob(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).preferred_username || auth.email; } catch { /* name only */ }
  }
  set(K_AUTH, auth);
}

// Back from Microsoft's page? Returns an error message, or ''.
async function finishSignIn() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return '';
  history.replaceState(null, '', location.pathname + location.search);
  const login = get(K_LOGIN);
  localStorage.removeItem(K_LOGIN);
  if (!login || q.get('state') !== login.state) return 'Sign-in did not finish. Try again.';
  if (q.has('error')) return q.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : (q.get('error_description') || q.get('error')).split('\n')[0];
  try {
    await tokenRequest({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), code_verifier: login.verifier });
    return '';
  } catch (e) { return e.message.split('\n')[0]; }
}

async function token() {
  if (access && access.exp > Date.now()) return access.token;
  const auth = get(K_AUTH);
  if (!auth || !auth.refresh) throw new AuthError('Sign-in needed');
  await tokenRequest({ grant_type: 'refresh_token', refresh_token: auth.refresh });
  return access.token;
}

// Stops saving. Nothing is deleted, on the phone or in OneDrive.
export function disconnect() {
  localStorage.removeItem(K_AUTH);
  access = null;
  clearTimeout(timer);
  setStatus('off');
}

// ---------------- Graph ----------------
const at = (path) => `/me/drive/special/approot:/${path.split('/').map(encodeURIComponent).join('/')}`;

async function api(url, opt = {}) {
  const r = await net(url.startsWith('https:') ? url : GRAPH + url, { ...opt, headers: { ...opt.headers, Authorization: `Bearer ${await token()}` } });
  if (r.status === 404) return null;
  if (r.status === 401) { access = null; throw new AuthError('Sign-in expired'); }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(`OneDrive error ${r.status}${j.error && j.error.message ? `: ${j.error.message}` : ''}`);
  }
  return r;
}
const info = async (path) => { const r = await api(at(path)); return r && r.json(); };
async function put(path, body, type) {
  const r = await api(`${at(path)}:/content`, { method: 'PUT', body, headers: { 'Content-Type': type } });
  if (!r) throw new Error('OneDrive folder not found');
  return r.json();
}

// ---------------- Saving ----------------
const records = () => get(K_STATE) || {};
function record(id, change) {
  const all = records();
  all[id] = { ...all[id], ...change };
  set(K_STATE, all);
}
export const recordOf = (id) => records()[id] || {};
export const allSaved = () => !waiting().length;
export const isSaved = (p) => recordOf(p.id).u === p.updated;
const waiting = () => { const all = records(); return deps.projects().filter((p) => (all[p.id] || {}).u !== p.updated); };
export async function pendingFiles(id) {
  return (await outboxAll().catch(() => [])).filter((f) => !id || f.pid === id).length;
}

async function saveSurvey(p) {
  const updated = p.updated;
  const f = await deps.build(p);
  const blob = new Blob([f.text], { type: 'application/json' });
  const rec = recordOf(p.id);
  let path = `Current surveys/${f.name}.json`;
  // Never write over a file this phone didn't save (another phone, or an older copy of this survey restored here):
  // keep both, and carry on in a second file.
  for (let n = 2; ; n++) {
    const there = await info(path);
    if (!there || (rec.path === path && (there.cTag === rec.cTag || there.size === rec.size))) break;
    path = `Current surveys/${f.name} (${n}).json`;
  }
  record(p.id, { path, size: blob.size, cTag: rec.path === path ? rec.cTag : null });
  const item = await put(path, blob, 'application/json');
  record(p.id, { u: updated, cTag: item.cTag, size: item.size, at: Date.now() });
  if (rec.path && rec.path !== path && !path.endsWith(').json')) await api(at(rec.path), { method: 'DELETE' }); // the survey was renamed
  deps.saved(p, updated);
}

let timer = 0;
let running = null;
let again = false;
let retry = 5000;
export function queueSave(ms = 2500) {
  if (!connected()) return;
  if (waiting().length && !['auth', 'offline', 'error'].includes(status)) setStatus('wait');
  clearTimeout(timer);
  timer = setTimeout(saveNow, ms);
}
export function saveNow() {
  if (!connected()) return Promise.resolve();
  if (running) { again = true; return running; }
  running = run().finally(() => { running = null; if (again) { again = false; queueSave(300); } });
  return running;
}
async function run() {
  clearTimeout(timer);
  try {
    if (!waiting().length && !(await pendingFiles())) {
      // Nothing to save. Still check the sign-in, so an expired one shows now and not after the first pin.
      try { await token(); } catch (e) { if (e instanceof AuthError) throw e; }
      if (connected()) setStatus('ok');
      return;
    }
    for (const p of waiting()) { if (status !== 'wait') setStatus('wait'); await saveSurvey(p); }
    for (const f of await outboxAll()) {
      if (status !== 'wait') setStatus('wait');
      await put(f.path, f.blob, f.blob.type);
      await outboxDelete(f.path);
      if (!(await pendingFiles(f.pid))) record(f.pid, { finishedAt: Date.now() });
    }
    retry = 5000;
    setStatus(waiting().length ? 'wait' : 'ok');
    if (waiting().length) queueSave();
  } catch (e) {
    if (!connected()) return; // disconnected meanwhile
    if (e instanceof AuthError) { setStatus('auth'); return; }
    setStatus(e instanceof NetError ? 'offline' : 'error', e.message);
    retry = Math.min(retry * 2, 300000);
    timer = setTimeout(saveNow, retry);
  }
}

// Queue the finished files. They are kept on the phone until each one is in OneDrive.
export async function finishSurvey(p, folder, files) {
  for (const f of files) {
    await outboxPut({ path: `Completed/${folder}/${f.name}`, pid: p.id, blob: new Blob([f.bytes || f.text], { type: f.type }) });
  }
  record(p.id, { finishedU: p.updated, finishedAt: null });
}

// ---------------- Opening a survey from OneDrive ----------------
export async function listSurveys() {
  const out = [];
  let r = await api(`${at('Current surveys')}:/children?$top=200`);
  while (r) {
    const j = await r.json();
    out.push(...j.value.filter((x) => x.file && x.name.endsWith('.json')).map((x) => ({ name: x.name, id: x.id, cTag: x.cTag, size: x.size, modified: x.lastModifiedDateTime })));
    r = j['@odata.nextLink'] ? await api(j['@odata.nextLink']) : null;
  }
  return out.sort((a, b) => (a.modified < b.modified ? 1 : -1));
}
export async function readSurvey(file) {
  const meta = await (await api(`/me/drive/items/${file.id}`)).json();
  // Browsers must use the download address, not /content. Microsoft is retiring sign-in-free download addresses
  // from April 2027, so fall back to asking Graph for the bytes directly.
  const url = meta['@microsoft.graph.downloadUrl'];
  if (url) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch { /* try the next way */ }
  }
  const r = await api(`/me/drive/items/${file.id}/contentStream`);
  if (!r) throw new Error('That file could not be read');
  return r.json();
}
export function adopt(p, file, finished) {
  record(p.id, { u: p.updated, path: `Current surveys/${file.name}`, cTag: file.cTag, size: file.size, at: Date.parse(file.modified), ...(finished ? { finishedU: p.updated, finishedAt: finished } : {}) });
}

// ---------------- Start ----------------
export async function start(d) {
  deps = d;
  if (!configured()) return '';
  const err = await finishSignIn();
  if (connected()) {
    window.addEventListener('online', () => saveNow());
    document.addEventListener('visibilitychange', () => saveNow());
    await saveNow();
  } else setStatus('off');
  return err;
}
