export const DEFAULTS = Object.freeze({
  defaultMode: 'protect',      // 'protect' | 'observe'
  autoBlock: false,            // auto-block learned third-party fingerprinters
  autoBlockThreshold: 2,       // ...once seen fingerprinting on this many sites
  listBlocking: 'invasive',    // block known fingerprinters from lists: 'off' | 'invasive' | 'all'
  blockWebRTCLeak: true,       // stop WebRTC exposing local IPs
  blockAdPixels: true,         // block Meta/Google/TikTok/... retargeting pixels on other sites
  blockAdNetworks: true,       // block ad-network domains from Disconnect's advertising list
  stripClickIds: true,         // remove fbclid, gclid, ttclid... from links you open
  stripUtm: false,             // also remove utm_* campaign tags
  blockThirdPartyCookies: true,
  allowedDomains: [],          // never block these (fixes for sites that break)
  updateRepo: 'nerdcules/fingerprint-guard', // GitHub owner/repo for code + your own list
  updateBranch: 'main',
  updateChannel: 'release',   // 'release': tagged, CI-tested releases | 'main': every commit
  autoReload: true,            // reload onto new code once the updater has pulled it
  sites: {},                   // { 'example.com': 'protect' | 'observe' }
  blocked: [],                 // domains whose scripts are blocked (third-party only)
  learned: {}                  // { domain: { sites: [...], hits, lastSeen } }
});

export async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...structuredClone(DEFAULTS), ...stored };
}

export async function saveSettings(patch) {
  await chrome.storage.local.set(patch);
}

export function modeFor(settings, site) {
  return settings.sites[site] || settings.defaultMode;
}
