// Payment receipts (a picture per player per session) and where to pay (GCash number + QR image).
import { Fail, bad, picture, iso, nowMs, sniffImage, squash } from "../kit.js";
import {
  dateById, dateName, dropReceipt, guestOf, isStaff, ownPlace, ownerOnly, placesOf, positionOf, playerInfo, record, seat, signedIn,
  staffOnly, touch, userById,
} from "../world.js";

const MAX_BYTES = 8 * 1024 * 1024;
const keyOf = (dateId, userId) => `receipt:${dateId}:${userId}`;
const receiptJson = (r) => ({ id: r.id, status: r.status, size: r.size, uploadedAt: r.at, note: r.note });

export function mount(r) {
  const mineOn = (c, d, me) => c.w.receipts.find((x) => x.dateId === d.id && x.userId === me.id) || null;

  r.get("/dates/:id/receipt", (c) => {
    const me = signedIn(c), d = dateById(c.w, c.params.id), rc = mineOn(c, d, me);
    return { canUpload: !!ownPlace(c.w, d, me.id) && rc?.status !== "approved", receipt: rc ? receiptJson(rc) : null };
  });

  r.put("/dates/:id/receipt", (c) => {
    const { w } = c, me = signedIn(c), d = dateById(w, c.params.id), place = ownPlace(w, d, me.id);
    if (!place) throw new Fail(409, "You need a place on the list before you can send a receipt.");
    const bytes = c.bytes;
    if (!bytes || !bytes.byteLength) throw new Fail(422, "No picture was sent.");
    if (bytes.byteLength > MAX_BYTES) throw new Fail(413, "That picture is too big (8 MB at most).");
    const type = sniffImage(bytes);
    if (!type) throw new Fail(415, "Please upload a JPEG, PNG or WebP image.");
    let rc = mineOn(c, d, me);
    if (rc?.status === "approved") throw new Fail(409, "Your receipt was already approved.");
    if (!rc) { rc = { id: ++w.counters.receipt, dateId: d.id, userId: me.id, note: "" }; w.receipts.push(rc); }
    Object.assign(rc, { type, size: bytes.byteLength, at: iso(nowMs()), status: "pending" });
    w.blobs[keyOf(d.id, me.id)] = { type, bytes: new Uint8Array(bytes) };
    for (const p of [place, guestOf(w, d, me.id)]) if (p && !p.paid) p.method = "gcash";
    touch(w);
    record(c, "receipt.upload", `${dateName(d)} · ${me.name}`, `${Math.round(bytes.byteLength / 1024)} KB`);
    return { receipt: receiptJson(rc) };
  });

  r.patch("/dates/:id/receipt", (c) => {
    const me = signedIn(c), d = dateById(c.w, c.params.id), rc = mineOn(c, d, me);
    if (!rc) throw new Fail(404, "You haven't sent a receipt for this session.");
    const note = squash(c.body.note);
    if (note.length > 60) throw bad("note");
    rc.note = note;
    touch(c.w);
    record(c, "receipt.note", `${dateName(d)} · ${me.name}`, note);
    return { receipt: receiptJson(rc) };
  });

  r.del("/dates/:id/receipt", (c) => {
    const me = signedIn(c), d = dateById(c.w, c.params.id), rc = mineOn(c, d, me);
    if (!rc) throw new Fail(404, "You haven't sent a receipt for this session.");
    if (rc.status === "approved") throw new Fail(409, "Your receipt was already approved.");
    dropReceipt(c.w, d.id, me.id);
    touch(c.w);
    record(c, "receipt.delete", `${dateName(d)} · ${me.name}`);
    return null;
  });

  r.get("/dates/:id/receipts", (c) => {
    const { w } = c, me = staffOnly(c), d = dateById(w, c.params.id);
    const rows = w.receipts.filter((x) => x.dateId === d.id).map((x) => {
      const p = ownPlace(w, d, x.userId);
      return p ? { ...receiptJson(x), reservation: { id: p.id, kind: p.kind, position: positionOf(w, d, p) }, player: playerInfo(w, p, me) } : null;
    }).filter(Boolean);
    return { receipts: rows };
  });

  r.get("/receipts/:id/image", (c) => {
    const me = signedIn(c), rc = c.w.receipts.find((x) => x.id === +c.params.id);
    if (!rc || (rc.userId !== me.id && !isStaff(me))) throw new Fail(404, "No such receipt.");
    const img = c.w.blobs[keyOf(rc.dateId, rc.userId)];
    if (!img) throw new Fail(404, "That picture has been deleted.");
    return picture(img.type, img.bytes);
  });

  r.post("/receipts/:id/review", (c) => {
    const { w } = c;
    staffOnly(c);
    const rc = w.receipts.find((x) => x.id === +c.params.id), status = c.body.status;
    if (status !== "approved" && status !== "rejected") throw bad("status");
    if (!rc) throw new Fail(404, "No such receipt.");
    const d = dateById(w, rc.dateId), p = ownPlace(w, d, rc.userId), owner = userById(w, rc.userId);
    rc.status = status;
    if (p) {
      if (status === "approved") {
        p.paid = true; p.method = "gcash";
        if (p.kind === "hold" && d.payFirst) seat(w, d, p, { toHold: false });
      } else if (p.method === "gcash") p.paid = false;       // a rejected picture doesn't undo a cash payment
    }
    touch(w);
    record(c, status === "approved" ? "receipt.approve" : "receipt.reject", `${dateName(d)} · ${owner?.name ?? "?"}`);
    return { receipt: receiptJson(rc) };
  });

  // ---- where to pay
  r.get("/payment-info", (c) => { signedIn(c); return { number: c.w.settings.gcash || "09123456789", qr: c.w.settings.qrAt }; });
  r.get("/payment-info/qr", (c) => {
    signedIn(c);
    const img = c.w.blobs.qr;
    if (!img) throw new Fail(404, "No QR image has been set.");
    return picture(img.type, img.bytes);
  });
  r.put("/admin/payment-qr", (c) => {
    staffOnly(c);
    const bytes = c.bytes;
    if (!bytes?.byteLength) throw new Fail(422, "No picture was sent.");
    if (bytes.byteLength > MAX_BYTES) throw new Fail(413, "That picture is too big (8 MB at most).");
    const type = sniffImage(bytes);
    if (!type) throw new Fail(415, "Please upload a JPEG, PNG or WebP image.");
    c.w.blobs.qr = { type, bytes: new Uint8Array(bytes) };
    c.w.settings.qrAt = iso(nowMs());
    record(c, "settings.payment_qr", "", `${Math.round(bytes.byteLength / 1024)} KB`);
    return { qr: c.w.settings.qrAt };
  });
  r.put("/admin/gcash-number", (c) => {
    staffOnly(c);
    const n = String(c.body.number ?? "").replace(/[\s()-]/g, "").replace(/^\+63/, "0");
    if (!/^09\d{9}$/.test(n)) throw new Fail(422, "Enter an 11-digit mobile number, like 09171234567.");
    c.w.settings.gcash = n;
    record(c, "settings.gcash_number", "", n);
    return { number: n };
  });
}
