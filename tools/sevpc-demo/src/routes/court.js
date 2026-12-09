// PickleQ: the check-in list, the courts, games and the queue behind them, and the rankings.
// Games are the only record: how many games someone played, who beat whom and who played with whom are all
// counted from finished games, so cancelling or undoing a game is just deleting it.
import { Fail, bad, made, iso, nowMs, HOUR } from "../kit.js";
import { dateById, dateName, isStaff, phaseOf, record, signedIn, staffOnly, touch, versionOf, positionOf, placesOf } from "../world.js";

const GRACE = 2 * HOUR;                      // admins can still close out running games this long after the end

function pickleqOn(d) { if (!d.pickleq) throw new Fail(409, "PickleQ isn't enabled for this session."); }
function needOpen(d) {
  pickleqOn(d);
  const ph = phaseOf(d);
  if (ph === "soon") throw new Fail(409, "PickleQ opens when the session starts.");
  if (ph === "final") throw new Fail(409, "PickleQ is closed for this session.");
}
const withinGrace = (d) => nowMs() < Date.parse(d.closesAt) + GRACE;

// ---------- what the games say
const finished = (w, d) => w.games.filter((g) => g.dateId === d.id && g.finishedAt);
const running = (w, d) => w.games.filter((g) => g.dateId === d.id && !g.finishedAt);
function tally(w, d) {
  const t = new Map(), row = (id) => t.get(id) ?? (t.set(id, { games: 0, wins: 0, ended: 0, name: "" }), t.get(id));
  for (const g of finished(w, d)) {
    for (const [side, team] of [[1, g.team1], [2, g.team2]]) {
      for (const m of team) {
        const x = row(m.placeId);
        x.games++; x.name = m.name; x.ended = Math.max(x.ended, Date.parse(g.finishedAt));
        if (g.winner === side) x.wins++;
      }
    }
  }
  return t;
}
const busyIds = (w, d) => new Set(running(w, d).flatMap((g) => [...g.team1, ...g.team2].map((m) => m.placeId)));
const seen = (w, d, placeId) => w.checkins.find((x) => x.dateId === d.id && x.placeId === placeId);

/** Checked in, not on a court: fewest games first (late arrivals start level with the room), then longest wait. */
function waiting(w, d) {
  const t = tally(w, d), busy = busyIds(w, d);
  return w.checkins.filter((x) => x.dateId === d.id && !busy.has(x.placeId))
    .map((x) => {
      const p = w.places.find((q) => q.id === x.placeId);
      if (!p) return null;
      const s = t.get(p.id) ?? { games: 0, wins: 0, ended: 0 };
      const since = Math.max(Date.parse(x.at), s.ended);
      return { placeId: p.id, userId: p.userId, name: p.name, games: s.games, wins: s.wins, eff: s.games + x.offset, since };
    })
    .filter(Boolean).sort((a, b) => a.eff - b.eff || a.since - b.since);
}

// ---------- choosing four players and two teams
function phaseMix(d) {
  const a = Date.parse(d.startsAt), b = Date.parse(d.closesAt);
  const progress = Math.min(1, Math.max(0, (nowMs() - a) / (b - a)));
  return { progress: Math.round(progress * 1000) / 1000, ramp: Math.round(Math.min(1, Math.max(0, (progress - 0.5) / 0.35)) * 1000) / 1000 };
}
function history(w, d) {
  const together = new Map(), against = new Map(), bump = (m, a, b) => { const k = a < b ? a + "|" + b : b + "|" + a; m.set(k, (m.get(k) ?? 0) + 1); };
  for (const g of finished(w, d)) {
    for (const team of [g.team1, g.team2]) bump(together, team[0].placeId, team[1].placeId);
    for (const a of g.team1) for (const b of g.team2) bump(against, a.placeId, b.placeId);
  }
  return { together, against, count: (m, a, b) => m.get(a < b ? a + "|" + b : b + "|" + a) ?? 0 };
}
function chooseGame(w, d, line) {
  if (line.length < 4) return null;
  const mix = phaseMix(d), hist = history(w, d);
  const floor = line[0].eff, near = line.filter((p) => p.eff <= floor + 1);
  const pool = (near.length >= 4 ? near : line).slice(0, mix.ramp > 0.5 ? 12 : 8);
  const level = (p) => (p.wins + 1) / (p.games + 2);
  let best = null;
  const rank = new Map(line.map((p, i) => [p.placeId, i]));
  for (let a = 0; a < pool.length; a++) for (let b = a + 1; b < pool.length; b++) for (let c = b + 1; c < pool.length; c++) for (let e = c + 1; e < pool.length; e++) {
    const four = [pool[a], pool[b], pool[c], pool[e]];
    const base = four.reduce((n, p) => n + rank.get(p.placeId) * 2, 0);
    for (const [i, j, k, l] of [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]]) {
      const t1 = [four[i], four[j]], t2 = [four[k], four[l]];
      let cost = base + 6 * (hist.count(hist.together, t1[0].placeId, t1[1].placeId) + hist.count(hist.together, t2[0].placeId, t2[1].placeId));
      for (const x of t1) for (const y of t2) cost += 2 * hist.count(hist.against, x.placeId, y.placeId);
      cost += mix.ramp * 8 * Math.abs((level(t1[0]) + level(t1[1])) / 2 - (level(t2[0]) + level(t2[1])) / 2);
      if (!best || cost < best.cost) best = { cost, t1, t2 };
    }
  }
  return best && { team1: best.t1, team2: best.t2 };
}
const member = (p) => ({ placeId: p.placeId, name: p.name });
const ref = (m) => ({ reservationId: m.placeId, name: m.name });

