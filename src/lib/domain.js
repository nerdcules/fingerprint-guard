// Approximate registrable-domain ("eTLD+1") logic. A full Public Suffix List
// would be more exact; this covers the common multi-part suffixes.
const MULTI_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'ltd.uk', 'plc.uk', 'me.uk', 'net.uk',
  'nhs.uk', 'police.uk', 'sch.uk', 'mod.uk',
  'com.au', 'net.au', 'org.au', 'gov.au', 'edu.au',
  'co.nz', 'org.nz', 'govt.nz', 'co.jp', 'ne.jp', 'or.jp',
  'com.br', 'com.cn', 'com.mx', 'co.in', 'co.za', 'com.sg', 'com.hk', 'co.kr',
  'github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'web.app',
  'firebaseapp.com', 'herokuapp.com', 'cloudfront.net', 'azurewebsites.net',
  'blogspot.com', 'appspot.com'
]);

export function isIp(host) {
  // eslint-disable-next-line security/detect-unsafe-regex -- fixed repetition counts; no backtracking blow-up
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
}

export function registrableDomain(host) {
  if (!host) return '';
  host = host.toLowerCase().replace(/\.$/, '');
  if (isIp(host)) return host;
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const last2 = parts.slice(-2).join('.');
  if (MULTI_PART_SUFFIXES.has(last2)) return parts.slice(-3).join('.');
  return last2;
}

export function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

export function siteOf(url) {
  return registrableDomain(hostOf(url));
}

// Match patterns for a site and all its subdomains.
export function sitePatterns(site) {
  if (!site) return [];
  if (isIp(site)) return site.includes(':') ? [] : [`*://${site}/*`];
  return [`*://${site}/*`, `*://*.${site}/*`];
}
