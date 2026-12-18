// Retargeting protection: the "pixels" shops embed for ad platforms, the click
// IDs added to ad links, and the platform domains that must never be blocked
// wholesale (blocking them would break embeds and logins on other sites).

// Each vendor's tracking endpoints, as declarativeNetRequest filters.
//   urlFilter syntax: "||" = domain anchor, "^" = separator, "*" = wildcard.
export const PIXEL_VENDORS = [
  { id: 'meta', name: 'Meta (Facebook, Instagram)', filters: [
    { urlFilter: '||facebook.com/tr^' },
    { urlFilter: '||connect.facebook.net^*/fbevents.js' },
    { urlFilter: '||connect.facebook.net/signals/' }
  ] },
  { id: 'google', name: 'Google Ads & Analytics', filters: [
    { urlFilter: '||doubleclick.net^' },
    { urlFilter: '||googleadservices.com^' },
    { urlFilter: '||googlesyndication.com^' },
    { urlFilter: '||googletagmanager.com/gtag/js' },
    { urlFilter: '||google-analytics.com^' },
    { urlFilter: '||analytics.google.com/g/collect' },
    { regexFilter: '^https?://(www\\.)?google\\.[a-z]{2,3}(\\.[a-z]{2})?/(pagead|ads)/' }
  ] },
  { id: 'tiktok', name: 'TikTok', filters: [{ urlFilter: '||analytics.tiktok.com^' }] },
  { id: 'microsoft', name: 'Microsoft (Bing Ads)', filters: [{ urlFilter: '||bat.bing.com^' }] },
  { id: 'linkedin', name: 'LinkedIn', filters: [
    { urlFilter: '||px.ads.linkedin.com^' },
    { urlFilter: '||dc.ads.linkedin.com^' },
    { urlFilter: '||snap.licdn.com/li.lms-analytics/' }
  ] },
  { id: 'pinterest', name: 'Pinterest', filters: [{ urlFilter: '||ct.pinterest.com^' }, { urlFilter: '||s.pinimg.com/ct/' }] },
  { id: 'snap', name: 'Snapchat', filters: [{ urlFilter: '||tr.snapchat.com^' }, { urlFilter: '||sc-static.net/scevent.min.js' }] },
  { id: 'x', name: 'X (Twitter)', filters: [
    { urlFilter: '||ads-twitter.com^' },
    { urlFilter: '||analytics.twitter.com^' },
    { urlFilter: '||t.co/i/adsct' },
    { urlFilter: '||t.co/1/i/adsct' }
  ] },
  { id: 'reddit', name: 'Reddit', filters: [
    { urlFilter: '||alb.reddit.com^' },
    { urlFilter: '||pixel-config.reddit.com^' },
    { urlFilter: '||redditstatic.com/ads/' }
  ] },
  { id: 'amazon', name: 'Amazon Ads', filters: [{ urlFilter: '||amazon-adsystem.com^' }] },
  { id: 'criteo', name: 'Criteo', filters: [{ urlFilter: '||criteo.com^' }, { urlFilter: '||criteo.net^' }] }
];

export const VENDOR_NAMES = Object.fromEntries([
  ...PIXEL_VENDORS.map(v => [v.id, v.name]),
  ['adnetwork', 'Other ad networks'],
  ['fingerprinter', 'Known fingerprinters'],
  ['learned', 'Trackers you blocked']
]);

// Platform domains on the advertising list that also serve normal content.
// They are never blocked wholesale; their tracking endpoints above still are.
export const NEVER_BLOCK_DOMAINS = Object.freeze([
  'tiktok.com', 'snapchat.com', 'redditstatic.com', 'disqus.com', 'disquscdn.com',
  'ebay.com', 'quora.com', 'opera.com', 'yahoo.co.jp', 'sc-static.net'
]);

