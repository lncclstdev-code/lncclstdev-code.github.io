// Sessions (play dates) and the booking list on each: joining, +1 guests, reserved slots, holds, paid marks.
import { Fail, bad, made, iso, nowMs, isRealDay, squash } from "../kit.js";
import {
  dateById, dateJson, dateName, dropPlace, dropReceipt, freeSlot, guestOf, isStaff, mustBeOpen, newPlace, nextSeq, ownPlace,
  phaseOf, placeLabel, placesOf, planSession, playerInfo, positionOf, queueOf, record, seat, settle, signedIn, staffOnly, statusOf,
  touch, userById, versionOf,
} from "../world.js";

const METHODS = { gcash: "GCash", cash: "Cash" };
const asMethod = (v, optional = false) => {
  if (v === undefined || v === null) { if (optional) return null; throw bad("method"); }
  if (!METHODS[v]) throw bad("method");
  return v;
};
const OPENS_RE = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/;

// one line of the list, as the viewer is allowed to see it
function entryJson(w, d, p, viewer) {
  const owner = p.reserved ? null : userById(w, p.userId);
  const born = owner && !p.guest && owner.birthdate.slice(5) === d.day.slice(5);
  const out = {
    id: p.id, kind: p.kind, position: positionOf(w, d, p), name: p.name, paid: !!p.paid,
    initials: p.reserved ? "" : owner?.first ? (owner.first[0] + owner.last[0]).toUpperCase() : p.name.slice(0, 2).toUpperCase(),
    guest: !!p.guest, reserved: !!p.reserved, owner: owner ? owner.name : null, birthday: !!born, mine: !p.reserved && p.userId === viewer.id,
    player: playerInfo(w, p, viewer),
  };
  out.payMethod = isStaff(viewer) || out.mine ? p.method : undefined;
  return out;
}
const shortJson = (w, d, p, mine) => ({ id: p.id, kind: p.kind, position: positionOf(w, d, p), name: p.name, ...(p.reserved ? { reserved: true } : { guest: !!p.guest, mine }) });

function birthdaysIn(w, month) {
  return w.users.filter((u) => u.approved && u.birthdate && u.birthdate.slice(5, 7) === month)
    .sort((a, b) => a.birthdate.slice(8).localeCompare(b.birthdate.slice(8)) || (a.last ?? "").localeCompare(b.last ?? ""))
    .map((u) => ({ day: +u.birthdate.slice(8, 10), name: u.first ? `${u.first} ${u.last}` : u.name, loginId: u.id }));
}

// put a joiner / guest on the list and tell the audit log where they landed
function addToList(c, d, who, { guest, name }) {
  const { w } = c, mine = ownPlace(w, d, who.id);
  const p = newPlace(w, d, { userId: who.id, name, guest, method: guest ? mine?.method ?? null : null });
  seat(w, d, p);
  return p;
}

function moveToHold(w, d, p) {
  const from = p.kind;
  p.kind = "hold"; p.slot = 0; p.seq = nextSeq(w);
  settle(w, d);
  return from;
}

