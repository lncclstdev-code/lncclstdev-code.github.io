// Signing in and out, sign-up, a person's own profile, and the admin tools around people (users, club code,
// the activity log, the usage page).
import { Fail, bad, made, lock, unlocks, makeTemp, iso, nowMs, squash } from "../kit.js";
import {
  blankUser, detailJson, dropPlace, isStaff, manageable, ownerOnly, readPerson, record, signedIn, staffOnly, touch,
  userById, userByName, userJson, realName, dropReceipt,
} from "../world.js";
import { mockUsage } from "../usage.js";

export function mount(r) {
  r.get("/auth/me", (c) => {
    const u = c.w.auth && userById(c.w, c.w.auth.userId);
    return { user: u && u.approved ? userJson(u) : null };
  });
  r.get("/auth/registration", (c) => ({ open: !!c.w.settings.clubCode }));

  r.post("/auth/login", async (c) => {
    const { w } = c, name = squash(c.body.username).toLowerCase(), pw = String(c.body.password ?? "");
    const u = userByName(w, name);
    if (!u || !(await unlocks(pw, u.hash))) {
      record(c, "auth.login_failed", name, u ? "Wrong password" : "Unknown username", { id: null, name });
      throw new Fail(401, "Wrong username or password.");
    }
    if (!u.approved) {
      record(c, "auth.login_pending", u.name, "Account not approved yet", u);
      throw new Fail(403, "Your account is waiting for an admin to approve it.");
    }
    w.auth = { userId: u.id };
    record(c, "auth.login", u.name, "", u);
    return { user: userJson(u) };
  });
  r.post("/auth/logout", (c) => { c.w.auth = null; return null; });

  r.post("/auth/change-password", async (c) => {
    const u = signedIn(c, { allowTemp: true }), next = String(c.body.newPassword ?? "");
    if (!(await unlocks(String(c.body.currentPassword ?? ""), u.hash))) {
      record(c, "auth.password_change_failed", u.name, "Wrong current password");
      throw new Fail(401, "Your current password is wrong.");
    }
    if (next.length < 8 || next.length > 200) throw new Fail(422, "The new password must be 8 to 200 characters.");
    u.hash = await lock(next); u.mustChange = false; u.temp = null;
    record(c, "auth.password_change", u.name);
    return { user: userJson(u) };
  });

  r.get("/auth/profile", (c) => ({ profile: detailJson(signedIn(c, { allowTemp: true })) }));
  r.put("/auth/profile", (c) => {
    const u = signedIn(c), p = readPerson(c.body);
    if (p.name.toLowerCase() !== u.name.toLowerCase() && userByName(c.w, p.name)) throw new Fail(409, "That username is taken.");
    Object.assign(u, p);
    record(c, "auth.profile_edit", u.name);
    return { user: userJson(u), profile: detailJson(u) };
  });

  r.post("/auth/register", async (c) => {
    const { w, body } = c, code = w.settings.clubCode;
    if (!code) throw new Fail(403, "Sign-up is closed right now.");
    if (String(body.clubCode ?? "").trim().toLowerCase() !== code.toLowerCase()) {
      record(c, "auth.signup_bad_code", squash(body.username), "", { id: null, name: squash(body.username) });
      throw new Fail(403, "That club code is wrong. Ask an admin for the current code.");
    }
    if (!body.agreePrivacy) throw new Fail(422, "Please agree to the privacy notice to sign up.");
    const p = readPerson(body), pw = String(body.password ?? "");
    if (pw.length < 8 || pw.length > 200) throw new Fail(422, "Password must be 8 to 200 characters.");
    if (userByName(w, p.name)) throw new Fail(409, "That username is taken.");
    w.users.push(blankUser(w, p, { hash: await lock(pw), approved: false }));
    record(c, "auth.signup", p.name, "", { id: null, name: p.name });
    return made({ ok: true });
  });

  // ---- admin: people
  r.get("/admin/users", (c) => {
    staffOnly(c);
    const rows = c.w.users.filter((u) => u.role !== "super_admin");
    rows.sort((a, b) => (a.last + a.first + a.name).localeCompare(b.last + b.first + b.name));
    return { users: rows.map(detailJson) };
  });
  r.post("/admin/users", async (c) => {
    staffOnly(c);
    const p = readPerson(c.body);
    if (userByName(c.w, p.name)) throw new Fail(409, "That username is taken.");
    const temp = makeTemp(), u = blankUser(c.w, p, { hash: await lock(temp), mustChange: true, temp });
    c.w.users.push(u);
    record(c, "user.create", p.name);
    return made({ user: userJson(u) });
  });
  r.put("/admin/users/:id", (c) => {
    const actor = staffOnly(c), t = manageable(c.w, actor, +c.params.id), p = readPerson(c.body);
    const clash = userByName(c.w, p.name);
    if (clash && clash.id !== t.id) throw new Fail(409, "That username is taken.");
    Object.assign(t, p);
    record(c, "user.edit", t.name);
    return { user: userJson(t) };
  });
  r.post("/admin/users/:id/approve", (c) => {
    const t = manageable(c.w, staffOnly(c), +c.params.id);
    t.approved = true;
    record(c, "user.approve", t.name);
    return { user: userJson(t) };
  });
  r.del("/admin/users/:id", (c) => {
    const { w } = c, t = manageable(w, staffOnly(c), +c.params.id);
    for (const p of w.places.filter((x) => x.userId === t.id)) dropPlace(w, p);
    for (const rc of w.receipts.filter((x) => x.userId === t.id)) dropReceipt(w, rc.dateId, t.id);
    w.users = w.users.filter((u) => u.id !== t.id);
    if (w.auth?.userId === t.id) w.auth = null;
    record(c, t.approved ? "user.delete" : "user.reject", t.name);
    return null;
  });
  r.post("/admin/users/:id/reset-password", async (c) => {
    const t = manageable(c.w, staffOnly(c), +c.params.id), temp = makeTemp();
    t.hash = await lock(temp); t.temp = temp; t.mustChange = true;
    record(c, "user.reset_password", t.name);
    return { user: userJson(t) };
  });
  r.get("/admin/users/:id/temp-password", (c) => {
    const t = manageable(c.w, staffOnly(c), +c.params.id);
    if (!t.mustChange || !t.temp) throw new Fail(404, "That account has no temporary password.");
    record(c, "user.view_temp_password", t.name);
    return { tempPassword: t.temp };
  });
  r.patch("/admin/users/:id/role", (c) => {
    const me = ownerOnly(c), role = c.body.role;
    if (role !== "player" && role !== "admin") throw bad("role");
    const t = userById(c.w, +c.params.id);
    if (t && t.id === me.id) throw new Fail(400, "You can't change your own role.");
    if (!t) throw new Fail(404, "User not found.");
    if (t.role === "super_admin") throw new Fail(403, "The super admin's role can't be changed.");
    const was = t.role;
    t.role = role;
    record(c, "user.role", t.name, `${was} → ${role}`);
    return { user: userJson(t) };
  });

  r.get("/admin/club-code", (c) => { staffOnly(c); return { code: c.w.settings.clubCode }; });
  r.put("/admin/club-code", (c) => {
    staffOnly(c);
    const code = squash(c.body.code);
    if (code.length > 40) throw bad("code");
    c.w.settings.clubCode = code;
    record(c, "settings.club_code", "", code ? "Changed" : "Sign-up closed");
    return { code };
  });

  // ---- the activity log (super admin)
  const GROUPS = { booking: "booking.", receipt: "receipt.", user: "user.", date: "date.", security: "auth.", settings: "settings." };
  r.get("/admin/logs", (c) => {
    ownerOnly(c);
    const group = c.query.get("group") || "", q = (c.query.get("q") || "").toLowerCase(), before = +(c.query.get("before") || 0);
    let rows = [...c.w.logs].reverse();
    if (GROUPS[group]) rows = rows.filter((l) => l.action.startsWith(GROUPS[group]));
    if (q) rows = rows.filter((l) => `${l.actor} ${l.target} ${l.details} ${l.action}`.toLowerCase().includes(q));
    if (before) rows = rows.filter((l) => l.id < before);
    return { logs: rows.slice(0, 50), more: rows.length > 50 };
  });

  // ---- usage page: made-up numbers (there is no Cloudflare account behind the demo)
  r.get("/admin/usage", (c) => {
    ownerOnly(c);
    const r2 = Object.values(c.w.blobs).reduce((n, b) => n + b.bytes.byteLength, 0);
    return mockUsage({ dbBytes: JSON.stringify({ ...c.w, blobs: 0 }).length, r2Bytes: r2 });
  });
}
