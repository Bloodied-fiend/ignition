// Tiny IndexedDB key-value store: the one storage both the page and the service worker can read.
const open = () => new Promise((res, rej) => {
  const r = indexedDB.open('ignition', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const run = (mode, fn) => open().then(db => new Promise((res, rej) => {
  const t = db.transaction('kv', mode), q = fn(t.objectStore('kv'));
  t.oncomplete = () => res(q.result);
  t.onerror = () => rej(t.error);
}));
export const kv = {
  get: k => run('readonly', s => s.get(k)),
  set: (k, v) => run('readwrite', s => s.put(v, k)),
};
