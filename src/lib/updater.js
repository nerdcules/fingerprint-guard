// Code updates for an unpacked install. The browser can't replace an unpacked
// extension's files, so a small helper on your machine (updater/) pulls new
// releases with git. This module notices the newer files on disk and reloads
// the extension onto them, and asks GitHub so the dashboard can say when an
// update exists.
import { isValidRepo, isValidBranch, safeGithubUrl } from './validate.js';

export function compareVersions(a, b) {
  const pa = String(a || '0').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// Versions from the network are shown in the UI and compared: accept x.y.z only.
function cleanVersion(v) {
  const s = String(v || '').replace(/^v/, '');
  if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(s)) throw new Error('Unexpected version format');
  return s;
}

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json, application/json' } });
  if (!res.ok) { const e = new Error(`${res.status} ${res.statusText}`); e.status = res.status; throw e; }
  return res.json();
}

// Reads manifest.json straight from the extension folder. For an unpacked
// install this reflects the files on disk, even before a reload.
export async function versionOnDisk() {
  return (await getJson(chrome.runtime.getURL('manifest.json'))).version;
}

// The newest version on GitHub for the chosen channel.
export async function latestRemote(repo, channel, branch) {
  branch = branch || 'main';
  if (!isValidRepo(repo) || !isValidBranch(branch)) throw new Error('Invalid repo or branch setting');
  if (channel === 'main') {
    const m = await getJson(`https://raw.githubusercontent.com/${repo}/${branch}/manifest.json`);
    return { version: cleanVersion(m.version), url: `https://github.com/${repo}/commits/${branch}` };
  }
  const r = await getJson(`https://api.github.com/repos/${repo}/releases/latest`);
  return { version: cleanVersion(r.tag_name), url: safeGithubUrl(r.html_url), publishedAt: r.published_at };
}

export async function checkForUpdates(settings, { remote = true } = {}) {
  const { updateStatus: prev = {} } = await chrome.storage.local.get('updateStatus');
  const status = { ...prev, running: chrome.runtime.getManifest().version, checkedAt: Date.now(), error: null };
  try { status.installType = (await chrome.management.getSelf()).installType; } catch { /* ignore */ }
  try { status.onDisk = await versionOnDisk(); } catch { status.onDisk = status.running; }

  if (remote && settings.updateRepo) {
    const channel = settings.updateChannel || 'release';
    try {
      const latest = await latestRemote(settings.updateRepo, channel, settings.updateBranch);
      status.remote = latest.version;
      status.remoteUrl = latest.url;
      status.remoteChannel = channel;
      status.remoteCheckedAt = Date.now();
    } catch (e) {
      status.remote = null;
      status.error = e.status === 404
        ? (channel === 'release'
          ? `No releases published in ${settings.updateRepo} yet.`
          : `Couldn't find manifest.json in ${settings.updateRepo} (${settings.updateBranch || 'main'}). Has the repo been pushed, and is it public?`)
        : `Couldn't reach ${settings.updateRepo}: ${e.message || e}`;
    }
  }
  status.updateAvailable = !!status.remote && compareVersions(status.remote, status.onDisk) > 0;
  status.reloadPending = compareVersions(status.onDisk, status.running) > 0;
  await chrome.storage.local.set({ updateStatus: status });

  if (status.reloadPending && settings.autoReload) {
    await chrome.storage.local.set({ updateStatus: { ...status, lastReloadFrom: status.running, lastReloadAt: Date.now() } });
    chrome.runtime.reload();
  }
  return status;
}
