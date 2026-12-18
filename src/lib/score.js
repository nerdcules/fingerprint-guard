// The "intelligence": turns raw API-access events into a risk score, per-script
// classifications and plain-English reasons. Pure functions, unit-testable in Node.

export const CATEGORIES = {
  canvas:        { weight: 20, label: 'Canvas image read-back' },
  webgl:         { weight: 18, label: 'Graphics card identity (WebGL renderer)' },
  'webgl-params':{ weight: 6,  label: 'WebGL capability list' },
  audio:         { weight: 15, label: 'Audio-stack fingerprint' },
  fonts:         { weight: 15, label: 'Installed-font probing' },
  media:         { weight: 10, label: 'Camera / microphone device list' },
  permissions:   { weight: 8,  label: 'Permission states (camera, mic, location…)' },
  hardware:      { weight: 6,  label: 'CPU cores / memory size' },
  uach:          { weight: 8,  label: 'Detailed OS and browser version' },
  battery:       { weight: 5,  label: 'Battery status' },
  screen:        { weight: 3,  label: 'Screen geometry' },
  webrtc:        { weight: 8,  label: 'WebRTC (can reveal local network)' },
  navigator:     { weight: 2,  label: 'Basic browser properties' }
};

// Fingerprinting is about *combinations*: one API is usually innocent, five from
// the same script within a page load is not.
const FONT_PROBE_THRESHOLD = 15;        // distinct fonts measured before we call it probing
const COORDINATED_MIN_CATEGORIES = 4;   // categories from one script = coordinated
const COORDINATED_BONUS = 15;

export function isCategoryActive(cat, apiRecords) {
  if (cat !== 'fonts') return true;
  // Font probing only counts when many different fonts are measured/checked.
  return apiRecords.some(r => (r.distinctFonts || 0) >= FONT_PROBE_THRESHOLD || (r.api === 'fonts.check' && r.n >= FONT_PROBE_THRESHOLD));
}

// apis: { [api]: { cat, n, scripts: string[], distinctFonts? } }
export function activeCategories(apis) {
  const byCat = {};
  for (const [api, rec] of Object.entries(apis)) {
    if (!CATEGORIES[rec.cat]) continue;
    (byCat[rec.cat] ||= []).push({ api, ...rec });
  }
  const out = {};
  for (const [cat, recs] of Object.entries(byCat)) {
    if (isCategoryActive(cat, recs)) out[cat] = recs;
  }
  return out;
}

export function classifyScripts(apis, pageSite, siteOf) {
  const scripts = {};
  const active = activeCategories(apis);
  for (const [cat, recs] of Object.entries(active)) {
    for (const r of recs) {
      for (const s of r.scripts || []) {
        const e = (scripts[s] ||= { script: s, cats: new Set(), calls: 0 });
        e.cats.add(cat);
        e.calls += r.n;
      }
    }
  }
  return Object.values(scripts).map(e => {
    const cats = [...e.cats];
    let raw = cats.reduce((sum, c) => sum + CATEGORIES[c].weight, 0);
    if (cats.length >= COORDINATED_MIN_CATEGORIES) raw += COORDINATED_BONUS;
    const domain = e.script.startsWith('inline:') ? pageSite : siteOf(e.script);
    return {
      script: e.script,
      domain,
      thirdParty: !!domain && domain !== pageSite,
      cats,
      calls: e.calls,
      confidence: Math.min(1, raw / 60)
    };
  }).sort((a, b) => b.confidence - a.confidence);
}

export function scorePage(apis, scripts) {
  const active = activeCategories(apis);
  const cats = Object.keys(active);
  let score = cats.reduce((s, c) => s + CATEGORIES[c].weight, 0);
  const coordinated = scripts.some(s => s.cats.length >= COORDINATED_MIN_CATEGORIES);
  if (coordinated) score += COORDINATED_BONUS;
  score = Math.min(100, score);
  const level = score === 0 ? 'none' : score < 20 ? 'low' : score < 45 ? 'moderate' : score < 70 ? 'likely' : 'aggressive';
  return { score, level, coordinated, categories: cats };
}

export const LEVEL_TEXT = {
  none: 'No fingerprinting seen',
  low: 'Light probing — probably harmless',
  moderate: 'Some fingerprinting signals',
  likely: 'Likely fingerprinting your device',
  aggressive: 'Aggressive device fingerprinting'
};

// Requests made shortly after probing started are candidate destinations
// for the collected fingerprint.
export function correlateDestinations(requests, firstProbeAt, lastProbeAt, pageSite, siteOf) {
  if (!firstProbeAt) return [];
  const hosts = {};
  for (const r of requests) {
    if (r.t < firstProbeAt - 500 || r.t > lastProbeAt + 15000) continue;
    const h = (hosts[r.host] ||= { host: r.host, count: 0, bytes: 0, thirdParty: siteOf('https://' + r.host + '/') !== pageSite, types: new Set() });
    h.count++;
    h.bytes += r.bytes || 0;
    h.types.add(r.type);
  }
  return Object.values(hosts)
    .map(h => ({ ...h, types: [...h.types] }))
    .sort((a, b) => b.bytes - a.bytes || b.count - a.count);
}

export function explain(result, scripts, destinations) {
  const reasons = [];
  const top = scripts[0];
  if (result.coordinated && top) {
    reasons.push(`One script read ${top.cats.length} different device traits in a single page load — a classic fingerprinting pattern`);
  }
  const third = destinations.filter(d => d.thirdParty);
  if (third.length) reasons.push(`Data sent to third parties right after probing: ${third.slice(0, 3).map(d => d.host).join(', ')}`);
  for (const c of result.categories) reasons.push(CATEGORIES[c].label);
  return reasons;
}
