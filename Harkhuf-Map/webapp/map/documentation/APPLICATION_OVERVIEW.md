# Harkhuf Map — Application Overview & Product Focus

## 1. Executive Summary
**Harkhuf Map** (`com.harkhuf.map`) is an offline-first, survival-grade navigation and informal-transit instrument built as a static web application hosted inside the **Genom** Android WebView container (`Genom App`).

Unlike conventional consumer map applications that require 250–350 MB regional downloads, render millions of distracting residential building polygons, and lag on mobile devices, Harkhuf compresses the **entire country of Egypt**—visual vector tiles, national & coastal borders, arterial and compound road networks, 4,313 points of interest, and an intersection-level routing graph—into an ultra-lean **~13 MB** web bundle.

Harkhuf is designed around a single core philosophy: **a modern survival compass**.
When you step outside without mobile data, when you are walking toward a main road to catch a microbus, or when you are driving through unfamiliar districts, the application gives you **only the critical spatial information you need** with:
- Zero visual noise
- Zero ads or tourist clutter
- Zero unreliable EGP fare guesswork
- Zero cloud or internet dependencies

---

## 2. Core Product Focus & Design Principles

### 2.1 Action-First, Zero-Bloat Cockpit
Every pixel on screen exists to answer one of three survival questions:
1. **Where am I right now?**
   - Live GPS positioning (`user-gps-dot` + halo)
   - Real-time ground speed (`km/h`)
   - A persistent live-position marker, heading telemetry, and a Drive arrow that uses device orientation when available with GPS course as a moving fallback
   - Locked AMOLED obsidian theme (`#0B0D12`) with dark Android system bars
2. **How do I get there?**
   - One unified top search bar (`Where to? / Paste Google Maps link`)
   - Searches 4,313 real Egyptian POIs in both English and Arabic
   - Shows recent destinations only when the search bar is focused
   - Parses Google Maps coordinate URLs and raw GPS coordinates offline; attempts to resolve Google short/place links online and reports clearly when a link cannot be read.
3. **What is around me if I lose my bearings?**
   - Saved survival anchors (`Home`, `Work/Uni`, `⚑ Flag`, `⚡ Urgent`, `★ Star`, `● Breadcrumb`)
   - Smart clutter masking during active trips so you only see nearby landmarks you can reference or ask locals about

### 2.2 Walk-First Survival & Transit Safe-Zones
In Egypt and much of the developing world, everyday mobility relies on a hybrid of walking and informal transit (microbuses, vans, Metro, LRT) rather than private car ownership alone.
Harkhuf therefore places **Walk** mode first—before **Drive** mode—as its primary navigation experience:
- **No Fake Fare Estimates:**
  - Informal transit prices change frequently by route, time of day, and fuel cost.
  - Harkhuf never invents unreliable EGP fare guesses.
- **Pickup Safe-Zones (Game-Like Circles):**
  - During active `Walk` navigation, Harkhuf overlays glowing emerald **Safe-Zone circles** (`safe-zones-ring`) along main roads, arterial junctions, district gates (such as 6th of October district gates and university approaches), and transit hubs (`harkhuf_intel.json`). The overlay clears when navigation is stopped or canceled.
- **Live Safe-Zone Awareness:**
  - As you walk into a 220-meter radius of a Pickup Safe-Zone, the compact active-trip progress line can indicate a nearby main-road hailing zone.
- **Road-First Orientation:**
  - Even if you do not know the local street names, walking toward a highlighted Safe-Zone puts you directly on an arterial corridor where public transit passes continuously.

### 2.3 Focused Drive Mode
When **Drive** mode is selected and **Start** is tapped:
- **Distraction-Free Screen:**
  - The top search bar disappears completely to maximize map visibility until you tap **Stop**.
  - A compact bottom card shows only remaining distance, estimated minutes to arrival, progress/closer-or-further status, and **Stop**. It hides the destination name, mode badge, and general telemetry.
  - A persistent MapLibre marker changes from a dot to an orientation-aware arrow. Device compass orientation is preferred when available; moving GPS bearing is the fallback.
