// Service worker for the demo. It answers every /api/* request the page makes (the demo backend in engine.js)
// and maps the two root-absolute image URLs the app uses to files under this folder. A page controlled by a
// service worker has all its requests pass through here, whatever their path.
import { createEngine } from "./engine.js";

const BASE = new URL("./", self.location.href).pathname;          // e.g. "/sevpc-demo/"
const DB_NAME = "sevpc-demo-v2", STORE = "kv", KEY = "state";

const idb = () => new Promise((resolve, reject) => {
  const r = indexedDB.open(DB_NAME, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const tx = async (mode, fn) => {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(req.result); };
    t.onerror = t.onabort = () => { db.close(); reject(t.error); };
  });
};

// One engine per worker lifetime. The browser may stop an idle worker; the next request starts it again and
// reloads the saved data from IndexedDB (every change is saved before its response goes out).
let engine;
const getEngine = () => (engine ??= createEngine({
  load: () => tx("readonly", (s) => s.get(KEY)).then((v) => v ?? null).catch(() => null),
  save: (state) => tx("readwrite", (s) => s.put(state, KEY)),
}).catch((e) => { engine = undefined; throw e; }));

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) {
    e.respondWith(getEngine().then((en) => en.fetch(e.request)).catch((err) =>
      new Response(JSON.stringify({ error: "Demo backend failed to start: " + (err && err.message || err) }),
        { status: 500, headers: { "Content-Type": "application/json" } })));
  } else if (url.pathname === "/hero.png") {
    e.respondWith(fetch(BASE + "hero.png"));
  } else if (url.pathname === "/gcash-qr.jpg") {
    e.respondWith(fetch(BASE + "gcash-qr.jpg"));
  }
});
