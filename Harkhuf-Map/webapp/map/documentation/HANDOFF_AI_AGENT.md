# Harkhuf Map — AI Agent Handoff & Continuation Guide

> **Purpose:** If this conversation is closed, reset, or continued in a brand-new AI session, reading this file provides the complete verified state of the project, exact file paths, native vs. web boundaries, build commands, solved gotchas, and next steps so work can resume immediately with zero lost context.

---

## 1. Non-Negotiable Project Boundaries
Before making any edit, follow these four rules strictly:
1. **DO NOT edit native Android or React Native files:**
   - Leave `Genom App/App.tsx`, `Genom App/android/**`, `Genom App/settings.json`, `Genom App/manager/**`, and `Genom App/test_page/**` untouched.
   - The native shell (`com.harkhuf.map`, `GenomLocationModule.java`, `GenomWebServer.java`, `xinstallerx9.html`, `branding/icon.png`) is already built (`output/com.harkhuf.map-v1.0.0.apk`), hardware-tested, and frozen.
2. **All application changes belong strictly in `Genom App/webapp/map/`.**
3. **Never place `.bin`, `.pmtiles`, or `.gz` files inside `Genom App/webapp/map/`:**
   - Genom’s distribution pipeline and `GenomWebServer.java` only support web-standard formats: `.html`, `.css`, `.js` / `.mjs`, `.json`, and `.wasm`.
   - Always use `pipeline/pack_to_wasm_json.py` and `pipeline/pack_glyphs_wasm.py` to wrap binary datasets into valid `.wasm` modules.
4. **Always bump `Genom App/webapp/map/version.json`** (`version` and `build`) and update `?v=N` cache-busters in `index.html` whenever `webapp/map/` changes, so `xupdaterx9` / WebView does not serve stale cached scripts.

---

## 2. Workspace & File Inventory (`v1.0.9`, `build: 9`)

### 2.1 Web Application (`Genom App/webapp/map/`)
- `index.html` — Single-screen cockpit DOM with a bottom active-trip card showing distance, ETA, progress trend, and Stop; no destination name or mode badge while tracking.
- `styles.css` — Dark `#0B0D12` obsidian theme, crimson/emerald/ivory survival palette, responsive bottom sheets, and compact bottom tracking card.
- `app.js` — MapLibre GL JS v4.7.1 boot, `pmtiles://` & `glyphs://` WASM protocols, offline RTL plugin, GPS health monitor, persistent location-marker/camera updates, long-tap handler, orientation-aware drive arrow, progress-card controller, and focus-triggered recent destinations with nearest-place labels for unnamed pins.
- `google_maps_links.js` — Parses coordinates from Google Maps URL formats and attempts online redirect resolution for Google short/place links, including `share.google`; clearly marks unresolved/offline links.
- `tracking_mode.js` — `window.HarkhufTracking` (`TrackingEngine` + route projection, zero-until-movement progress, route-distance trend, Walk Safe-Zones, and off-route detection); delegates link parsing to `google_maps_links.js`.
- `binary_router.js` — `window.BinaryRoadRouter` (`HKRG` v2 CSR A* engine) with a spatial index for nearby-node lookup, path edge distances, and `window.__harkhufIO` HTTP/`file://` loaders.
- `personal_store.js` — `window.PersonalStore` (`localStorage` key `harkhuf_personal_v3`): `home`, `work`, `favorites` (with `flag`, `bolt`, `star` icons), `breadcrumbs`, and `recents` (frequency + recency ranked, zero hardcoded personal suggestions).
- `version.json` — Currently `{ "version": "1.0.9", "build": 9 }`.
- `xloaderx9.html` & `xupdaterx9.html` — Harkhuf-branded Genom loader and updater overlays.
- `lib/maplibre-gl.js`, `lib/maplibre-gl.css`, `lib/pmtiles.js`, `lib/mapbox-gl-rtl-text.js` — 100% offline bundled libraries.
- `data/egypt_tiles.wasm` (`8.37 MB`) — Whole-Egypt vector tiles (`roads`, `water`, `zones`, `places`, `borders`, zoom `4–11` overzoomed to `19`).
- `data/egypt_roads.wasm` (`2.71 MB`) — Whole-Egypt contracted arterial road graph (`105,605` nodes, `181,443` directed edges).
- `data/egypt_glyphs.wasm` (`381.8 KB`) — Noto Sans Regular SDF glyphs (`0-255`, `256-511`, `1536-1791`, `65024-65279`, `65280-65535`).
- `data/egypt_poi.json` (`437.2 KB`) — 4,313 real Egyptian OSM POIs (EN + AR).
- `data/harkhuf_intel.json` (`6.3 KB`) — Curated Cairo/6th of October transit hubs, universities (including Culture & Science City `csc`), corridors, and pickup Safe-Zone hints.
- `documentation/` — Contains `APPLICATION_OVERVIEW.md`, `JOURNEY_AND_MILESTONES.md`, `TECHNICAL_ARCHITECTURE.md`, and `HANDOFF_AI_AGENT.md`.
- Note: Obsolete `cairo_seed.json`, `graph.js`, and `data/manifest.json` have been deleted.

### 2.2 Current Routing Accuracy Boundary
- The compact HKRG v2 graph intentionally routes only on arterial tiers (`tier <= 4`). Local/residential/service roads are omitted, and contracted edge geometry is not retained in the runtime path.
- The runtime now uses weighted graph-edge distances for route length/progress and shows a clearly labeled compass-only fallback if the graph cannot connect endpoints. It still cannot provide full street-level geometry, pedestrian-path routing, turn restrictions, turn-by-turn instructions, or traffic-aware ETA without a larger rebuilt data pack.
- The GPS marker is a DOM-backed MapLibre marker created as soon as the map and first GPS fix are available; its position, heading, and Drive-arrow styling update without waiting for style readiness. The first GPS fix centers the map. Drive heading uses browser orientation when available, falling back to GPS course while moving. Some WebViews/devices may not expose a compass sensor.
- Trip progress starts at `0%`/`Ready` and remains zero until movement is detected (speed or displacement beyond the GPS accuracy threshold).

