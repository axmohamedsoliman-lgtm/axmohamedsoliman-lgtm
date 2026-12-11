# Harkhuf Map — Technical Architecture & Engineering Deep Dive

## 1. Modular 3-Layer System Architecture
Harkhuf Map is engineered into three strictly decoupled layers so that base cartography, local informal-transit intelligence, and personal user memory can evolve independently without rebuilding the native Android APK (`com.harkhuf.map`):

1. **Layer 1 — Auto-Generated OpenStreetMap Base Pack:**
   - `data/egypt_tiles.wasm` (8.37 MB)
   - `data/egypt_roads.wasm` (2.71 MB)
   - `data/egypt_glyphs.wasm` (381.8 KB)
   - `data/egypt_poi.json` (437.2 KB)
   Compiled offline from Geofabrik’s `egypt-latest.osm.pbf` via `osmium-tool`, `pyosmium`, `tippecanoe`, `pack_to_wasm_json.py`, and `pack_glyphs_wasm.py`.
2. **Layer 2 — Modular Harkhuf Transit & Hint Overlay:**
   - `data/harkhuf_intel.json` (6.3 KB)
   Contains GPS-pinned microbus, Metro, and LRT hubs, arterial pickup Safe-Zones, and practical boarding hints. Can be updated in seconds without touching the multi-megabyte base map.
3. **Layer 3 — Client Engine & Local Survival Memory:**
   - `app.js`, `tracking_mode.js`, `binary_router.js`, `personal_store.js`
   Runs 100% client-side inside Android WebView (`GenomWebServer` or `file://`) with zero external network dependencies.

---

## 2. Why WebAssembly (`.wasm`) Instead of `.bin`, `.pmtiles`, or `.gz`?
During real-device testing inside the **Genom** distribution shell, two hard platform constraints emerged:
1. **Strict MIME Registry (`GenomWebServer.java`):**
   Genom’s embedded local HTTP server explicitly maps `.html`, `.css`, `.js`, `.mjs`, `.json`, `.wasm`, and image extensions (`MIME_TYPES.put("wasm", "application/wasm")`), but does **not** register `.pmtiles` or `.gz`. Meanwhile, Genom’s distribution pipeline and JavaScript loader disallow or fail on raw `.bin` files.
2. **`file://` Fetch & ES Module Restrictions:**
   Android WebView’s Chromium engine rejects `<script type="module">` and `fetch('file://...')` due to `file://` CORS rules when running from local storage paths.

### 2.1 The `.wasm` Linear-Memory Container Solution
WebAssembly 1.0 (`application/wasm`) is natively supported across Genom’s server MIME table, modern browsers, and Android System WebView.
In `pipeline/pack_to_wasm_json.py` and `pipeline/pack_glyphs_wasm.py`, raw binary payloads (`egypt.pmtiles`, the uncompressed `HKRG` v2 road graph, and Noto Sans glyph PBFs) are wrapped inside a minimal ~30-byte valid WebAssembly 1.0 module:
- **Magic & Version:** `\x00asm\x01\x00\x00\x00`
- **Section 5 (Memory):** Declares exact 64 KB linear memory pages (`ceil(len(payload) / 65536)`).
- **Section 6 (Global):** Declares immutable `i32` global `size` equal to `len(payload)` encoded as signed LEB128.
- **Section 7 (Export):** Exports `"memory"` (memory index `0`) and `"size"` (global index `0`).
- **Section 11 (Data):** Active data segment placing `payload` at linear memory offset `0`.

### 2.2 Dual-Transport Runtime Loader (`__harkhufIO` in `binary_router.js`)
At runtime, `loadWasmMemory(url)` and `loadJson(url)` transparently handle both HTTP and `file://` origins:
- **HTTP Mode (`GenomWebServer` on `127.0.0.1`):**
  Uses `WebAssembly.instantiateStreaming(fetch(url))` (with automatic `arrayBuffer()` fallback if streaming fails) and `fetch(url).then(r => r.json())`.
- **`file://` Mode:**
  Uses `XMLHttpRequest` (`responseType = 'arraybuffer'`) followed by `WebAssembly.instantiate(raw)` and `JSON.parse(xhr.responseText)`.
- **Zero `.gz` Runtime Overhead:**
  Because `.zip` distribution already compresses `.wasm` and `.json` files on the wire, storing uncompressed payloads inside `.wasm` avoids any dependency on `DecompressionStream('gzip')`.

---

## 3. OSM Compilation & Size-Optimization Pipeline (`pipeline/`)
Standard offline maps for Egypt exceed 300 MB because they store millions of residential building footprints, trees, house numbers, and zoom levels `z14–z16`. Harkhuf’s pipeline shrinks the entire country by **> 95%** through four engineering choices:

