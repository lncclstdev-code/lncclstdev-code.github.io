// Fills a fresh demo database with made-up people and sessions dated around "today" (Philippine time).
// Bookings, payments and games go through the same routes the pages use (acting as the right person), so the
// lists and the activity log fill in the normal way.
import { addDays, iso, lock, nowMs, phtDay } from "./kit.js";
import { blankUser, nextId, planSession, nextSeq } from "./world.js";

export const SEED_VERSION = "n1";
export const DEMO_PASSWORD = "demo1234";
export const CLUB_CODE = "DEMO";

const PLAYERS = [
  ["player", "Jamie", "Cruz"], ["mia.santos", "Mia", "Santos"], ["leo.garcia", "Leo", "Garcia"],
  ["ana.lopez", "Ana", "Lopez"], ["ken.tan", "Ken", "Tan"], ["zoe.dizon", "Zoe", "Dizon"],
  ["rico.bautista", "Rico", "Bautista"], ["bea.castro", "Bea", "Castro"], ["paolo.ramos", "Paolo", "Ramos"],
  ["lia.mendoza", "Lia", "Mendoza"], ["noel.aquino", "Noel", "Aquino"], ["tess.villar", "Tess", "Villar"],
  ["joel.navarro", "Joel", "Navarro"], ["kim.flores", "Kim", "Flores"], ["gabe.torres", "Gabe", "Torres"],
  ["ria.salazar", "Ria", "Salazar"], ["dan.ocampo", "Dan", "Ocampo"], ["ivy.pascual", "Ivy", "Pascual"],
  ["marc.soriano", "Marc", "Soriano"],
];

