/**
 * Harkhuf Personal Survival Memory (100% Local)
 * Stores Home, Work/Uni, custom saved places (with Flag/Bolt/Star icons),
 * breadcrumbs, and Recent & Frequent search history.
 */
(function (global) {
  const STORAGE_KEY = 'harkhuf_personal_v3';

  const ICONS = {
    flag: '⚑',
    bolt: '⚡',
    star: '★',
    home: '⌂',
    work: '◈',
  };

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

  function readStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('harkhuf_personal_v2');
      if (!raw) {
        return { home: null, work: null, favorites: [], breadcrumbs: [], recents: [] };
      }
      const p = JSON.parse(raw);
      return {
        home: p.home || null,
        work: p.work || null,
        favorites: Array.isArray(p.favorites) ? p.favorites : [],
        breadcrumbs: Array.isArray(p.breadcrumbs) ? p.breadcrumbs : [],
        recents: Array.isArray(p.recents) ? p.recents : [],
      };
    } catch {
      return { home: null, work: null, favorites: [], breadcrumbs: [], recents: [] };
    }
  }

  function writeStore(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('[PersonalStore] write failed:', e);
    }
  }

  global.PersonalStore = {
    ICONS,
    getAll() {
      return readStore();
    },
    setShortcut(slot, lat, lon, name) {
      const state = readStore();
      state[slot] = {
        id: slot,
        name: name || (slot === 'home' ? 'Home' : 'Work / Uni'),
        icon: slot === 'home' ? 'home' : 'work',
        lat,
        lon,
        savedAt: Date.now(),
      };
      writeStore(state);
      return state[slot];
    },
    addFavorite(name, lat, lon, icon = 'flag') {
      const state = readStore();
      const item = {
        id: `fav_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: (name || 'Saved Spot').trim(),
        icon: ICONS[icon] ? icon : 'flag',
        lat,
        lon,
        savedAt: Date.now(),
      };
      state.favorites.unshift(item);
      writeStore(state);
      return item;
    },
    updateFavorite(id, patch) {
      const state = readStore();
      if (id === 'home' && state.home) {
        if (patch.name) state.home.name = patch.name.trim();
        writeStore(state);
        return state.home;
      }
      if (id === 'work' && state.work) {
        if (patch.name) state.work.name = patch.name.trim();
        writeStore(state);
        return state.work;
      }
      const item = state.favorites.find((f) => f.id === id);
      if (item) {
        if (patch.name !== undefined) item.name = patch.name.trim() || item.name;
        if (patch.icon && ICONS[patch.icon]) item.icon = patch.icon;
        writeStore(state);
      }
      return item;
    },
    removeFavorite(id) {
      const state = readStore();
      if (id === 'home') state.home = null;
      else if (id === 'work') state.work = null;
      else {
        state.favorites = state.favorites.filter((f) => f.id !== id);
        state.breadcrumbs = state.breadcrumbs.filter((b) => b.id !== id);
      }
      writeStore(state);
    },
    addBreadcrumb(lat, lon, label = '') {
      const state = readStore();
      const crumb = {
        id: `bc_${Date.now()}`,
        lat,
        lon,
        label: label || `Pin #${state.breadcrumbs.length + 1}`,
        savedAt: Date.now(),
      };
      state.breadcrumbs.push(crumb);
      if (state.breadcrumbs.length > 200) {
        state.breadcrumbs = state.breadcrumbs.slice(-200);
      }
      writeStore(state);
      return crumb;
    },
    findNearbySaved(lat, lon, radiusM = 95) {
      const state = readStore();
      const candidates = [];
      if (state.home) candidates.push({ ...state.home, kind: 'home' });
      if (state.work) candidates.push({ ...state.work, kind: 'work' });
      for (const f of state.favorites) candidates.push({ ...f, kind: 'favorite' });
      for (const b of state.breadcrumbs) {
        candidates.push({ id: b.id, name: b.label, icon: 'star', lat: b.lat, lon: b.lon, kind: 'breadcrumb' });
      }
      let best = null;
      let bestD = radiusM;
      for (const c of candidates) {
        const d = haversineM(lat, lon, c.lat, c.lon);
        if (d <= bestD) {
          bestD = d;
          best = { ...c, distanceM: Math.round(d) };
        }
      }
      return best;
    },
    recordSearch(target) {
      if (!target || typeof target.lat !== 'number' || typeof target.lon !== 'number') return;
      const state = readStore();
      const key = `${(target.name || '').toLowerCase()}_${target.lat.toFixed(3)}_${target.lon.toFixed(3)}`;
      const existing = state.recents.find((r) => r.key === key);
      if (existing) {
        existing.count = (existing.count || 1) + 1;
        existing.lastAt = Date.now();
        existing.name = target.name;
      } else {
        state.recents.unshift({
          key,
          name: target.name,
          lat: target.lat,
          lon: target.lon,
          cat: target.cat || 'place',
          hint: target.hint || '',
          count: 1,
          lastAt: Date.now(),
        });
      }
      if (state.recents.length > 30) state.recents = state.recents.slice(0, 30);
      writeStore(state);
    },
    getRecentFrequent(limit = 6) {
      const state = readStore();
      const now = Date.now();
      return [...state.recents]
        .sort((a, b) => {
          const scoreA = (a.count || 1) * 10 - (now - (a.lastAt || 0)) / 86400000;
          const scoreB = (b.count || 1) * 10 - (now - (b.lastAt || 0)) / 86400000;
          return scoreB - scoreA;
        })
        .slice(0, limit);
    },
  };
})(window);