// ---------- what the screens get
function standings(w, d) {
  const rows = [...tally(w, d)].map(([, x]) => ({ name: x.name, wins: x.wins, games: x.games, rate: x.wins / x.games }));
  rows.sort((a, b) => b.wins - a.wins || b.rate - a.rate || b.games - a.games || a.name.localeCompare(b.name));
  let rank = 0, prev = null;
  return rows.map((x, i) => {
    const key = `${x.wins}/${x.rate}/${x.games}`;
    if (key !== prev) { rank = i + 1; prev = key; }
    return { rank, name: x.name, wins: x.wins, games: x.games };
  });
}
function board(w, d) {
  const t = tally(w, d), busy = busyIds(w, d), line = waiting(w, d), next = chooseGame(w, d, line);
  const slots = placesOf(w, d).filter((p) => p.kind === "slot").sort((a, b) => a.slot - b.slot);
  const side = (g) => ({ team1: g.team1.map(ref), team2: g.team2.map(ref) });
  return {
    courts: d.courts,
    upNext: next && { team1: next.team1.map(ref), team2: next.team2.map(ref) },
    rankings: standings(w, d),
    players: slots.map((p) => {
      const s = t.get(p.id), ci = seen(w, d, p.id);
      return { reservationId: p.id, position: p.slot, name: p.name, guest: !!p.guest, reserved: !!p.reserved, checkedInAt: ci ? ci.at : null, onCourt: busy.has(p.id), games: s?.games ?? 0, wins: s?.wins ?? 0 };
    }),
    active: running(w, d).sort((a, b) => a.court - b.court).map((g) => ({ id: g.id, court: g.court, startedAt: g.startedAt, ...side(g) })),
    queue: line.map((p) => ({ reservationId: p.placeId, name: p.name, games: p.games, wins: p.wins, waitingSince: iso(p.since) })),
    recent: finished(w, d).sort((a, b) => b.id - a.id).slice(0, 10).map((g) => ({ id: g.id, court: g.court, finishedAt: g.finishedAt, winner: g.winner, score1: g.score1, score2: g.score2, ...side(g) })),
    phase: phaseMix(d),
  };
}

