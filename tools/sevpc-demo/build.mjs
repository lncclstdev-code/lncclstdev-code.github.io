// Builds the demo into <portfolio repo>/sevpc-demo. The app's source is read from the sevpc_queue_web_app
// checkout next to this repo (override with SEVPC_APP=...); nothing in that checkout is changed.
//   node build.mjs
import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const APP = path.resolve(process.env.SEVPC_APP || path.join(here, "../../../sevpc_queue_web_app"));
export const BASE = "/sevpc-demo/";
const OUT = path.resolve(here, "../../sevpc-demo");

if (!fs.existsSync(path.join(APP, "web/src/main.jsx"))) throw new Error(`App source not found at ${APP} (set SEVPC_APP)`);

// Esbuild options for the service worker (and the Node test bundle).
export const backendOptions = { bundle: true, define: { "process.env.NODE_ENV": '"production"' }, logLevel: "warning" };

// Exact-text edits to the app's source while bundling, so the app can live under /sevpc-demo/ instead of "/".
// Each one must match, or the build stops (the app changed and this list needs a look).
const PATCHES = {
  "App.jsx": [
    [`const badPath = () => location.pathname !== "/" && location.pathname !== "/index.html";`,
     `const badPath = () => location.pathname !== __DEMO_BASE__ && location.pathname !== __DEMO_BASE__ + "index.html";`],
    [`history.replaceState(null, "", "/" + h);`, `history.replaceState(null, "", __DEMO_BASE__ + h);`],
    [`history.pushState(null, "", "/" + h);`, `history.pushState(null, "", __DEMO_BASE__ + h);`],
    [`history.replaceState(null, "", "/" + location.hash);`, `history.replaceState(null, "", __DEMO_BASE__ + location.hash);`],
  ],
  "SlotView.jsx": [[`\${location.origin}/#/date/`, `\${location.origin}\${__DEMO_BASE__}#/date/`]],
  "api.js": [
    [`const GCASH_DEFAULT_NUMBER = "09667605777";`, `const GCASH_DEFAULT_NUMBER = "09123456789";`],
    [`: "/gcash-qr.jpg",`, `: __DEMO_BASE__ + "gcash-qr.jpg",`],
  ],
};
const demoPatches = () => ({
  name: "sevpc-demo-patches", enforce: "pre",
  transform(code, id) {
    const file = id.split("?")[0].replace(/\\/g, "/");
    if (!file.startsWith(APP.replace(/\\/g, "/") + "/web/src/")) return null;
    const list = PATCHES[path.basename(file)];
    if (!list) return null;
    for (const [from, to] of list) {
      if (code.split(from).length !== 2) throw new Error(`demo patch: expected exactly one match in ${file}: ${from}`);
      code = code.replace(from, () => to);
    }
    return { code, map: null };
  },
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fs.rmSync(OUT, { recursive: true, force: true });

  // 1) the page (the app's own React code, plus boot.js and the demo panel)
  await viteBuild({
    configFile: false, root: path.join(here, "app"), base: "./", publicDir: false, logLevel: "warning",
    plugins: [demoPatches(), react()],
    resolve: { alias: {
      "@sevpc": path.join(APP, "web/src"),
      // the app's own dependencies, found next to its sources (this folder has its own node_modules)
      react: path.join(APP, "web/node_modules/react"),
      "react-dom": path.join(APP, "web/node_modules/react-dom"),
      "@fontsource-variable": path.join(APP, "web/node_modules/@fontsource-variable"),
    } },
    define: { __DEMO_BASE__: JSON.stringify(BASE) },
    build: { outDir: OUT, emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 2000 },
  });

  // 2) the service worker (the demo backend), as one classic script
  await esbuild({
    ...backendOptions, entryPoints: [path.join(here, "src/sw.js")], outfile: path.join(OUT, "sw.js"),
    format: "iife", platform: "browser", target: "es2022", minify: true,
  });

  // 3) static files
  fs.copyFileSync(path.join(APP, "web/public/hero.png"), path.join(OUT, "hero.png"));
  fs.copyFileSync(path.join(here, "static/gcash-qr.jpg"), path.join(OUT, "gcash-qr.jpg"));
  console.log("built ->", OUT);
}
