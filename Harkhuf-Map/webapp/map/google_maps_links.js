(function (global) {
  const COORDINATE_PAIR = /(-?\d{1,3}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)/g;
  const COORDINATE_NUMBER = '-?\\d{1,3}(?:\\.\\d+)?';
  const SHORT_GOOGLE_HOSTS = new Set(['share.google', 'maps.app.goo.gl', 'goo.gl', 'g.co']);
  const QUERY_KEYS = ['q', 'query', 'll', 'center', 'destination', 'daddr', 'origin', 'saddr', 'waypoint'];

  function isValidCoordinates(lat, lon) {
    return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  }

  function coordinateFromPair(text) {
    COORDINATE_PAIR.lastIndex = 0;
    let match;
    while ((match = COORDINATE_PAIR.exec(text))) {
      const lat = Number(match[1]);
      const lon = Number(match[2]);
      if (isValidCoordinates(lat, lon)) return { lat, lon };
    }
    return null;
  }

  function decodeRepeatedly(value) {
    let decoded = value;
    for (let i = 0; i < 3; i++) {
      try {
        const next = decodeURIComponent(decoded);
        if (next === decoded) break;
        decoded = next;
      } catch {
        break;
      }
    }
    return decoded;
  }

  function extractCoordinates(text) {
    const decoded = decodeRepeatedly(text);
    let match = new RegExp(`!3d(${COORDINATE_NUMBER})!4d(${COORDINATE_NUMBER})`, 'i').exec(decoded);
    if (match) {
      const point = { lat: Number(match[1]), lon: Number(match[2]) };
      if (isValidCoordinates(point.lat, point.lon)) return point;
    }

    match = new RegExp(`!2d(${COORDINATE_NUMBER})!3d(${COORDINATE_NUMBER})`, 'i').exec(decoded);
    if (match) {
      const point = { lat: Number(match[2]), lon: Number(match[1]) };
      if (isValidCoordinates(point.lat, point.lon)) return point;
    }

    match = new RegExp(`@(${COORDINATE_NUMBER})\\s*,\\s*(${COORDINATE_NUMBER})`, 'i').exec(decoded);
    if (match) {
      const point = { lat: Number(match[1]), lon: Number(match[2]) };
      if (isValidCoordinates(point.lat, point.lon)) return point;
    }

    let url;
    try {
      url = new URL(decoded);
    } catch {
      url = null;
    }
    if (url) {
      for (const key of QUERY_KEYS) {
        const value = url.searchParams.get(key);
        if (!value) continue;
        const point = coordinateFromPair(value);
        if (point) return point;
      }
    }

    return coordinateFromPair(decoded);
  }

  function googleHost(url) {
    const host = url.hostname.toLowerCase();
    return (
      SHORT_GOOGLE_HOSTS.has(host) ||
      host === 'google.com' ||
      host.endsWith('.google.com') ||
      /^google\.[a-z.]+$/.test(host) ||
      /^.+\.google\.[a-z.]+$/.test(host)
    );
  }

  function locationNameFromUrl(url) {
    const match = /\/maps\/(?:place|search)\/([^/?#]+)/i.exec(url.pathname);
    if (!match) return '';
    return decodeRepeatedly(match[1]).replace(/\+/g, ' ').replace(/_/g, ' ').trim();
  }

  function urlsFromText(text) {
    const urls = (text.match(/https?:\/\/[^\s<>"']+/gi) || []).map((value) => value.replace(/[),.;]+$/, ''));
    const bareHosts =
      text.match(/\b(?:share\.google|maps\.app\.goo\.gl|goo\.gl\/maps|g\.co|(?:www\.)?(?:maps\.)?google\.[a-z.]+)\/[^\s<>"']+/gi) || [];
    for (const value of bareHosts) {
      urls.push(`https://${value.replace(/[),.;]+$/, '')}`);
    }
    return [...new Set(urls)];
  }

  async function resolveGoogleUrl(url) {
    if (typeof fetch !== 'function') return null;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const response = await fetch(url.href, {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });
      const candidates = [
        response.url,
        response.headers.get('location'),
        response.headers.get('content-location'),
      ];
      for (const candidate of candidates) {
        if (!candidate) continue;
        const point = extractCoordinates(candidate);
        if (point) return { ...point, source: 'Resolved Google Maps link', resolvedUrl: candidate };
      }
    } catch {
      return null;
    } finally {
      if (timeout) clearTimeout(timeout);
    }
    return null;
  }

  async function parseLocationInput(raw) {
    const input = (raw || '').trim();
    if (!input) return null;

    const directPoint = extractCoordinates(input);
    if (directPoint) return { ...directPoint, source: 'Google Maps link or GPS coordinates' };

    for (const candidate of urlsFromText(decodeRepeatedly(input))) {
      let url;
      try {
        url = new URL(candidate);
      } catch {
        continue;
      }
      if (!googleHost(url)) continue;

      const point = extractCoordinates(candidate);
      if (point) return { ...point, source: 'Google Maps link' };

      const isShortUrl = SHORT_GOOGLE_HOSTS.has(url.hostname.toLowerCase());
      const online = !global.navigator || global.navigator.onLine !== false;
      if (isShortUrl && !online) {
        return { shortLinkUnresolved: true, reason: 'offline', url: candidate };
      }
      if (online) {
        const resolved = await resolveGoogleUrl(url);
        if (resolved) return resolved;
      }
      const query = QUERY_KEYS.map((key) => url.searchParams.get(key)).find((value) => value && !coordinateFromPair(value));
      const name = query || locationNameFromUrl(url);
      if (name) return { query: name, source: 'Google Maps place link' };

      return {
        shortLinkUnresolved: true,
        reason: online ? 'unavailable' : 'offline',
        url: candidate,
      };
    }

    return null;
  }

  global.HarkhufGoogleMapsLinks = { parseLocationInput };
})(window);
