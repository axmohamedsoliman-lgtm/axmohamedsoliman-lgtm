/**
 * Harkhuf Binary Road Router (HKRG v2, WASM + JSON compatible)
 */
(function (global) {
  const TIER_SPEED_KMH_DRIVE = { 1: 85, 2: 60, 3: 45, 4: 35, 5: 22 };
  const TIER_SPEED_KMH_WALK = { 1: 3, 2: 4, 3: 4.8, 4: 5, 5: 5 };
  const GRID_CELL_E5 = 2000;

  function haversineM(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const p1 = (lat1 * Math.PI) / 180;
    const p2 = (lat2 * Math.PI) / 180;
    const dp = p2 - p1;
    const dl = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dp * 0.5) * Math.sin(dp * 0.5) +
      Math.cos(p1) * Math.cos(p2) * Math.sin(dl * 0.5) * Math.sin(dl * 0.5);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function loadBuffer(url) {
    if (window.location.protocol !== 'file:' && typeof fetch === 'function') {
      return fetch(url).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
        return r.arrayBuffer();
      });
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      xhr.responseType = 'arraybuffer';
      xhr.onload = () => {
        if ((xhr.status === 200 || xhr.status === 0) && xhr.response) {
          resolve(xhr.response);
        } else {
          reject(new Error(`XHR ${xhr.status} for ${url}`));
        }
      };
      xhr.onerror = () => reject(new Error(`XHR error for ${url}`));
      xhr.send();
    });
  }

  async function loadWasmMemory(url) {
    if (
      window.location.protocol !== 'file:' &&
      typeof WebAssembly.instantiateStreaming === 'function' &&
      typeof fetch === 'function'
    ) {
      try {
        const { instance } = await WebAssembly.instantiateStreaming(fetch(url));
        const size = instance.exports.size ? instance.exports.size.value : instance.exports.memory.buffer.byteLength;
        return { buffer: instance.exports.memory.buffer, size };
      } catch {
        // Fallback if MIME header isn't application/wasm
      }
    }
    const raw = await loadBuffer(url);
    const { instance } = await WebAssembly.instantiate(raw);
    const size = instance.exports.size ? instance.exports.size.value : instance.exports.memory.buffer.byteLength;
    return { buffer: instance.exports.memory.buffer, size };
  }

  async function loadJson(url) {
    if (window.location.protocol !== 'file:' && typeof fetch === 'function') {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return await res.json();
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      xhr.onload = () => {
        if (xhr.status === 200 || xhr.status === 0) {
          resolve(JSON.parse(xhr.responseText));
        } else {
          reject(new Error(`XHR ${xhr.status} for ${url}`));
        }
      };
      xhr.onerror = () => reject(new Error(`XHR error for ${url}`));
      xhr.send();
    });
  }

  class MinHeap {
    constructor() {
      this.nodes = [];
      this.scores = [];
    }
    get size() {
      return this.nodes.length;
    }
    push(node, score) {
      this.nodes.push(node);
      this.scores.push(score);
      let i = this.nodes.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.scores[p] <= this.scores[i]) break;
        this._swap(i, p);
        i = p;
      }
    }
    pop() {
      const top = this.nodes[0];
      const lastN = this.nodes.pop();
      const lastS = this.scores.pop();
      if (this.nodes.length > 0) {
        this.nodes[0] = lastN;
        this.scores[0] = lastS;
        let i = 0;
        const n = this.nodes.length;
        while (true) {
          let best = i;
          const l = (i << 1) + 1;
          const r = l + 1;
          if (l < n && this.scores[l] < this.scores[best]) best = l;
          if (r < n && this.scores[r] < this.scores[best]) best = r;
          if (best === i) break;
          this._swap(i, best);
          i = best;
        }
      }
      return top;
    }
    _swap(a, b) {
      const tn = this.nodes[a];
      this.nodes[a] = this.nodes[b];
      this.nodes[b] = tn;
      const ts = this.scores[a];
      this.scores[a] = this.scores[b];
      this.scores[b] = ts;
    }
  }

  class BinaryRoadRouter {
    constructor() {
      this.ready = false;
      this.nCount = 0;
      this.eCount = 0;
      this.nodeLat = null;
      this.nodeLon = null;
      this.head = null;
      this.edgeTo = null;
      this.edgeDist = null;
      this.edgeTier = null;
      this.nodeGrid = null;
    }

    async loadFromWasm(url) {
      const { buffer } = await loadWasmMemory(url);
      this.loadBuffer(buffer);
    }

    loadBuffer(arrayBuffer) {
      const dv = new DataView(arrayBuffer);
      const magic = String.fromCharCode(
        dv.getUint8(0),
        dv.getUint8(1),
        dv.getUint8(2),
        dv.getUint8(3)
      );
      if (magic !== 'HKRG') throw new Error(`Invalid road graph magic: ${magic}`);
      const version = dv.getUint8(4);
      if (version !== 2) throw new Error(`Unsupported HKRG version: ${version}`);

      const nCount = dv.getUint32(5, true);
      const eCount = dv.getUint32(9, true);
      this.nCount = nCount;
      this.eCount = eCount;

      let offset = 13;
      const nodeLat = new Int32Array(nCount);
      const nodeLon = new Int32Array(nCount);
      for (let i = 0; i < nCount; i++) {
        nodeLat[i] = dv.getInt32(offset, true);
        nodeLon[i] = dv.getInt32(offset + 4, true);
        offset += 8;
      }

      const head = new Int32Array(nCount + 1);
      const edgeTo = new Uint32Array(eCount);
      const edgeDist = new Uint16Array(eCount);
      const edgeTier = new Uint8Array(eCount);

      let lastU = -1;
      for (let i = 0; i < eCount; i++) {
        const u = dv.getUint32(offset, true);
        const dvNode = dv.getInt32(offset + 4, true);
        const dist = dv.getUint16(offset + 8, true);
        const tier = dv.getUint8(offset + 10);
        offset += 11;

        while (lastU < u) {
          lastU++;
          head[lastU] = i;
        }
        edgeTo[i] = u + dvNode;
        edgeDist[i] = dist;
        edgeTier[i] = tier;
      }
      while (lastU < nCount) {
        lastU++;
        head[lastU] = eCount;
      }

      this.nodeLat = nodeLat;
      this.nodeLon = nodeLon;
      this.head = head;
      this.edgeTo = edgeTo;
      this.edgeDist = edgeDist;
      this.edgeTier = edgeTier;
      const nodeGrid = new Map();
      for (let i = 0; i < nCount; i++) {
        const key = `${Math.floor(nodeLat[i] / GRID_CELL_E5)},${Math.floor(nodeLon[i] / GRID_CELL_E5)}`;
        let bucket = nodeGrid.get(key);
        if (!bucket) {
          bucket = [];
          nodeGrid.set(key, bucket);
        }
        bucket.push(i);
      }
      this.nodeGrid = nodeGrid;
      this.ready = true;
    }

    findNearestNode(lat, lon) {
      if (!this.ready) return -1;
      const targetLat = Math.round(lat * 1e5);
      const targetLon = Math.round(lon * 1e5);
      const cosLat = Math.cos((lat * Math.PI) / 180);
      const centerLatCell = Math.floor(targetLat / GRID_CELL_E5);
      const centerLonCell = Math.floor(targetLon / GRID_CELL_E5);
      let bestIdx = -1;
      let bestScore = Infinity;

      for (let dLat = -2; dLat <= 2; dLat++) {
        for (let dLon = -2; dLon <= 2; dLon++) {
          const bucket = this.nodeGrid.get(`${centerLatCell + dLat},${centerLonCell + dLon}`);
          if (!bucket) continue;
          for (const i of bucket) {
            const latDelta = this.nodeLat[i] - targetLat;
            const lonDelta = (this.nodeLon[i] - targetLon) * cosLat;
            const score = latDelta * latDelta + lonDelta * lonDelta;
            if (score < bestScore) {
              bestScore = score;
              bestIdx = i;
            }
          }
        }
      }

      // Sparse and out-of-coverage areas need a global nearest-node search.
      if (bestIdx < 0 || bestScore > 2500 * 2500) {
        bestIdx = -1;
        bestScore = Infinity;
        for (let i = 0; i < this.nCount; i++) {
          const latDelta = this.nodeLat[i] - targetLat;
          const lonDelta = (this.nodeLon[i] - targetLon) * cosLat;
          const score = latDelta * latDelta + lonDelta * lonDelta;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
      }
      return bestIdx;
    }

    route(fromLat, fromLon, toLat, toLon, mode = 'drive') {
      if (!this.ready) return null;
      const start = this.findNearestNode(fromLat, fromLon);
      const goal = this.findNearestNode(toLat, toLon);
      if (start < 0 || goal < 0) return null;

      if (start === goal) {
        const directDistanceM = Math.round(haversineM(fromLat, fromLon, toLat, toLon));
        return {
          path: [
            [fromLon, fromLat],
            [toLon, toLat],
          ],
          distanceM: directDistanceM,
          durationMin: 1,
          nodeCount: 1,
          segmentDistancesM: [directDistanceM],
        };
      }

      const speeds = mode === 'walk' ? TIER_SPEED_KMH_WALK : TIER_SPEED_KMH_DRIVE;
      const maxSpeedMs = (mode === 'walk' ? 5 : 90) / 3.6;

      const gCost = new Float32Array(this.nCount);
      gCost.fill(Infinity);
      const parent = new Int32Array(this.nCount);
      parent.fill(-1);
      const parentEdge = new Int32Array(this.nCount);
      parentEdge.fill(-1);
      const closed = new Uint8Array(this.nCount);

      const gLat = this.nodeLat[goal] / 1e5;
      const gLon = this.nodeLon[goal] / 1e5;

      const heap = new MinHeap();
      gCost[start] = 0;
      heap.push(
        start,
        haversineM(this.nodeLat[start] / 1e5, this.nodeLon[start] / 1e5, gLat, gLon) / maxSpeedMs
      );

      let found = false;
      let expansions = 0;
      const MAX_EXPANSIONS = 350000;

      while (heap.size > 0 && expansions < MAX_EXPANSIONS) {
        const u = heap.pop();
        if (u === goal) {
          found = true;
          break;
        }
        if (closed[u]) continue;
        closed[u] = 1;
        expansions++;

        const startE = this.head[u];
        const endE = this.head[u + 1];
        const uG = gCost[u];

        for (let e = startE; e < endE; e++) {
          const v = this.edgeTo[e];
          if (closed[v]) continue;
          const speedMs = (speeds[this.edgeTier[e]] || 25) / 3.6;
          const stepTime = this.edgeDist[e] / speedMs;
          const nextG = uG + stepTime;
          if (nextG < gCost[v]) {
            gCost[v] = nextG;
            parent[v] = u;
            parentEdge[v] = e;
            const h =
              haversineM(this.nodeLat[v] / 1e5, this.nodeLon[v] / 1e5, gLat, gLon) / maxSpeedMs;
            heap.push(v, nextG + h);
          }
        }
      }

      if (!found) return null;

      const revNodes = [];
      const revEdges = [];
      let cur = goal;
      while (cur !== -1) {
        revNodes.push(cur);
        if (parentEdge[cur] !== -1) revEdges.push(parentEdge[cur]);
        cur = parent[cur];
      }
      revNodes.reverse();
      revEdges.reverse();

      const path = [[fromLon, fromLat]];
      const segmentDistancesM = [];
      const firstLat = this.nodeLat[start] / 1e5;
      const firstLon = this.nodeLon[start] / 1e5;
      segmentDistancesM.push(haversineM(fromLat, fromLon, firstLat, firstLon));
      path.push([firstLon, firstLat]);

      for (let i = 0; i < revEdges.length; i++) {
        const idx = revNodes[i + 1];
        path.push([this.nodeLon[idx] / 1e5, this.nodeLat[idx] / 1e5]);
        segmentDistancesM.push(this.edgeDist[revEdges[i]]);
      }

      const lastLat = this.nodeLat[goal] / 1e5;
      const lastLon = this.nodeLon[goal] / 1e5;
      path.push([toLon, toLat]);
      segmentDistancesM.push(haversineM(lastLat, lastLon, toLat, toLon));
      const totalM = segmentDistancesM.reduce((sum, distance) => sum + distance, 0);
      const endpointDistanceM = segmentDistancesM[0] + segmentDistancesM[segmentDistancesM.length - 1];
      const endpointTimeSeconds = endpointDistanceM / maxSpeedMs;

      return {
        path,
        distanceM: Math.round(totalM),
        durationMin: Math.max(1, Math.round((gCost[goal] + endpointTimeSeconds) / 60)),
        nodeCount: revNodes.length,
        segmentDistancesM,
      };
    }
  }

  global.BinaryRoadRouter = BinaryRoadRouter;
  global.__harkhufIO = { loadWasmMemory, loadJson };
})(window);
