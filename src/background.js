import { getSettings, saveSettings, modeFor } from './lib/settings.js';
import { siteOf, hostOf, sitePatterns, registrableDomain } from './lib/domain.js';
import { classifyScripts, scorePage, correlateDestinations, explain, LEVEL_TEXT, CATEGORIES } from './lib/score.js';
import { getLists, updateLists, makeMatcher, domainsToBlock } from './lib/lists.js';
import { checkForUpdates } from './lib/updater.js';
import { upsertVisit } from './lib/history.js';
import { sanitizeEvents, sanitizeDomainList, isValidDomain, isValidSite } from './lib/validate.js';

const SEED_FILES = 256;  // src/content/seeds/b-000.js … b-255.js
const SEED_PICKS = 8;    // 8 distinct picks ≈ 2^63 possible session keys
const LEVEL_COLOURS = { none: '#6b7280', low: '#16a34a', moderate: '#ca8a04', likely: '#ea580c', aggressive: '#dc2626' };
const LIST_REFRESH_MIN = 24 * 60;
const UPDATE_CHECK_MIN = 15;              // disk check (cheap)
const REMOTE_CHECK_MS = 6 * 3600 * 1000;  // GitHub check

// ---------------------------------------------------------------------------
// Content-script registration: decides, per site, which mode the page hooks
// run in, synchronously at document_start.
// ---------------------------------------------------------------------------
async function syncContentScripts({ newSeed = false } = {}) {
  const s = await getSettings();
  let { seedPick } = await chrome.storage.session.get('seedPick');
  if (newSeed || !Array.isArray(seedPick) || seedPick.length !== SEED_PICKS) {
    const picks = new Set();
    const rnd = new Uint32Array(1);
    while (picks.size < SEED_PICKS) { crypto.getRandomValues(rnd); picks.add(rnd[0] % SEED_FILES); }
    seedPick = [...picks];
    await chrome.storage.session.set({ seedPick });
  }
  const seedFiles = seedPick.map(i => `src/content/seeds/b-${String(i).padStart(3, '0')}.js`);
  const flag = (m) => (m === 'observe' ? 'src/content/flag-observe.js' : 'src/content/flag-protect.js');
  const base = { runAt: 'document_start', allFrames: true, world: 'MAIN', matchOriginAsFallback: true, persistAcrossSessions: true };

  const bySite = { protect: [], observe: [] };
  for (const [site, m] of Object.entries(s.sites)) if (bySite[m]) bySite[m].push(...sitePatterns(site));

  const scripts = [{
    ...base,
    id: 'fpg-default',
    matches: ['<all_urls>'],
    excludeMatches: [...bySite.protect, ...bySite.observe],
    js: [...seedFiles, flag(s.defaultMode), 'src/content/injected.js']
  }];
  for (const m of ['protect', 'observe']) {
    if (bySite[m].length) scripts.push({ ...base, id: `fpg-${m}`, matches: bySite[m], js: [...seedFiles, flag(m), 'src/content/injected.js'] });
  }
  if (!scripts[0].excludeMatches.length) delete scripts[0].excludeMatches;

  await chrome.scripting.unregisterContentScripts().catch(() => {});
  await chrome.scripting.registerContentScripts(scripts);
}

// Rule 1: known fingerprinters from the lists. Rules 2+: learned/manual blocks.
async function syncBlockRules() {
  const s = await getSettings();
  const lists = await getLists();
  const trusted = Object.entries(s.sites).filter(([, m]) => m === 'observe').map(([d]) => d).filter(isValidSite);
  const except = trusted.length ? { excludedInitiatorDomains: trusted } : {};
  const types = ['script', 'xmlhttprequest', 'ping', 'sub_frame'];
  const addRules = [];
  const listDomains = sanitizeDomainList(domainsToBlock(lists, s.listBlocking));
  if (listDomains.length) {
    addRules.push({ id: 1, priority: 1, action: { type: 'block' }, condition: { requestDomains: listDomains, domainType: 'thirdParty', resourceTypes: types, ...except } });
  }
  sanitizeDomainList(s.blocked).forEach((domain, i) => addRules.push({
    id: i + 2, priority: 1, action: { type: 'block' },
    condition: { requestDomains: [domain], domainType: 'thirdParty', resourceTypes: types, ...except }
  }));
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: existing.map(r => r.id), addRules });
}

async function syncWebRTC() {
  const s = await getSettings();
  try {
    await chrome.privacy.network.webRTCIPHandlingPolicy.set({ value: s.blockWebRTCLeak ? 'disable_non_proxied_udp' : 'default' });
  } catch { /* not supported in this browser */ }
}

async function syncAll(opts) {
  await Promise.all([syncContentScripts(opts), syncBlockRules(), syncWebRTC()]);
}

