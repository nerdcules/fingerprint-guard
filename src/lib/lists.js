// Known-fingerprinter lists that refresh themselves.
// Sources: Disconnect's tracker list (the same one Firefox uses to block
// fingerprinters) plus your own curated list in your GitHub repo.
import { registrableDomain } from './domain.js';
import { sanitizeDomainList, isValidRepo, isValidBranch } from './validate.js';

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
  return { invasive: sanitizeDomainList(invasive), general: sanitizeDomainList(collect('FingerprintingGeneral')) };
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

export async function loadBundledLists() {
  const snap = await fetchJson(chrome.runtime.getURL('lists/disconnect-fingerprinting.json'));
  return {
    invasive: snap.invasive, general: snap.general, repo: [],
    updatedAt: 0, snapshot: snap.snapshot, source: 'bundled snapshot', errors: {}
  };
}

export async function getLists() {
  const { lists } = await chrome.storage.local.get('lists');
  if (lists && lists.invasive) return lists;
  const bundled = await loadBundledLists();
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
