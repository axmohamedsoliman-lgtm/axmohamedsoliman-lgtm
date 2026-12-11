# Harkhuf Map

Offline-first map and navigation application for Egypt, packaged as a web client for the Genom Android WebView runtime.

## Application bundle

- `webapp/map/index.html` is the application entry point.
- `webapp/map/app.js` coordinates the map, GPS, search, routing, and tracking experience.
- `webapp/map/data/` contains the offline map tiles, road graph, glyphs, POIs, and local navigation data.
- `webapp/map/lib/` contains the locally bundled MapLibre, PMTiles, and Arabic text shaping libraries.
- `webapp/map/documentation/` contains the application overview, handoff, milestones, and architecture references.

The web bundle is self-contained for runtime assets and does not require the map-data build pipeline to run. Open it through the Genom app shell or serve `webapp/map/` from a local HTTP server.

## Architecture boundary

This folder contains only the Harkhuf Map application and its runtime assets. Build and data-generation pipelines, Android shell source, generated APKs, and release-store files are intentionally kept outside this application package.

**Application bundle version:** `1.0.9` (`build: 9`)
