# Harkhuf Map — Project Journey & Development Milestones

## 1. The Problem That Started Everything
Harkhuf Map began with a concrete, everyday problem on real phones in Egypt:
- Mainstream offline map apps (such as Maps.me and OsmAnd) force users to download **300+ MB** per country. Because nobody remembers to pre-download 300 MB before stepping out the door, users end up stranded when mobile signal drops.
- Even on fast modern hardware (such as a Redmi Note 14 Pro+), bloated offline map renderers lag heavily because they draw millions of residential apartment outlines and run slow unoptimized routing graphs.
- Standard map apps completely ignore **informal public transit**—they do not know where microbuses stop, which gate or arterial fork serves a university corridor, or how walking + informal transit + driving combine in real life.

The goal of Harkhuf was to build a **≤ 10–12 MB whole-Egypt offline navigator** inside the **Genom** Android shell (`com.harkhuf.map`) that launches instantaneously, runs at 60fps, computes routes in milliseconds, and behaves like a reliable survival compass.

---

## 2. Phase-by-Phase Chronology

### Phase 1 — Native Genom Shell & Location Bridge
Before the web map could act as a dependable GPS instrument, the native Android wrapper (`Genom App`) had to be configured, branded, and verified:
- **Android Manifest & Native Module:**
  - Added `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` permissions to `AndroidManifest.xml`.
  - Created `GenomLocationModule.java` under `com.harkhuf.map.modules` supporting `checkLocationPermission`, `requestLocationPermission`, `getCurrentLocation`, `startLocationWatch`, and `stopLocationWatch` with `GenomLocationUpdate` event emission.
  - Registered the module in `GenomPackage.java` and exposed `window.Genom.checkLocationPermission()`, `requestLocationPermission()`, `getLocation()`, `watchLocation()`, `stopLocationWatch()`, and `window.onLocationUpdate` inside `App.tsx`.
- **Native Test Verification:**
  - Added `test_page/cards/35_location.json` and `35_location.js` and documented the Location API in `docs/Reference/GENOM_SDK.md`.
  - Confirmed on the physical phone that native GPS fixes worked cleanly via the test card.
- **App Identity & Packaging:**
  - Updated `settings.json` (`app_name: "Harkhuf Map"`, `package_name: "com.harkhuf.map"`, `orientation: "portrait"`).
  - Replaced `branding/icon.png` with the 512×512 Harkhuf emblem.
  - Wired Pastebin distribution URLs (`PFKP1GRB` for app config, `FDFrGQdT` for manager config) into `manager/index.html`.
  - Themed `xinstallerx9.html`, `xloaderx9.html`, and `xupdaterx9.html` in Harkhuf’s obsidian/crimson/ivory palette.
  - Compiled the signed release APK (`output/com.harkhuf.map-v1.0.0.apk`, 21.69 MB).
- **Freeze Boundary:**
  - Once the native build passed hardware verification, all native files were frozen. Every subsequent improvement was isolated strictly to `Genom App/webapp/map/`.

### Phase 2 — The Hand-Coded Seed Prototype & Why We Replaced It
The initial web prototype (`cairo_seed.json` + `graph.js` + a custom 2D `<canvas>` renderer) demonstrated the UI concept and included key landmarks such as Culture and Science City in 6th of October, MUST, O6U, and Cairo Metro lines. However, testing on the real phone exposed four fatal production limitations:
1. **Blank Black Map & Missing Roads:** Drawing manual polygons and ~30 hub edges left 99% of real streets, bridges, and neighborhoods completely empty.
2. **Inaccurate Distances & Misaligned Areas:** Straight-line edges between manually entered coordinates did not match real road geometry or true driving/walking distances.
3. **White Status Bar Flash & UI Clutter:** Opening the Android keyboard turned the status bar white, and unnecessary badges (`OFFLINE DEMO • v1.0.4`, `Demo: Madinaty`, bottom GPS button) cluttered the screen.
4. **Zero Global Scalability:** Hand-curating every neighborhood in Egypt—let alone the world—is impossible for a production survival tool.

### Phase 3 — OpenStreetMap Pipeline & The WASM Compatibility Pivot
To achieve both **real-world millimeter accuracy** and **tiny file size**, we built a dedicated OpenStreetMap compilation pipeline in `pipeline/`:
1. **Downloaded Official OSM Data:** Pulled Geofabrik’s `egypt-latest.osm.pbf` (171 MB).
2. **Compiled `tippecanoe` & `pyosmium` in WSL Ubuntu 24.04:** Set up an automated, repeatable build script (`pipeline/run_build.sh`).
3. **Stripped Building Bloat:** Filtered out millions of residential building polygons while preserving every highway, arterial, compound road, waterway, campus/park zone, national border, coastline, and 4,313 POIs (including 293 universities).
4. **Contracted Binary Road Graph (`HKRG` v2):**
   - Initially, contracting all ways including village footpaths yielded 2.91 million nodes (33–44 MB).
   - Contracting only arterial & connector ways (`tier <= 4`) and sorting nodes by Morton Z-order shrank the entire Egypt road graph to **105,605 intersections** and **181,443 edges**—only **1.24 MB gzipped** (2.71 MB uncompressed), routing Giza to Culture & Science City (37.44 km) in **14.8 ms** and Cairo to Alexandria (209.44 km) in **14.3 ms**.
