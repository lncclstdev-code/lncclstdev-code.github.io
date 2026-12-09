// The "this is a demo" corner panel: logins, the sign-up code, and a reset. Lives outside the React tree.
const CSS = `
#demo-panel{position:fixed;left:12px;bottom:12px;z-index:2147483000;font:13px/1.45 var(--font,system-ui,sans-serif);color:#eaf0ff}
#demo-panel button,#demo-panel a{font:inherit}
#demo-panel .dp-pill{display:flex;align-items:center;gap:8px;padding:7px 12px;border:1px solid rgba(255,255,255,.28);border-radius:999px;
  background:rgba(14,22,48,.82);color:#eaf0ff;cursor:pointer;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:0 6px 24px rgba(0,0,0,.35)}
#demo-panel .dp-pill b{letter-spacing:.08em;color:#ffd24a}
#demo-panel .dp-card{width:min(320px,calc(100vw - 24px));margin-bottom:8px;padding:14px 16px;border:1px solid rgba(255,255,255,.28);border-radius:16px;
  background:rgba(14,22,48,.92);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);box-shadow:0 10px 36px rgba(0,0,0,.45)}
#demo-panel h2{margin:0 0 6px;font-size:14px;color:#ffd24a;letter-spacing:.06em}
#demo-panel p{margin:0 0 8px;color:#c9d4f2}
#demo-panel .dp-kv{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;margin:0 0 12px}
#demo-panel .dp-kv span:nth-child(odd){color:#9fb0dc}
#demo-panel code{padding:1px 6px;border-radius:6px;background:rgba(255,255,255,.12);color:#fff}
#demo-panel .dp-row{display:flex;gap:8px;flex-wrap:wrap}
#demo-panel .dp-btn{padding:6px 12px;border:1px solid rgba(255,255,255,.3);border-radius:10px;background:rgba(255,255,255,.1);color:#fff;cursor:pointer;text-decoration:none}
#demo-panel .dp-btn:hover{background:rgba(255,255,255,.2)}
#demo-panel .dp-x{float:right;border:0;background:none;color:#9fb0dc;cursor:pointer;font-size:16px;line-height:1}
@media (max-width:768px){#demo-panel{bottom:76px}}
`;

export function mountPanel() {
  const st = document.createElement("style"); st.textContent = CSS; document.head.append(st);
  const root = document.createElement("div"); root.id = "demo-panel"; document.body.append(root);
  const key = "sevpc.demo.panel";
  let open = localStorage.getItem(key) !== "closed";

  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  function render() {
    root.replaceChildren();
    if (open) {
      const rows = [["Player", "player"], ["Admin", "admin"], ["Super admin", "super"], ["Password", "demo1234"], ["Sign-up code", "DEMO"]]
        .flatMap(([who, v]) => [el("span", { textContent: who }), el("span", {}, el("code", { textContent: v }))]);
      const reset = el("button", { className: "dp-btn", textContent: "Reset demo", title: "Throw away your changes and start from the sample data" });
      reset.onclick = async () => {
        reset.disabled = true; reset.textContent = "Resetting...";
        try { await fetch("/api/__demo/reset", { method: "POST" }); } finally { location.hash = "#/"; location.reload(); }
      };
      const close = el("button", { className: "dp-x", textContent: "×", title: "Hide", "aria-label": "Hide demo panel" });
      close.onclick = () => { open = false; localStorage.setItem(key, "closed"); render(); };
      root.append(el("div", { className: "dp-card" }, close,
        el("h2", { textContent: "DEMO" }),
        el("p", { textContent: "A portfolio copy of the real booking app. It runs entirely in your browser: the data is made up, stays on this device, and refreshes daily." }),
        el("div", { className: "dp-kv" }, ...rows),
        el("div", { className: "dp-row" }, reset, el("a", { className: "dp-btn", href: "/", textContent: "Back to portfolio" }))));
    } else {
      const pill = el("button", { className: "dp-pill", title: "Demo logins and reset" }, el("b", { textContent: "DEMO" }), "logins");
      pill.onclick = () => { open = true; localStorage.setItem(key, "open"); render(); };
      root.append(pill);
    }
  }
  render();
}