- **Clutter Masking (`masked-landmarks`):**
  - Distant, irrelevant map labels across the city are hidden (`places-labels` and `places-dots` set to `visibility: none`).
  - Only landmarks within **1.4 km** of your live GPS position and **1.4 km** of your destination remain visible.
  - This allows you to stay oriented or ask someone nearby for the closest landmark without visual overload.
- **Compact Offline Routing:**
  - Routing uses **105,605 intersections** and **181,443 directed edges**, with a spatial index for nearby-node lookup and route-based progress/distance.
  - The current compact graph covers arterial classes only; it omits local/residential/service roads, retained road-shape geometry, turn restrictions, and live traffic. Routes are therefore network-corridor estimates, not street-level or turn-by-turn guidance. If no connected route is found, the UI labels the dashed direct line as compass-only and leaves ETA unavailable.
- **Off-Route Detection & Recovery:**
  - If you drift off the highlighted corridor (`> 95 m` in Drive mode, `> 70 m` in Walk mode for two consecutive GPS fixes), Harkhuf automatically recomputes from your live coordinates and reports the route update in the progress card.

---

## 3. Feature Inventory & User Workflows

### 3.1 Aggressive Live GPS & System Bar Discipline
Harkhuf never leaves a dead GPS button cluttering the bottom-right corner:
- On startup, `app.js` runs a **3-second GPS health monitor** (`checkGpsHealth`) against the native `GenomLocationModule` bridge:
  - If location permission has not been granted, Harkhuf immediately requests native Android permission (`Genom.requestLocationPermission()`) and shows a clear red alert banner (`Permission Required`) until granted.
  - If permission is granted but the user turns off **Location / GPS** from the Android Quick Settings shade, Harkhuf detects `!status.gpsEnabled && !status.networkEnabled` within 3 seconds and immediately prompts `GPS is Turned Off` so the user is never stranded with a frozen dot.
  - As soon as GPS is active, the alert disappears automatically and live tracking locks onto your position.
- System status and navigation bars are explicitly locked to `#0B0D12` on boot, on search input focus/blur, and on keyboard resize events (`lockDarkSystemBars`) so opening the Android keyboard never flashes a white status bar.

### 3.2 Google Maps Link & Coordinate Parsing
Friends and groups frequently share locations via WhatsApp or Telegram as Google Maps links while you only have a brief flicker of connectivity—or none at all.
Instead of adding a separate modal, Harkhuf’s main search bar parses pasted links directly via `parseLocationInput()` in `tracking_mode.js`:
- **Supported Offline Formats:**
  - `@lat,lon` URLs (e.g., `https://www.google.com/maps/@30.0444,31.2357,15z`)
  - `!3dlat!4dlon` place pin URLs
  - `?q=lat,lon`, `?ll=lat,lon`, `?query=lat,lon`, `?destination=lat,lon`, `/dir//lat,lon`
  - Raw coordinates (`29.9555, 30.9142`)
- **Shortened Links (`maps.app.goo.gl/...`):**
  - When online, Harkhuf attempts to follow the HTTP redirect to resolve the final coordinates.
  - When completely offline, it informs the user cleanly to open the link once in a browser or paste the full coordinates.

### 3.3 Recent & Frequent Search History
- Hardcoded personal suggestions were intentionally removed so the search dropdown reflects **only your own real usage**.
- Every time you select a destination, `PersonalStore.recordSearch(target)` increments its frequency counter and updates its timestamp.
- Focusing an empty search bar displays up to 20 **Recent & Frequent** destinations in a vertical dropdown ranked by a combined frequency-and-recency score (`count * 10 - ageDays`); the list stays hidden when the search bar is not active.
- Named destinations show their name and coordinates. Unnamed pins show the nearest known place as `Near [place]`, followed by the pin's coordinates.

### 3.4 Long-Tap Anywhere & Smart Personal Survival Memory
Every place worth remembering—an unmarked shortcut, a favorite street garden, a parked car, or an urgent errand—can be pinned anywhere in the world:
- **Long-Tap Anywhere (550 ms hold or right-click):**
  - Opens a 2-option action modal (`#longtap-modal`) for the exact pinned coordinates:
  - **`Go To`**: Immediately routes you there via `Walk` or `Drive`.
  - **`Save / Breadcrumb`**: Saves the spot locally with a custom name and survival icon.
