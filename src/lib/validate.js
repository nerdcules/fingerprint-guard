// Input validation for everything that crosses a trust boundary:
//   - events relayed from web pages (a page can forge them),
//   - lists downloaded from the network,
//   - settings that end up inside URLs or links.

// The only API names the page hooks report, with their categories.
export const KNOWN_APIS = Object.freeze({
  'canvas.toDataURL': 'canvas', 'canvas.toBlob': 'canvas', 'canvas.getImageData': 'canvas',
  'offscreen.getImageData': 'canvas', 'offscreen.convertToBlob': 'canvas', 'webgl.readPixels': 'canvas',
  'fonts.measureText': 'fonts', 'fonts.check': 'fonts',
  'webgl.unmaskedRenderer': 'webgl', 'webgl.debugRendererInfo': 'webgl',
  'webgl.getParameter': 'webgl-params', 'webgl.supportedExtensions': 'webgl-params',
  'audio.offlineRender': 'audio', 'audio.frequencyData': 'audio',
  'nav.hardwareConcurrency': 'hardware', 'nav.deviceMemory': 'hardware',
  'nav.plugins': 'navigator', 'nav.mimeTypes': 'navigator', 'nav.platform': 'navigator', 'nav.languages': 'navigator',
  'uach.highEntropy': 'uach', 'battery': 'battery',
  'screen.avail': 'screen', 'screen.colorDepth': 'screen',
  'media.enumerateDevices': 'media', 'permissions.query': 'permissions', 'webrtc.peerConnection': 'webrtc'
});

const MAX_URL = 2048;
const clampInt = (v, max) => (Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0);

// A script attribution is either an http(s) URL (no query string, bounded
// length) or "inline:<origin>" for the frame that sent the event.
export function cleanScriptRef(ref, frameOrigin) {
  if (typeof ref !== 'string' || ref.length > MAX_URL) return null;
  if (ref.startsWith('inline:')) return ref === `inline:${frameOrigin}` ? ref : null;
  try {
    const u = new URL(ref);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin + u.pathname;
  } catch { return null; }
}

// Drops anything the real hooks would never send. Returns clean events only.
export function sanitizeEvents(events, frameOrigin) {
  if (!Array.isArray(events)) return [];
  const out = [];
  for (const e of events.slice(0, 50)) {
    if (!e || typeof e !== 'object') continue;
    const cat = Object.prototype.hasOwnProperty.call(KNOWN_APIS, e.api) ? KNOWN_APIS[e.api] : null;
    if (!cat || e.cat !== cat) continue;
    const scripts = [];
    for (const s of Array.isArray(e.scripts) ? e.scripts.slice(0, 10) : []) {
      const c = cleanScriptRef(s, frameOrigin);
      if (c && !scripts.includes(c)) scripts.push(c);
    }
    out.push({ api: e.api, cat, n: clampInt(e.n, 1e6) || 1, scripts, distinctFonts: clampInt(e.distinctFonts, 500) });
  }
  return out;
}

// Hostnames only: lowercase labels, at least one dot, no wildcards or paths.
// eslint-disable-next-line security/detect-unsafe-regex -- labels are '.'-delimited (no overlap) and the lookahead caps input at 253 chars
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
export function isValidDomain(d) {
  return typeof d === 'string' && DOMAIN_RE.test(d);
}

export const MAX_LIST_DOMAINS = 10000;
export function sanitizeDomainList(list) {
  if (!Array.isArray(list)) return [];
  const out = new Set();
  for (const d of list) {
    const v = String(d).trim().toLowerCase();
    if (isValidDomain(v)) out.add(v);
    if (out.size >= MAX_LIST_DOMAINS) break;
  }
  return [...out];
}

// owner/repo and branch names as GitHub allows them, so they can't change the
// host or path of the URLs they're inserted into.
export function isValidRepo(r) {
  return typeof r === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(r) && !r.includes('..');
}
export function isValidBranch(b) {
  return typeof b === 'string' && /^[A-Za-z0-9._/-]{1,100}$/.test(b) && !b.includes('..') && !b.startsWith('/') && !b.endsWith('/');
}

// Only ever link to github.com over https.
export function safeGithubUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && url.hostname === 'github.com' ? url.href : null;
  } catch { return null; }
}

// A "site" as the extension keys it: a registrable domain, localhost, or an IPv4 address.
export function isValidSite(s) {
  if (typeof s !== 'string') return false;
  if (s === 'localhost' || isValidDomain(s)) return true;
  const parts = s.split('.');
  return parts.length === 4 && parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}
