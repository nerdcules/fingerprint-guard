// Visit history for the dashboard. One record per top-level page load.
// Stores the site, not full URLs, to keep the record itself low-sensitivity.

const MAX_ENTRIES = 5000;
const MAX_AGE_MS = 90 * 24 * 3600 * 1000;
let queue = Promise.resolve();

export function upsertVisit(entry) {
  queue = queue.then(async () => {
    const { history = [] } = await chrome.storage.local.get('history');
    const i = history.findIndex(h => h.id === entry.id);
    if (i >= 0) history[i] = entry; else history.push(entry);
    const cutoff = Date.now() - MAX_AGE_MS;
    let pruned = history.filter(h => h.t >= cutoff);
    if (pruned.length > MAX_ENTRIES) pruned = pruned.slice(-MAX_ENTRIES);
    await chrome.storage.local.set({ history: pruned });
  }).catch(() => {});
  return queue;
}

export async function getHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  return history;
}

export async function clearHistory() {
  await chrome.storage.local.set({ history: [] });
}

// Pure aggregation used by the dashboard (and unit tests).
export const LEVELS = ['low', 'moderate', 'likely', 'aggressive'];

export function summarise(history, days, now = Date.now()) {
  const from = now - days * 86400000;
  const visits = history.filter(h => h.t >= from);
  const dayKey = (t) => new Date(t).toISOString().slice(0, 10);

  const daily = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = dayKey(now - i * 86400000);
    daily.push({ day: key, total: 0, low: 0, moderate: 0, likely: 0, aggressive: 0 });
  }
  const byDay = new Map(daily.map(d => [d.day, d]));

  const sites = new Map();
  const trackers = new Map();
  const dests = new Map();
  let fingerprinted = 0;
  const adsByVendor = {};
  let adsBlocked = 0, clickIds = 0, pagesWithAds = 0;

  for (const v of visits) {
    const d = byDay.get(dayKey(v.t));
    if (d) { d.total++; if (LEVELS.includes(v.level)) d[v.level]++; }
    if (v.level === 'likely' || v.level === 'aggressive') fingerprinted++;

    const s = sites.get(v.site) || { site: v.site, visits: 0, max: 0, sum: 0, mode: v.mode };
    s.visits++; s.max = Math.max(s.max, v.score); s.sum += v.score; s.mode = v.mode || s.mode;
    sites.set(v.site, s);

    const ads = v.ads && typeof v.ads === 'object' ? v.ads : {};
    let pageAds = 0;
    for (const [vendor, n] of Object.entries(ads)) {
      const c = Number(n) || 0;
      adsByVendor[vendor] = (adsByVendor[vendor] || 0) + c;
      pageAds += c;
    }
    adsBlocked += pageAds;
    if (pageAds) pagesWithAds++;
    clickIds += Number(v.clickIds) || 0;

    for (const f of v.fp || []) {
      const t = trackers.get(f.domain) || { domain: f.domain, sites: new Set(), known: f.known || null };
      t.sites.add(v.site); t.known = t.known || f.known || null;
      trackers.set(f.domain, t);
    }
    for (const h of v.dests || []) {
      const x = dests.get(h) || { host: h, sites: new Set(), visits: 0 };
      x.sites.add(v.site); x.visits++;
      dests.set(h, x);
    }
  }

  return {
    days,
    visits: visits.length,
    sitesCount: sites.size,
    fingerprinted,
    fingerprintedPct: visits.length ? Math.round((fingerprinted / visits.length) * 100) : 0,
    adsBlocked,
    pagesWithAds,
    clickIds,
    adVendors: Object.entries(adsByVendor).map(([vendor, count]) => ({ vendor, count })).sort((a, b) => b.count - a.count),
    daily,
    worstSites: [...sites.values()].filter(s => s.max > 0)
      .map(s => ({ ...s, avg: Math.round(s.sum / s.visits) }))
      .sort((a, b) => b.max - a.max || b.visits - a.visits),
    trackers: [...trackers.values()].map(t => ({ domain: t.domain, sites: [...t.sites], count: t.sites.size, known: t.known }))
      .sort((a, b) => b.count - a.count),
    destinations: [...dests.values()].map(x => ({ host: x.host, sites: [...x.sites], count: x.sites.size, visits: x.visits }))
      .sort((a, b) => b.count - a.count || b.visits - a.visits)
  };
}
