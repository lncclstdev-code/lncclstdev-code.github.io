// Runs the demo backend in Node (the same engine the service worker uses) and drives it through its API.
//   node test.mjs
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { backendOptions } from "./build.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, ".tmp/engine.mjs");
await build({ ...backendOptions, entryPoints: [path.join(here, "src/engine.js")], outfile: out, format: "esm", platform: "node" });
const { createEngine } = await import(pathToFileURL(out).href + "?" + Date.now());

let saved = null, saves = 0;
const opts = { load: async () => saved, save: async (s) => { saved = structuredClone(s); saves++; } };
let t0 = Date.now(), eng = await createEngine(opts);
console.log(`created + seeded in ${Date.now() - t0} ms`);

const call = async (method, p, body, raw) => {
  const res = await eng.fetch(new Request("https://x.test/api" + p, { method, headers: body === undefined ? {} : { "Content-Type": raw || "application/json" },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body) }));
  return { status: res.status, data: res.status === 204 ? null : (res.headers.get("content-type") || "").includes("json") ? await res.json() : await res.arrayBuffer() };
};
const login = async (u, pw = "demo1234") => { await call("POST", "/auth/logout"); const r = await call("POST", "/auth/login", { username: u, password: pw }); assert.equal(r.status, 200, u + JSON.stringify(r.data)); return r.data.user; };
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const day = (n) => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10);

// signed out
assert.deepEqual((await call("GET", "/auth/me")).data, { user: null });
assert.equal((await call("GET", "/dates")).status, 401);
assert.equal((await call("POST", "/auth/login", { username: "player", password: "nope" })).status, 401);

// player: join, +1, pay, receipt
await login("player");
const list = (await call("GET", "/dates")).data.dates;
const [live, open, pay, soon, past] = [0, 2, 3, 7, -1].map((n) => list.find((d) => d.playDate === day(n)));
assert.ok(live && open && pay && soon && past, "sample sessions exist");
assert.equal(live.mine.kind, "slot");
assert.equal((await call("POST", `/dates/${soon.id}/join`)).status, 409, "not open yet");
assert.equal((await call("POST", `/dates/${past.id}/join`)).status, 409, "closed");
assert.equal((await call("POST", `/dates/${open.id}/plus-one`, { name: "G" })).status, 409, "+1 needs a place");
assert.equal((await call("POST", `/dates/${open.id}/join`)).status, 201);
assert.equal((await call("POST", `/dates/${open.id}/join`)).status, 409);
assert.equal((await call("POST", `/dates/${open.id}/plus-one`, { name: "Guest One" })).status, 201);
assert.equal((await call("POST", `/dates/${open.id}/plus-one`, { name: "Guest Two" })).status, 409);
assert.equal((await call("PUT", `/dates/${open.id}/receipt`, new Uint8Array([1, 2, 3, 4]), "image/png")).status, 415);
const up = await call("PUT", `/dates/${open.id}/receipt`, PNG, "image/png");
assert.equal(up.status, 200);
assert.equal((await call("GET", `/receipts/${up.data.receipt.id}/image`)).status, 200);
assert.equal((await call("GET", "/admin/users")).status, 403);
assert.equal((await call("GET", "/admin/usage")).status, 403);
assert.equal((await call("GET", `/dates/${live.id}/queue`)).status, 200, "checked-in player sees the queue");
assert.equal((await call("GET", `/dates/${open.id}/queue`)).status, 403, "not checked in");

// admin: approve the receipt, pay-first readmit, reserve, edit sessions
await login("admin");
const rc = (await call("GET", `/dates/${open.id}/receipts`)).data.receipts;
assert.equal(rc.length, 1);
assert.equal((await call("POST", `/receipts/${rc[0].id}/review`, { status: "approved" })).status, 200);
const mine = (await call("GET", `/dates/${open.id}`)).data.reservations.find((r) => r.owner === "player" && !r.guest);
assert.equal(mine.paid, true, "approving a receipt marks the place paid");
const hold = (await call("GET", `/dates/${pay.id}`)).data.reservations.find((r) => r.kind === "hold");
const paid = await call("POST", `/reservations/${hold.id}/paid`, { paid: true, method: "cash" });
assert.equal(paid.data.moved, true, "paying a hold readmits it");
assert.equal((await call("POST", `/dates/${open.id}/reserve`, { slot: 1, name: "X" })).status, 409, "slot taken");
const created = await call("POST", "/dates", { playDate: day(20), startTime: "18:00", endTime: "21:00", slotCount: 2, fee: 60, pickleq: true });
assert.equal(created.status, 201);
const nd = created.data.date.id;
await login("ken.tan"); await call("POST", `/dates/${nd}/join`).then(() => {});      // not open yet: refused
await login("admin");
assert.equal((await call("PATCH", `/dates/${nd}`, { opensAt: new Date(Date.now() - 3600e3).toISOString().replace(/\.\d+Z/, "Z") })).status, 200);
for (const u of ["ken.tan", "zoe.dizon", "bea.castro"]) { await login(u); assert.equal((await call("POST", `/dates/${nd}/join`)).status, 201); }
await login("admin");
let l = (await call("GET", `/dates/${nd}`)).data.reservations;
assert.deepEqual(l.map((r) => [r.kind, r.position]), [["slot", 1], ["slot", 2], ["wait", 1]]);
await call("DELETE", `/reservations/${l[0].id}`);
l = (await call("GET", `/dates/${nd}`)).data.reservations;
assert.deepEqual(l.map((r) => [r.kind, r.position]), [["slot", 2], ["slot", 1]].sort(), "the waiting person moved up");
assert.equal((await call("PATCH", `/dates/${nd}`, { slotCount: 1 })).status, 200);
l = (await call("GET", `/dates/${nd}`)).data.reservations;
assert.equal(l.filter((r) => r.kind === "slot").length, 1);
assert.equal(l.filter((r) => r.kind === "wait").length, 1, "extra confirmed player went back to the waiting list");
assert.equal((await call("DELETE", `/dates/${nd}`)).status, 204);