const FALLBACK_PNG = Uint8Array.from(atob(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="),
  (ch) => ch.charCodeAt(0));

// A made-up "GCash receipt" picture (nothing is uploaded from anywhere; it is drawn here).
async function receiptImage(amount, ref) {
  try {
    const W = 260, H = 340, c = new OffscreenCanvas(W, H), g = c.getContext("2d");
    g.fillStyle = "#f4f7fb"; g.fillRect(0, 0, W, H);
    g.fillStyle = "#1f6feb"; g.fillRect(0, 0, W, 56);
    g.fillStyle = "#fff"; g.font = "bold 22px sans-serif"; g.fillText("DEMO RECEIPT", 16, 36);
    g.fillStyle = "#223"; g.font = "15px sans-serif";
    g.fillText("Sent via GCash (sample)", 16, 94);
    g.font = "bold 34px sans-serif"; g.fillText("₱" + amount + ".00", 16, 150);
    g.font = "14px sans-serif"; g.fillStyle = "#556";
    g.fillText("To: 0912 345 6789", 16, 196);
    g.fillText("Ref. no. " + ref, 16, 222);
    g.fillText("Not a real payment.", 16, 300);
    return new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
  } catch { return FALLBACK_PNG; }
}

const pad = (n) => String(n).padStart(2, "0");

export async function seed({ w, act }) {
  const now = nowMs();
  const pht = new Date(now + 8 * 3600_000), today = phtDay(), hour = pht.getUTCHours(), month = pht.getUTCMonth() + 1;
  const day = (n) => addDays(today, n);
  const openedAgo = iso(now - 3600_000);

  // ---- people
  const bd = (i) => (i % 5 === 0 ? `1990-${pad(month)}-${pad(3 + ((i * 7) % 24))}` : `${1980 + (i % 25)}-${pad(1 + (i % 12))}-${pad(1 + ((i * 3) % 27))}`);
  const hash = await lock(DEMO_PASSWORD);
  for (const [i, [name, first, last]] of [["admin", "Alex", "Reyes"], ...PLAYERS].entries()) {
    const resident = i % 3 !== 2 ? { block: String(1 + (i % 9)), lot: String(2 + i), phase: String(1 + (i % 3)), street: "Demo Street" } : null;
    w.users.push(blankUser(w, { name, first, last, birthdate: bd(i), address: resident ? "" : "Sample City", resident }, { hash, role: name === "admin" ? "admin" : "player" }));
  }
  w.users.push(blankUser(w, { name: "super", first: null, last: null, birthdate: "", address: "", resident: null }, { hash, role: "super_admin" }));
  w.settings.clubCode = CLUB_CODE;
  w.settings.gcash = "09123456789";

  const names = PLAYERS.map((p) => p[0]);
  const placeId = (dateId, u) => w.places.find((p) => p.dateId === dateId && p.userId === w.users.find((x) => x.name === u).id && !p.guest && !p.reserved).id;

  // ---- 1. today: running right now (so PickleQ is live)
  const start = Math.max(0, Math.min(hour - 1, 20));
  const endH = start + 3 > hour ? start + 3 : 24;
  const live = (await act("admin", "POST", "/dates", {
    playDate: today, startTime: `${pad(start)}:00`, endTime: endH >= 24 ? "23:59" : `${pad(endH)}:00`,
    slotCount: 12, fee: 100, paymentFirst: false, pickleq: true,
  })).date;
  await act("admin", "POST", `/dates/${live.id}/reserve`, { slot: 12, name: "Coach Mia", method: "cash" });
  for (const u of names.slice(0, 14)) await act(u, "POST", `/dates/${live.id}/join`);
  await act("ana.lopez", "POST", `/dates/${live.id}/plus-one`, { name: "Sam (guest)" });
  for (const [i, u] of names.slice(0, 8).entries()) await act("admin", "POST", `/reservations/${placeId(live.id, u)}/paid`, { paid: true, method: i % 2 ? "gcash" : "cash" });
  for (const u of names.slice(0, 10)) await act("admin", "POST", `/dates/${live.id}/checkin`, { reservationId: placeId(live.id, u) });
  await act("admin", "POST", `/dates/${live.id}/matches/start`, { court: 1 });
  const second = await act("admin", "POST", `/dates/${live.id}/matches/start`, { court: 2 });
  await act("admin", "POST", `/matches/${second.active.find((g) => g.court === 1).id}/finish`, { winner: 1 });
  await act("admin", "POST", `/dates/${live.id}/matches/start`, { court: 1 });

  // ---- 2. open for booking (`player` is not on it yet: try Join / +1)
  const open = (await act("admin", "POST", "/dates", { playDate: day(2), startTime: "18:00", endTime: "22:00", slotCount: 30, fee: 100, paymentFirst: false, pickleq: true, opensAt: openedAgo })).date;
  for (const u of names.slice(1, 11)) await act(u, "POST", `/dates/${open.id}/join`);
  await act("leo.garcia", "POST", `/dates/${open.id}/plus-one`, { name: "Chris (guest)" });

  // ---- 3. pay first: joins wait on hold until an admin confirms the payment
  const pay = (await act("admin", "POST", "/dates", { playDate: day(3), startTime: "12:00", endTime: "15:00", slotCount: 24, fee: 50, paymentFirst: true, pickleq: true, opensAt: openedAgo })).date;
  for (const u of names.slice(1, 8)) await act(u, "POST", `/dates/${pay.id}/join`);
  await act("admin", "POST", `/reservations/${placeId(pay.id, names[1])}/paid`, { paid: true, method: "gcash" });
  await act("admin", "POST", `/reservations/${placeId(pay.id, names[2])}/paid`, { paid: true, method: "cash" });
  for (const [i, u] of [names[3], names[4]].entries()) {
    await act(u, "PUT", `/dates/${pay.id}/payment-method`, { method: "gcash" });
    await act(u, "PUT", `/dates/${pay.id}/receipt`, await receiptImage(50, `DEMO-${4821 + i}`), "image/png");
  }

  // ---- 4. not open yet
  await act("admin", "POST", "/dates", { playDate: day(7), startTime: "18:00", endTime: "22:00", slotCount: 30, fee: 100, paymentFirst: false, pickleq: true });

  // ---- 5. yesterday (closed): written straight into the data, since nobody can book a closed session
  const t = planSession(day(-1), "18:00", "22:00");
  const old = { id: nextId(w, "date"), day: day(-1), label: t.label, kind: t.kind, startsAt: t.startsAt, opensAt: t.opensAt, closesAt: t.closesAt, slots: 30, fee: 100, payFirst: false, pickleq: false, courts: 3 };
  w.dates.push(old);
  for (const [i, u] of names.slice(2, 12).entries()) {
    const id = w.users.find((x) => x.name === u).id;
    w.places.push({ id: nextId(w, "place"), dateId: old.id, userId: id, name: u, guest: false, reserved: false, paid: true, method: i % 2 ? "gcash" : "cash", kind: "slot", slot: i + 1, seq: nextSeq(w), at: iso(now - 86400_000) });
  }
}