export function mount(r) {
  const gameOf = (c) => {
    const g = c.w.games.find((x) => x.id === +c.params.id);
    if (!g) throw new Fail(404, "No such game.");
    return [g, dateById(c.w, g.dateId)];
  };

  r.get("/dates/:id/matches", (c) => { staffOnly(c); return board(c.w, dateById(c.w, c.params.id)); });

  r.put("/dates/:id/courts", (c) => {
    staffOnly(c);
    const d = dateById(c.w, c.params.id), n = c.body.courts;
    if (!Number.isInteger(n) || n < 1 || n > 12) throw bad("courts");
    if (running(c.w, d).some((g) => g.court > n)) throw new Fail(409, "A game is running on a court that would be removed.");
    d.courts = n;
    touch(c.w);
    record(c, "match.courts", dateName(d), `${n} courts`);
    return board(c.w, d);
  });

  r.post("/dates/:id/checkin", (c) => {
    const { w } = c;
    staffOnly(c);
    const d = dateById(w, c.params.id);
    needOpen(d);
    const p = placesOf(w, d).find((x) => x.id === +c.body.reservationId);
    if (!p || p.kind !== "slot") throw new Fail(409, "Only confirmed players can be checked in.");
    if (!seen(w, d, p.id)) {
      const t = tally(w, d);
      const games = w.checkins.filter((x) => x.dateId === d.id).map((x) => (t.get(x.placeId)?.games ?? 0)).sort((a, b) => a - b);
      const middle = games.length ? games[Math.floor(games.length / 2)] : 0;
      w.checkins.push({ dateId: d.id, placeId: p.id, at: iso(nowMs()), offset: Math.max(0, middle - (t.get(p.id)?.games ?? 0)) });
      touch(w);
      record(c, "match.checkin", `${dateName(d)} · ${p.name}`);
    }
    return made(board(w, d));
  });

  r.del("/dates/:id/checkin/:rid", (c) => {
    const { w } = c;
    staffOnly(c);
    const d = dateById(w, c.params.id);
    needOpen(d);
    const id = +c.params.rid;
    if (!seen(w, d, id)) throw new Fail(404, "That player isn't checked in.");
    if (busyIds(w, d).has(id)) throw new Fail(409, "That player is on a court. Finish or cancel the game first.");
    w.checkins = w.checkins.filter((x) => !(x.dateId === d.id && x.placeId === id));
    touch(w);
    record(c, "match.checkout", `${dateName(d)} · ${w.places.find((p) => p.id === id)?.name ?? "?"}`);
    return board(w, d);
  });

  r.post("/dates/:id/matches/start", (c) => {
    const { w } = c;
    staffOnly(c);
    const d = dateById(w, c.params.id);
    needOpen(d);
    const court = c.body.court;
    if (!Number.isInteger(court) || court < 1 || court > d.courts) throw bad("court");
    if (running(w, d).some((g) => g.court === court)) throw new Fail(409, "That court is already in use.");
    const pick = chooseGame(w, d, waiting(w, d));
    if (!pick) throw new Fail(409, "At least 4 checked-in players need to be waiting to start a game.");
    const g = { id: ++w.counters.game, dateId: d.id, court, startedAt: iso(nowMs()), finishedAt: null, winner: null, score1: null, score2: null, team1: pick.team1.map(member), team2: pick.team2.map(member) };
    w.games.push(g);
    touch(w);
    record(c, "match.start", `${dateName(d)} · court ${court}`, `${g.team1.map((m) => m.name).join(" & ")} vs ${g.team2.map((m) => m.name).join(" & ")}`);
    return made(board(w, d));
  });

  r.post("/matches/:id/finish", (c) => {
    staffOnly(c);
    const [g, d] = gameOf(c);
    if (g.finishedAt) throw new Fail(409, "That game is already finished.");
    if (!withinGrace(d)) throw new Fail(409, "PickleQ is closed for this session.");
    const { winner, score1, score2 } = c.body;
    if (winner !== 1 && winner !== 2) throw bad("winner");
    for (const s of [score1, score2]) if (s !== undefined && s !== null && (!Number.isInteger(s) || s < 0 || s > 99)) throw bad("score");
    Object.assign(g, { finishedAt: iso(nowMs()), winner, score1: score1 ?? null, score2: score2 ?? null });
    touch(c.w);
    record(c, "match.finish", `${dateName(d)} · court ${g.court}`, `Team ${winner} won`);
    return board(c.w, d);
  });

  r.post("/matches/:id/replace", (c) => {
    staffOnly(c);
    const [g, d] = gameOf(c);
    if (g.finishedAt) throw new Fail(409, "That game is already finished.");
    if (!withinGrace(d)) throw new Fail(409, "PickleQ is closed for this session.");
    const out = +c.body.reservationId, teams = [g.team1, g.team2];
    const team = teams.find((t) => t.some((m) => m.placeId === out));
    if (!team) throw new Fail(409, "That player isn't in this game. Please check the list.");
    const next = waiting(c.w, d)[0];
    if (!next) throw new Fail(409, "Nobody is waiting to take their place.");
    const at = team.findIndex((m) => m.placeId === out), gone = team[at];
    team[at] = member(next);
    touch(c.w);
    record(c, "match.replace", `${dateName(d)} · court ${g.court}`, `${gone.name} out, ${next.name} in`);
    return board(c.w, d);
  });

  r.del("/matches/:id", (c) => {
    staffOnly(c);
    const [g, d] = gameOf(c);
    c.w.games = c.w.games.filter((x) => x.id !== g.id);
    touch(c.w);
    record(c, g.finishedAt ? "match.delete" : "match.cancel", `${dateName(d)} · court ${g.court}`);
    return board(c.w, d);
  });

  // ---- what players may see
  r.get("/dates/:id/queue", (c) => {
    const { w } = c, me = signedIn(c), d = dateById(w, c.params.id);
    pickleqOn(d);
    const here = isStaff(me) || w.checkins.some((x) => x.dateId === d.id && w.places.some((p) => p.id === x.placeId && p.userId === me.id));
    if (!here) throw new Fail(403, "You can see the queue once an admin has checked you in.");
    return { version: versionOf(w, d), queue: waiting(w, d).map((p) => ({ name: p.name, games: p.games, mine: p.userId === me.id, waitingSince: iso(p.since) })) };
  });

  r.get("/dates/:id/rankings", (c) => {
    const { w } = c;
    signedIn(c);
    const d = dateById(w, c.params.id);
    pickleqOn(d);
    if (phaseOf(d) !== "final") throw new Fail(409, "Rankings are shown once PickleQ closes.");
    return { rankings: standings(w, d) };
  });
}
