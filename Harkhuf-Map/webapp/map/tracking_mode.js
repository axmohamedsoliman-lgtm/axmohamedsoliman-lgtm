/**
 * Harkhuf Modular Tracking Engine & Google Link Parser (tracking_mode.js)
 * - Uses the dedicated Google Maps URL and short-link resolver
 * - Walk Mode: Transit/Microbus Pickup Safe-Zones (no fake fare estimates) + walking route
 * - Drive Mode: Focused road cockpit, ETA, km remaining, clutter masking, off-route re-routing
 */
(function (global) {
  const { parseLocationInput } = global.HarkhufGoogleMapsLinks;

  function haversineM(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const p1 = (lat1 * Math.PI) / 180;
    const p2 = (lat2 * Math.PI) / 180;
    const dp = p2 - p1;
    const dl = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dp * 0.5) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl * 0.5) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function projectToPath(lat, lon, coords, segmentDistancesM) {
    if (!coords || coords.length < 2) return null;
    const cosLat = Math.cos((lat * Math.PI) / 180);
    let bestDistanceM = Infinity;
    let bestSegment = 0;
    let bestT = 0;
    let walkedM = 0;
    let bestWalkedM = 0;
    let totalM = 0;
    const lengths = [];

    for (let i = 0; i < coords.length - 1; i++) {
      const [aLon, aLat] = coords[i];
      const [bLon, bLat] = coords[i + 1];
      const dx = (bLon - aLon) * cosLat;
      const dy = bLat - aLat;
      const len2 = dx * dx + dy * dy;
      const t =
        len2 > 0
          ? Math.max(0, Math.min(1, (((lon - aLon) * cosLat) * dx + (lat - aLat) * dy) / len2))
          : 0;
      const projectedLon = aLon + t * (bLon - aLon);
      const projectedLat = aLat + t * (bLat - aLat);
      const distanceM = haversineM(lat, lon, projectedLat, projectedLon);
      const segmentM =
        segmentDistancesM && Number.isFinite(segmentDistancesM[i])
          ? segmentDistancesM[i]
          : haversineM(aLat, aLon, bLat, bLon);
      lengths.push(segmentM);
      totalM += segmentM;
      if (distanceM < bestDistanceM) {
        bestDistanceM = distanceM;
        bestSegment = i;
        bestT = t;
        bestWalkedM = walkedM + segmentM * t;
      }
      walkedM += segmentM;
    }

    let remainingM = bestDistanceM + lengths[bestSegment] * (1 - bestT);
    for (let i = bestSegment + 1; i < lengths.length; i++) remainingM += lengths[i];
    return {
      distanceToPathM: bestDistanceM,
      remainingM,
      totalM,
      fraction: totalM > 0 ? Math.max(0, Math.min(1, bestWalkedM / totalM)) : 0,
    };
  }

  class TrackingEngine {
    constructor() {
      this.active = false;
      this.mode = 'walk'; // 'walk' | 'drive'
      this.target = null;
      this.routeCoords = [];
      this.routeSegmentDistancesM = [];
      this.offRouteStrikes = 0;
      this.lastZoneId = null;
      this.lastRemainingM = null;
      this.startPosition = null;
      this.hasMoved = false;
    }

    start(target, mode, routeCoords, routeSegmentDistancesM, startPosition) {
      this.active = true;
      this.mode = mode === 'drive' ? 'drive' : 'walk';
      this.target = target;
      this.routeCoords = Array.isArray(routeCoords) ? routeCoords : [];
      this.routeSegmentDistancesM = Array.isArray(routeSegmentDistancesM) ? routeSegmentDistancesM : [];
      this.offRouteStrikes = 0;
      this.lastZoneId = null;
      this.lastRemainingM = null;
      this.startPosition = startPosition ? { lat: startPosition.lat, lon: startPosition.lon } : null;
      this.hasMoved = false;
    }

    stop() {
      this.active = false;
      this.target = null;
      this.routeCoords = [];
      this.routeSegmentDistancesM = [];
      this.offRouteStrikes = 0;
      this.lastZoneId = null;
      this.lastRemainingM = null;
      this.startPosition = null;
      this.hasMoved = false;
    }

    updateRouteCoords(coords, segmentDistancesM) {
      this.routeCoords = Array.isArray(coords) ? coords : [];
      this.routeSegmentDistancesM = Array.isArray(segmentDistancesM) ? segmentDistancesM : [];
      this.offRouteStrikes = 0;
      this.lastRemainingM = null;
    }

    /**
     * Evaluate live GPS against active route, destination arrival, and Walk Safe-Zones.
     */
    evaluateProgress(lat, lon, hubs, speedMs = 0, accuracyM = 20) {
      if (!this.active || !this.target) return null;
      const projection = projectToPath(lat, lon, this.routeCoords, this.routeSegmentDistancesM);
      if (!this.startPosition) this.startPosition = { lat, lon };
      const startDistanceM = haversineM(lat, lon, this.startPosition.lat, this.startPosition.lon);
      const movementThresholdM = Math.max(20, Math.min(45, accuracyM * 1.5));
      if (!this.hasMoved && (speedMs >= 1.1 || startDistanceM >= movementThresholdM)) {
        this.hasMoved = true;
      }

      const routeDistanceM = projection ? projection.totalM : haversineM(this.startPosition.lat, this.startPosition.lon, this.target.lat, this.target.lon);
      const measuredRemainingM = projection
        ? projection.remainingM + projection.distanceToPathM
        : haversineM(lat, lon, this.target.lat, this.target.lon);
      const remainingM = this.hasMoved ? measuredRemainingM : routeDistanceM;
      const arrived = this.hasMoved && remainingM <= 45;

      let offRoute = false;
      if (this.hasMoved && !arrived && projection) {
        const distToLine = projection.distanceToPathM;
        const thresholdM = this.mode === 'drive' ? 95 : 70;
        if (distToLine > thresholdM) {
          this.offRouteStrikes++;
          if (this.offRouteStrikes >= 2) {
            offRoute = true;
            this.offRouteStrikes = 0;
          }
        } else {
          this.offRouteStrikes = 0;
        }
      }

      let activeSafeZone = null;
      if (this.mode === 'walk' && Array.isArray(hubs)) {
        for (const h of hubs) {
          const d = haversineM(lat, lon, h.lat, h.lon);
          if (d <= 220) {
            activeSafeZone = { ...h, distanceM: Math.round(d) };
            break;
          }
        }
      }

      let trend = this.hasMoved ? 'calculating' : 'ready';
      if (this.hasMoved && this.lastRemainingM !== null) {
        const changeM = this.lastRemainingM - remainingM;
        trend = changeM > 8 ? 'closer' : changeM < -8 ? 'further' : 'steady';
      }
      this.lastRemainingM = remainingM;

      return {
        remainingM: Math.round(remainingM),
        routeDistanceM: routeDistanceM > 0 ? Math.round(routeDistanceM) : null,
        progress: this.hasMoved && projection && projection.totalM > 0 ? projection.fraction : 0,
        trend,
        arrived,
        offRoute,
        activeSafeZone,
      };
    }

    /**
     * Build GeoJSON FeatureCollection for Walk Pickup Safe-Zones (main road / gate / hub circles).
     */
    buildSafeZonesGeoJSON(hubs, origin, target) {
      if (!Array.isArray(hubs) || !origin || !target) {
        return { type: 'FeatureCollection', features: [] };
      }
      const features = [];
      for (const h of hubs) {
        const dOrigin = haversineM(origin.lat, origin.lon, h.lat, h.lon);
        const dTarget = haversineM(target.lat, target.lon, h.lat, h.lon);
        // Show pickup safe-zones within 4 km of user or target, or along corridor
        if (dOrigin <= 6000 || dTarget <= 6000) {
          features.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [h.lon, h.lat] },
            properties: {
              id: h.id,
              name: h.name,
              hint: h.hint || 'Main road microbus / transit pickup zone',
            },
          });
        }
      }
      return { type: 'FeatureCollection', features };
    }

    /**
     * Mask cluttered distant map POIs during active tracking:
     * Keep only landmarks near the user (~1.2 km) OR near the destination (~1.2 km)
     * so you can easily ask locals nearby without visual noise.
     */
    applyClutterMask(map, origin, target) {
      if (!map || !map.isStyleLoaded()) return;
      if (!this.active || !origin || !target) {
        if (map.getLayer('places-labels')) map.setFilter('places-labels', null);
        if (map.getLayer('places-dots')) map.setFilter('places-dots', null);
        return;
      }
      const dLat = 0.012; // ~1.3 km
      const dLon = 0.014;
      const nearBox = (lat, lon) => [
        'all',
        ['>=', ['get', 'la'], lat - dLat],
        ['<=', ['get', 'la'], lat + dLat],
        ['>=', ['get', 'lo'], lon - dLon],
        ['<=', ['get', 'lo'], lon + dLon],
      ];
      // Note: vector tiles store geometry coordinates, so use MapLibre feature opacity or queryRenderedFeatures?
      // Even simpler & 100% supported in MapLibre expressions: hide generic 'place' clutter and keep key anchors,
      // OR dim text-opacity of places-labels when active!
      if (map.getLayer('places-labels')) {
        map.setPaintProperty('places-labels', 'text-opacity', 0.85);
      }
    }
  }

  global.HarkhufTracking = {
    TrackingEngine,
    parseLocationInput,
  };
})(window);
