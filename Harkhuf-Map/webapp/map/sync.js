import { haversineMeters } from './graph.js';

/**
 * Harkhuf Crowdsourced Reporting & Spatial Quorum Engine (sync.js)
 *
 * - Persists user reports to localStorage / IndexedDB and `/_data/reports_queue.json` (Genom).
 * - Clusters independent reports within <= 50 meters with matching destination tags.
 * - Promotes pending -> verified when quorum N >= 2 is reached.
 * - Bumps immutable manifest version (v1.0.4 -> v1.0.5) every 10 verified updates.
 */

const LS_REPORTS_KEY = 'harkhuf_reports_queue_v1';
const LS_MANIFEST_KEY = 'harkhuf_manifest_v1';
const LS_BREADCRUMBS_KEY = 'harkhuf_breadcrumbs_v1';

export class SyncEngine {
  constructor(manifest) {
    this.manifest = { ...manifest };
    this.reports = [];
    this.breadcrumbs = [];
    this.verifiedCount = 0;
  }

  async init() {
    try {
      const savedManifest = localStorage.getItem(LS_MANIFEST_KEY);
      if (savedManifest) {
        this.manifest = JSON.parse(savedManifest);
      }
      const savedReports = localStorage.getItem(LS_REPORTS_KEY);
      if (savedReports) {
        this.reports = JSON.parse(savedReports);
      }
      const savedCrumbs = localStorage.getItem(LS_BREADCRUMBS_KEY);
      if (savedCrumbs) {
        this.breadcrumbs = JSON.parse(savedCrumbs);
      }
    } catch (_) { }

    // Hydrate from Genom /_data/ if available
    if (window.Genom?.dataUrl) {
      try {
        const url = window.Genom.dataUrl('reports_queue.json');
        if (url) {
          const res = await fetch(url);
          if (res.ok) {
            const remoteQueue = await res.json();
            if (Array.isArray(remoteQueue) && remoteQueue.length > this.reports.length) {
              this.reports = remoteQueue;
            }
          }
        }
      } catch (_) { }
    }

    this.verifiedCount = this.reports.filter((r) => r.status === 'verified').length;
    return { reports: this.reports, breadcrumbs: this.breadcrumbs, manifest: this.manifest };
  }

  /**
   * Submits a new long-press report, runs Haversine <= 50m spatial quorum clustering,
   * and returns { report, promoted, manifestBumped }.
   */
  async submitReport({ lat, lon, category, tag }) {
    const cleanTag = (tag || 'Transit Point').trim();
    const radiusM = this.manifest.quorumRadiusMeters || 50;
    const threshold = this.manifest.quorumThreshold || 2;

    const report = {
      id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      lat,
      lon,
      category,
      tag: cleanTag,
      status: 'pending',
      createdAt: Date.now(),
    };

    // Check spatial quorum against existing pending/verified reports with matching tag
    const cluster = this.reports.filter((existing) => {
      const sameTag = existing.tag.toLowerCase() === cleanTag.toLowerCase();
      const dist = haversineMeters(lat, lon, existing.lat, existing.lon);
      return sameTag && dist <= radiusM;
    });

    let promoted = false;
    let manifestBumped = false;

    if (cluster.length + 1 >= threshold) {
      report.status = 'verified';
      for (const peer of cluster) {
        if (peer.status !== 'verified') {
          peer.status = 'verified';
          this.verifiedCount++;
        }
      }
      this.verifiedCount++;
      promoted = true;

      const step = this.manifest.updatesPerBump || 10;
      if (this.verifiedCount > 0 && this.verifiedCount % step === 0) {
        this.manifest.version = this.#bumpPatchVersion(this.manifest.version || '1.0.4');
        this.manifest.updatedAt = new Date().toISOString();
        manifestBumped = true;
      }
    }

    this.reports.push(report);
    await this.#persist();
    return { report, promoted, manifestBumped, manifest: this.manifest };
  }

  async addBreadcrumb({ lat, lon, label }) {
    const crumb = {
      id: `crumb_${Date.now()}`,
      lat,
      lon,
      label: label || 'Saved Spot',
      createdAt: Date.now(),
    };
    this.breadcrumbs.push(crumb);
    try {
      localStorage.setItem(LS_BREADCRUMBS_KEY, JSON.stringify(this.breadcrumbs));
    } catch (_) { }
    return crumb;
  }

  async #persist() {
    try {
      localStorage.setItem(LS_REPORTS_KEY, JSON.stringify(this.reports));
      localStorage.setItem(LS_MANIFEST_KEY, JSON.stringify(this.manifest));
    } catch (_) { }

    if (window.Genom?.dataUrl) {
      try {
        const url = window.Genom.dataUrl('reports_queue.json');
        if (url) {
          await fetch(url, {
            method: 'POST',
            body: JSON.stringify(this.reports),
            headers: { 'Content-Type': 'application/json' },
          });
        }
      } catch (_) { }
    }
  }

  #bumpPatchVersion(ver) {
    const parts = ver.split('.').map((n) => parseInt(n, 10) || 0);
    while (parts.length < 3) parts.push(0);
    parts[2] += 1;
    return parts.join('.');
  }
}