### 2.3 Pipeline Scripts (`pipeline/`)
- `egypt-latest.osm.pbf` (`171 MB`) — Cached Geofabrik OpenStreetMap extract for Egypt.
- `egypt-filtered.osm.pbf` — Filtered OSM extract (buildings stripped, highways/borders/water/POIs kept).
- `build_egypt_pack.py` — Two-pass `pyosmium` compiler generating GeoJSONSeq layers, POI index, and Morton-sorted `HKRG` v2 binary graph.
- `run_build.sh` — Full WSL build (`osmium` → `build_egypt_pack.py` → `tippecanoe`).
- `repack_tiles.sh` — Fast `tippecanoe` repack of `egypt.pmtiles` without re-running `osmium` or `pyosmium`.
- `pack_to_wasm_json.py` — Converts `egypt.pmtiles`, `egypt_roads.bin.gz`, and `egypt_poi.json.gz` into `.wasm` and `.json` inside `Genom App/webapp/map/data/`.
- `fetch_glyphs.sh` & `pack_glyphs_wasm.py` — Fetches Noto Sans PBF ranges and packs `egypt_glyphs.wasm`.
- `verify_chrome.js` — Automated headless Chrome WebGL + CDP verifier (`http://127.0.0.1`) that captures `pipeline/out/verify_screenshot.png` and checks for zero console errors.

---

## 3. Verified Commands & Test Results

### 3.1 Rebuilding the Egypt OSM Pack (WSL Ubuntu 24.04)
WSL Ubuntu 24.04 already has `osmium-tool`, `tippecanoe v2.82.0`, and `pyosmium` installed.
- Full rebuild:
  `wsl -e bash "pipeline/run_build.sh"` followed by `python "pipeline\pack_to_wasm_json.py"`
- Tiles-only repack:
  `wsl -e bash "pipeline/repack_tiles.sh"` followed by `python "pipeline\pack_to_wasm_json.py"`

### 3.2 Verifying Syntax, Routing & Live WebGL Rendering
- **JS Syntax:** `node --check` passed on `personal_store.js`, `binary_router.js`, `tracking_mode.js`, and `app.js`.
- **WASM Routing:** The graph instantiates with `105,605` nodes and `181,443` edges. A Cairo→Alexandria sample was 211.37 km / 150 min; warm runs measured 5.48–7.80 ms after a 21.40 ms first run on the current host. Results vary by device and route.
- **Progress test:** Synthetic route checks confirm an initial zero state while stationary, then route-distance progress and closer/further status after movement.
- **Google link test:** Coordinates in Google Maps URLs and the `share.google` offline error case are covered; online short-link expansion depends on the WebView's CORS access to Google's redirect.
- **Headless Chrome (`node "pipeline\verify_chrome.js"`):** Verified on `v1.0.8` with **zero console errors**, **zero 404s**, and `400,249 bytes` rendered screenshot (`pipeline/out/verify_screenshot.png`).

---

## 4. Critical Gotchas (Do Not Reintroduce)
1. **No `<script type="module">` or `fetch('file://...')`:** Android WebView blocks `file://` CORS. Keep classic `<script>` tags and `__harkhufIO`.
2. **No `['case', ...]` in `line-dasharray`:** MapLibre rejects data expressions on `line-dasharray`; keep `route-stroke` and `route-stroke-dashed` as separate filtered layers.
3. **Keep `fonts/` in `glyphs://fonts/{fontstack}/{range}.pbf`:** Putting `{fontstack}` directly after `glyphs://` places spaces from `Noto Sans Regular` into the hostname slot and breaks `new Request()`.
4. **Keep Arabic Presentation Forms-B (`65024-65279`, `65280-65535`) in `egypt_glyphs.wasm`:** `mapbox-gl-rtl-text.js` outputs Presentation Forms-B characters; omitting them turns Arabic labels into empty boxes.
5. **`GenomLocationModule` API contract:** `requestLocationPermission()` resolves a `boolean` (`true`/`false`), `getLocation()` / `onLocationUpdate` use `lat`, `lon`, `bearing` (not `latitude`, `longitude`, `heading`), and `watchLocation` takes `{ intervalMs, distanceFilter }`.
6. **PowerShell quoting with WSL:** Always run WSL commands via `.sh` script files (`wsl -e bash "pipeline/script.sh"`) because PowerShell mangles inner quotes around spaces in `"Harkhuf Map"`.

---

## 5. Exact Next Steps for Continuation
1. **User Deployment of `v1.0.9`:**
   Zip the contents of `Genom App/webapp/map/` (optionally excluding `documentation/` if minimizing zip size), upload to the CDN/host, and set `app_version` to `"1.0.9"` in the Pastebin config (`https://pastebin.com/raw/PFKP1GRB`).
2. **Future Modular Upgrades (When Requested):**
   - **Multi-Country / Region Pack Downloader:** Add an in-app region manager saving `<country>_tiles.wasm`, `<country>_roads.wasm`, and `<country>_poi.json` in `IndexedDB` / `OPFS` using `pipeline/build_egypt_pack.py`.
   - **Expanded `harkhuf_intel.json`:** Add more microbus corridors, university gates, and arterial pickup Safe-Zones across Alexandria, Delta, and Upper Egypt.
   - **Haptic Alerts:** Call `Genom.vibrate(...)` when entering a `Walk` Pickup Safe-Zone or triggering off-route recalculation.