// ---------------------------------------------------------------------------
// Self-updating: tracker lists daily, code via the on-disk updater.
// ---------------------------------------------------------------------------
let matcher = () => null;
async function refreshMatcher() { matcher = makeMatcher(await getLists()); }
const ready = refreshMatcher();

async function refreshLists() {
  const s = await getSettings();
  await updateLists(s.updateRepo, s.updateBranch);
  await refreshMatcher();
  await syncBlockRules();
}

async function runUpdateCheck({ forceRemote = false } = {}) {
  const s = await getSettings();
  const { updateStatus = {} } = await chrome.storage.local.get('updateStatus');
  const remote = forceRemote || !updateStatus.remoteCheckedAt || Date.now() - updateStatus.remoteCheckedAt > REMOTE_CHECK_MS;
  return checkForUpdates(s, { remote });
}

function scheduleAlarms() {
  chrome.alarms.create('fpg-lists', { delayInMinutes: 1, periodInMinutes: LIST_REFRESH_MIN });
  chrome.alarms.create('fpg-update', { delayInMinutes: 1, periodInMinutes: UPDATE_CHECK_MIN });
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'fpg-lists') refreshLists().catch(() => {});
  if (a.name === 'fpg-update') runUpdateCheck().catch(() => {});
});

chrome.runtime.onInstalled.addListener(async (details) => {
  await getLists();
  await refreshMatcher();
  await syncAll({ newSeed: details.reason === 'install' });
  scheduleAlarms();
  if (details.reason === 'update') {
    const { updateStatus = {} } = await chrome.storage.local.get('updateStatus');
    const v = chrome.runtime.getManifest().version;
    await chrome.storage.local.set({ updateStatus: { ...updateStatus, running: v, onDisk: v, lastUpdatedTo: v, lastUpdatedAt: Date.now(), reloadPending: false } });
  }
});
chrome.runtime.onStartup.addListener(async () => {
  await syncAll({ newSeed: true }); // fresh noise every browser session
  scheduleAlarms();
  runUpdateCheck().catch(() => {});
});

// ---------------------------------------------------------------------------
// Per-tab state
// ---------------------------------------------------------------------------
const tabs = new Map();
const saveTimers = new Map();
const historyTimers = new Map();

function freshState(url) {
  return { url, site: siteOf(url), visitId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, startedAt: Date.now(), apis: {}, requests: [], loadedScripts: [], firstProbeAt: 0, lastProbeAt: 0, mode: null };
}

async function getTab(tabId) {
  if (tabs.has(tabId)) return tabs.get(tabId);
  const key = `tab:${tabId}`;
  const stored = (await chrome.storage.session.get(key))[key];
  const st = stored || freshState('');
  tabs.set(tabId, st);
  return st;
}

function persistTab(tabId) {
  clearTimeout(saveTimers.get(tabId));
  saveTimers.set(tabId, setTimeout(() => {
    const st = tabs.get(tabId);
    if (st) chrome.storage.session.set({ [`tab:${tabId}`]: st }).catch(() => {});
  }, 500));
}

