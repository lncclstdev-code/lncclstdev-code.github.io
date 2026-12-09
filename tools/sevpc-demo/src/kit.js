// Small shared helpers for the demo backend: errors, time (the club runs on Philippine time, UTC+8),
// text cleaning and hashing.
export class Fail extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
export const bad = (...fields) => new Fail(422, "Invalid input.", { fields });

const HOUR = 3600_000, DAY = 24 * HOUR, PHT = 8 * HOUR;
export { HOUR, DAY };
export const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
export const nowMs = () => Date.now();
// "2026-12-09" for the current day in the Philippines, or for `ms`
export const phtDay = (ms = Date.now()) => new Date(ms + PHT).toISOString().slice(0, 10);
export const addDays = (ymd, n) => phtDay(Date.parse(ymd + "T00:00:00Z") + n * DAY - PHT);
// wall-clock time in the Philippines -> UTC milliseconds
export const phtToMs = (ymd, hh, mm = 0) => Date.parse(ymd + "T00:00:00Z") + hh * HOUR + mm * 60_000 - PHT;

export const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
export const isRealDay = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!m) return false;
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return t.getUTCFullYear() === +m[1] && t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3];
};

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const randomToken = (n = 10) => hex(crypto.getRandomValues(new Uint8Array(n)));
export async function digest(text) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
export async function lock(password) {
  const salt = randomToken(8);
  return salt + ":" + (await digest(salt + password));
}
export async function unlocks(password, stored) {
  const [salt, h] = String(stored).split(":");
  return !!h && (await digest(salt + password)) === h;
}
const PASS_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
export const makeTemp = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => PASS_CHARS[b % PASS_CHARS.length]).join("");

// what an uploaded picture really is, from its first bytes
export function sniffImage(bytes) {
  const b = bytes;
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

// Handler results: a plain object is a 200; these wrap other cases (a handler returning null is a 204).
export const made = (body) => ({ __status: 201, body });
export const picture = (type, bytes) => ({ __picture: true, type, bytes });
