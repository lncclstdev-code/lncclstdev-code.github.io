// Browser smoke test of the built demo (needs Edge or Chrome, and the site served, e.g. from the repo root:
// python -m http.server 8090). Prints console errors and saves screenshots to the folder in SHOTS.
//   node check.mjs [url]
import puppeteer from "puppeteer-core";
import path from "node:path";
import fs from "node:fs";

const URL_ = process.argv[2] || "http://localhost:8090/sevpc-demo/";
const SHOTS = process.env.SHOTS || path.resolve(".tmp/shots");
fs.mkdirSync(SHOTS, { recursive: true });
const exe = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find(fs.existsSync);
const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 860 });
page.on("console", (m) => { if (["error", "warning"].includes(m.type())) console.log("console." + m.type(), m.text()); });
page.on("pageerror", (e) => console.log("pageerror", e.message));
page.on("requestfailed", (r) => console.log("requestfailed", r.url(), r.failure()?.errorText));
const shot = (n) => page.screenshot({ path: path.join(SHOTS, n + ".png") });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clickText = async (text, sel = "button, a") => {
  const ok = await page.evaluate((text, sel) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim().toLowerCase() === text.toLowerCase() && e.offsetParent !== null);
    if (el) el.click(); return !!el;
  }, text, sel);
  if (!ok) console.log("!! no clickable:", text);
  await sleep(500);
};
const body = () => page.evaluate(() => document.body.innerText.replace(/\n+/g, " | ").slice(0, 600));

await page.goto(URL_, { waitUntil: "networkidle0" });
await sleep(2500);
console.log("controller:", await page.evaluate(() => !!navigator.serviceWorker.controller));
console.log("login page:", await body());
await shot("01-login");

async function login(u) {
  await page.evaluate(() => { document.querySelectorAll("input").forEach((i) => (i.value = "")); });
  const inputs = await page.$$("input");
  await inputs[0].type(u); await inputs[1].type("demo1234");
  await clickText("log in"); await sleep(1500);
}
const dayHash = (plus) => page.evaluate((plus) => {
  const d = new Date(Date.now() + 8 * 3600e3 + plus * 864e5).toISOString();
  return "#/date/" + d.slice(5, 7) + d.slice(8, 10) + d.slice(2, 4);
}, plus);
const go = async (h) => { await page.evaluate((h) => { location.hash = h; }, h); await sleep(1500); };

await login("player");
await shot("02-calendar");

// player joins the open session two days out
const open = await dayHash(2);
await go(open); console.log("open day:", await body()); await shot("03-open-day");
await clickText("join"); console.log("after join:", await body()); await shot("04-joined");

// deep link survives a reload, Back stays inside /sevpc-demo/
await page.reload({ waitUntil: "networkidle0" }); await sleep(1500);
console.log("reload url:", page.url(), "| still joined:", (await body()).includes("Can't go"));
await go(await dayHash(3)); await page.goBack(); await sleep(800);
console.log("after Back:", page.url());

// the player's own pay-first page
await go(await dayHash(3)); console.log("pay-first day:", await body());
await clickText("logout"); await clickText("log out"); await sleep(1000);

// admin: payment manager with receipts, and PickleQ on today's session
await login("admin");
await go((await dayHash(3)) + "/manager"); await shot("05-payment-manager"); console.log("manager:", (await body()).slice(0, 300));
const imgOk = await page.evaluate(async () => {
  const img = new Image(); img.src = "/api/receipts/1/image?v=x";
  await new Promise((r) => { img.onload = img.onerror = r; });
  return { w: img.naturalWidth, qr: await fetch("/gcash-qr.jpg").then((r) => r.status) };
});
console.log("receipt <img> + qr via service worker:", JSON.stringify(imgOk));
await go((await dayHash(0)) + "/pickleq"); await shot("06-pickleq"); console.log("pickleq:", (await body()).slice(0, 300));

// reset puts everything back
const taken = () => page.evaluate(() => fetch("/api/dates").then((r) => r.json()).then((j) => j.dates.map((d) => d.taken).join(",")));
console.log("taken before reset:", await taken());
await page.evaluate(() => fetch("/api/dates", { method: "GET" }));
await clickText("reset demo"); await sleep(4000);
console.log("after reset url:", page.url(), "| signed-out:", (await body()).includes("Log in"));
await login("player"); console.log("taken after reset:", await taken());
await browser.close();
