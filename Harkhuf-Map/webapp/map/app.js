(function () {
  const CAIRO_DEFAULT = [31.2357, 30.0444]; // [lon, lat]
  const { loadWasmMemory, loadJson } = window.__harkhufIO;
  const PersonalStore = window.PersonalStore;
  const { TrackingEngine, parseLocationInput } = window.HarkhufTracking;

  const state = {
    map: null,
    router: new window.BinaryRoadRouter(),
    tracking: new TrackingEngine(),
    routerLoading: false,
    pois: [],
    intel: { corridors: [], hubs: [] },
    userLoc: null, // { lat, lon, speedMs, bearing, accuracy }
    followGps: true,
    watchStarted: false,
    promptedOnce: false,
    activeTarget: null,
    activeMode: 'walk', // Walk first, Drive second
    currentRouteCoords: [],
    currentRouteSegmentDistancesM: [],
    currentRouteDistanceM: 0,
    currentRouteDurationMin: null,
    currentRouteIsRoad: false,
    deviceHeading: null,
    headingListenersAttached: false,
    headingPaintAt: 0,
    userMarker: null,
    pendingSaveCoords: null,
    pendingLongTapCoords: null,
    managingItem: null,
    selectedIcon: 'flag',
    managingIcon: 'flag',
  };

  // ---------------- System Bars (Lock Dark) ----------------
  function lockDarkSystemBars() {
    try {
      const g = window.Genom;
      if (!g) return;
      if (typeof g.setTheme === 'function') g.setTheme('#0B0D12');
      if (typeof g.setStatusBar === 'function') g.setStatusBar({ hidden: false, color: '#0B0D12' });
      if (typeof g.setNavBar === 'function') g.setNavBar({ hidden: false, color: '#0B0D12' });
    } catch (e) {
      console.warn('[SystemBars]', e);
    }
  }

  // ---------------- Offline RTL Text Plugin (Arabic Shaping) ----------------
  function registerOfflineRTL() {
    try {
      if (typeof maplibregl.setRTLTextPlugin !== 'function') return;
      const status = maplibregl.getRTLTextPluginStatus && maplibregl.getRTLTextPluginStatus();
      if (status && status !== 'unavailable') return;
      const absUrl = new URL('lib/mapbox-gl-rtl-text.js?v=9', window.location.href).href;
      const ret = maplibregl.setRTLTextPlugin(absUrl, true);
      if (ret && typeof ret.catch === 'function') ret.catch(() => {});
    } catch (e) {
      console.warn('[RTL] plugin load skipped:', e);
    }
  }

  // ---------------- Geo Helpers ----------------
  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const p1 = (lat1 * Math.PI) / 180;
    const p2 = (lat2 * Math.PI) / 180;
    const dp = p2 - p1;
    const dl = ((lon2 - lon1) * Math.PI) / 180;
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function computeBearing(lat1, lon1, lat2, lon2) {
    const p1 = (lat1 * Math.PI) / 180;
    const p2 = (lat2 * Math.PI) / 180;
    const dl = ((lon2 - lon1) * Math.PI) / 180;
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  function compassLabel(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
    return `${dirs[idx]} ${Math.round(deg)}°`;
  }

  // ---------------- WASM-backed PMTiles Source ----------------
  class WasmPMTilesSource {
    constructor(url) {
      this.url = url;
      this._memPromise = null;
    }
    getKey() {
      return this.url;
    }
    async getBytes(offset, length) {
      if (!this._memPromise) this._memPromise = loadWasmMemory(this.url);
      const { buffer } = await this._memPromise;
      return { data: buffer.slice(offset, offset + length) };
    }
  }

  function createHarkhufStyle() {
    return {
      version: 8,
      name: 'Harkhuf Tactical Dark',
      glyphs: 'glyphs://fonts/{fontstack}/{range}.pbf',
      sources: {
        egypt: {
          type: 'vector',
          url: 'pmtiles://data/egypt_tiles.wasm',
        },
      },
      layers: [
        { id: 'background', type: 'background', paint: { 'background-color': '#0b0d12' } },
        {
          id: 'zones-fill',
          type: 'fill',
          source: 'egypt',
          'source-layer': 'zones',
          paint: {
            'fill-color': ['match', ['get', 'c'], 'university', '#12202d', 'hospital', '#13241d', '#101c16'],
            'fill-opacity': 0.85,
          },
        },
        {
          id: 'water-fill',
          type: 'fill',
          source: 'egypt',
          'source-layer': 'water',
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { 'fill-color': '#0e2238' },
        },
        {
          id: 'water-line',
          type: 'line',
          source: 'egypt',
          'source-layer': 'water',
          filter: ['==', ['geometry-type'], 'LineString'],
          paint: {
            'line-color': '#102a46',
            'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1.2, 12, 5],
          },
        },
        {
          id: 'borders-coast',
          type: 'line',
          source: 'egypt',
          'source-layer': 'borders',
          filter: ['==', ['get', 'c'], 'coast'],
          paint: { 'line-color': '#1c3b5e', 'line-width': 1.6 },
        },
        {
          id: 'borders-country',
          type: 'line',
          source: 'egypt',
          'source-layer': 'borders',
          filter: ['==', ['get', 'c'], 'border'],
          paint: {
            'line-color': '#9b2c2c',
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.8, 10, 2.6],
            'line-dasharray': [4, 2],
          },
        },
        {
          id: 'roads-local',
          type: 'line',
          source: 'egypt',
          'source-layer': 'roads',
          filter: ['==', ['get', 'c'], 'local'],
          minzoom: 10,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#1b2230',
            'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 15, 2.4],
          },
        },
        {
          id: 'roads-tertiary',
          type: 'line',
          source: 'egypt',
          'source-layer': 'roads',
          filter: ['==', ['get', 'c'], 'tertiary'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#232c3d',
            'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 15, 3.2],
          },
        },
        {
          id: 'roads-secondary',
          type: 'line',
          source: 'egypt',
          'source-layer': 'roads',
          filter: ['==', ['get', 'c'], 'secondary'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#2f3a4f',
            'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.8, 15, 4.2],
          },
        },
        {
          id: 'roads-primary',
          type: 'line',
          source: 'egypt',
          'source-layer': 'roads',
          filter: ['==', ['get', 'c'], 'primary'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#424e66',
            'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.0, 15, 5.2],
          },
        },
        {
          id: 'roads-motorway-casing',
          type: 'line',
          source: 'egypt',
          'source-layer': 'roads',
          filter: ['==', ['get', 'c'], 'motorway'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#5c191d',
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.6, 15, 7.5],
          },
        },
        {
          id: 'roads-motorway',
          type: 'line',
          source: 'egypt',
          'source-layer': 'roads',
          filter: ['==', ['get', 'c'], 'motorway'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#30394d',
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.9, 15, 5.0],
          },
        },
        {
          id: 'road-labels',
          type: 'symbol',
          source: 'egypt',
          'source-layer': 'roads',
          minzoom: 12,
          filter: ['has', 'n'],
          layout: {
            'symbol-placement': 'line',
            'text-font': ['Noto Sans Regular'],
            'text-field': ['get', 'n'],
            'text-size': 11,
            'text-max-angle': 30,
          },
          paint: { 'text-color': '#8b95ab', 'text-halo-color': '#0b0d12', 'text-halo-width': 1.5 },
        },
        {
          id: 'places-dots',
          type: 'circle',
          source: 'egypt',
          'source-layer': 'places',
          minzoom: 9,
          paint: {
            'circle-radius': ['match', ['get', 'c'], 'university', 4.5, 'transit', 4, 3],
            'circle-color': ['match', ['get', 'c'], 'university', '#38bdf8', 'hospital', '#34d399', 'transit', '#c42b2b', '#e6dcc3'],
            'circle-stroke-color': '#0b0d12',
            'circle-stroke-width': 1.2,
          },
        },
        {
          id: 'places-labels',
          type: 'symbol',
          source: 'egypt',
          'source-layer': 'places',
          layout: {
            'text-font': ['Noto Sans Regular'],
            'text-field': ['get', 'n'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 5, 11, 12, 13],
            'text-offset': [0, 1.1],
            'text-anchor': 'top',
            'text-optional': true,
          },
          paint: {
            'text-color': ['match', ['get', 'c'], 'university', '#7dd3fc', 'transit', '#fca5a5', '#e6dcc3'],
            'text-halo-color': '#0b0d12',
            'text-halo-width': 1.6,
          },
        },
      ],
    };
  }

  // ---------------- Data Loaders ----------------
  async function loadOfflineData() {
    try {
      const [poiList, intel] = await Promise.all([
        loadJson('data/egypt_poi.json'),
        loadJson('data/harkhuf_intel.json'),
      ]);
      state.pois = Array.isArray(poiList) ? poiList : [];
      if (intel && typeof intel === 'object') {
        state.intel = intel;
        const intelPois = (intel.hubs || []).map((h) => ({
          la: h.lat,
          lo: h.lon,
          c: h.kind || 'hub',
          n: h.name,
          a: '',
          r: 120,
          hint: h.hint,
          id: h.id,
        }));
        state.pois = [...intelPois, ...state.pois];
      }
    } catch (e) {
      console.warn('[Data] POI/Intel load error:', e);
    }
  }

  async function ensureRouterLoaded() {
    if (state.router.ready || state.routerLoading) return state.router.ready;
    state.routerLoading = true;
    try {
      await state.router.loadFromWasm('data/egypt_roads.wasm');
    } catch (e) {
      console.warn('[Router] Failed to load road graph:', e);
    } finally {
      state.routerLoading = false;
    }
    return state.router.ready;
  }

  // ---------------- Dynamic Map Overlays ----------------
  function ensureOverlayLayers() {
    const map = state.map;
    if (!map || !map.isStyleLoaded()) return;

    if (!map.getSource('safe-zones')) {
      map.addSource('safe-zones', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'safe-zones-ring',
        type: 'circle',
        source: 'safe-zones',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 12, 15, 28],
          'circle-color': 'rgba(52, 211, 153, 0.16)',
          'circle-stroke-color': '#34d399',
          'circle-stroke-width': 2,
        },
      });
    }

    if (!map.getSource('masked-landmarks')) {
      map.addSource('masked-landmarks', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'masked-landmarks-dot',
        type: 'circle',
        source: 'masked-landmarks',
        paint: { 'circle-radius': 4, 'circle-color': '#e6dcc3', 'circle-stroke-color': '#0b0d12', 'circle-stroke-width': 1.2 },
      });
      map.addLayer({
        id: 'masked-landmarks-label',
        type: 'symbol',
        source: 'masked-landmarks',
        layout: {
          'text-font': ['Noto Sans Regular'],
          'text-field': ['get', 'name'],
          'text-size': 12,
          'text-offset': [0, 1.1],
          'text-anchor': 'top',
        },
        paint: { 'text-color': '#e6dcc3', 'text-halo-color': '#0b0d12', 'text-halo-width': 1.6 },
      });
    }

    if (!map.getSource('route-line')) {
      map.addSource('route-line', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: 'route-line',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#0b0d12', 'line-width': 7 },
      });
      map.addLayer({
        id: 'route-stroke',
        type: 'line',
        source: 'route-line',
        filter: ['!=', ['get', 'dashed'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['coalesce', ['get', 'color'], '#c42b2b'], 'line-width': 4 },
      });
      map.addLayer({
        id: 'route-stroke-dashed',
        type: 'line',
        source: 'route-line',
        filter: ['==', ['get', 'dashed'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['coalesce', ['get', 'color'], '#e6dcc3'], 'line-width': 3.5, 'line-dasharray': [2, 2] },
      });
    }

    if (!map.getSource('personal-pins')) {
      map.addSource('personal-pins', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'personal-pins-circle',
        type: 'circle',
        source: 'personal-pins',
        paint: {
          'circle-radius': 7,
          'circle-color': ['coalesce', ['get', 'color'], '#e6dcc3'],
          'circle-stroke-color': '#0b0d12',
          'circle-stroke-width': 2,
        },
      });
      map.addLayer({
        id: 'personal-pins-label',
        type: 'symbol',
        source: 'personal-pins',
        layout: {
          'text-font': ['Noto Sans Regular'],
          'text-field': ['get', 'label'],
          'text-size': 12,
          'text-offset': [0, 1.2],
          'text-anchor': 'top',
        },
        paint: { 'text-color': ['coalesce', ['get', 'color'], '#e6dcc3'], 'text-halo-color': '#0b0d12', 'text-halo-width': 1.6 },
      });

      map.on('click', 'personal-pins-circle', (e) => {
        const feat = e.features && e.features[0];
        if (!feat || !feat.properties || !feat.properties.id) return;
        const p = feat.properties;
        if (p.id === 'active_target') return;
        openManageModal({
          id: p.id,
          name: p.rawName,
          icon: p.icon || 'flag',
          lat: feat.geometry.coordinates[1],
          lon: feat.geometry.coordinates[0],
          kind: p.kind,
        });
      });
    }

    refreshPersonalPins();
    refreshUserMarker();
  }

  function refreshPersonalPins() {
    const map = state.map;
    if (!map || !map.getSource('personal-pins')) return;
    const store = PersonalStore.getAll();
    const features = [];

    const iconColor = (ic) => (ic === 'bolt' ? '#f59e0b' : ic === 'flag' ? '#34d399' : '#e6dcc3');
    const iconSym = (ic) => PersonalStore.ICONS[ic] || '⚑';

    if (store.home) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [store.home.lon, store.home.lat] },
        properties: { id: 'home', kind: 'home', icon: 'home', rawName: store.home.name, label: `⌂ ${store.home.name}`, color: '#38bdf8' },
      });
    }
    if (store.work) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [store.work.lon, store.work.lat] },
        properties: { id: 'work', kind: 'work', icon: 'work', rawName: store.work.name, label: `◈ ${store.work.name}`, color: '#34d399' },
      });
    }
    for (const fav of store.favorites) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [fav.lon, fav.lat] },
        properties: {
          id: fav.id,
          kind: 'favorite',
          icon: fav.icon || 'flag',
          rawName: fav.name,
          label: `${iconSym(fav.icon)} ${fav.name}`,
          color: iconColor(fav.icon),
        },
      });
    }
    for (const bc of store.breadcrumbs) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [bc.lon, bc.lat] },
        properties: { id: bc.id, kind: 'breadcrumb', icon: 'star', rawName: bc.label, label: `● ${bc.label}`, color: '#f59e0b' },
      });
    }
    if (state.activeTarget) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [state.activeTarget.lon, state.activeTarget.lat] },
        properties: {
          id: 'active_target',
          rawName: state.activeTarget.name,
          label: state.tracking.active ? '' : state.activeTarget.name,
          color: '#ef4444',
        },
      });
    }
    map.getSource('personal-pins').setData({ type: 'FeatureCollection', features });
  }

  function refreshUserMarker() {
    const map = state.map;
    if (!map || !state.userLoc) return;
    const driveActive = state.tracking.active && state.tracking.mode === 'drive';
    if (!state.userMarker) {
      const element = document.createElement('div');
      element.className = 'user-position-marker';
      element.setAttribute('aria-label', 'Your location');
      element.innerHTML =
        '<span class="user-position-halo"></span><span class="user-position-dot"></span><span class="user-position-arrow"></span>';
      state.userMarker = new maplibregl.Marker({ element, anchor: 'center' })
        .setLngLat([state.userLoc.lon, state.userLoc.lat])
        .addTo(map);
    }
    const element = state.userMarker.getElement();
    element.classList.toggle('drive', driveActive);
    element.querySelector('.user-position-arrow').style.transform =
      `rotate(${state.userLoc.markerBearing || 0}deg)`;
    state.userMarker.setLngLat([state.userLoc.lon, state.userLoc.lat]);
  }

  // ---------------- Clutter Masking During Active Tracking ----------------
  function updateClutterMask() {
    const map = state.map;
    if (!map) return;

    const inactive = !state.tracking.active || !state.activeTarget;
    if (inactive) {
      const safeZones = map.getSource('safe-zones');
      if (safeZones) safeZones.setData({ type: 'FeatureCollection', features: [] });
    }

    if (!map.isStyleLoaded()) return;

    if (inactive) {
      if (map.getLayer('places-labels')) map.setLayoutProperty('places-labels', 'visibility', 'visible');
      if (map.getLayer('places-dots')) map.setLayoutProperty('places-dots', 'visibility', 'visible');
      if (map.getSource('masked-landmarks')) {
        map.getSource('masked-landmarks').setData({ type: 'FeatureCollection', features: [] });
      }
      return;
    }

    // Hide global noisy labels & show only landmarks within 1.4 km of user OR destination
    if (map.getLayer('places-labels')) map.setLayoutProperty('places-labels', 'visibility', 'none');
    if (map.getLayer('places-dots')) map.setLayoutProperty('places-dots', 'visibility', 'none');

    const c = map.getCenter();
    const origin = state.userLoc || { lat: c.lat, lon: c.lng };
    const target = state.activeTarget;
    const nearby = [];
    for (const p of state.pois) {
      if (haversineKm(origin.lat, origin.lon, p.la, p.lo) <= 1.4 || haversineKm(target.lat, target.lon, p.la, p.lo) <= 1.4) {
        nearby.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [p.lo, p.la] },
          properties: { name: p.n || p.a },
        });
        if (nearby.length >= 25) break;
      }
    }
    if (map.getSource('masked-landmarks')) {
      map.getSource('masked-landmarks').setData({ type: 'FeatureCollection', features: nearby });
    }
    if (map.getSource('safe-zones')) {
      const sz = state.tracking.mode === 'walk' ? state.tracking.buildSafeZonesGeoJSON(state.intel.hubs, origin, target) : { type: 'FeatureCollection', features: [] };
      map.getSource('safe-zones').setData(sz);
    }
  }

  // ---------------- Continuous Aggressive GPS Monitor ----------------
  function showGpsAlert(title, desc) {
    document.getElementById('gps-alert-title').textContent = title;
    document.getElementById('gps-alert-desc').textContent = desc;
    document.getElementById('gps-alert').classList.remove('hidden');
  }

  function hideGpsAlert() {
    document.getElementById('gps-alert').classList.add('hidden');
  }

  function normalizeBearing(degrees) {
    return ((degrees % 360) + 360) % 360;
  }

  function onDeviceOrientation(event) {
    let heading = null;
    if (Number.isFinite(event.webkitCompassHeading)) {
      heading = event.webkitCompassHeading;
    } else if (Number.isFinite(event.alpha) && (event.absolute || event.type === 'deviceorientationabsolute')) {
      const screenAngle = window.screen && window.screen.orientation ? window.screen.orientation.angle || 0 : 0;
      heading = 360 - event.alpha + screenAngle;
    }
    if (heading === null) return;

    state.deviceHeading = normalizeBearing(heading);
    if (state.userLoc) {
      state.userLoc.markerBearing = state.deviceHeading;
      const now = Date.now();
      if (now - state.headingPaintAt >= 100) {
        refreshUserMarker();
        state.headingPaintAt = now;
      }
      document.getElementById('tel-bearing').textContent = compassLabel(state.deviceHeading);
    }
  }

  function requestHeadingPermission() {
    const orientation = window.DeviceOrientationEvent;
    if (!orientation || typeof orientation.requestPermission !== 'function') {
      attachHeadingListeners();
      return;
    }
    orientation.requestPermission()
      .then((permission) => {
        if (permission === 'granted') {
          attachHeadingListeners();
        }
      })
      .catch((error) => console.warn('[Heading] Compass permission unavailable:', error));
  }

  function attachHeadingListeners() {
    if (state.headingListenersAttached) return;
    window.addEventListener('deviceorientation', onDeviceOrientation, true);
    window.addEventListener('deviceorientationabsolute', onDeviceOrientation, true);
    state.headingListenersAttached = true;
  }

  function onGpsFix(loc) {
    if (!loc) return;
    const lat = typeof loc.lat === 'number' ? loc.lat : loc.latitude;
    const lon = typeof loc.lon === 'number' ? loc.lon : loc.longitude;
    if (typeof lat !== 'number' || typeof lon !== 'number') return;

    hideGpsAlert();

    const firstFix = !state.userLoc;
    const bearingVal = typeof loc.bearing === 'number' ? loc.bearing : typeof loc.heading === 'number' ? loc.heading : 0;
    const speedMs = typeof loc.speed === 'number' && loc.speed >= 0 ? loc.speed : 0;
    const markerBearing =
      state.deviceHeading !== null
        ? state.deviceHeading
        : speedMs > 0.8 || firstFix
          ? normalizeBearing(bearingVal)
          : state.userLoc.markerBearing;
    state.userLoc = {
      lat,
      lon,
      speedMs,
      bearing: normalizeBearing(bearingVal),
      markerBearing: markerBearing || 0,
      accuracy: loc.accuracy || 20,
    };

    refreshUserMarker();

    const pill = document.getElementById('telemetry-pill');
    pill.classList.toggle('hidden', state.tracking.active);
    document.getElementById('tel-speed').textContent = `${Math.round(state.userLoc.speedMs * 3.6)} km/h`;
    document.getElementById('tel-bearing').textContent = compassLabel(state.userLoc.markerBearing);

    if (state.tracking.active) {
      if (firstFix && state.activeTarget) computeAndRenderRoute(true);
      const prog = state.tracking.evaluateProgress(
        lat,
        lon,
        state.intel.hubs,
        state.userLoc.speedMs,
        state.userLoc.accuracy
      );
      if (prog) {
        const distanceKm = prog.remainingM / 1000;
        const distanceText = distanceKm >= 10 ? distanceKm.toFixed(0) : distanceKm.toFixed(1);
        document.getElementById('track-distance').textContent = `${distanceText} km`;
        const eta = state.currentRouteIsRoad && state.currentRouteDurationMin && prog.routeDistanceM
          ? Math.max(1, Math.round(state.currentRouteDurationMin * (prog.remainingM / prog.routeDistanceM)))
          : null;
        document.getElementById('track-eta').textContent = eta ? `~${eta} min` : '—';

        const progressValue = prog.progress === null ? 0 : Math.round(prog.progress * 100);
        const progress = document.getElementById('track-progress');
        progress.setAttribute('aria-valuenow', String(progressValue));
        document.getElementById('track-progress-fill').style.width = `${progressValue}%`;
        document.getElementById('track-progress-percent').textContent =
          prog.progress === null ? '—' : `${progressValue}%`;
        const progressLabel = document.getElementById('track-progress-label');
        if (prog.arrived) {
          progressLabel.textContent = 'Arrived';
        } else if (prog.offRoute) {
          progressLabel.textContent = 'Route update…';
          computeAndRenderRoute(true);
        } else if (!state.currentRouteIsRoad) {
          progressLabel.textContent = 'Direct bearing only — no road route';
        } else {
          progressLabel.textContent =
            prog.trend === 'ready'
              ? 'Ready'
              : prog.trend === 'calculating'
                ? 'On route'
                : prog.trend === 'closer'
                  ? 'Getting closer'
                  : prog.trend === 'further'
                    ? 'Moving further away'
                    : prog.activeSafeZone
                      ? `Pickup zone: ${prog.activeSafeZone.name} — ${prog.activeSafeZone.hint || 'Main road transit area'}`
                      : 'On route';
        }
        updateClutterMask();
      }
    }

    if (firstFix) state.followGps = true;
    if ((state.followGps || firstFix) && state.map) {
      state.map.easeTo({
        center: [state.userLoc.lon, state.userLoc.lat],
        zoom: firstFix ? 15.5 : Math.max(state.map.getZoom(), 13.5),
        duration: firstFix ? 600 : 350,
      });
    }
  }

  async function checkGpsHealth(forceRequest = false) {
    const g = window.Genom;
    if (!g || typeof g.checkLocationPermission !== 'function') return;
    try {
      const status = await g.checkLocationPermission();
      let granted = Boolean(status && status.granted);
      if (!granted && (forceRequest || !state.promptedOnce)) {
        state.promptedOnce = true;
        granted = Boolean(await g.requestLocationPermission());
      }
      if (!granted) {
        state.watchStarted = false;
        showGpsAlert('Permission Required', 'Allow location access so Harkhuf can lock onto your position.');
        return;
      }
      if (!status.gpsEnabled && !status.networkEnabled) {
        state.watchStarted = false;
        showGpsAlert('GPS is Turned Off', 'Turn on Location / GPS in your phone Quick Settings.');
        return;
      }
      hideGpsAlert();
      window.onLocationUpdate = (loc) => onGpsFix(loc);
      if (!state.watchStarted) {
        state.watchStarted = true;
        if (typeof g.getLocation === 'function') {
          g.getLocation({ maximumAge: 15000, timeout: 10000 }).then((fix) => onGpsFix(fix)).catch(() => {});
        }
        if (typeof g.watchLocation === 'function') {
          g.watchLocation({ intervalMs: 2500, distanceFilter: 3 }).catch(() => {
            state.watchStarted = false;
          });
        }
      }
    } catch {
      showGpsAlert('GPS Unavailable', 'Enable Location Services and tap Enable.');
    }
  }

  function initAggressiveGPS() {
    const g = window.Genom;
    if (g && typeof g.checkLocationPermission === 'function') {
      checkGpsHealth(true);
      setInterval(() => checkGpsHealth(false), 3000);
    } else if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => onGpsFix(pos.coords),
        () => showGpsAlert('Location Blocked', 'Allow location access for live compass tracking.'),
        { enableHighAccuracy: true, timeout: 8000 }
      );
      navigator.geolocation.watchPosition((pos) => onGpsFix(pos.coords), null, { enableHighAccuracy: true, maximumAge: 3000 });
    }
  }

  // ---------------- Search & Routing ----------------
  function searchPois(query) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const origin = state.userLoc || { lat: CAIRO_DEFAULT[1], lon: CAIRO_DEFAULT[0] };
    const matches = [];
    for (const p of state.pois) {
      const en = (p.n || '').toLowerCase();
      const ar = (p.a || '').toLowerCase();
      if (en.includes(q) || ar.includes(q)) {
        let score = p.r || 40;
        if (en.startsWith(q) || ar.startsWith(q)) score += 60;
        if (p.c === 'university') score += 25;
        const distKm = haversineKm(origin.lat, origin.lon, p.la, p.lo);
        score -= Math.min(30, distKm * 0.25);
        matches.push({ poi: p, score, distKm });
      }
    }
    matches.sort((a, b) => b.score - a.score);
    return matches.slice(0, 20);
  }

  function findNearestSafeZones(fromLat, fromLon, toLat, toLon) {
    const hubs = state.intel.hubs || [];
    const nearOrigin = [];
    for (const h of hubs) {
      const d = haversineKm(fromLat, fromLon, h.lat, h.lon);
      if (d <= 5.0) nearOrigin.push({ ...h, distKm: d });
    }
    nearOrigin.sort((a, b) => a.distKm - b.distKm);
    return nearOrigin.slice(0, 2);
  }

  async function computeAndRenderRoute(silentRefresh = false) {
    const target = state.activeTarget;
    if (!target) return;

    const center = state.map ? state.map.getCenter() : { lat: CAIRO_DEFAULT[1], lng: CAIRO_DEFAULT[0] };
    const origin = state.userLoc || { lat: center.lat, lon: center.lng };
    const directKm = haversineKm(origin.lat, origin.lon, target.lat, target.lon);
    const bearing = computeBearing(origin.lat, origin.lon, target.lat, target.lon);

    if (!silentRefresh) {
      document.getElementById('route-sheet').classList.remove('hidden');
      document.getElementById('places-sheet').classList.add('hidden');
      document.getElementById('route-title').textContent = target.name;
    }

    const stepsEl = document.getElementById('route-steps');
    const metaEl = document.getElementById('route-meta');
    stepsEl.innerHTML = '';

    const setRouteLine = (coords, color = '#c42b2b', dashed = false, segmentDistancesM = []) => {
      state.currentRouteCoords = coords;
      state.currentRouteSegmentDistancesM = segmentDistancesM;
      if (state.tracking.active) state.tracking.updateRouteCoords(coords, segmentDistancesM);
      if (!state.map || !state.map.getSource('route-line')) return;
      state.map.getSource('route-line').setData({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: { color, dashed } }],
      });
    };

    if (!state.router.ready) {
      metaEl.textContent = `${directKm.toFixed(1)} km direct • Loading offline road graph…`;
      state.currentRouteDistanceM = directKm * 1000;
      state.currentRouteDurationMin = null;
      state.currentRouteIsRoad = false;
      setRouteLine(
        [[origin.lon, origin.lat], [target.lon, target.lat]],
        '#e6dcc3',
        true,
        [directKm * 1000]
      );
      const loaded = await ensureRouterLoaded();
      if (!loaded) {
        metaEl.textContent = `${directKm.toFixed(2)} km direct • no road route available`;
        return;
      }
    }

    const res = state.router.route(origin.lat, origin.lon, target.lat, target.lon, state.activeMode);
    if (res) {
      const km = (res.distanceM / 1000).toFixed(1);
      state.currentRouteDistanceM = res.distanceM;
      state.currentRouteDurationMin = res.durationMin;
      state.currentRouteIsRoad = true;
      if (state.activeMode === 'walk') {
        metaEl.textContent = `${km} km • offline arterial-road corridor`;
        setRouteLine(res.path, '#34d399', false, res.segmentDistancesM);
        const zones = findNearestSafeZones(origin.lat, origin.lon, target.lat, target.lon);
        const zoneHtml = zones
          .map((z) => `<div class="step-card hint">Pickup Safe-Zone: ${z.name} (${z.distKm.toFixed(1)} km)<small>${z.hint || 'Main road / gate pickup area'}</small></div>`)
          .join('');
        stepsEl.innerHTML =
          zoneHtml +
          `<div class="step-card">Follow the highlighted road corridor<small>Compact offline graph; pedestrian paths and turn-by-turn instructions are not included.</small></div>`;
      } else {
        metaEl.textContent = `${km} km • ~${res.durationMin} min`;
        setRouteLine(res.path, '#c42b2b', false, res.segmentDistancesM);
        stepsEl.innerHTML =
          `<div class="step-card">Offline road route<small>Arterial-road coverage only; this compact graph does not include local streets or turn-by-turn instructions.</small></div>`;
      }

      if (!silentRefresh && state.map && res.path.length >= 2) {
        const bounds = res.path.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(res.path[0], res.path[0]));
        state.map.fitBounds(bounds, { padding: { top: 120, bottom: 260, left: 40, right: 40 }, duration: 600 });
      }
    } else {
      state.currentRouteDistanceM = directKm * 1000;
      state.currentRouteDurationMin = null;
      state.currentRouteIsRoad = false;
      metaEl.textContent = `${directKm.toFixed(2)} km direct • no connected road route`;
      setRouteLine(
        [[origin.lon, origin.lat], [target.lon, target.lat]],
        '#e6dcc3',
        true,
        [directKm * 1000]
      );
      stepsEl.innerHTML = `<div class="step-card hint">Compass fallback only<small>${directKm.toFixed(2)} km straight-line distance • no road guidance or arrival estimate</small></div>`;
    }
  }

  function selectTarget(target, recordHistory = true) {
    if (recordHistory) PersonalStore.recordSearch(target);
    state.activeTarget = target;
    state.followGps = false;
    document.getElementById('search-results').classList.add('hidden');
    document.getElementById('search-input').blur();
    refreshPersonalPins();
    computeAndRenderRoute(false);
  }

  // ---------------- Active Tracking Start / Stop ----------------
  function startTracking() {
    if (!state.activeTarget) return;
    state.tracking.start(
      state.activeTarget,
      state.activeMode,
      state.currentRouteCoords,
      state.currentRouteSegmentDistancesM,
      state.userLoc
    );
    state.followGps = true;
    requestHeadingPermission();

    document.getElementById('route-sheet').classList.add('hidden');
    document.getElementById('search-box').classList.add('hidden');
    document.getElementById('search-results').classList.add('hidden');

    const hud = document.getElementById('tracking-hud');
    document.getElementById('track-distance').textContent =
      `${(state.currentRouteDistanceM / 1000).toFixed(1)} km`;
    document.getElementById('track-eta').textContent = state.currentRouteIsRoad
      ? `~${state.currentRouteDurationMin} min`
      : '—';
    document.getElementById('track-progress-label').textContent = state.currentRouteIsRoad
      ? 'Ready'
      : 'Direct bearing only — no road route';
    document.getElementById('track-progress-percent').textContent = '0%';
    document.getElementById('track-progress').setAttribute('aria-valuenow', '0');
    document.getElementById('track-progress-fill').style.width = '0%';
    hud.classList.remove('hidden');
    document.getElementById('app').classList.add('tracking-active');

    updateClutterMask();
    refreshPersonalPins();
    refreshUserMarker();
    document.getElementById('telemetry-pill').classList.add('hidden');
    if (state.userLoc && state.map) {
      state.map.easeTo({ center: [state.userLoc.lon, state.userLoc.lat], zoom: 15, duration: 500 });
    }
  }

  function stopTracking() {
    state.tracking.stop();
    state.activeTarget = null;
    document.getElementById('tracking-hud').classList.add('hidden');
    document.getElementById('app').classList.remove('tracking-active');
    document.getElementById('search-box').classList.remove('hidden');
    document.getElementById('telemetry-pill').classList.toggle('hidden', !state.userLoc);
    if (state.map && state.map.getSource('route-line')) {
      state.map.getSource('route-line').setData({ type: 'FeatureCollection', features: [] });
    }
    updateClutterMask();
    refreshPersonalPins();
    refreshUserMarker();
  }

  // ---------------- Recent & Frequent Search (Zero Hardcoded Suggestions) ----------------
  function renderQuickSlots() {
    const recents = PersonalStore.getRecentFrequent(20);
    const el = document.getElementById('quick-slots');
    if (!recents.length) {
      el.classList.add('hidden');
      el.replaceChildren();
      return;
    }

    el.replaceChildren();
    recents.forEach((recent) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'result-item recent-destination';

      const main = document.createElement('span');
      main.className = 'result-main';
      const title = document.createElement('span');
      title.className = 'result-name';
      const subtitle = document.createElement('span');
      subtitle.className = 'result-sub';

      const name = typeof recent.name === 'string' ? recent.name.trim() : '';
      const isCoordinateName = /^-?\d{1,2}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?$/.test(name);
      const isGenericPinName = /^(pinned coordinates|google maps link(?: or gps coordinates)?)$/i.test(name);
      const nearest = !name || isCoordinateName || isGenericPinName || recent.cat === 'pin'
        ? state.pois.reduce((closest, poi) => {
            const placeName = poi.n || poi.a;
            if (!placeName || !Number.isFinite(poi.la) || !Number.isFinite(poi.lo)) return closest;
            const distanceKm = haversineKm(recent.lat, recent.lon, poi.la, poi.lo);
            return !closest || distanceKm < closest.distanceKm
              ? { name: placeName, distanceKm }
              : closest;
          }, null)
        : null;

      title.textContent = nearest ? `Near ${nearest.name}` : name || 'Pinned location';
      subtitle.textContent = `${recent.lat.toFixed(5)}, ${recent.lon.toFixed(5)}`;
      main.append(title, subtitle);
      button.appendChild(main);
      button.title = `${title.textContent} · ${subtitle.textContent}`;
      button.onclick = () => {
        selectTarget({
          name: recent.name,
          lat: recent.lat,
          lon: recent.lon,
          cat: recent.cat,
          hint: recent.hint,
        });
      };
      el.appendChild(button);
    });
    el.classList.remove('hidden');
  }

  // ---------------- Saved Places & Context Modals ----------------
  function renderSavedSheet() {
    const store = PersonalStore.getAll();
    const list = document.getElementById('saved-list');
    const rows = [];

    if (store.home) {
      rows.push({ id: 'home', kind: 'home', icon: 'home', rawName: store.home.name, title: `⌂ ${store.home.name}`, sub: `${store.home.lat.toFixed(4)}, ${store.home.lon.toFixed(4)}`, lat: store.home.lat, lon: store.home.lon });
    }
    if (store.work) {
      rows.push({ id: 'work', kind: 'work', icon: 'work', rawName: store.work.name, title: `◈ ${store.work.name}`, sub: `${store.work.lat.toFixed(4)}, ${store.work.lon.toFixed(4)}`, lat: store.work.lat, lon: store.work.lon });
    }
    for (const f of store.favorites) {
      const sym = PersonalStore.ICONS[f.icon] || '⚑';
      rows.push({ id: f.id, kind: 'favorite', icon: f.icon || 'flag', rawName: f.name, title: `${sym} ${f.name}`, sub: `${f.lat.toFixed(4)}, ${f.lon.toFixed(4)}`, lat: f.lat, lon: f.lon });
    }
    for (const bc of [...store.breadcrumbs].reverse()) {
      rows.push({ id: bc.id, kind: 'breadcrumb', icon: 'star', rawName: bc.label, title: `● ${bc.label}`, sub: `${bc.lat.toFixed(4)}, ${bc.lon.toFixed(4)}`, lat: bc.lat, lon: bc.lon });
    }

    list.innerHTML = rows.length
      ? rows
          .map(
            (r, i) => `
        <div class="saved-row" data-idx="${i}">
          <div class="saved-row-main">
            <div class="saved-row-title">${r.title}</div>
            <div class="saved-row-sub">${r.sub}</div>
          </div>
          <button class="icon-btn" data-edit="${i}" title="Edit">✎</button>
        </div>`
          )
          .join('')
      : '<div class="step-card">No saved places yet. Long-tap any spot on the map or tap + Save Spot.</div>';

    list.querySelectorAll('.saved-row-main').forEach((el) => {
      const r = rows[Number(el.parentElement.dataset.idx)];
      el.onclick = () => selectTarget({ name: r.rawName, lat: r.lat, lon: r.lon, cat: 'saved' });
    });
    list.querySelectorAll('[data-edit]').forEach((btn) => {
      const r = rows[Number(btn.dataset.edit)];
      btn.onclick = () => openManageModal({ id: r.id, name: r.rawName, icon: r.icon, lat: r.lat, lon: r.lon, kind: r.kind });
    });
  }

  function openSaveModal(coords, title = 'Save Location') {
    state.pendingSaveCoords = coords;
    state.selectedIcon = 'flag';
    document.getElementById('save-modal-heading').textContent = title;
    document.getElementById('save-name-input').value = '';
    document.querySelectorAll('#icon-picker .icon-choice').forEach((b) => {
      b.classList.toggle('active', b.dataset.icon === 'flag');
    });
    document.getElementById('save-modal').classList.remove('hidden');
    document.getElementById('save-name-input').focus();
  }

  function openManageModal(item) {
    state.managingItem = item;
    state.managingIcon = item.icon || 'flag';
    document.getElementById('manage-title').textContent = `Manage: ${item.name}`;
    document.getElementById('manage-name-input').value = item.name;
    document.querySelectorAll('#manage-icon-picker .icon-choice').forEach((b) => {
      b.classList.toggle('active', b.dataset.icon === state.managingIcon);
    });
    document.getElementById('places-sheet').classList.add('hidden');
    document.getElementById('manage-modal').classList.remove('hidden');
  }

  // ---------------- Offline WASM Glyphs Protocol ----------------
  let _glyphsCache = null;
  async function loadGlyphRange(rangeStr) {
    if (!_glyphsCache) {
      _glyphsCache = (async () => {
        const { buffer } = await loadWasmMemory('data/egypt_glyphs.wasm');
        const dv = new DataView(buffer);
        const hdrLen = dv.getUint32(0, true);
        const hdrBytes = new Uint8Array(buffer, 4, hdrLen);
        const index = JSON.parse(new TextDecoder('utf-8').decode(hdrBytes));
        return { buffer, dataOffset: 4 + hdrLen, index };
      })();
    }
    const { buffer, dataOffset, index } = await _glyphsCache;
    const entry = index[rangeStr];
    if (!entry) return new ArrayBuffer(0);
    const [off, len] = entry;
    return buffer.slice(dataOffset + off, dataOffset + off + len);
  }

  // ---------------- Boot ----------------
  async function boot() {
    lockDarkSystemBars();
    registerOfflineRTL();
    if (!window.DeviceOrientationEvent || typeof window.DeviceOrientationEvent.requestPermission !== 'function') {
      attachHeadingListeners();
    }

    maplibregl.addProtocol('glyphs', async (params) => {
      const m = /\/([^/]+)\.pbf$/.exec(params.url);
      const data = m ? await loadGlyphRange(m[1]) : new ArrayBuffer(0);
      return { data };
    });

    const protocol = new pmtiles.Protocol();
    const pmtilesArchive = new pmtiles.PMTiles(new WasmPMTilesSource('data/egypt_tiles.wasm'));
    protocol.add(pmtilesArchive);
    maplibregl.addProtocol('pmtiles', (params, abortController) => protocol.tile(params, abortController));

    state.map = new maplibregl.Map({
      container: 'map',
      style: createHarkhufStyle(),
      center: CAIRO_DEFAULT,
      zoom: 11.5,
      maxZoom: 19,
      minZoom: 4,
      attributionControl: false,
    });

    state.map.on('load', () => {
      ensureOverlayLayers();
      ensureRouterLoaded();
    });

    state.map.on('dragstart', () => {
      state.followGps = false;
    });

    // Long-tap anywhere on map (550ms touch/mouse hold without moving, or right-click)
    let pressTimer = null;
    let pressStartPt = null;
    const canvasEl = state.map.getCanvasContainer();

    const openLongTapAt = (lngLat) => {
      state.pendingLongTapCoords = { lat: lngLat.lat, lon: lngLat.lng };
      document.getElementById('longtap-title').textContent = 'Pinned Coordinates';
      document.getElementById('longtap-coords').textContent = `${lngLat.lat.toFixed(5)}, ${lngLat.lng.toFixed(5)}`;
      document.getElementById('longtap-modal').classList.remove('hidden');
    };

    canvasEl.addEventListener('pointerdown', (ev) => {
      if (ev.button === 2) return;
      pressStartPt = { x: ev.clientX, y: ev.clientY };
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => {
        if (!pressStartPt) return;
        const rect = canvasEl.getBoundingClientRect();
        const lngLat = state.map.unproject([pressStartPt.x - rect.left, pressStartPt.y - rect.top]);
        openLongTapAt(lngLat);
      }, 550);
    });
    canvasEl.addEventListener('pointermove', (ev) => {
      if (!pressStartPt) return;
      if (Math.hypot(ev.clientX - pressStartPt.x, ev.clientY - pressStartPt.y) > 10) {
        clearTimeout(pressTimer);
        pressStartPt = null;
      }
    });
    canvasEl.addEventListener('pointerup', () => {
      clearTimeout(pressTimer);
      pressStartPt = null;
    });
    state.map.on('contextmenu', (e) => {
      e.preventDefault();
      openLongTapAt(e.lngLat);
    });

    await loadOfflineData();
    initAggressiveGPS();

    // Search + Google Maps Link Parser
    const searchInput = document.getElementById('search-input');
    const clearBtn = document.getElementById('btn-clear-search');
    const resultsEl = document.getElementById('search-results');
    const listEl = document.getElementById('search-list');
    let searchRequestId = 0;

    searchInput.addEventListener('focus', () => {
      lockDarkSystemBars();
      if (searchInput.value.trim()) {
        document.getElementById('quick-slots').classList.add('hidden');
      } else {
        renderQuickSlots();
      }
      resultsEl.classList.remove('hidden');
    });
    searchInput.addEventListener('blur', () => {
      lockDarkSystemBars();
      window.setTimeout(() => {
        if (!resultsEl.contains(document.activeElement)) resultsEl.classList.add('hidden');
      }, 0);
    });
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        resultsEl.classList.add('hidden');
        searchInput.blur();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      if (!document.getElementById('search-box').contains(event.target) && !resultsEl.contains(event.target)) {
        resultsEl.classList.add('hidden');
      }
    });
    window.addEventListener('resize', () => lockDarkSystemBars());

    const handleSearchInput = async () => {
      const requestId = ++searchRequestId;
      const val = searchInput.value;
      clearBtn.classList.toggle('hidden', !val);
      resultsEl.classList.remove('hidden');
      if (val.trim()) {
        document.getElementById('quick-slots').classList.add('hidden');
      } else {
        renderQuickSlots();
        listEl.replaceChildren();
      }

      if (/https?:\/\//i.test(val)) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (requestId !== searchRequestId) return;
      }

      const parsed = await parseLocationInput(val);
      if (requestId !== searchRequestId) return;
      if (parsed && parsed.shortLinkUnresolved) {
        const message =
          parsed.reason === 'offline'
            ? 'I can’t read this Google Maps link without an internet connection.'
            : 'I couldn’t resolve this Google Maps link in this WebView.';
        listEl.innerHTML = `<div class="step-card hint">${message}<small>Connect to the internet, or open it in Google Maps and paste the full location URL or coordinates.</small></div>`;
        return;
      }
      if (parsed && typeof parsed.lat === 'number') {
        listEl.innerHTML = `
          <div class="result-item" id="parsed-link-hit">
            <div class="result-main">
              <div class="result-name">📍 ${parsed.source}</div>
              <div class="result-sub">${parsed.lat.toFixed(5)}, ${parsed.lon.toFixed(5)}</div>
            </div>
            <span class="result-tag">PIN</span>
          </div>`;
        document.getElementById('parsed-link-hit').onclick = () => {
          selectTarget({ name: `${parsed.lat.toFixed(4)}, ${parsed.lon.toFixed(4)}`, lat: parsed.lat, lon: parsed.lon, cat: 'pin' });
        };
        return;
      }

      const searchQuery = parsed && parsed.query ? parsed.query : val;
      const hits = searchPois(searchQuery);
      if (parsed && parsed.query && !hits.length) {
        listEl.innerHTML =
          '<div class="step-card hint">This Google Maps link contains a place name but no readable coordinates.<small>Open it online and share a full pin link, or paste its coordinates.</small></div>';
        return;
      }
      listEl.innerHTML = hits
        .map(
          ({ poi, distKm }, idx) => `
        <div class="result-item" data-idx="${idx}">
          <div class="result-main">
            <div class="result-name">${poi.n || poi.a}</div>
            <div class="result-sub">${poi.a && poi.a !== poi.n ? poi.a + ' • ' : ''}${distKm.toFixed(1)} km away</div>
          </div>
          <span class="result-tag ${poi.c}">${poi.c}</span>
        </div>`
        )
        .join('');

      listEl.querySelectorAll('.result-item').forEach((row) => {
        const { poi } = hits[Number(row.dataset.idx)];
        row.onclick = () => selectTarget({ name: poi.n || poi.a, lat: poi.la, lon: poi.lo, cat: poi.c, hint: poi.hint });
      });
    };

    searchInput.addEventListener('input', handleSearchInput);
    clearBtn.onclick = () => {
      searchRequestId++;
      searchInput.value = '';
      clearBtn.classList.add('hidden');
      listEl.innerHTML = '';
      resultsEl.classList.add('hidden');
    };

    document.getElementById('btn-gps-retry').onclick = () => checkGpsHealth(true);

    // Route Mode Tabs (Walk / Drive) + Start / Stop
    document.querySelectorAll('.mode-tab').forEach((tab) => {
      tab.onclick = () => {
        document.querySelectorAll('.mode-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        state.activeMode = tab.dataset.mode;
        computeAndRenderRoute(false);
      };
    });
    document.getElementById('btn-start-tracking').onclick = startTracking;
    document.getElementById('btn-stop-tracking').onclick = stopTracking;
    document.getElementById('btn-clear-route').onclick = () => {
      state.activeTarget = null;
      document.getElementById('route-sheet').classList.add('hidden');
      if (state.map && state.map.getSource('route-line')) {
        state.map.getSource('route-line').setData({ type: 'FeatureCollection', features: [] });
      }
      updateClutterMask();
      refreshPersonalPins();
    };

    const getCurrentCoords = () => {
      if (state.userLoc) return { lat: state.userLoc.lat, lon: state.userLoc.lon };
      const c = state.map.getCenter();
      return { lat: c.lat, lon: c.lng };
    };

    // Smart Bottom-Right ★ Button: if standing inside a saved zone, open its Manage Menu; else open Saved Sheet
    document.getElementById('btn-menu').onclick = () => {
      const c = getCurrentCoords();
      const inside = PersonalStore.findNearbySaved(c.lat, c.lon, 95);
      if (inside) {
        openManageModal(inside);
        return;
      }
      document.getElementById('route-sheet').classList.add('hidden');
      renderSavedSheet();
      document.getElementById('places-sheet').classList.remove('hidden');
    };

    document.getElementById('btn-close-places').onclick = () => document.getElementById('places-sheet').classList.add('hidden');
    document.getElementById('btn-save-home').onclick = () => {
      const c = getCurrentCoords();
      PersonalStore.setShortcut('home', c.lat, c.lon, 'Home');
      renderSavedSheet();
      refreshPersonalPins();
    };
    document.getElementById('btn-save-work').onclick = () => {
      const c = getCurrentCoords();
      PersonalStore.setShortcut('work', c.lat, c.lon, 'Work / Uni');
      renderSavedSheet();
      refreshPersonalPins();
    };
    document.getElementById('btn-drop-crumb').onclick = () => {
      const c = getCurrentCoords();
      PersonalStore.addBreadcrumb(c.lat, c.lon);
      renderSavedSheet();
      refreshPersonalPins();
    };
    document.getElementById('btn-save-fav').onclick = () => openSaveModal(getCurrentCoords());

    // Long-tap modal actions
    document.getElementById('btn-longtap-cancel').onclick = () => document.getElementById('longtap-modal').classList.add('hidden');
    document.getElementById('btn-longtap-go').onclick = () => {
      const c = state.pendingLongTapCoords;
      document.getElementById('longtap-modal').classList.add('hidden');
      if (c) selectTarget({ name: `${c.lat.toFixed(4)}, ${c.lon.toFixed(4)}`, lat: c.lat, lon: c.lon, cat: 'pin' });
    };
    document.getElementById('btn-longtap-save').onclick = () => {
      const c = state.pendingLongTapCoords;
      document.getElementById('longtap-modal').classList.add('hidden');
      if (c) openSaveModal(c, 'Save Pinned Spot');
    };

    // Save Modal Icon Picker
    document.querySelectorAll('#icon-picker .icon-choice').forEach((b) => {
      b.onclick = () => {
        state.selectedIcon = b.dataset.icon;
        document.querySelectorAll('#icon-picker .icon-choice').forEach((x) => x.classList.toggle('active', x === b));
      };
    });
    document.getElementById('btn-save-cancel').onclick = () => document.getElementById('save-modal').classList.add('hidden');
    document.getElementById('btn-save-confirm').onclick = () => {
      const c = state.pendingSaveCoords || getCurrentCoords();
      const name = document.getElementById('save-name-input').value || 'Saved Spot';
      PersonalStore.addFavorite(name, c.lat, c.lon, state.selectedIcon);
      document.getElementById('save-modal').classList.add('hidden');
      renderSavedSheet();
      refreshPersonalPins();
    };

    // Manage Modal Actions
    document.querySelectorAll('#manage-icon-picker .icon-choice').forEach((b) => {
      b.onclick = () => {
        state.managingIcon = b.dataset.icon;
        document.querySelectorAll('#manage-icon-picker .icon-choice').forEach((x) => x.classList.toggle('active', x === b));
      };
    });
    document.getElementById('btn-manage-close').onclick = () => document.getElementById('manage-modal').classList.add('hidden');
    document.getElementById('btn-manage-save').onclick = () => {
      if (!state.managingItem) return;
      PersonalStore.updateFavorite(state.managingItem.id, {
        name: document.getElementById('manage-name-input').value,
        icon: state.managingIcon,
      });
      document.getElementById('manage-modal').classList.add('hidden');
      refreshPersonalPins();
    };
    document.getElementById('btn-manage-delete').onclick = () => {
      if (!state.managingItem) return;
      PersonalStore.removeFavorite(state.managingItem.id);
      document.getElementById('manage-modal').classList.add('hidden');
      refreshPersonalPins();
    };
    document.getElementById('btn-manage-go').onclick = () => {
      const item = state.managingItem;
      document.getElementById('manage-modal').classList.add('hidden');
      if (item) selectTarget({ name: item.name, lat: item.lat, lon: item.lon, cat: 'saved' });
    };
  }

  boot();
})();
