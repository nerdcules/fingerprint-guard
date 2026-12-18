import { CATEGORIES } from '../src/lib/score.js';

const COLOURS = { none: '#6b7280', low: '#16a34a', moderate: '#ca8a04', likely: '#ea580c', aggressive: '#dc2626' };
const $ = (id) => document.getElementById(id);
let tabId, data;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'onclick') e.onclick = v; else e.setAttribute(k, v);
  }
  for (const k of kids) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}

function fill(list, items, emptyText) {
  list.replaceChildren(...(items.length ? items : [el('li', { class: 'empty' }, emptyText)]));
}

function shortScript(s) {
  if (s.startsWith('inline:')) return 'Inline script on ' + s.slice(7).replace(/^https?:\/\//, '');
  try { const u = new URL(s); return u.hostname + u.pathname.replace(/^(.{0,40}).*$/, '$1'); } catch { return s; }
}

async function load() {
  // ?tab=<id> lets the popup be opened as a page for testing/debugging.
  const forced = Number(new URLSearchParams(location.search).get('tab'));
  const tab = forced ? await chrome.tabs.get(forced) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  tabId = tab.id;
  data = await chrome.runtime.sendMessage({ type: 'get-tab', tabId });
  render(tab);
}

function render(tab) {
  const a = data.analysis;
  $('score').textContent = a.score;
  $('gauge').style.setProperty('--p', a.score);
  $('gauge').style.setProperty('--c', COLOURS[a.level]);
  $('verdict').textContent = data.levelText[a.level];
  $('site').textContent = data.site || (tab.url || '');

  for (const b of document.querySelectorAll('.seg button')) {
    b.setAttribute('aria-pressed', String((b.dataset.mode || null) === data.configuredMode));
  }
  const running = data.mode ? `Running in ${data.mode} mode on this page.` : '';
  const eff = data.effectiveMode === 'protect'
    ? 'Protect: fingerprint values are blurred or made generic here.'
    : 'Trust: values are real; activity is only reported. Use this if a login or payment breaks.';
  $('modeHint').textContent = `${eff} ${running}`;
  $('reload').style.display = data.mode && data.mode !== data.effectiveMode ? 'block' : 'none';

  fill($('reasons'), a.reasons.map(r => el('li', {}, r)), 'Nothing yet');

  fill($('scripts'), a.scripts.slice(0, 8).map(s => {
    const right = el('span', {});
    if (s.known) right.append(el('span', { class: 'tag third', title: 'On a public list of known fingerprinters' }, 'known'), ' ');
    right.append(el('span', { class: 'tag' + (s.thirdParty ? ' third' : '') }, s.thirdParty ? 'third-party' : 'first-party'), ' ');
    if (s.thirdParty) {
      const blocked = data.blocked.includes(s.domain);
      right.append(el('button', {
        class: 'btn',
        onclick: async () => {
          await chrome.runtime.sendMessage({ type: blocked ? 'unblock-domain' : 'block-domain', domain: s.domain });
          await load();
        }
      }, blocked ? 'Unblock' : 'Block'));
    }
    const left = el('div', {},
      el('div', { class: 'mono' }, shortScript(s.script)),
      el('div', { class: 'hint' }, `${Math.round(s.confidence * 100)}% confidence · ${s.cats.map(c => CATEGORIES[c].label.split(' (')[0]).join(', ')}`));
    return el('li', {}, left, right);
  }), 'None detected');

  fill($('dests'), a.destinations.slice(0, 8).map(d => el('li', {},
    el('span', { class: 'mono' }, d.host),
    el('span', { class: 'tag' + (d.thirdParty ? ' third' : '') }, `${d.count}× · ${d.bytes > 1024 ? (d.bytes / 1024).toFixed(1) + ' KB' : d.bytes + ' B'}`)
  )), 'No outgoing data seen');

  const ads = Object.entries(data.adBlocked || {}).sort((x, y) => y[1] - x[1]);
  const adItems = ads.map(([vendor, n]) => el('li', {},
    el('span', {}, data.vendorNames[vendor] || vendor),
    el('span', { class: 'tag third' }, `${n} blocked`)));
  if (data.clickIds && data.clickIds.length) {
    adItems.unshift(el('li', {},
      el('span', {}, 'Click IDs removed from the link'),
      el('span', { class: 'tag mono' }, data.clickIds.join(', '))));
  }
  fill($('ads'), adItems, data.effectiveMode === 'observe' ? 'Trusted site: nothing is blocked here' : 'Nothing blocked yet');

  $('status').textContent = data.updateAvailable ? 'Update available' : '';
}

$('openDashboard').onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html') }); window.close(); };

for (const b of document.querySelectorAll('.seg button')) {
  b.onclick = async () => {
    await chrome.runtime.sendMessage({ type: 'set-site-mode', site: data.site, mode: b.dataset.mode || null });
    await load();
    $('reload').style.display = 'block';
  };
}
$('reload').onclick = async () => { await chrome.tabs.reload(tabId); window.close(); };
$('openOptions').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

load();
