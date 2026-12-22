// A small database next to the surveys, so it can never use up the space the surveys are saved in:
//   log      a short list of recent edits and deletions, for Undo (last 20 per survey, 30 days)
//   outbox   finished files waiting to go to OneDrive
import { HISTORY_DAYS, HISTORY_MAX } from './backup.js';

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('gss-extra', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('log', { keyPath: 'id', autoIncrement: true });
        r.result.createObjectStore('outbox', { keyPath: 'path' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { dbp = null; rej(r.error); };
    });
  }
  return dbp;
}
async function run(store, mode, fn) {
  const t = (await db()).transaction(store, mode);
  const q = fn(t.objectStore(store));
  return new Promise((res, rej) => {
    t.oncomplete = () => res(q && q.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const entries = async () => (await run('log', 'readonly', (s) => s.getAll())).sort((a, b) => b.t - a.t || b.id - a.id);
const entryPid = (e) => e.items[0].pid;

export async function addEntry(e) {
  await run('log', 'readwrite', (s) => s.add(e));
  const cut = Date.now() - HISTORY_DAYS * 864e5;
  let n = 0;
  const old = (await entries()).filter((x) => (entryPid(x) === entryPid(e) && ++n > HISTORY_MAX) || x.t < cut);
  if (old.length) await run('log', 'readwrite', (s) => { old.forEach((x) => s.delete(x.id)); });
}
export async function listEntries(pid = null) {
  const cut = Date.now() - HISTORY_DAYS * 864e5;
  return (await entries()).filter((e) => e.t >= cut && (!pid || entryPid(e) === pid));
}

export const outboxAll = () => run('outbox', 'readonly', (s) => s.getAll());
export const outboxPut = (f) => run('outbox', 'readwrite', (s) => s.put(f));
export const outboxDelete = (path) => run('outbox', 'readwrite', (s) => s.delete(path));