5. **The `.wasm` Pivot:**
   - Testing in Genom revealed that raw `.bin`, `.pmtiles`, and `.gz` files are incompatible with Genom’s distribution pipeline and WebView asset loader, whereas `.json`, `.js`/`.mjs`, and `.wasm` are natively supported.
   - We built `pipeline/pack_to_wasm_json.py` to wrap `egypt.pmtiles` and the `HKRG` v2 road graph inside valid WebAssembly 1.0 modules (`egypt_tiles.wasm` and `egypt_roads.wasm`) alongside plain JSON (`egypt_poi.json`).

### Phase 4 — WebGL Debugging, Offline Arabic RTL & Survival Tracking Overhaul
Real-device testing and headless Chrome CDP diagnostics uncovered and resolved the final production bugs:
1. **`file://` ES Module Block:** Replaced `<script type="module">` and `fetch('file://...')` with classic `<script>` tags and dual `fetch`/`XMLHttpRequest` loaders (`__harkhufIO`).
2. **MapLibre `glyphs` Style Rejection:** MapLibre rejected symbol layers using `text-field` without a `glyphs` URL. We packed Noto Sans Regular SDF ranges into `egypt_glyphs.wasm` and wired an offline `glyphs://fonts/{fontstack}/{range}.pbf` protocol.
3. **`line-dasharray` Data Expression Crash:** Headless Chrome caught `layers.route-stroke.paint.line-dasharray: data expressions not supported`, which had blocked overlay layers from loading. Splitting solid and dashed lines into filtered layers fixed it cleanly.
4. **Native GPS Contract Mismatch:** Fixed `requestLocationPermission()` boolean handling, `pos.lat`/`pos.lon`/`pos.bearing` field names, and `watchLocation({ intervalMs, distanceFilter })`, plus added a 3-second GPS health monitor that catches status-bar GPS toggles.
5. **Backwards Arabic Text Fix:** Added `lib/mapbox-gl-rtl-text.js` offline and packed Arabic Presentation Forms-B (`65024-65279`, `65280-65535`) into `egypt_glyphs.wasm`. Headless Chrome confirmed proper connected Arabic (`عيادة الدكتور "الأيمن فتحي حسين"`).
6. **Egypt Borders, Compound Detail & Survival UX (`v1.0.6`):**
   - Added Egypt national borders & coastline (`borders` layer) and `service` compound roads.
   - Built `tracking_mode.js` with `Walk` (first) & `Drive` (second) modes, `Start`/`Stop` cockpit, clutter masking, Pickup Safe-Zones, off-route recovery, and Google Maps link parsing.
   - Added long-tap anywhere (`Go To` / `Save`), survival icons (`⚑`, `⚡`, `★`), smart `★` nearby-zone management, Recent & Frequent search history, and removed obsolete JSON/seed files.

### Phase 5 — Compact Tracking HUD & Route-Progress Improvements (`v1.0.7`)
- Replaced the active top HUD with a minimal bottom card: remaining distance, estimated minutes, route progress/trend, and Stop; destination name and mode badge are hidden during tracking.
- Drive GPS marker becomes a heading-aware arrow using device orientation when exposed by WebView, with GPS course as the moving fallback.
- Added spatially indexed nearest-node lookup and used stored HKRG edge weights for route distance/progress; unavailable graph paths now clearly fall back to compass-only with no ETA.
- **Known routing boundary remains:** HKRG v2 only includes arterial tiers and omits retained road geometry, local roads, pedestrian-only roads, turn restrictions, and traffic. This compact graph cannot provide full street-level or turn-by-turn accuracy.

### Phase 6 — Persistent Position, Zero-Start Progress & Google Link Handling (`v1.0.8`)
- Replaced the GPS circle/arrow style layers with a persistent DOM-backed MapLibre marker and recentered the map on the first GPS fix.
- Drive marker orientation uses the device compass where available and GPS course while moving as fallback.
- Trip progress visibly begins at `0%`/`Ready`, remains at zero while stationary, and updates after movement is detected.
- Added `google_maps_links.js` for coordinate-bearing Google URLs, place-name links, and online redirect resolution for short links such as `share.google`; unresolved or offline links now show a clear explanation.

### Phase 7 — Focused Recent Destinations (`v1.0.9`)
- Recent destinations now appear only when the empty search field is focused, in a vertically scrollable dropdown without a horizontal scrollbar or generic section heading.
- Entries show a place name and coordinates; unnamed pins are labeled with their nearest known place and coordinates.

---

## 3. Summary of Key Numbers Achieved
- **Visual Vector Tiles (`egypt_tiles.wasm`):** `8.37 MB` (all of Egypt, roads + borders + water + zones + places)
- **Road Routing Graph (`egypt_roads.wasm`):** `2.71 MB` (`105,605` intersections, `181,443` directed edges)
- **Offline SDF Glyphs (`egypt_glyphs.wasm`):** `381.8 KB` (Latin + Arabic + Presentation Forms-B)
- **Offline POI Index (`egypt_poi.json`):** `437.2 KB` (`4,313` real Egyptian POIs)
- **Harkhuf Transit Overlay (`harkhuf_intel.json`):** `6.3 KB` (microbus/Metro corridors & Safe-Zone hints)
- **Routing Latency:** Warm Cairo→Alexandria sample `~5.5–7.8 ms` after a `~21 ms` first run on the current host (device and route dependent)
- **Bundle Version:** `1.0.9` (`build: 9`)