- **Survival Icons:**
  - **`⚑ Flag`**: Favorite hangout, garden, or recurring spot (emerald).
  - **`⚡ Urgent`**: High-priority temporary reminder styled in amber so you remember to handle and delete it later.
  - **`★ Star`**: General saved place (bone ivory).
  - **`⌂ Home` & `◈ Work / Uni`**: Primary survival anchors (cyan & emerald).
  - **`● Breadcrumb`**: Quick trail markers dropped as you move (amber).
- **Smart `★` Zone Detection:**
  - Tapping the bottom-right `★` button checks `PersonalStore.findNearbySaved(lat, lon, 95)`.
  - If you are currently standing within 95 meters of a saved spot, it opens that spot’s **Manage Modal** directly (**Go To**, **Rename**, **Change Icon**, **Delete**).
  - Otherwise, it opens your full **Saved & Breadcrumbs** sheet (`#places-sheet`).
  - Tapping any saved pin directly on the map (`personal-pins-circle`) also opens its Manage Modal.

---

## 4. Bundle File Map (`Genom App/webapp/map/`)

| File | Role | Format |
| :--- | :--- | :--- |
| `index.html` | Single-screen cockpit DOM, search bar, tracking HUD, modals | HTML5 |
| `styles.css` | AMOLED obsidian theme (`#0B0D12`), crimson/emerald/ivory palette | CSS3 |
| `app.js` | MapLibre GL boot, WASM protocols, GPS monitor, search, UI controller | JS |
| `tracking_mode.js` | `TrackingEngine`, clutter masking, off-route math, Google link parser | JS |
| `binary_router.js` | `BinaryRoadRouter` (`HKRG` v2 CSR `TypedArray` A* engine) & WASM/JSON IO | JS |
| `personal_store.js` | `PersonalStore` localStorage manager (favorites, icons, breadcrumbs, recents) | JS |
| `google_maps_links.js` | Google Maps coordinate URL parsing and online short-link resolution | JS |
| `version.json` | Bundle version (`1.0.9`, `build: 9`) checked by Genom updater | JSON |
| `xloaderx9.html` | Branded Harkhuf loader overlay for Genom shell | HTML5 |
| `xupdaterx9.html` | Branded Harkhuf updater overlay for Genom shell | HTML5 |
| `lib/maplibre-gl.js` | Offline MapLibre GL JS v4.7.1 WebGL renderer | JS |
| `lib/maplibre-gl.css` | Offline MapLibre GL JS stylesheet | CSS |
| `lib/pmtiles.js` | Offline PMTiles v3.2.0 archive reader | JS |
| `lib/mapbox-gl-rtl-text.js` | Offline Arabic RTL text shaping plugin | JS |
| `data/egypt_tiles.wasm` | Whole-Egypt vector tiles (roads, borders, water, zones, places) | WASM (8.37 MB) |
| `data/egypt_roads.wasm` | Whole-Egypt contracted intersection routing graph (`HKRG` v2) | WASM (2.71 MB) |
| `data/egypt_glyphs.wasm` | Offline Noto Sans Regular SDF glyph ranges (Latin + Arabic) | WASM (382 KB) |
| `data/egypt_poi.json` | 4,313 OpenStreetMap Egyptian POIs (EN + AR) | JSON (437 KB) |
| `data/harkhuf_intel.json` | Modular informal transit hubs, corridors, and intersection hints | JSON (6.3 KB) |

---

## 5. Summary of Operational Guarantees
1. **100% Offline Map Rendering:** Roads, borders, waterways, campuses, and bilingual labels render at 60fps with zero network requests.
2. **100% Offline Routing:** A* runs without external routing APIs over the compact arterial graph; it is not complete street-level or turn-by-turn navigation.
3. **100% Offline Arabic Shaping:** Connected right-to-left Arabic labels render natively in WebGL via bundled RTL plugin and Presentation Forms-B glyphs.
4. **100% Local Privacy:** Favorites, Home/Work anchors, breadcrumbs, and search history never leave the device (`localStorage`).
