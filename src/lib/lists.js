// Known-fingerprinter lists that refresh themselves.
// Sources: Disconnect's tracker list (the same one Firefox uses to block
// fingerprinters) plus your own curated list in your GitHub repo.
import { registrableDomain } from './domain.js';
import { sanitizeDomainList, isValidRepo, isValidBranch } from './validate.js';
import { NEVER_BLOCK_DOMAINS } from './adtracking.js';

export const DISCONNECT_URL = 'https://raw.githubusercontent.com/disconnectme/disconnect-tracking-protection/master/services.json';

export function parseDisconnect(json) {
  const cats = json && json.categories;
  if (!cats) throw new Error('Unexpected Disconnect format');
  const collect = (cat) => {
    const out = new Set();
    for (const entity of cats[cat] || []) {
      for (const sites of Object.values(entity)) {
        for (const domains of Object.values(sites)) {
          if (Array.isArray(domains)) domains.forEach(d => out.add(String(d).toLowerCase()));
        }
      }
    }
    return [...out].sort();
  };
  const invasive = collect('FingerprintingInvasive');
  if (!sanitizeDomainList(invasive).length) throw new Error('Disconnect list has no fingerprinting entries');
  return {
    invasive: sanitizeDomainList(invasive),
    general: sanitizeDomainList(collect('FingerprintingGeneral')),
    advertising: sanitizeDomainList(collect('Advertising'))
  };
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

export async function loadBundledLists() {
  const snap = await fetchJson(chrome.runtime.getURL('lists/disconnect.json'));
  return {
    invasive: snap.invasive, general: snap.general, advertising: snap.advertising || [], repo: [],
    updatedAt: 0, snapshot: snap.snapshot, source: 'bundled snapshot', errors: {}
  };
}

export async function getLists() {
  const { lists } = await chrome.storage.local.get('lists');
  if (lists && lists.invasive && Array.isArray(lists.advertising)) return lists;
  const bundled = await loadBundledLists();
  if (lists && lists.invasive) {
    // Upgrading from v0.2: keep the downloaded lists, add the advertising one.
    const merged = { ...lists, advertising: bundled.advertising };
    await chrome.storage.local.set({ lists: merged });
    return merged;
  }
  await chrome.storage.local.set({ lists: bundled });
  return bundled;
}

export async function updateLists(repo, branch) {
  const current = await getLists();
  const next = { ...current, errors: {} };
  try {
    const d = parseDisconnect(await fetchJson(DISCONNECT_URL));
    next.invasive = d.invasive;
    next.general = d.general;
    if (d.advertising.length) next.advertising = d.advertising;
    next.source = 'Disconnect (live)';
  } catch (e) { next.errors.disconnect = String(e.message || e); }
  if (repo && isValidRepo(repo) && isValidBranch(branch || 'main')) {
    try {
      const own = await fetchJson(`https://raw.githubusercontent.com/${repo}/${branch || 'main'}/lists/fingerprinters.json`);
      next.repo = sanitizeDomainList(own.domains);
    } catch (e) { next.errors.repo = String(e.message || e); }
  }
  next.updatedAt = Date.now();
  await chrome.storage.local.set({ lists: next });
  return next;
}

// Which list (if any) a hostname belongs to. Matches the host or any parent domain.
export function makeMatcher(lists) {
  const map = new Map();
  for (const d of lists.general || []) map.set(d, 'general');
  for (const d of lists.invasive || []) map.set(d, 'invasive');
  for (const d of lists.repo || []) map.set(d, 'yours');
  return (host) => {
    if (!host) return null;
    host = host.toLowerCase();
    const parts = host.split('.');
    for (let i = 0; i < parts.length - 1; i++) {
      const hit = map.get(parts.slice(i).join('.'));
      if (hit) return hit;
    }
    return map.get(registrableDomain(host)) || null;
  };
}

export function domainsToBlock(lists, level) {
  if (level === 'off') return [];
  const out = new Set([...(lists.invasive || []), ...(lists.repo || [])]);
  if (level === 'all') (lists.general || []).forEach(d => out.add(d));
  return sanitizeDomainList([...out]);
}

// Ad-network domains to block wholesale: the advertising list minus platforms
// that also serve normal content, and minus anything you've allowed.
export function adDomainsToBlock(lists, allowed = []) {
  const skip = new Set([...NEVER_BLOCK_DOMAINS, ...allowed]);
  return sanitizeDomainList((lists.advertising || []).filter(d => !skip.has(d)));
}

// Builds a classifier for blocked requests (for counting; null = not ours).
export function makeListClassifier(lists, allowed = []) {
  const ad = new Set(adDomainsToBlock(lists, allowed));
  const fp = new Set([...(lists.invasive || []), ...(lists.general || []), ...(lists.repo || [])]);
  return (host) => {
    if (!host) return null;
    const parts = host.toLowerCase().split('.');
    for (let i = 0; i < parts.length - 1; i++) {
      const d = parts.slice(i).join('.');
      if (fp.has(d)) return 'fingerprinter';
      if (ad.has(d)) return 'adnetwork';
    }
    return null;
  };
}
