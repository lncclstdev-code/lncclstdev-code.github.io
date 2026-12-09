// Made-up numbers for the super admin's Usage page: the live app reads these from a hosting dashboard, which a
// static demo doesn't have. They look plausible for a small club app, grow through the day, differ a little
// per day, and the two storage figures are the demo's own sizes.
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

export function mockUsage({ now = Date.now(), dbBytes = 0, r2Bytes = 0 } = {}) {
  const dayStart = Math.floor(now / 86400000) * 86400000;
  const dayNo = dayStart / 86400000;
  const wobble = (k) => 0.85 + 0.3 * (((dayNo * 9301 + k * 49297) % 233280) / 233280);   // 0.85..1.15, fixed for the day
  const through = Math.min(1, Math.max(0.03, (now - dayStart) / 86400000));
  const reqs = Math.round(5200 * wobble(1) * through);
  const dom = Number(new Date(now).toISOString().slice(8, 10));
  return {
    configured: true, asOf: iso(now), resetsAt: iso(dayStart + 86400000),
    usage: {
      workerRequests: reqs, workerErrors: Math.round(reqs * 0.004 * wobble(2)), d1RowsRead: Math.round(reqs * 140 * wobble(3)),
      d1RowsWritten: Math.round(reqs * 0.9 * wobble(4)), d1Bytes: Math.max(dbBytes, 180_000),
      r2ClassA: Math.round(dom * 130 * wobble(5)), r2ClassB: Math.round(dom * 520 * wobble(6)), r2Bytes: Math.max(r2Bytes, 70),
    },
  };
}