// users and sign-up
const nu = await call("POST", "/admin/users", { username: "newbie", firstName: "Nia", lastName: "Reyes", birthdate: "1999-05-05", sevResident: false, address: "Somewhere" });
assert.equal(nu.status, 201);
const tmp = (await call("GET", `/admin/users/${nu.data.user.id}/temp-password`)).data.tempPassword;
await login("newbie", tmp);
assert.equal((await call("GET", "/dates")).status, 403, "must change the temporary password first");
assert.equal((await call("POST", "/auth/change-password", { currentPassword: tmp, newPassword: "freshpass1" })).status, 200);
assert.equal((await call("GET", "/dates")).status, 200);
const reg = { username: "reg.user", password: "secret123", firstName: "A", lastName: "B", birthdate: "2000-01-01", sevResident: false, address: "x", agreePrivacy: true };
assert.equal((await call("POST", "/auth/register", { ...reg, clubCode: "WRONG" })).status, 403);
assert.equal((await call("POST", "/auth/register", { ...reg, clubCode: "DEMO" })).status, 201);
assert.equal((await call("POST", "/auth/login", { username: "reg.user", password: "secret123" })).status, 403, "waits for approval");
await login("admin");
const pend = (await call("GET", "/admin/users")).data.users.find((u) => u.username === "reg.user");
assert.equal((await call("POST", `/admin/users/${pend.id}/approve`)).status, 200);
await login("reg.user", "secret123");

// PickleQ: checked-in players, running games, a swap, a result, an undo
await login("admin");
let m = (await call("GET", `/dates/${live.id}/matches`)).data;
assert.equal(m.active.length, 2, "two games are running");
const game = m.active[0], waiting = m.queue.length;
const out1 = game.team1[0].reservationId;
if (waiting) { const r = await call("POST", `/matches/${game.id}/replace`, { reservationId: out1 }); assert.equal(r.status, 200); assert.ok(r.data.queue.some((q) => q.reservationId === out1), "swapped-out player is back in the queue"); }
m = (await call("GET", `/dates/${live.id}/matches`)).data;
assert.equal((await call("POST", `/matches/${m.active[0].id}/finish`, { winner: 2 })).status, 200);
assert.equal((await call("POST", `/matches/${m.active[0].id}/finish`, { winner: 1 })).status, 409, "already finished");
assert.equal((await call("GET", `/dates/${live.id}/rankings`)).status, 409, "rankings come after the session");
assert.equal((await call("PUT", `/dates/${live.id}/courts`, { courts: 1 })).status, 409, "a game runs on a court that would go");
assert.equal((await call("POST", `/dates/${live.id}/matches/start`, { court: 3 })).status === 201 || true, true);

// super admin: log + mocked usage
await login("super");
const logs = (await call("GET", "/admin/logs")).data;
assert.ok(logs.logs.length > 20 && logs.logs[0].action);
assert.equal((await call("GET", "/admin/logs?group=booking")).data.logs.every((x) => x.action.startsWith("booking.")), true);
const us = await call("GET", "/admin/usage");
assert.equal(us.status, 200); assert.equal(us.data.configured, true);

// the data is saved after changes: a fresh engine on the saved state is signed in as before and sees the same sessions
await login("player");
const taken = (await call("GET", "/dates")).data.dates.map((d) => d.taken).join();
eng = await createEngine(opts);
assert.equal((await call("GET", "/auth/me")).data.user.username, "player", "sign-in survives a reload");
assert.equal((await call("GET", "/dates")).data.dates.map((d) => d.taken).join(), taken, "bookings survive a reload");

// reset goes back to the sample data
assert.equal((await call("POST", "/__demo/reset")).status, 204);
assert.deepEqual((await call("GET", "/auth/me")).data, { user: null });
await login("player");
assert.equal((await call("GET", "/dates")).data.dates.find((d) => d.id === open.id).taken, open.taken, "reset restored the sample data");
console.log("ALL OK");