### 3.1 Osmium Tag Filtering (`pipeline/run_build.sh`)
`osmium tags-filter` strips all residential `building=*` polygons and street furniture from `egypt-latest.osm.pbf` (171 MB), keeping only:
- `w/highway` (motorway, trunk, primary, secondary, tertiary, residential, unclassified, living_street, service)
- `w/boundary=administrative` and `w/natural=coastline,water` (Egypt national borders and coastlines)
- `w/waterway=river,canal`
- `w/amenity=university,college,hospital` and `w/leisure=park,garden`
- Key survival POI nodes (`place`, `university`, `college`, `hospital`, `clinic`, `fuel`, `bus_station`, `ferry_terminal`, `police`, `railway=station`, `public_transport=station`).

### 3.2 Vector Tile Compilation (`tippecanoe`)
`pipeline/build_egypt_pack.py` emits 5 GeoJSONSeq layers (`roads`, `water`, `zones`, `places`, `borders`).
`tippecanoe` (`v2.82.0` in WSL Ubuntu 24.04) compiles them using `pipeline/repack_tiles.sh`:
- `-z11 -Z4`: Generates tiles from zoom 4 through zoom 11. MapLibre GL mathematically overzooms `z11` vector geometry smoothly up to `z19` street level with zero pixelation, avoiding the 4×–16× tile count explosion of `z12–z14`.
- `--simplification=6 --maximum-tile-bytes=130000 --drop-densest-as-needed --coalesce-densest-as-needed`: Preserves arterial and compound road geometry while keeping `egypt.pmtiles` at **8.4 MB** (`8.37 MB` as `egypt_tiles.wasm`).

### 3.3 Contracted CSR Binary Road Graph (`HKRG` v2)
In `pipeline/build_egypt_pack.py`:
- **Pass 1:** Counts node usage degrees across drivable arterial ways (`tier <= 4`: motorway, trunk, primary, secondary, tertiary, and their links).
- **Pass 2:** Collapses degree-2 intermediate shape vertices on `tier <= 4` roads into weighted directed edges (`dist_m` computed via Haversine along the source polyline, `tier` speed class, `oneway` orientation). Shape vertices are not retained in HKRG v2, so the displayed path joins contracted intersections rather than following every curve.
  This reduces millions of raw OSM vertices down to **105,605 intersections** and **181,443 directed edges**.
- **Morton Z-Order Spatial Sorting:** Nodes are sorted by interleaved quantized `(lat_e5, lon_e5)` Morton keys, and edges are sorted by `(u, v)` with signed delta `dv = v - u`.
- **Binary Layout (`HKRG` v2):**
  - Header (13 bytes): `"HKRG"`, `uint8 version=2`, `uint32 nCount`, `uint32 eCount`
  - Nodes (`nCount * 8` bytes): `int32 lat_e5`, `int32 lon_e5`
  - Edges (`eCount * 11` bytes): `uint32 u`, `int32 dv`, `uint16 dist_m` (source distances capped at `65,535 m`), `uint8 tier`
- **Runtime A\* Engine (`BinaryRoadRouter` in `binary_router.js`):**
  Parses the `ArrayBuffer` into flat `Int32Array` (`nodeLat`, `nodeLon`), `Int32Array` (`head` CSR row offsets), `Uint32Array` (`edgeTo`), `Uint16Array` (`edgeDist`), and `Uint8Array` (`edgeTier`). A coordinate grid accelerates nearest-node searches; A* returns selected edge distances so ETA and remaining-distance progress follow the routed network rather than a straight-line estimate.

### 3.4 Compact-Graph Accuracy Limits
HKRG v2 is a size-optimized arterial graph, not a complete street network. It omits `tier 5` local/residential/service roads, turn restrictions, retained edge geometry, pedestrian-only paths, and traffic. It also caps each stored edge length at `65,535 m`. Consequently, it cannot guarantee door-to-door street accuracy or turn-by-turn driving/walking instructions. When no connected path is found, the interface labels its dashed straight line as compass-only and does not invent an ETA. Improving full street accuracy requires a larger graph/data format and regenerated offline assets.

---

## 4. MapLibre GL JS, Offline SDF Glyphs & Arabic RTL Shaping

### 4.1 The `glyphs` Style Validation Rule & `egypt_glyphs.wasm`
MapLibre GL throws a fatal validation error if any symbol layer uses `'text-field'` without a top-level `'glyphs'` property. To stay 100% offline and `.wasm`-only:
- `pipeline/fetch_glyphs.sh` downloads Noto Sans Regular SDF PBF files (`0-255.pbf`, `256-511.pbf`, `1536-1791.pbf`, `65024-65279.pbf`, `65280-65535.pbf`).
- `pipeline/pack_glyphs_wasm.py` packs them with a JSON byte-offset table into `data/egypt_glyphs.wasm` (`381.8 KB`).
- `app.js` registers `maplibregl.addProtocol('glyphs', ...)` and sets `'glyphs': 'glyphs://fonts/{fontstack}/{range}.pbf'`.
  *Important:* `fonts/` **must** occupy the URL host position because `'Noto Sans Regular'` contains spaces, which causes `new Request()` to throw if placed in the hostname slot.