function resetTab(tabId, url) {
  const st = freshState(url);
  tabs.set(tabId, st);
  // The mode is decided by our own registration at navigation time, never by
  // what a page claims (pages can forge events).
  getSettings().then(s => { st.mode = modeFor(s, st.site); persistTab(tabId); }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  persistTab(tabId);
  recordVisitSoon(tabId);
  return st;
}

chrome.tabs.onRemoved.addListener((tabId) => {
  tabs.delete(tabId);
  chrome.storage.session.remove(`tab:${tabId}`).catch(() => {});
});

function analyse(st) {
  const scripts = classifyScripts(st.apis, st.site, siteOf).map(s => {
    const host = s.script.startsWith('inline:') ? '' : hostOf(s.script);
    // A page can forge events, so only trust attributions to scripts we saw it load.
    const verified = s.script.startsWith('inline:') || (st.loadedScripts || []).includes(s.script);
    return { ...s, verified, known: s.thirdParty && verified ? matcher(host) : null };
  });
  const result = scorePage(st.apis, scripts);
  const destinations = correlateDestinations(st.requests, st.firstProbeAt, st.lastProbeAt, st.site, siteOf)
    .map(d => ({ ...d, known: d.thirdParty ? matcher(d.host) : null }));
  const reasons = explain(result, scripts, destinations);
  const knownHit = scripts.find(s => s.known);
  if (knownHit) reasons.unshift(`${knownHit.domain} is on a public list of known fingerprinters`);
  return { ...result, scripts, destinations, reasons };
}

function recordVisitSoon(tabId) {
  clearTimeout(historyTimers.get(tabId));
  historyTimers.set(tabId, setTimeout(() => {
    const st = tabs.get(tabId);
    if (!st || !/^https?:/.test(st.url || '') || !st.site) return;
    const a = analyse(st);
    upsertVisit({
      id: st.visitId, t: st.startedAt, site: st.site, score: a.score, level: a.level,
      cats: a.categories, mode: st.mode,
      fp: a.scripts.filter(s => s.thirdParty && s.verified && (s.confidence >= 0.7 || s.known)).map(s => ({ domain: s.domain, known: s.known })),
      dests: a.destinations.filter(d => d.thirdParty).map(d => d.host).slice(0, 20)
    });
  }, 2000));
}

async function updateBadge(tabId, st) {
  const a = analyse(st);
  await chrome.action.setBadgeText({ tabId, text: a.score ? String(a.score) : '' }).catch(() => {});
  await chrome.action.setBadgeBackgroundColor({ tabId, color: LEVEL_COLOURS[a.level] }).catch(() => {});
  await chrome.action.setTitle({ tabId, title: `Fingerprint Guard — ${LEVEL_TEXT[a.level]}${st.mode ? ` (${st.mode})` : ''}` }).catch(() => {});
  return a;
}

// ---------------------------------------------------------------------------
// Learning: remember third-party scripts that fingerprint, and optionally block
// them once caught on enough different sites.
// ---------------------------------------------------------------------------
async function learn(st, culprits) {
  culprits = culprits.filter(s => s.thirdParty && s.verified && isValidDomain(s.domain));
  if (!culprits.length) return;
  const s = await getSettings();
  let changedBlocks = false;
  for (const c of culprits) {
    const rec = (s.learned[c.domain] ||= { sites: [], hits: 0, lastSeen: 0 });
    if (!rec.sites.includes(st.site) && rec.sites.length < 100) rec.sites.push(st.site);
    rec.hits++;
    rec.lastSeen = Date.now();
    if (c.known) rec.known = c.known;
    const trusted = s.sites[st.site] === 'observe';
    if (s.autoBlock && !trusted && rec.sites.length >= s.autoBlockThreshold && !s.blocked.includes(c.domain)) {
      s.blocked.push(c.domain);
      changedBlocks = true;
    }
  }
  await saveSettings({ learned: s.learned, blocked: s.blocked });
  if (changedBlocks) await syncBlockRules();
}

const learnedScripts = new Map(); // tabId -> Set of script URLs already counted this page load

const EXTENSION_ORIGIN = new URL(chrome.runtime.getURL('')).origin;
// Privileged requests may only come from the extension's own pages (popup,
// dashboard, settings), never from a content script running inside a website.
const fromExtensionPage = (sender) => sender.id === chrome.runtime.id && (sender.origin === EXTENSION_ORIGIN || (sender.url || '').startsWith(EXTENSION_ORIGIN + '/'));
const fromContentScript = (sender) => sender.id === chrome.runtime.id && !!sender.tab && !fromExtensionPage(sender);
const PRIVILEGED = new Set(['get-tab', 'set-site-mode', 'block-domain', 'unblock-domain', 'settings-changed', 'update-lists-now', 'check-updates-now', 'reload-extension']);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;
  if (msg.type === 'fp-events' ? !fromContentScript(sender) : !(PRIVILEGED.has(msg.type) && fromExtensionPage(sender))) {
    sendResponse({ ok: false, error: 'forbidden' });
    return false;
  }
  (async () => {
    await ready;
    if (msg.type === 'fp-events') {
      const tabId = sender.tab.id;
      let frameOrigin = sender.origin;
      if (!frameOrigin) { try { frameOrigin = new URL(sender.url).origin; } catch { frameOrigin = ''; } }
      const events = sanitizeEvents(msg.events, frameOrigin);
      if (!events.length) { sendResponse({ ok: true }); return; }
      const st = await getTab(tabId);
      if (!st.url && sender.tab.url) { st.url = sender.tab.url; st.site = siteOf(sender.tab.url); }
      for (const e of events) {
        if (!CATEGORIES[e.cat]) continue;
        const rec = (st.apis[e.api] ||= { cat: e.cat, n: 0, scripts: [], distinctFonts: 0 });
        rec.n += e.n;
        rec.distinctFonts = Math.max(rec.distinctFonts, e.distinctFonts || 0);
        for (const sc of e.scripts) if (!rec.scripts.includes(sc) && rec.scripts.length < 10) rec.scripts.push(sc);
      }
      const now = Date.now();
      const t = Number.isFinite(msg.t) && msg.t <= now && msg.t > now - 3600000 ? msg.t : now;
      st.firstProbeAt = st.firstProbeAt ? Math.min(st.firstProbeAt, t) : t;
      st.lastProbeAt = Math.max(st.lastProbeAt, Date.now());
      persistTab(tabId);
      recordVisitSoon(tabId);
      const analysis = await updateBadge(tabId, st);
      const done = learnedScripts.get(tabId) || new Set();
      learnedScripts.set(tabId, done);
      const fresh = analysis.scripts.filter(x => x.verified && !done.has(x.script) && (x.confidence >= 0.7 || (x.known && x.confidence >= 0.3)));
      if (fresh.length) {
        fresh.forEach(x => done.add(x.script));
        await learn(st, fresh);
      }
      sendResponse({ ok: true });
    } else if (msg.type === 'get-tab') {
      const st = await getTab(msg.tabId);
      const s = await getSettings();
      const { updateStatus = {} } = await chrome.storage.local.get('updateStatus');
      sendResponse({
        site: st.site, url: st.url, mode: st.mode,
        configuredMode: s.sites[st.site] || null,
        effectiveMode: modeFor(s, st.site),
        defaultMode: s.defaultMode,
        blocked: s.blocked,
        analysis: analyse(st),
        apis: st.apis,
        levelText: LEVEL_TEXT,
        updateAvailable: !!updateStatus.updateAvailable
      });
    } else if (msg.type === 'set-site-mode') {
      if (!isValidSite(msg.site) || ![null, 'protect', 'observe'].includes(msg.mode ?? null)) { sendResponse({ ok: false, error: 'invalid' }); return; }
      const s = await getSettings();
      if (msg.mode) s.sites[msg.site] = msg.mode; else delete s.sites[msg.site];
      await saveSettings({ sites: s.sites });
      await syncContentScripts();
      await syncBlockRules();
      sendResponse({ ok: true });
    } else if (msg.type === 'block-domain' || msg.type === 'unblock-domain') {
      const s = await getSettings();
      const d = registrableDomain(String(msg.domain || ''));
      if (!isValidDomain(d)) { sendResponse({ ok: false, error: 'invalid domain' }); return; }
      s.blocked = s.blocked.filter(x => x !== d);
      if (msg.type === 'block-domain') s.blocked.push(d);
      await saveSettings({ blocked: s.blocked });
      await syncBlockRules();
      sendResponse({ ok: true });
    } else if (msg.type === 'settings-changed') {
      await syncAll();
      sendResponse({ ok: true });
    } else if (msg.type === 'update-lists-now') {
      await refreshLists();
      sendResponse({ ok: true, lists: await getLists() });
    } else if (msg.type === 'check-updates-now') {
      sendResponse({ ok: true, status: await runUpdateCheck({ forceRemote: true }) });
    } else if (msg.type === 'reload-extension') {
      sendResponse({ ok: true });
      setTimeout(() => chrome.runtime.reload(), 100);
    }
  })().catch(err => sendResponse({ ok: false, error: String(err) }));
  return true;
});

