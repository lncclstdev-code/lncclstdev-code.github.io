// The demo's whole backend: a router over plain in-memory data (see world.js), saved to the browser after every
// change. The service worker (sw.js) and the Node tests (test.mjs) both create it, passing in how to load/save.
import { Fail, made } from "./kit.js";
import { createRouter } from "./router.js";
import { emptyWorld, userByName } from "./world.js";
import { phtDay } from "./kit.js";
import { seed, SEED_VERSION } from "./seed.js";
import * as accounts from "./routes/accounts.js";
import * as bookings from "./routes/bookings.js";
import * as money from "./routes/money.js";
import * as court from "./routes/court.js";

const router = createRouter();
for (const part of [accounts, bookings, money, court]) part.mount(router);

const json = (status, body) => new Response(body === null ? null : JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", Date: new Date().toUTCString() },
});

/** Runs one request against the data and returns a Response. */
async function respond(w, method, path, { query = new URLSearchParams(), body = {}, bytes = null } = {}) {
  try {
    const hit = router.find(method, path);
    if (!hit) throw new Fail(404, "Not found.");
    const out = await hit.handler({ w, params: hit.params, query, body, bytes });
    if (out === null || out === undefined) return json(204, null);
    if (out.__picture) return new Response(out.bytes, { status: 200, headers: { "Content-Type": out.type, "Cache-Control": "no-store", Date: new Date().toUTCString() } });
    if (out.__status) return json(out.__status, out.body);
    return json(200, out);
  } catch (e) {
    if (e instanceof Fail) return json(e.status, { error: e.message, ...(e.extra || {}) });
    console.error(e);
    return json(500, { error: "Something went wrong in the demo. Try Reset demo from the corner panel." });
  }
}

export async function createEngine({ load, save }) {
  let w = null;

  // Calls a route as a given person, without a sign-in round trip (used only to build the sample data).
  async function act(as, method, path, body, rawType) {
    w.auth = { userId: userByName(w, as).id };
    const res = await respond(w, method, path, rawType ? { bytes: body } : { body });
    const data = res.status === 204 ? null : res.headers.get("content-type").includes("json") ? await res.json() : null;
    if (!res.ok) throw new Error(`seed ${method} ${path} -> ${res.status} ${data?.error ?? ""}`);
    return data;
  }

  const persist = () => save({ version: SEED_VERSION, day: phtDay(), world: w });
  async function fresh() {
    w = emptyWorld();
    await seed({ w, act });
    w.auth = null;
    await persist();
  }

  // Start from what's saved, unless it's from an older build of the demo or from another day (the sample
  // sessions are dated relative to "today", so they are rebuilt each day).
  const saved = await load();
  if (saved && saved.version === SEED_VERSION && saved.day === phtDay()) w = saved.world;
  else await fresh();

  let writing = Promise.resolve();
  return {
    async fetch(req) {
      const url = new URL(req.url), path = url.pathname.replace(/^\/api/, "") || "/";
      if (path === "/__demo/reset" && req.method === "POST") { await fresh(); return json(204, null); }
      const isJson = (req.headers.get("content-type") || "").includes("json");
      const input = { query: url.searchParams };
      if (req.method !== "GET" && req.method !== "HEAD") {
        if (isJson) input.body = await req.json().catch(() => ({}));
        else input.bytes = new Uint8Array(await req.arrayBuffer());
      }
      const res = await respond(w, req.method, path, input);
      if (req.method !== "GET" && req.method !== "HEAD") await (writing = writing.then(persist, persist));
      return res;
    },
    get world() { return w; },
  };
}