### 4.2 Offline Arabic RTL Shaping
Without an RTL shaper, MapLibre renders Arabic strings backwards with disconnected isolated letters (`س ك ن ف س...`). Fixing this completely offline required two parts:
1. **Local RTL Plugin (`lib/mapbox-gl-rtl-text.js`):**
   Registered in `app.js` via `maplibregl.setRTLTextPlugin(new URL('lib/mapbox-gl-rtl-text.js?v=9', window.location.href).href, true)`. An absolute URL is mandatory because MapLibre’s Web Worker runs `importScripts()` inside a Blob worker context where relative paths fail.
2. **Arabic Presentation Forms-B Glyphs:**
   `mapbox-gl-rtl-text` transforms standard Arabic (`0600–06FF`, range `1536-1791`) into connected initial/medial/final forms in **Arabic Presentation Forms-B (`FE70–FEFF`)**. Including `65024-65279.pbf` and `65280-65535.pbf` inside `egypt_glyphs.wasm` eliminates missing-glyph boxes (`□`) and renders crisp connected Arabic labels.

### 4.3 `line-dasharray` Overlay Rule
MapLibre GL rejects data-driven expressions on `line-dasharray` (`layers.route-stroke.paint.line-dasharray: data expressions not supported`).
`ensureOverlayLayers()` in `app.js` splits `route-line` into two filtered layers:
- `route-stroke`: `filter: ['!=', ['get', 'dashed'], true]` (solid Walk/Drive paths)
- `route-stroke-dashed`: `filter: ['==', ['get', 'dashed'], true]` (dashed direct compass fallback lines)

---

## 5. Native `GenomLocationModule` Bridge Contract
Verified directly against `GenomLocationModule.java` and `test_page/cards/35_location.js`:
- `Genom.checkLocationPermission()` → resolves `{ granted, fine, coarse, gpsEnabled, networkEnabled }`
- `Genom.requestLocationPermission()` → resolves **`boolean`** (`true`/`false`), **not** an object
- `Genom.getLocation({ maximumAge, timeout })` & `window.onLocationUpdate(pos)` → return `{ lat, lon, accuracy, altitude, speed, bearing, provider, timestamp }`
- `Genom.watchLocation({ intervalMs, distanceFilter })` → accepts an options object
- `app.js` runs `checkGpsHealth()` every **3,000 ms** to detect permission revocation or status-bar Location toggles immediately.

---

## 6. Modular Tracking (`tracking_mode.js`) & Personal Store (`personal_store.js`)
- **Google Link Parser (`google_maps_links.js`):** Parses embedded `!3dLAT!4dLON`, `!2dLON!3dLAT`, `@LAT,LON`, coordinate query parameters (`q`, `query`, `ll`, `center`, `destination`, and route endpoints), raw coordinates, and Google URLs with place names. It attempts online redirect expansion for `share.google`, `maps.app.goo.gl`, `goo.gl`, and Google Maps links. Cross-origin restrictions in a WebView can prevent redirect access; unresolved links then produce an explicit online/offline message rather than silently disappearing.
- **Clutter Masking:** During active tracking (`TrackingEngine.active === true`), global `places-labels` and `places-dots` are hidden and replaced by `masked-landmarks` containing only POIs within `1.4 km` of the user or `1.4 km` of the destination.
- **Route Progress:** The bottom HUD starts at `0%`/`Ready` and stays at zero until speed or displacement beyond GPS accuracy indicates movement. Thereafter, GPS fixes are projected onto the active route; remaining distance uses HKRG edge distances and the HUD reports percentage and closer/further trend.
- **Off-Route Detection:** Route projection computes point-to-segment distance; two consecutive fixes beyond `95 m` (Drive) or `70 m` (Walk) trigger automatic route recalculation.
- **Location Marker:** A DOM-backed MapLibre marker is created once map style and GPS are available, preventing empty GeoJSON sources or style timing from hiding the position. The first GPS fix recenters the map.
- **Drive Heading:** The location dot becomes a rotating arrow. Browser device orientation is used when available; GPS course is used as a fallback while moving. Sensor support depends on the Android WebView/device.
- **Walk Safe-Zones:** During active Walk navigation, renders emerald `safe-zones-ring` circles around arterial hubs/gates from `harkhuf_intel.json`; nearby-zone status is shown in the compact progress line. The source is cleared on stop/cancel, including while the map style is temporarily busy.
