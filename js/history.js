// Storage for the change history: its own IndexedDB database, separate from the surveys,
// so it can never use up the space the surveys are saved in.
import { HISTORY_DAYS } from './backup.js';

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('gss-history', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('log', { keyPath: 'id', autoIncrement: true });
      r.onsuccess = () => res(r.result);
      r.onerror = () => { dbp = null; rej(r.error); };
    });
  }
  return dbp;
}
async function run(mode, fn) {
  const t = (await db()).transaction('log', mode);
  const q = fn(t.objectStore('log'));
  return new Promise((res, rej) => {
    t.oncomplete = () => res(q && q.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
export const addEntry = (e) => run('readwrite', (s) => s.add(e));
export async function listEntries() {
  const cut = Date.now() - HISTORY_DAYS * 864e5;
  return (await run('readonly', (s) => s.getAll())).filter((e) => e.t >= cut).sort((a, b) => b.t - a.t || b.id - a.id);
}
export async function pruneEntries() {
  const cut = Date.now() - HISTORY_DAYS * 864e5;
  const old = (await run('readonly', (s) => s.getAll())).filter((e) => e.t < cut);
  if (old.length) await run('readwrite', (s) => { old.forEach((e) => s.delete(e.id)); });
}