// ---------------------------------------------------------------------------
// Network observation: record outgoing requests so we can show where data went
// after a page started probing. Observe-only; nothing is blocked here.
// ---------------------------------------------------------------------------
const SEND_TYPES = new Set(['xmlhttprequest', 'ping', 'beacon', 'websocket']);

function bodySize(details) {
  const b = details.requestBody;
  if (!b) return 0;
  if (b.raw) return b.raw.reduce((n, part) => n + (part.bytes ? part.bytes.byteLength : 0), 0);
  if (b.formData) return JSON.stringify(b.formData).length;
  return 0;
}

chrome.webRequest.onBeforeRequest.addListener((d) => {
  if (d.tabId < 0) return;
  if (d.type === 'main_frame') {
    resetTab(d.tabId, d.url);
    learnedScripts.delete(d.tabId);
    return;
  }
  if (d.type === 'script') {
    let ref = null;
    try { const u = new URL(d.url); ref = u.origin + u.pathname; } catch { /* ignore */ }
    if (ref) getTab(d.tabId).then(st => {
      st.loadedScripts ||= [];
      if (!st.loadedScripts.includes(ref)) { if (st.loadedScripts.length >= 400) st.loadedScripts.shift(); st.loadedScripts.push(ref); persistTab(d.tabId); }
    });
    return;
  }
  const looksLikeSend = d.method === 'POST' || SEND_TYPES.has(d.type) || (d.type === 'image' && d.url.length > 300);
  if (!looksLikeSend) return;
  getTab(d.tabId).then(st => {
    if (st.requests.length >= 300) st.requests.shift();
    st.requests.push({ host: hostOf(d.url), type: d.type, method: d.method, t: Math.round(d.timeStamp), bytes: bodySize(d) + (d.method === 'GET' ? d.url.length : 0) });
    persistTab(d.tabId);
    if (st.firstProbeAt) { updateBadge(d.tabId, st); recordVisitSoon(d.tabId); }
  });
}, { urls: ['<all_urls>'] }, ['requestBody']);
