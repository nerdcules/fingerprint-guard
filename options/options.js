import { getSettings, saveSettings } from '../src/lib/settings.js';
import { isValidDomain } from '../src/lib/validate.js';

const $ = (id) => document.getElementById(id);
const notify = () => chrome.runtime.sendMessage({ type: 'settings-changed' });

function row(text, sub, buttons) {
  const li = document.createElement('li');
  const left = document.createElement('div');
  const t = document.createElement('div'); t.className = 'mono'; t.textContent = text; left.append(t);
  if (sub) { const s = document.createElement('div'); s.className = 'hint'; s.textContent = sub; left.append(s); }
  const right = document.createElement('span');
  for (const [label, fn] of buttons) {
    const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.onclick = fn; right.append(b, ' ');
  }
  li.append(left, right);
  return li;
}

function empty(text) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = text; return li; }

async function render() {
  const s = await getSettings();
  for (const r of document.querySelectorAll('input[name=defaultMode]')) r.checked = r.value === s.defaultMode;
  $('autoBlock').checked = s.autoBlock;
  $('threshold').value = s.autoBlockThreshold;
  $('webrtc').checked = s.blockWebRTCLeak;
  $('listBlocking').value = s.listBlocking;
  for (const k of ['blockAdPixels', 'blockAdNetworks', 'stripClickIds', 'stripUtm', 'blockThirdPartyCookies']) $(k).checked = !!s[k];
  $('stripUtm').disabled = !s.stripClickIds;
  $('allowed').replaceChildren(...(s.allowedDomains.length ? s.allowedDomains.map(d => row(d, '', [
    ['Remove', async () => { await saveSettings({ allowedDomains: s.allowedDomains.filter(x => x !== d) }); await notify(); render(); }]
  ])) : [empty('None')]));
  $('updateRepo').value = s.updateRepo;
  $('updateBranch').value = s.updateBranch;
  $('autoReload').checked = s.autoReload;
  $('updateChannel').value = s.updateChannel;

  const sites = Object.entries(s.sites).sort();
  $('sites').replaceChildren(...(sites.length ? sites.map(([d, m]) => row(d, m === 'observe' ? 'Trusted (observe only)' : 'Protected', [
    ['Remove', async () => { delete s.sites[d]; await saveSettings({ sites: s.sites }); await notify(); render(); }]
  ])) : [empty('No per-site overrides yet — set them from the toolbar popup.')]));

  const learned = Object.entries(s.learned).sort((a, b) => b[1].sites.length - a[1].sites.length);
  $('learned').replaceChildren(...(learned.length ? learned.map(([d, r]) => row(d, `Seen on ${r.sites.length} site(s): ${r.sites.slice(0, 5).join(', ')}${r.sites.length > 5 ? '…' : ''}`, [
    [s.blocked.includes(d) ? 'Unblock' : 'Block', async () => {
      await chrome.runtime.sendMessage({ type: s.blocked.includes(d) ? 'unblock-domain' : 'block-domain', domain: d });
      render();
    }]
  ])) : [empty('Nothing learned yet — browse normally.')]));

  $('blocked').replaceChildren(...(s.blocked.length ? s.blocked.map(d => row(d, '', [
    ['Unblock', async () => { await chrome.runtime.sendMessage({ type: 'unblock-domain', domain: d }); render(); }]
  ])) : [empty('None')]));
}

for (const r of document.querySelectorAll('input[name=defaultMode]')) {
  r.onchange = async () => { await saveSettings({ defaultMode: r.value }); await notify(); };
}
$('autoBlock').onchange = async (e) => { await saveSettings({ autoBlock: e.target.checked }); await notify(); };
$('threshold').onchange = async (e) => { await saveSettings({ autoBlockThreshold: Math.max(1, +e.target.value || 2) }); };
$('webrtc').onchange = async (e) => { await saveSettings({ blockWebRTCLeak: e.target.checked }); await notify(); };
for (const k of ['blockAdPixels', 'blockAdNetworks', 'stripClickIds', 'stripUtm', 'blockThirdPartyCookies']) {
  $(k).onchange = async (e) => { await saveSettings({ [k]: e.target.checked }); await notify(); render(); };
}
$('allowAdd').onclick = async () => {
  const input = $('allowInput');
  const d = input.value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!isValidDomain(d)) { input.setCustomValidity('Enter a domain like example.com'); input.reportValidity(); return; }
  input.setCustomValidity('');
  const s = await getSettings();
  if (!s.allowedDomains.includes(d)) await saveSettings({ allowedDomains: [...s.allowedDomains, d] });
  input.value = '';
  await notify();
  render();
};
$('allowInput').oninput = (e) => e.target.setCustomValidity('');
$('listBlocking').onchange = async (e) => { await saveSettings({ listBlocking: e.target.value }); await notify(); };
$('updateRepo').onchange = async (e) => {
  const v = e.target.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  if (v && !/^[\w.-]+\/[\w.-]+$/.test(v)) { e.target.setCustomValidity('Use owner/repo'); e.target.reportValidity(); return; }
  e.target.setCustomValidity('');
  e.target.value = v;
  await saveSettings({ updateRepo: v });
};
$('updateBranch').onchange = async (e) => { await saveSettings({ updateBranch: e.target.value.trim() || 'main' }); };
$('updateChannel').onchange = async (e) => { await saveSettings({ updateChannel: e.target.value }); await chrome.runtime.sendMessage({ type: 'check-updates-now' }); };
$('autoReload').onchange = async (e) => { await saveSettings({ autoReload: e.target.checked }); };
$('clearLearned').onclick = async () => { await saveSettings({ learned: {} }); render(); };
$('export').onclick = async () => {
  const s = await getSettings();
  const blob = new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'fingerprint-guard-report.json';
  a.click();
};

render();
