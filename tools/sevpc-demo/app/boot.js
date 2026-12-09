// Page entry for the demo: starts the service worker (the "server"), waits until it controls this page, then
// loads the real app and adds a small demo panel. Everything the page asks of /api is answered in-browser.
const fail = (msg) => {
  document.getElementById("root").innerHTML = "";
  const p = document.createElement("p");
  p.style.cssText = "font:16px system-ui,sans-serif;padding:32px;max-width:36em;line-height:1.5;color:#e8eefc";
  p.textContent = msg;
  document.getElementById("root").append(p);
  document.body.style.background = "#0b1020";
};

async function start() {
  if (!("serviceWorker" in navigator)) {
    return fail("This demo runs its own server inside your browser using a service worker, and this browser can't do that here (private windows in some browsers block it). Try a regular window in a current Chrome, Edge, Firefox or Safari.");
  }
  await navigator.serviceWorker.register("./sw.js", { scope: "./" });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    // first visit (or a hard reload, which bypasses workers): the worker takes over a moment after activating
    await new Promise((ok) => { navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true }); setTimeout(ok, 2500); });
    if (!navigator.serviceWorker.controller) {
      if (!sessionStorage.getItem("sevpc.demo.reloaded")) { sessionStorage.setItem("sevpc.demo.reloaded", "1"); location.reload(); return; }
      return fail("The demo's service worker is installed but isn't controlling this page. Please reload the page.");
    }
  }
  sessionStorage.removeItem("sevpc.demo.reloaded");
  await import("@sevpc/main.jsx");
  const { mountPanel } = await import("./panel.js");
  mountPanel();
}
start().catch((e) => fail("The demo couldn't start: " + (e && e.message || e)));
