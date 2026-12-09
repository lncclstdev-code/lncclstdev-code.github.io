// The demo's data and the rules every route shares. Everything lives in one plain object (`world`) that is
// saved to the browser as-is; the lists a visitor sees (who is confirmed, who is waiting) are worked out from
// the bookings each time instead of being stored as numbered rows.
import { Fail, HOUR, iso, nowMs, phtToMs, phtDay, isRealDay, squash } from "./kit.js";

export const emptyWorld = () => ({
  rev: 1,                              // goes up on every change; part of the "anything new?" token
  counters: { user: 0, date: 0, place: 0, receipt: 0, game: 0, log: 0, seq: 0 },
  users: [], auth: null,               // auth: { userId } for whoever is signed in on this browser
  dates: [], places: [], receipts: [], checkins: [], games: [], logs: [],
  settings: { clubCode: "", gcash: "", qrAt: null },
  blobs: {},                           // images: "receipt:<dateId>:<userId>" and "qr"
});

export const nextId = (w, kind) => ++w.counters[kind];
export const touch = (w) => { w.rev++; };

// ---------- people
export const userById = (w, id) => w.users.find((u) => u.id === id) || null;
export const userByName = (w, name) => w.users.find((u) => u.name.toLowerCase() === String(name).toLowerCase()) || null;
export const realName = (u) => (u.first ? `${u.first} ${u.last}` : u.name);
export const userJson = (u) => ({ id: u.id, username: u.name, role: u.role, firstName: u.first ?? null, lastName: u.last ?? null, mustChangePassword: !!u.mustChange });
export const detailJson = (u) => ({
  ...userJson(u), createdAt: u.createdAt, address: u.address, birthdate: u.birthdate, sevResident: !!u.resident,
  block: u.resident?.block ?? "", lot: u.resident?.lot ?? "", phase: u.resident?.phase ?? "", street: u.resident?.street ?? "",
  approved: !!u.approved,
});

export function signedIn(ctx, { allowTemp = false } = {}) {
  const u = ctx.w.auth && userById(ctx.w, ctx.w.auth.userId);
  if (!u || !u.approved) throw new Fail(401, "Please log in first.");
  if (u.mustChange && !allowTemp) throw new Fail(403, "Please change your temporary password first.");
  return u;
}
export const isStaff = (u) => u.role === "admin" || u.role === "super_admin";
export function staffOnly(ctx) { const u = signedIn(ctx); if (!isStaff(u)) throw new Fail(403, "Admins only."); return u; }
export function ownerOnly(ctx) { const u = signedIn(ctx); if (u.role !== "super_admin") throw new Fail(403, "Super admin only."); return u; }

// ---------- activity log
export function record(ctx, action, target = "", details = "", by = null) {
  const w = ctx.w, who = by ?? (w.auth && userById(w, w.auth.userId));
  w.logs.push({ id: nextId(w, "log"), at: iso(nowMs()), actorId: who?.id ?? null, actor: who?.name ?? "", action, target, details });
  if (w.logs.length > 800) w.logs.splice(0, w.logs.length - 800);
}

// ---------- sessions (play dates)
const clockOf = (hhmm) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm ?? "");
  if (!m) throw new Fail(422, "Times must look like 18:00.");
  return [+m[1], +m[2]];
};
const labelOf = (s, e) => {
  const part = ([h, m]) => `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""}`;
  const sa = s[0] < 12 ? "am" : "pm", ea = e[0] < 12 ? "am" : "pm";
  return sa === ea ? `${part(s)}-${part(e)} ${ea}` : `${part(s)} ${sa}-${part(e)} ${ea}`;
};
/** Label, colour kind and the three moments of a session. Booking opens 8 h before the start (10 pm the night
 *  before for a noon start) and stays open until the session ends. */
export function planSession(day, startTime, endTime) {
  const s = clockOf(startTime), e = clockOf(endTime);
  if (e[0] * 60 + e[1] <= s[0] * 60 + s[1]) throw new Fail(422, "The session must end after it starts.");
  const startsAt = phtToMs(day, s[0], s[1]);
  const opensAt = s[0] === 12 && s[1] === 0 ? phtToMs(day, -2) : startsAt - 8 * HOUR;
  return { label: labelOf(s, e), kind: s[0] < 17 ? "noon" : "eve", startsAt: iso(startsAt), opensAt: iso(opensAt), closesAt: iso(phtToMs(day, e[0], e[1])) };
}
export function dateById(w, id) {
  const d = w.dates.find((x) => x.id === +id);
  if (!d) throw new Fail(404, "No session with that id.");
  return d;
}
export function statusOf(d) {
  const t = iso(nowMs());
  return t < d.opensAt ? "soon" : t >= d.closesAt ? "closed" : "open";
}
export const dateName = (d) => `${d.day} ${d.label}`;
export const dateJson = (d) => ({
  id: d.id, playDate: d.day, label: d.label, kind: d.kind, startsAt: d.startsAt, opensAt: d.opensAt, closesAt: d.closesAt,
  slotCount: d.slots, fee: d.fee, paymentFirst: !!d.payFirst, pickleq: !!d.pickleq, status: statusOf(d),
});
export const mustBeOpen = (d) => { if (statusOf(d) !== "open") throw new Fail(409, "Booking isn't open for this session."); };

