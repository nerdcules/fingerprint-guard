import { getHistory, summarise, clearHistory, LEVELS } from '../src/lib/history.js';
import { getSettings } from '../src/lib/settings.js';
import { getLists, domainsToBlock } from '../src/lib/lists.js';
import { safeGithubUrl } from '../src/lib/validate.js';
import { VENDOR_NAMES } from '../src/lib/adtracking.js';

const $ = (id) => document.getElementById(id);
const LEVEL_LABEL = { low: 'Light', moderate: 'Some', likely: 'Likely', aggressive: 'Aggressive' };
const STACK = ['aggressive', 'likely', 'moderate', 'low']; // bottom → top: most severe anchored on the baseline
const KNOWN_LABEL = { invasive: 'known · invasive', general: 'known', yours: 'your list' };
let days = 30;
let summary = null;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e[k] = v;
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
const fmtDay = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const fmtTime = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'never');

// ---------- Shared tooltip ----------
const tip = $('tip');
function showTip(evt, title, rows) {
  tip.replaceChildren(el('div', { class: 't' }, title), ...rows.map(([label, value, colour]) =>
    el('div', { class: 'r' }, el('span', {}, colour ? el('i', { style: `background:${colour}` }) : null, label), el('b', {}, value))));
  tip.style.display = 'block';
  const pad = 14, r = tip.getBoundingClientRect();
  let x = evt.clientX + pad, y = evt.clientY + pad;
  if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - pad;
  if (y + r.height > innerHeight - 8) y = evt.clientY - r.height - pad;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
const hideTip = () => { tip.style.display = 'none'; };

// ---------- Daily stacked bars ----------
function drawDaily() {
  const box = $('dailyChart');
  box.replaceChildren();
  const data = summary.daily;
  const flagged = (d) => LEVELS.reduce((n, l) => n + d[l], 0);
  const max = Math.max(1, ...data.map(flagged));
  if (!data.some(d => d.total)) { box.append(el('div', { class: 'empty-state' }, 'No pages recorded in this period yet — browse normally and check back.')); return; }

  const W = box.clientWidth || 800, H = 220, m = { l: 34, r: 6, t: 8, b: 24 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const y = (v) => m.t + ph - (v / top) * ph;
  const band = pw / data.length;
  const bw = Math.max(2, Math.min(28, band - Math.max(2, band * 0.25)));
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Pages per day that fingerprinted you, by severity' });

  for (let v = 0; v <= top; v += step) {
    svg.append(svgEl('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), style: 'stroke:var(--grid)', 'stroke-width': 1 }));
    const t = svgEl('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }); t.textContent = v; svg.append(t);
  }
  const labelEvery = Math.ceil(data.length / 7);
  data.forEach((d, i) => {
    const cx = m.l + band * i + band / 2;
    if (i % labelEvery === 0 || i === data.length - 1) {
      const t = svgEl('text', { x: cx, y: H - 6, 'text-anchor': 'middle' }); t.textContent = fmtDay(d.day); svg.append(t);
    }
    let base = 0;
    const visible = STACK.filter(l => d[l] > 0);
    visible.forEach((l, idx) => {
      const y0 = y(base), y1 = y(base + d[l]);
      const isTop = idx === visible.length - 1;
      const h = Math.max(1, (y0 - y1) - (isTop ? 0 : 2)); // 2px surface gap between segments
      const yTop = y1 + (isTop ? 0 : 2);
      const r = isTop ? Math.min(4, bw / 2, h) : 0;
      svg.append(svgEl('path', { d: roundedTopRect(cx - bw / 2, isTop ? y1 : yTop, bw, isTop ? y0 - y1 : h, r), style: `fill:var(--lvl-${l})` }));
      base += d[l];
    });
    const hit = svgEl('rect', { x: m.l + band * i, y: m.t, width: band, height: ph, fill: 'transparent' });
    hit.addEventListener('mousemove', (e) => showTip(e, fmtDay(d.day),
      [...STACK.map(l => [LEVEL_LABEL[l], d[l], `var(--lvl-${l})`]), ['Pages analysed', d.total]]));
    hit.addEventListener('mouseleave', hideTip);
    svg.append(hit);
  });
  box.append(svg);
}

function niceStep(max) {
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / pow;
  return Math.max(1, (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow);
}
function roundedTopRect(x, y, w, h, r) {
  if (h <= 0) return '';
  r = Math.min(r, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function renderLegend() {
  $('dailyLegend').replaceChildren(...STACK.slice().reverse().map(l => el('span', {}, el('i', { style: `background:var(--lvl-${l})` }), LEVEL_LABEL[l])));
}

function renderDailyTable() {
  const rows = summary.daily.slice().reverse();
  $('dailyTable').replaceChildren(el('table', { class: 'data' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Day'), ...STACK.map(l => el('th', { class: 'num' }, LEVEL_LABEL[l])), el('th', { class: 'num' }, 'Pages analysed'))),
    el('tbody', {}, ...rows.map(d => el('tr', {}, el('td', {}, fmtDay(d.day)), ...STACK.map(l => el('td', { class: 'num' }, d[l])), el('td', { class: 'num' }, d.total))))));
}

// ---------- Horizontal bar lists ----------
function barList(container, items, { value, max, label, extra, tipRows, empty, cls = '' }) {
  container.className = 'bars ' + cls;
  if (!items.length) { container.replaceChildren(el('div', { class: 'empty-state' }, empty)); return; }
  container.replaceChildren(...items.map(it => {
    const row = el('div', { class: 'bar-row' },
      el('span', { class: 'name', title: label(it) }, label(it)),
      el('div', { class: 'bar-track' }, el('div', { class: 'bar-fill', style: `width:${Math.max(1, (value(it) / max) * 100)}%` })),
      el('span', { class: 'val' }, String(value(it)), ...(extra ? extra(it) : [])));
    row.addEventListener('mousemove', (e) => showTip(e, label(it), tipRows(it)));
    row.addEventListener('mouseleave', hideTip);
    return row;
  }));
}

async function render() {
  const [history, settings, lists, { updateStatus = {}, ruleStatus = {} }] = await Promise.all([
    getHistory(), getSettings(), getLists(), chrome.storage.local.get(['updateStatus', 'ruleStatus'])
  ]);
  summary = summarise(history, days);

  $('kVisits').textContent = summary.visits.toLocaleString();
  $('kPct').textContent = summary.visits ? summary.fingerprintedPct + '%' : '–';
  $('kAds').textContent = summary.adsBlocked.toLocaleString();
  $('kClickIds').textContent = summary.clickIds.toLocaleString();

  const vmax = Math.max(1, ...summary.adVendors.map(v => v.count));
  barList($('adVendors'), summary.adVendors.slice(0, 12), {
    value: v => v.count, max: vmax, label: v => VENDOR_NAMES[v.vendor] || v.vendor, cls: 'val-narrow',
    tipRows: v => [['Requests blocked', v.count.toLocaleString()], ['Share of all blocks', `${Math.round((v.count / Math.max(1, summary.adsBlocked)) * 100)}%`]],
    empty: 'Nothing blocked in this period yet.'
  });

  renderLegend();
  drawDaily();
  if (!$('dailyTable').hidden) renderDailyTable();

  barList($('worstSites'), summary.worstSites.slice().sort((a, b) => b.avg - a.avg || b.visits - a.visits).slice(0, 10), {
    value: s => s.avg, max: 100, label: s => s.site, cls: 'val-narrow',
    extra: s => s.mode === 'observe' ? [el('span', { class: 'tag' }, 'trusted')] : [],
    tipRows: s => [['Average score', s.avg], ['Highest score', s.max], ['Visits', s.visits], ['Mode', s.mode === 'observe' ? 'Trusted' : 'Protected']],
    empty: 'No fingerprinting recorded yet.'
  });

  const tmax = Math.max(1, ...summary.trackers.map(t => t.count));
  barList($('trackers'), summary.trackers.slice(0, 10), {
    value: t => t.count, max: tmax, label: t => t.domain, cls: 'val-wide',
    extra: t => {
      const blocked = settings.blocked.includes(t.domain) || domainsToBlock(lists, settings.listBlocking).includes(t.domain);
      const tags = [];
      if (t.known) tags.push(el('span', { class: 'tag third' }, KNOWN_LABEL[t.known] || 'known'));
      tags.push(blocked
        ? el('span', { class: 'tag' }, 'blocked')
        : el('button', { class: 'btn', onclick: async () => { await chrome.runtime.sendMessage({ type: 'block-domain', domain: t.domain }); render(); } }, 'Block'));
      return tags;
    },
    tipRows: t => [['Sites', t.count], ...t.sites.slice(0, 5).map(s => ['', s]), ...(t.sites.length > 5 ? [['', `+${t.sites.length - 5} more`]] : [])],
    empty: 'No third-party fingerprinters seen yet.'
  });

  const dests = summary.destinations.slice(0, 15);
  $('dests').replaceChildren(dests.length
    ? el('table', { class: 'data' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Host'), el('th', { class: 'num' }, 'Sites'), el('th', { class: 'num' }, 'Page visits'), el('th', {}, 'Example sites'))),
        el('tbody', {}, ...dests.map(d => el('tr', {},
          el('td', { class: 'mono' }, d.host),
          el('td', { class: 'num' }, d.count),
          el('td', { class: 'num' }, d.visits),
          el('td', { class: 'hint' }, d.sites.slice(0, 3).join(', '))))))
    : el('div', { class: 'empty-state' }, 'No third-party data transfers seen after probing.'));

  // Lists
  $('listInfo').replaceChildren(
    el('dt', {}, 'Source'), el('dd', {}, lists.source || '—'),
    el('dt', {}, 'Invasive'), el('dd', {}, `${(lists.invasive || []).length} domains`),
    el('dt', {}, 'General'), el('dd', {}, `${(lists.general || []).length} domains`),
    el('dt', {}, 'Your list'), el('dd', {}, `${(lists.repo || []).length} domains`),
    el('dt', {}, 'Blocking'), el('dd', {}, { off: 'Off (detect only)', invasive: 'Invasive fingerprinters', all: 'All listed fingerprinters' }[settings.listBlocking]),
    el('dt', {}, 'Updated'), el('dd', {}, lists.updatedAt ? fmtTime(lists.updatedAt) : `Bundled snapshot (${lists.snapshot || '?'})`));
  const errs = Object.entries(lists.errors || {});
  if (ruleStatus.skipped?.length) errs.push(['rules', `${ruleStatus.skipped.length} blocking rule(s) were rejected by the browser: ${ruleStatus.skipped.map(r => r.error).join('; ')}`]);
  $('listErr').textContent = errs.map(([k, v]) => `${k === 'repo' ? 'Your list' : k === 'rules' ? 'Rules' : 'Disconnect'}: ${v}`).join(' · ');

  // Updates
  const running = chrome.runtime.getManifest().version;
  $('versionChip').textContent = 'v' + running;
  $('updInfo').replaceChildren(
    el('dt', {}, 'Running'), el('dd', {}, 'v' + running),
    el('dt', {}, 'On disk'), el('dd', {}, updateStatus.onDisk ? 'v' + updateStatus.onDisk : '—'),
    el('dt', {}, 'Latest on GitHub'), el('dd', {}, updateStatus.remote
      ? (safeGithubUrl(updateStatus.remoteUrl) ? el('a', { href: safeGithubUrl(updateStatus.remoteUrl), target: '_blank', rel: 'noopener noreferrer' }, 'v' + updateStatus.remote) : 'v' + updateStatus.remote)
      : '—'),
    el('dt', {}, 'Channel'), el('dd', {}, settings.updateChannel === 'main' ? 'Every commit' : 'Releases only'),
    el('dt', {}, 'Repo'), el('dd', { class: 'mono' }, settings.updateRepo ? `${settings.updateRepo} (${settings.updateBranch})` : 'not set'),
    el('dt', {}, 'Last checked'), el('dd', {}, fmtTime(updateStatus.checkedAt)),
    el('dt', {}, 'Last updated'), el('dd', {}, updateStatus.lastUpdatedAt ? `${fmtTime(updateStatus.lastUpdatedAt)} → v${updateStatus.lastUpdatedTo}` : '—'));
  $('updErr').textContent = updateStatus.error || (updateStatus.installType && updateStatus.installType !== 'development'
    ? 'Installed from a store: the store handles updates.' : '');

  const banner = $('updateBanner');
  banner.classList.remove('show');
  if (updateStatus.reloadPending) {
    $('updateBannerText').textContent = `New version v${updateStatus.onDisk} has been downloaded.`;
    $('bannerAction').textContent = 'Reload now';
    $('bannerAction').onclick = () => chrome.runtime.sendMessage({ type: 'reload-extension' });
    banner.classList.add('show');
  } else if (updateStatus.updateAvailable) {
    $('updateBannerText').textContent = `Version v${updateStatus.remote} is on GitHub. The updater will fetch it on its next run (or run the updater now).`;
    $('bannerAction').textContent = 'Check again';
    $('bannerAction').onclick = checkNow;
    banner.classList.add('show');
  }
}

async function checkNow() {
  $('checkUpdates').disabled = true;
  $('checkUpdates').textContent = 'Checking…';
  await chrome.runtime.sendMessage({ type: 'check-updates-now' });
  $('checkUpdates').disabled = false;
  $('checkUpdates').textContent = 'Check now';
  render();
}

// ---------- Wiring ----------
for (const b of document.querySelectorAll('.range button')) {
  b.onclick = () => {
    days = +b.dataset.days;
    document.querySelectorAll('.range button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    render();
  };
}
$('toggleTable').onclick = () => {
  const t = $('dailyTable');
  t.hidden = !t.hidden;
  $('toggleTable').textContent = t.hidden ? 'Show as table' : 'Hide table';
  if (!t.hidden) renderDailyTable();
};
$('updateLists').onclick = async () => {
  $('updateLists').disabled = true; $('updateLists').textContent = 'Updating…';
  await chrome.runtime.sendMessage({ type: 'update-lists-now' });
  $('updateLists').disabled = false; $('updateLists').textContent = 'Update lists now';
  render();
};
$('checkUpdates').onclick = checkNow;
$('clearHistory').onclick = async () => {
  if (!confirm('Delete all recorded history? This cannot be undone.')) return;
  await clearHistory(); render();
};
$('exportHistory').onclick = async () => {
  const blob = new Blob([JSON.stringify(await getHistory(), null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'fingerprint-guard-history.json' });
  a.click();
};
let rt;
addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => summary && drawDaily(), 150); });
chrome.storage.onChanged.addListener((changes) => { if (changes.history || changes.lists || changes.updateStatus) render(); });

render();
