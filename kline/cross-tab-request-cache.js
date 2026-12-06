import { withKlineNamedLock } from "./cross-tab-locks.js";

const DB_NAME = "vegas-v9-gate-response-cache";
const DB_VERSION = 1;
const STORE = "responses";
// Keep a short freshness window so a tab waiting for the request lock can
// reuse the completed response instead of issuing the same REST request again.
const RESPONSE_TTL_MS = 2000;
const memoryResponses = new Map();

function openDB() {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB unavailable"));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error("Gate response cache open failed"));
    request.onblocked = () => reject(new Error("Gate response cache upgrade blocked"));
  });
}

async function readCached(key) {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      let tx;
      try { tx = db.transaction([STORE], "readonly"); }
      catch (error) { reject(error); return; }
      const request = tx.objectStore(STORE).get(key);
      request.onsuccess = () => {
        const record = request.result;
        resolve(record && record.expiresAt > Date.now() ? record.value : null);
      };
      request.onerror = () => reject(request.error || tx.error || new Error("Gate response cache read failed"));
      tx.onabort = () => reject(tx.error || new Error("Gate response cache read aborted"));
    });
  } finally {
    db.close();
  }
}

async function writeCached(key, value) {
  const db = await openDB();
  try {
    await new Promise((resolve, reject) => {
      let tx;
      try { tx = db.transaction([STORE], "readwrite"); }
      catch (error) { reject(error); return; }
      const store = tx.objectStore(STORE);
      store.put({ id: key, value, expiresAt: Date.now() + RESPONSE_TTL_MS });
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        if (item.value.expiresAt <= Date.now()) item.delete();
        item.continue();
      };
      tx.oncomplete = resolve;
      tx.onerror = tx.onabort = () => reject(tx.error || new Error("Gate response cache write failed"));
    });
  } finally {
    db.close();
  }
}

/**
 * Coalesces identical Gate REST reads across same-origin tabs.
 * The named lock protects the cache-check/fetch/write sequence. Cache keys
 * retain the complete request identity (no lossy hash), and only successful
 * responses are cached for a bounded freshness window.
 */
export async function withCrossTabRequestCache(key, work, signal) {
  const cacheKey = String(key);
  return withKlineNamedLock("vegas-v9-gate-request-" + cacheKey, async lockSignal => {
    if (lockSignal?.aborted) throw Object.assign(new Error("Gate request aborted"), { name: "AbortError" });
    const memory = memoryResponses.get(cacheKey);
    if (memory && memory.expiresAt > Date.now()) return memory.value;
    if (memory) memoryResponses.delete(cacheKey);
    try {
      const cached = await readCached(cacheKey);
      if (cached !== null) {
        memoryResponses.set(cacheKey, { value: cached, expiresAt: Date.now() + RESPONSE_TTL_MS });
        return cached;
      }
    } catch (_) {
      // Cache failure must not disable the established Gate REST path.
    }
    const value = await work(lockSignal);
    memoryResponses.set(cacheKey, { value, expiresAt: Date.now() + RESPONSE_TTL_MS });
    if (memoryResponses.size > 256) {
      for (const [entryKey, record] of memoryResponses) if (record.expiresAt <= Date.now()) memoryResponses.delete(entryKey);
      while (memoryResponses.size > 256) memoryResponses.delete(memoryResponses.keys().next().value);
    }
    try { await writeCached(cacheKey, value); } catch (_) {}
    return value;
  }, { signal, failClosed: true });
}
