// A scripted tour of every API call the app makes, as player / admin / super admin. It is written against a
// tiny `call(as, label, method, path, body, rawType)` function so the same tour can run on any engine; each
// step is recorded by label (status + response body), which lets two engines be compared step by step.
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const person = (o) => ({ firstName: "Nia", lastName: "Reyes", address: "Somewhere 1", birthdate: "1999-05-05", sevResident: false, block: "", lot: "", phase: "", street: "", ...o });

export async function scenario(call) {
  const day = (n) => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
  const ok = (r) => r && r.status < 300;

  // ---- signed out
  await call(null, "anon me", "GET", "/auth/me");
  await call(null, "anon registration", "GET", "/auth/registration");
  await call(null, "anon dates", "GET", "/dates");
  await call(null, "bad login", "POST", "/auth/login", { username: "player", password: "nope" });
  await call(null, "unknown user", "POST", "/auth/login", { username: "ghost", password: "nope" });

  // ---- player
  await call("player", "me", "GET", "/auth/me");
  const pr = await call("player", "profile", "GET", "/auth/profile");
  await call("player", "profile save", "PUT", "/auth/profile", { ...pr.body.profile, id: undefined });
  await call("player", "profile bad", "PUT", "/auth/profile", { ...pr.body.profile, birthdate: "2999-01-01" });
  const list = (await call("player", "dates", "GET", "/dates")).body.dates;
  await call("player", "dates month", "GET", "/dates?month=" + day(0).slice(0, 7));
  const D = (n) => list.find((d) => d.playDate === day(n));
  const live = D(0), open = D(2), pay = D(3), soon = D(7), past = D(-1);
  await call("player", "date live", "GET", `/dates/${live.id}`);
  await call("player", "date soon", "GET", `/dates/${soon.id}`);
  await call("player", "date missing", "GET", `/dates/99999`);
  await call("player", "join soon", "POST", `/dates/${soon.id}/join`);
  await call("player", "join closed", "POST", `/dates/${past.id}/join`);
  await call("player", "plus-one without place", "POST", `/dates/${open.id}/plus-one`, { name: "Guest" });
  const j = await call("player", "join open", "POST", `/dates/${open.id}/join`);
  await call("player", "join twice", "POST", `/dates/${open.id}/join`);
  await call("player", "plus-one", "POST", `/dates/${open.id}/plus-one`, { name: "Guest One" });
  await call("player", "plus-one twice", "POST", `/dates/${open.id}/plus-one`, { name: "Guest Two" });
  await call("player", "pay method", "PUT", `/dates/${open.id}/payment-method`, { method: "gcash" });
  await call("player", "pay method bad", "PUT", `/dates/${open.id}/payment-method`, { method: "paypal" });
  await call("player", "payment info", "GET", "/payment-info");
  await call("player", "receipt none", "GET", `/dates/${open.id}/receipt`);
  await call("player", "receipt upload", "PUT", `/dates/${open.id}/receipt`, PNG, "image/png");
  await call("player", "receipt bad type", "PUT", `/dates/${open.id}/receipt`, new Uint8Array([1, 2, 3, 4]), "image/png");
  await call("player", "receipt note", "PATCH", `/dates/${open.id}/receipt`, { note: "paid at 3pm" });
  const rc = await call("player", "receipt mine", "GET", `/dates/${open.id}/receipt`);
  await call("player", "receipt image", "GET", `/receipts/${rc.body.receipt.id}/image`);
  await call("player", "version open", "GET", `/dates/${open.id}/version`);
  await call("player", "queue live", "GET", `/dates/${live.id}/queue`);
  await call("player", "queue not checked in", "GET", `/dates/${open.id}/queue`);
  await call("player", "matches as player", "GET", `/dates/${live.id}/matches`);
  await call("player", "admin users as player", "GET", "/admin/users");
  await call("player", "logs as player", "GET", "/admin/logs");
  await call("player", "usage as player", "GET", "/admin/usage");
  await call("player", "create date as player", "POST", "/dates", { playDate: day(20), startTime: "18:00", endTime: "21:00" });
  await call("player", "pay-first date", "GET", `/dates/${pay.id}`);

  // ---- admin: bookings
  const ad = await call("admin", "admin me", "GET", "/auth/me");
  const openDay = (await call("admin", "date open", "GET", `/dates/${open.id}`)).body;
  const mine = openDay.reservations.find((r) => r.owner === "player" && !r.guest);
  const guest = openDay.reservations.find((r) => r.owner === "player" && r.guest);
  await call("admin", "hold", "POST", `/reservations/${mine.id}/hold`);
  await call("admin", "readmit", "POST", `/reservations/${mine.id}/readmit`);
  await call("admin", "paid cash", "POST", `/reservations/${mine.id}/paid`, { paid: true, method: "cash" });
  await call("admin", "paid no method", "POST", `/reservations/${guest.id}/paid`, { paid: true });
  await call("admin", "unpaid", "POST", `/reservations/${mine.id}/paid`, { paid: false });
  await call("admin", "paid gcash", "POST", `/reservations/${mine.id}/paid`, { paid: true, method: "gcash" });
  await call("admin", "confirm", "POST", `/reservations/${mine.id}/confirm`);
  await call("admin", "reserve", "POST", `/dates/${open.id}/reserve`, { slot: 30, name: "Coach Sam", method: "cash" });
  await call("admin", "reserve taken", "POST", `/dates/${open.id}/reserve`, { slot: 1, name: "Nope" });
  const after = (await call("admin", "date open 2", "GET", `/dates/${open.id}`)).body;
  const reserved = after.reservations.find((r) => r.reserved);
  await call("admin", "remove reserved", "DELETE", `/reservations/${reserved.id}`);
  await call("admin", "remove guest", "DELETE", `/reservations/${guest.id}`);
  await call("admin", "join as admin", "POST", `/dates/${open.id}/join`);
  await call("admin", "cancel own", "DELETE", `/reservations/${(await call("admin", "date open 3", "GET", `/dates/${open.id}`)).body.reservations.find((r) => r.owner === "admin").id}`);

  // ---- admin: receipts and payment info
  await call("admin", "receipts list", "GET", `/dates/${open.id}/receipts`);
  const rl = (await call("admin", "receipts list 2", "GET", `/dates/${open.id}/receipts`)).body.receipts;
  await call("admin", "receipt image admin", "GET", `/receipts/${rl[0].id}/image`);
  await call("admin", "review approve", "POST", `/receipts/${rl[0].id}/review`, { status: "approved" });
  await call("player", "receipt delete locked", "DELETE", `/dates/${open.id}/receipt`);
  await call("admin", "review reject", "POST", `/receipts/${rl[0].id}/review`, { status: "rejected" });
  await call("player", "receipt delete", "DELETE", `/dates/${open.id}/receipt`);
  await call("admin", "gcash number", "PUT", "/admin/gcash-number", { number: "0917 111 2222" });
  await call("admin", "gcash number bad", "PUT", "/admin/gcash-number", { number: "12" });
  await call("admin", "qr upload", "PUT", "/admin/payment-qr", PNG, "image/png");
  await call("admin", "payment info 2", "GET", "/payment-info");
  await call("admin", "qr image", "GET", "/payment-info/qr");

  // ---- admin: dates
  const nd = await call("admin", "date create", "POST", "/dates", { playDate: day(20), startTime: "18:00", endTime: "21:00", slotCount: 8, fee: 60, paymentFirst: false, pickleq: true });
  await call("admin", "date create dup", "POST", "/dates", { playDate: day(20), startTime: "18:00", endTime: "21:00" });
  await call("admin", "date create bad", "POST", "/dates", { playDate: day(21), startTime: "21:00", endTime: "18:00" });
  await call("admin", "date patch", "PATCH", `/dates/${nd.body.date.id}`, { slotCount: 6, fee: 80, paymentFirst: true });
  await call("admin", "date delete", "DELETE", `/dates/${nd.body.date.id}`);

  // ---- admin: users, sign-up, passwords
  await call("admin", "users", "GET", "/admin/users");
  const nu = await call("admin", "user create", "POST", "/admin/users", { username: "newbie", ...person({}) });
  await call("admin", "user create dup", "POST", "/admin/users", { username: "newbie", ...person({}) });
  const nid = nu.body.user.id;
  const tp = await call("admin", "temp password", "GET", `/admin/users/${nid}/temp-password`);
  await call("admin", "user edit", "PUT", `/admin/users/${nid}`, { username: "newbie", ...person({ lastName: "Santos" }) });
  await call("newbie", "login temp", "POST", "/auth/login", { username: "newbie", password: tp.body.tempPassword });
  await call("newbie", "blocked until change", "GET", "/dates");
  await call("newbie", "change password bad", "POST", "/auth/change-password", { currentPassword: "wrong", newPassword: "freshpass1" });
  await call("newbie", "change password", "POST", "/auth/change-password", { currentPassword: tp.body.tempPassword, newPassword: "freshpass1" });
  await call("newbie", "after change", "GET", "/dates");
  await call("admin", "reset password", "POST", `/admin/users/${nid}/reset-password`);
  await call("admin", "club code get", "GET", "/admin/club-code");
  await call(null, "register bad code", "POST", "/auth/register", { username: "reg.user", password: "secret123", clubCode: "WRONG", agreePrivacy: true, ...person({}) });
  await call(null, "register no consent", "POST", "/auth/register", { username: "reg.user", password: "secret123", clubCode: "DEMO", agreePrivacy: false, ...person({}) });
  await call(null, "register", "POST", "/auth/register", { username: "reg.user", password: "secret123", clubCode: "DEMO", agreePrivacy: true, ...person({}) });
  await call(null, "login pending", "POST", "/auth/login", { username: "reg.user", password: "secret123" });
  const all = (await call("admin", "users 2", "GET", "/admin/users")).body.users;
  const reg = all.find((u) => u.username === "reg.user");
  await call("admin", "approve", "POST", `/admin/users/${reg.id}/approve`);
  await call("reg.user", "login approved", "POST", "/auth/login", { username: "reg.user", password: "secret123" });
  await call("admin", "delete user", "DELETE", `/admin/users/${reg.id}`);
  await call("admin", "delete user 2", "DELETE", `/admin/users/${nid}`);
  await call("admin", "club code set", "PUT", "/admin/club-code", { code: "FRESH" });
  await call("admin", "super-only role", "PATCH", `/admin/users/${all.find((u) => u.username === "ken.tan").id}/role`, { role: "admin" });
  await call("admin", "logs as admin", "GET", "/admin/logs");

  // ---- PickleQ (the session running right now)
  const m0 = (await call("admin", "matches", "GET", `/dates/${live.id}/matches`)).body;
  await call("admin", "version live", "GET", `/dates/${live.id}/version`);
  await call("admin", "rankings early", "GET", `/dates/${live.id}/rankings`);
  await call("admin", "courts", "PUT", `/dates/${live.id}/courts`, { courts: 4 });
  const idle = m0.players.filter((p) => !p.onCourt);
  await call("admin", "checkin again", "POST", `/dates/${live.id}/checkin`, { reservationId: m0.players[0].reservationId });
  const nr = (await call("admin", "date live 2", "GET", `/dates/${live.id}`)).body.reservations.find((r) => r.kind === "slot" && !m0.players.some((p) => p.reservationId === r.id));
  if (nr) {
    await call("admin", "checkin new", "POST", `/dates/${live.id}/checkin`, { reservationId: nr.id });
    await call("admin", "checkout", "DELETE", `/dates/${live.id}/checkin/${nr.id}`);
    await call("admin", "checkin new 2", "POST", `/dates/${live.id}/checkin`, { reservationId: nr.id });
  }
  await call("admin", "checkout on court", "DELETE", `/dates/${live.id}/checkin/${m0.players.find((p) => p.onCourt).reservationId}`);
  const st = await call("admin", "start court 3", "POST", `/dates/${live.id}/matches/start`, { court: 3 });
  const m1 = (await call("admin", "matches 2", "GET", `/dates/${live.id}/matches`)).body;
  await call("admin", "start busy court", "POST", `/dates/${live.id}/matches/start`, { court: 1 });
  const g = m1.active[0];
  if (g) {
    const swap = m1.players.find((p) => !p.onCourt);
    if (swap) await call("admin", "replace", "POST", `/matches/${g.id}/replace`, { reservationId: swap.reservationId });
    await call("admin", "finish", "POST", `/matches/${g.id}/finish`, { winner: 2 });
    await call("admin", "finish again", "POST", `/matches/${g.id}/finish`, { winner: 1 });
    await call("admin", "undo result", "DELETE", `/matches/${g.id}`);
  }
  const g2 = m1.active[1];
  if (g2) await call("admin", "cancel game", "DELETE", `/matches/${g2.id}`);
  await call("admin", "matches 3", "GET", `/dates/${live.id}/matches`);
  await call("player", "queue after", "GET", `/dates/${live.id}/queue`);
  await call("admin", "rankings past", "GET", `/dates/${past.id}/rankings`);
  await call("admin", "matches off", "GET", `/dates/${past.id}/matches`);
  await call("admin", "checkin pq off", "POST", `/dates/${past.id}/checkin`, { reservationId: 1 });

  // ---- super admin
  await call("super", "super me", "GET", "/auth/me");
  await call("super", "logs", "GET", "/admin/logs");
  await call("super", "logs filtered", "GET", "/admin/logs?group=booking&q=player");
  await call("super", "usage", "GET", "/admin/usage");
  await call("super", "role", "PATCH", `/admin/users/${all.find((u) => u.username === "ken.tan").id}/role`, { role: "admin" });
  await call("super", "role self", "PATCH", `/admin/users/${(await call("super", "x", "GET", "/auth/me")).body.user.id}/role`, { role: "player" });

  // ---- sign out
  await call("player", "logout", "POST", "/auth/logout");
  await call(null, "after logout", "GET", "/dates");
}
