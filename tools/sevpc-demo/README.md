# SEVPC OPENPLAY demo build

Builds `../../sevpc-demo/`, a static demo of the SEVPC OPENPLAY booking app that works on GitHub Pages.

There is no server. The page is the app's React front end; a service worker (`src/sw.js`) plays the backend:
a small, separate implementation written for the demo (`src/engine.js`, `src/world.js`, `src/routes/`) that keeps its data
as plain objects in the visitor's IndexedDB. It answers the same paths and JSON shapes the pages expect, but it is not
the production backend: no database, no rate limits or security hardening, a simpler matchmaker.
Data is made up (`src/seed.js`), is rebuilt each day (sessions are dated relative to today) and on "Reset demo".

The front-end source is read from the `sevpc_queue_web_app` checkout next to this repo (`SEVPC_APP=...` to override)
and is never modified; `build.mjs` applies a few exact-text patches (sub-path URLs, a fake GCash number) and stops if
one no longer matches.

    npm install
    npm run build      # writes ../../sevpc-demo (commit it)
    npm test           # backend in Node: bookings, pay-first, receipts, PickleQ, sign-up, persistence, reset
    node check.mjs     # browser click-through with Edge/Chrome; serve the repo root first (python -m http.server 8090)

`scenario.mjs` is a scripted tour of every call the app makes; it can be run against any backend that answers
the same API, to compare two implementations step by step.

Demo logins: `player`, `admin`, `super`, password `demo1234`; sign-up code `DEMO`.
Rebuild after changing the app's front end, then re-run the tests.