export function mount(r) {
  // ---- reading
  r.get("/dates", (c) => {
    const { w } = c, me = signedIn(c), month = c.query.get("month");
    const rows = w.dates.filter((d) => !month || d.day.startsWith(month)).sort((a, b) => a.day.localeCompare(b.day));
    const out = rows.map((d) => {
      const my = ownPlace(w, d, me.id);
      return {
        ...dateJson(d), taken: placesOf(w, d).filter((p) => p.kind === "slot").length,
        waiting: queueOf(w, d, "wait").length, held: queueOf(w, d, "hold").length,
        mine: my ? { kind: my.kind, position: positionOf(w, d, my) } : null,
      };
    });
    const m = month ? month.slice(5, 7) : iso(nowMs()).slice(5, 7);
    return { dates: out, birthdays: birthdaysIn(w, m) };
  });

  r.get("/dates/:id", (c) => {
    const { w } = c, me = signedIn(c), d = dateById(w, c.params.id);
    const order = { hold: 0, slot: 1, wait: 2 };
    const list = placesOf(w, d).sort((a, b) => order[a.kind] - order[b.kind] || positionOf(w, d, a) - positionOf(w, d, b));
    const born = w.users.filter((u) => u.approved && u.birthdate && u.birthdate.slice(5) === d.day.slice(5)).map((u) => (u.first ? `${u.first} ${u.last}` : u.name));
    return { date: dateJson(d), version: versionOf(w, d), birthdays: born, reservations: list.map((p) => entryJson(w, d, p, me)) };
  });

  // ---- creating and editing sessions (admins)
  r.post("/dates", (c) => {
    const { w, body: b } = c, me = staffOnly(c);
    if (!isRealDay(b.playDate)) throw bad("playDate");
    const plan = planSession(b.playDate, b.startTime, b.endTime);
    const slots = b.slotCount === undefined ? 30 : b.slotCount, fee = b.fee === undefined ? 0 : b.fee;
    if (!Number.isInteger(slots) || slots < 1 || slots > 60) throw bad("slotCount");
    if (!Number.isInteger(fee) || fee < 0 || fee > 100000) throw bad("fee");
    const opens = b.opensAt || plan.opensAt;
    if (!OPENS_RE.test(opens)) throw new Fail(422, "Times must look like 2026-11-02T02:00:00Z.");
    if (opens >= plan.startsAt) throw new Fail(422, "Booking must open before the session starts.");
    if (w.dates.some((x) => x.day === b.playDate)) throw new Fail(409, "That date already exists.");
    const d = {
      id: ++w.counters.date, day: b.playDate, label: plan.label, kind: plan.kind, startsAt: plan.startsAt, opensAt: opens, closesAt: plan.closesAt,
      slots, fee, payFirst: !!b.paymentFirst, pickleq: b.pickleq === undefined ? true : !!b.pickleq, courts: 3,
    };
    w.dates.push(d);
    record(c, "date.create", dateName(d), `${d.label}, ${d.slots} slots${d.fee ? `, fee ₱${d.fee}` : ""}${d.payFirst ? ", payment first" : ""}${d.pickleq ? "" : ", PickleQ off"}`, me);
    return made({ date: dateJson(d) });
  });

  r.patch("/dates/:id", (c) => {
    const { w, body: b } = c;
    staffOnly(c);
    const d = dateById(w, c.params.id), before = { ...d };
    const day = b.playDate ?? d.day;
    if (b.playDate !== undefined && !isRealDay(b.playDate)) throw new Fail(422, "Invalid date.");
    const moved = day !== d.day;
    if (moved && !(b.startTime && b.endTime)) throw new Fail(422, "Send the start and end time with a new date.");
    const plan = b.startTime || b.endTime ? planSession(day, b.startTime, b.endTime) : null;
    const slots = b.slotCount ?? d.slots, fee = b.fee ?? d.fee;
    if (!Number.isInteger(slots) || slots < 1 || slots > 60) throw bad("slotCount");
    if (!Number.isInteger(fee) || fee < 0 || fee > 100000) throw bad("fee");
    const opens = b.opensAt || (moved && plan ? plan.opensAt : d.opensAt), starts = plan ? plan.startsAt : d.startsAt;
    if (!OPENS_RE.test(opens)) throw new Fail(422, "Times must look like 2026-11-02T02:00:00Z.");
    if (opens >= starts) throw new Fail(422, "Booking must open before the session starts.");
    if (moved && w.dates.some((x) => x.day === day)) throw new Fail(409, "That date already exists.");
    Object.assign(d, { day, slots, fee, opensAt: opens, startsAt: starts });
    if (plan) Object.assign(d, { label: plan.label, kind: plan.kind, closesAt: plan.closesAt });
    if (b.paymentFirst !== undefined) d.payFirst = !!b.paymentFirst;
    if (b.pickleq !== undefined) d.pickleq = !!b.pickleq;
    // fewer slots: the highest numbers go to the front of the waiting list; more slots: the list moves up
    const over = placesOf(w, d).filter((p) => p.kind === "slot" && p.slot > slots).sort((a, z) => a.slot - z.slot);
    const waits = queueOf(w, d, "wait"), front = waits.length ? waits[0].seq : nextSeq(w);
    over.forEach((p, i) => { p.kind = "wait"; p.slot = 0; p.seq = front - over.length + i; });
    settle(w, d);
    touch(w);
    const diff = [["Date", before.day, d.day], ["Time", before.label, d.label], ["Opens", before.opensAt, d.opensAt], ["Slots", before.slots, d.slots],
      ["Fee", before.fee, d.fee], ["Pay first", !!before.payFirst, !!d.payFirst], ["PickleQ", !!before.pickleq, !!d.pickleq]]
      .filter(([, x, y]) => x !== y).map(([k, x, y]) => `${k}: ${x} → ${y}`);
    if (over.length) diff.push(`${over.length} moved to the waiting list`);
    record(c, "date.edit", dateName(d), diff.join("; ") || "No changes");
    return { date: dateJson(d) };
  });

  r.del("/dates/:id", (c) => {
    const { w } = c;
    staffOnly(c);
    const d = dateById(w, c.params.id), n = placesOf(w, d).length;
    for (const rc of w.receipts.filter((x) => x.dateId === d.id)) dropReceipt(w, d.id, rc.userId);
    w.places = w.places.filter((p) => p.dateId !== d.id);
    w.checkins = w.checkins.filter((x) => x.dateId !== d.id);
    w.games = w.games.filter((g) => g.dateId !== d.id);
    w.dates = w.dates.filter((x) => x.id !== d.id);
    record(c, "date.delete", dateName(d), n ? `${n} reservation(s) removed` : "");
    return null;
  });

  // ---- joining and leaving
  r.post("/dates/:id/join", (c) => {
    const { w } = c, me = signedIn(c), d = dateById(w, c.params.id);
    mustBeOpen(d);
    if (ownPlace(w, d, me.id)) throw new Fail(409, "You're already on the list for this session.");
    const p = addToList(c, d, me, { guest: false, name: me.name });
    record(c, "booking.join", `${dateName(d)} · ${me.name}`, placeLabel(p.kind, positionOf(w, d, p)));
    return made({ reservation: shortJson(w, d, p, true) });
  });

  r.post("/dates/:id/plus-one", (c) => {
    const { w } = c, me = signedIn(c), d = dateById(w, c.params.id), name = squash(c.body.name);
    if (!name || name.length > 30) throw bad("name");
    mustBeOpen(d);
    const mine = ownPlace(w, d, me.id);
    if (!mine || mine.kind === "wait") throw new Fail(409, "You need a confirmed slot (or to be on hold) before you can request a +1.");
    if (guestOf(w, d, me.id)) throw new Fail(409, "You already have a +1 on this date.");
    const p = addToList(c, d, me, { guest: true, name });
    record(c, "booking.plus_one", `${dateName(d)} · ${name} (+1 of ${me.name})`, placeLabel(p.kind, positionOf(w, d, p)));
    return made({ reservation: shortJson(w, d, p, true) });
  });

  r.post("/dates/:id/reserve", (c) => {
    const { w, body: b } = c, me = staffOnly(c), d = dateById(w, c.params.id), name = squash(b.name);
    if (!name || name.length > 30) throw bad("name");
    if (!Number.isInteger(b.slot) || b.slot < 1 || b.slot > 60) throw bad("slot");
    const method = asMethod(b.method, true);
    const taken = placesOf(w, d).some((p) => p.kind === "slot" && p.slot === b.slot);
    if (b.slot > d.slots || taken) throw new Fail(409, "That slot isn't free. Please check the list.");
    const p = newPlace(w, d, { userId: me.id, name, reserved: true, kind: "slot", slot: b.slot, seq: nextSeq(w), method });
    record(c, "booking.reserve", `${dateName(d)} · ${name}`, `Slot ${b.slot}`);
    return made({ reservation: shortJson(w, d, p, false) });
  });

  r.del("/reservations/:id", (c) => {
    const { w } = c, me = signedIn(c), p = w.places.find((x) => x.id === +c.params.id);
    if (!p) throw new Fail(404, "That entry isn't on the list any more.");
    const d = w.dates.find((x) => x.id === p.dateId), own = p.userId === me.id && !p.reserved;
    if (!isStaff(me) && !own) throw new Fail(403, "You can only remove your own place.");
    if (!isStaff(me)) mustBeOpen(d);
    const where = placeLabel(p.kind, positionOf(w, d, p));
    const paidNote = p.paid ? `; was paid (${METHODS[p.method] ?? "?"})` : "";
    const owner = userById(w, p.userId);
    dropPlace(w, p);
    touch(w);
    if (p.reserved) record(c, "booking.unreserve", `${dateName(d)} · ${p.name}`, `Was ${where}`);
    else if (own) record(c, p.guest ? "booking.cancel_plus_one" : "booking.cancel", `${dateName(d)} · ${p.guest ? `${p.name} (+1 of ${me.name})` : me.name}`, `Was ${where}${paidNote}`);
    else record(c, "booking.remove", `${dateName(d)} · ${p.guest ? `${p.name} (+1 of ${owner?.name})` : p.name}`, `Was ${where}${paidNote}`);
    return null;
  });

  // ---- admin moves
  const placeOf = (c) => {
    const p = c.w.places.find((x) => x.id === +c.params.id);
    if (!p) throw new Fail(404, "That entry isn't on the list any more.");
    return [p, c.w.dates.find((x) => x.id === p.dateId)];
  };
  const tag = (w, d, p) => `${dateName(d)} · ${p.name}${p.guest ? ` (+1 of ${userById(w, p.userId)?.name ?? "?"})` : ""}`;

  r.post("/reservations/:id/hold", (c) => {
    staffOnly(c);
    const [p, d] = placeOf(c);
    if (p.reserved) throw new Fail(409, "A reserved slot can't be put on hold.");
    if (p.kind === "hold") throw new Fail(409, "Already on hold.");
    const was = placeLabel(p.kind, positionOf(c.w, d, p)), from = moveToHold(c.w, d, p);
    touch(c.w);
    const pos = positionOf(c.w, d, p);
    record(c, "booking.hold", tag(c.w, d, p), `${was} → On hold #${pos}`);
    return { ok: true, holdPosition: pos, from };
  });

  r.post("/reservations/:id/readmit", (c) => {
    staffOnly(c);
    const [p, d] = placeOf(c);
    if (p.kind !== "hold") throw new Fail(409, "Only someone on hold can be readmitted.");
    const was = placeLabel("hold", positionOf(c.w, d, p));
    seat(c.w, d, p, { toHold: false });
    touch(c.w);
    const pos = positionOf(c.w, d, p);
    record(c, "booking.readmit", tag(c.w, d, p), `${was} → ${placeLabel(p.kind, pos)}`);
    return { ok: true, kind: p.kind, position: pos };
  });

  r.post("/reservations/:id/confirm", (c) => {
    staffOnly(c);
    const [p, d] = placeOf(c);
    if (p.kind !== "wait") throw new Fail(409, "Only someone on the waiting list can be moved to the confirmed list.");
    const n = freeSlot(c.w, d);
    if (!n) throw new Fail(409, "There's no free slot to move them into.");
    const was = placeLabel("wait", positionOf(c.w, d, p));
    p.kind = "slot"; p.slot = n; p.seq = nextSeq(c.w);
    settle(c.w, d);
    touch(c.w);
    record(c, "booking.confirm", tag(c.w, d, p), `${was} → Slot ${n}`);
    return { ok: true, kind: "slot", position: n };
  });

  r.post("/reservations/:id/paid", (c) => {
    const { w, body: b } = c;
    staffOnly(c);
    const [p, d] = placeOf(c);
    if (typeof b.paid !== "boolean") throw bad("paid");
    let moved = false;
    if (b.paid) {
      const method = asMethod(b.method ?? p.method);
      p.paid = true; p.method = method;
      if (p.kind === "hold" && d.payFirst) { seat(w, d, p, { toHold: false }); moved = true; }
    } else {
      p.paid = false;
      if (b.hold && p.kind !== "hold" && !p.reserved) { moveToHold(w, d, p); moved = true; }
    }
    // a player's own receipt follows the paid mark
    if (!p.guest && !p.reserved) {
      const rc = w.receipts.find((x) => x.dateId === d.id && x.userId === p.userId);
      if (rc) rc.status = p.paid ? "approved" : "pending";
    }
    touch(w);
    record(c, p.paid ? "booking.paid" : "booking.unpaid", tag(c.w, d, p), p.paid ? METHODS[p.method] ?? "" : "");
    return { ok: true, paid: p.paid, kind: p.kind, position: positionOf(w, d, p), moved };
  });

  // ---- a player's own choice of how to pay
  r.put("/dates/:id/payment-method", (c) => {
    const { w } = c, me = signedIn(c), d = dateById(w, c.params.id), method = asMethod(c.body.method);
    const mine = ownPlace(w, d, me.id);
    if (!mine) throw new Fail(409, "Join the list first, then choose how to pay.");
    for (const p of [mine, guestOf(w, d, me.id)]) if (p && !p.paid) p.method = method;
    touch(w);
    record(c, "booking.pay_method", `${dateName(d)} · ${me.name}`, METHODS[method]);
    return { method };
  });

  // cheap "anything new?" read for the list views and the queue
  r.get("/dates/:id/version", (c) => {
    const { w } = c, me = signedIn(c), d = dateById(w, c.params.id);
    const present = isStaff(me) || w.checkins.some((x) => x.dateId === d.id && w.places.some((p) => p.id === x.placeId && p.userId === me.id));
    return {
      version: versionOf(w, d), pickleq: !!d.pickleq, present, phase: phaseOf(d), opensAt: d.startsAt, closesAt: d.closesAt,
      adminOpen: phaseOf(d) === "final" && nowMs() < Date.parse(d.closesAt) + 2 * 3600_000, adminClosesAt: iso(Date.parse(d.closesAt) + 2 * 3600_000),
    };
  });
}