// Per-person identifiers added to ad links. Removing them stops the shop and
// the ad platform tying your visit back to the ad you clicked.
export const CLICK_ID_PARAMS = Object.freeze([
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'ttclid', 'twclid',
  'li_fat_id', 'igshid', 'epik', 'sccid', 'ScCid', 'rdt_cid', 'yclid', 'mc_eid',
  '_hsenc', '_hsmi', 'mkt_tok', 'oly_enc_id', 'oly_anon_id', 'vero_id', 'wickedid', '_kx'
]);
// Campaign tags: not personal, but optional to strip.
export const UTM_PARAMS = Object.freeze(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id']);

export function paramsToStrip(includeUtm) {
  return includeUtm ? [...CLICK_ID_PARAMS, ...UTM_PARAMS] : [...CLICK_ID_PARAMS];
}

const escapeRe = (s) => s.replace(/[.+?${}()|[\]\\]/g, '\\$&');

// RE2-compatible filter that matches a URL carrying any of these parameters.
export function clickIdRegex(params) {
  return `[?&](${params.map(escapeRe).join('|')})=`;
}

// Redirect rules that strip the parameters. Chrome caps each compiled regex at
// 2 KB, so the names are split across several small, case-sensitive rules
// (parameter names are case-sensitive, so that's also the correct matching).
export const CLICK_ID_CHUNK = 8;
export function clickIdRules(firstId, params, { trusted = [] } = {}) {
  const rules = [];
  for (let i = 0; i < params.length; i += CLICK_ID_CHUNK) {
    rules.push({
      id: firstId + rules.length,
      priority: 2,
      action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: [...params] } } } },
      condition: {
        regexFilter: clickIdRegex(params.slice(i, i + CLICK_ID_CHUNK)),
        isUrlFilterCaseSensitive: true,
        resourceTypes: ['main_frame', 'sub_frame'],
        ...(trusted.length ? { excludedRequestDomains: trusted } : {})
      }
    });
  }
  return rules;
}

// Which tracking parameters does a URL carry?
export function findClickIds(url, params) {
  let u;
  try { u = new URL(url); } catch { return []; }
  const set = new Set(params);
  return [...new Set([...u.searchParams.keys()].filter(k => set.has(k)))];
}

// Converts a declarativeNetRequest urlFilter to a JS RegExp so blocked
// requests can be attributed to a vendor.
export function urlFilterToRegExp(filter) {
  let s = filter;
  let prefix = '';
  if (s.startsWith('||')) { prefix = '^[a-z][a-z0-9+.-]*://([^/?#]*\\.)?'; s = s.slice(2); }
  else if (s.startsWith('|')) { prefix = '^'; s = s.slice(1); }
  let body = '';
  for (const ch of s) {
    if (ch === '*') body += '.*';
    else if (ch === '^') body += '(?:[/?&=:#]|$)';
    else body += escapeRe(ch);
  }
  // eslint-disable-next-line security/detect-non-literal-regexp -- built only from the constant PIXEL_VENDORS table, with every character escaped
  return new RegExp(prefix + body, 'i');
}

const MATCHERS = PIXEL_VENDORS.flatMap(v => v.filters.map(f => ({
  vendor: v.id,
  // eslint-disable-next-line security/detect-non-literal-regexp -- constant filters from PIXEL_VENDORS above
  re: f.regexFilter ? new RegExp(f.regexFilter, 'i') : urlFilterToRegExp(f.urlFilter)
})));

export function pixelVendorFor(url) {
  for (const m of MATCHERS) if (m.re.test(url)) return m.vendor;
  return null;
}

// Builds the block rules for the pixel endpoints, starting at firstId.
export function pixelRules(firstId, { trusted = [] } = {}) {
  const except = trusted.length ? { excludedInitiatorDomains: trusted } : {};
  const resourceTypes = ['script', 'image', 'xmlhttprequest', 'ping', 'sub_frame'];
  let id = firstId;
  return PIXEL_VENDORS.flatMap(v => v.filters.map(f => ({
    id: id++,
    priority: 1,
    action: { type: 'block' },
    condition: { ...f, domainType: 'thirdParty', resourceTypes, ...except }
  })));
}