// ---------- bookings
// A "place" is one entry on a session's list: a player, a +1 guest or a slot an admin reserved.
//   kind "slot" (confirmed, numbered by .slot), "wait" (waiting list) or "hold" (waiting for payment).
// Waiting/hold order comes from .seq, so nobody has to be renumbered when someone leaves.
export const placesOf = (w, d) => w.places.filter((p) => p.dateId === d.id);
export const queueOf = (w, d, kind) => placesOf(w, d).filter((p) => p.kind === kind).sort((a, b) => a.seq - b.seq);
export const ownPlace = (w, d, userId) => placesOf(w, d).find((p) => p.userId === userId && !p.guest && !p.reserved) || null;
export const guestOf = (w, d, userId) => placesOf(w, d).find((p) => p.userId === userId && p.guest) || null;
export const nextSeq = (w) => nextId(w, "seq");
export function positionOf(w, d, p) {
  return p.kind === "slot" ? p.slot : queueOf(w, d, p.kind).findIndex((x) => x.id === p.id) + 1;
}
export function freeSlot(w, d) {
  const used = new Set(placesOf(w, d).filter((p) => p.kind === "slot").map((p) => p.slot));
  for (let n = 1; n <= d.slots; n++) if (!used.has(n)) return n;
  return 0;
}
/** Waiting people move up while there are free numbered slots (holds wait for an admin). */
export function settle(w, d) {
  for (let n = freeSlot(w, d), first; n && (first = queueOf(w, d, "wait")[0]); n = freeSlot(w, d)) {
    first.kind = "slot"; first.slot = n; first.seq = nextSeq(w);
  }
}
/** Gives a place its spot: on hold for a pay-first session, else the lowest free slot, else the waiting list. */
export function seat(w, d, p, { toHold = d.payFirst } = {}) {
  const n = toHold ? 0 : freeSlot(w, d);
  p.kind = toHold ? "hold" : n ? "slot" : "wait";
  p.slot = n || 0;
  p.seq = nextSeq(w);
  return p;
}
export function newPlace(w, d, fields) {
  const p = { id: nextId(w, "place"), dateId: d.id, userId: 0, name: "", guest: false, reserved: false, paid: false, method: null, kind: "wait", slot: 0, seq: 0, at: iso(nowMs()), ...fields };
  w.places.push(p);
  return p;
}
export function dropPlace(w, p) {
  const d = w.dates.find((x) => x.id === p.dateId);
  w.places = w.places.filter((x) => x.id !== p.id);
  w.checkins = w.checkins.filter((c) => c.placeId !== p.id);
  if (!p.guest && !p.reserved) dropReceipt(w, p.dateId, p.userId);
  if (d) settle(w, d);
}
export function dropReceipt(w, dateId, userId) {
  w.receipts = w.receipts.filter((r) => !(r.dateId === dateId && r.userId === userId));
  delete w.blobs[`receipt:${dateId}:${userId}`];
}
export const placeLabel = (kind, pos) => (kind === "slot" ? `Slot ${pos}` : kind === "wait" ? `Waiting #${pos}` : `On hold #${pos}`);

// ---------- people fields shared by sign-up, profile and the admin forms
const NAME_RE = /^[A-Za-z0-9_.-]{3,20}$/;
export function readPerson(b) {
  const username = squash(b.username);
  if (!NAME_RE.test(username)) throw new Fail(422, "Username must be 3-20 characters: letters, numbers, dot, dash or underscore.");
  const first = squash(b.firstName), last = squash(b.lastName);
  if (!first || !last || first.length > 50 || last.length > 50) throw new Fail(422, "Enter a first and last name.");
  const birthdate = squash(b.birthdate);
  if (!birthdate) throw new Fail(422, "Birthdate is required.");
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(birthdate);
  const norm = m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : "";
  if (!norm || !isRealDay(norm)) throw new Fail(422, "Birthdate must be a valid date.");
  if (norm > phtDay() || +m[1] < 1900) throw new Fail(422, "Birthdate must be a real date in the past.");
  let resident = null, address = squash(b.address).slice(0, 200);
  if (b.sevResident) {
    resident = { block: squash(b.block), lot: squash(b.lot), phase: squash(b.phase), street: squash(b.street) };
    const missing = Object.entries(resident).filter(([, v]) => !v).map(([k]) => k[0].toUpperCase() + k.slice(1));
    if (missing.length) throw new Fail(422, "SEV residents need " + missing.join(", ") + ".");
    address = "";
  }
  return { name: username, first, last, birthdate: norm, address, resident };
}
export const blankUser = (w, p, extra) => ({
  id: nextId(w, "user"), role: "player", approved: true, mustChange: false, temp: null, hash: "", createdAt: iso(nowMs()), ...p, ...extra,
});
export function manageable(w, actor, id) {
  const t = userById(w, id);
  if (!t || (t.role === "super_admin" && actor.role !== "super_admin")) throw new Fail(404, "User not found.");
  if (t.role === "super_admin" || (t.role === "admin" && actor.role !== "super_admin")) throw new Fail(403, "You can't manage this account.");
  return t;
}
export const playerInfo = (w, p, viewer) => {
  if (p.reserved) return null;
  const u = userById(w, p.userId);
  if (!u) return null;
  const staff = isStaff(viewer);
  return {
    firstName: u.first ?? null, lastName: u.last ?? null, username: staff ? u.name : null,
    resident: staff ? (u.resident ? { block: u.resident.block, lot: u.resident.lot, phase: u.resident.phase } : null) : u.resident ? true : null,
  };
};

// ---------- "has anything changed?" token and the PickleQ phase of a session
export const phaseOf = (d) => { const t = iso(nowMs()); return t < d.startsAt ? "soon" : t < d.closesAt ? "open" : "final"; };
export const versionOf = (w, d) => `${w.rev}.${statusOf(d)}.${phaseOf(d)}`;
