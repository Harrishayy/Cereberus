// Keeps runs in the browser, so a refresh doesn't lose them. If storage is
// unavailable (private browsing, for example) the app works without it.

const DB = 'cerberus';
const STORE = 'runs';
const KEEP = 50;

let opening = null;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = work(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Oldest first, trimmed to the newest KEEP.
export async function loadRuns() {
  try {
    const all = await run('readonly', (s) => s.getAll());
    all.sort((a, b) => String(a.recorded_at).localeCompare(String(b.recorded_at)));
    const old = all.slice(0, -KEEP);
    if (old.length) await run('readwrite', (s) => { old.forEach((r) => s.delete(r.id)); });
    return all.slice(-KEEP);
  } catch {
    return [];
  }
}

export async function saveRuns(files) {
  if (files.length === 0) return;
  try {
    await run('readwrite', (s) => { files.forEach((f) => s.put(f)); });
  } catch { /* the run stays on screen; it just won't survive a refresh */ }
}
