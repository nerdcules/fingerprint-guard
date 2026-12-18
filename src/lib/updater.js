// Code updates for an unpacked install. The browser can't replace an unpacked
// extension's files, so a small helper on your machine (updater/) does `git pull`.
// This module notices the newer files on disk and reloads the extension onto
// them, and checks GitHub so the dashboard can say when an update exists.

export function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

async function versionAt(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const m = await res.json();
  return m.version;
}

// Reads manifest.json straight from the extension folder. For an unpacked
// install this reflects the files on disk, even before a reload.
export function versionOnDisk() {
  return versionAt(chrome.runtime.getURL('manifest.json'));
}

export async function checkForUpdates(settings, { remote = true } = {}) {
  const { updateStatus: prev = {} } = await chrome.storage.local.get('updateStatus');
  const status = { ...prev, running: chrome.runtime.getManifest().version, checkedAt: Date.now(), error: null };
  try { status.installType = (await chrome.management.getSelf()).installType; } catch { /* ignore */ }
  try { status.onDisk = await versionOnDisk(); } catch (e) { status.onDisk = status.running; }

  if (remote && settings.updateRepo) {
    try {
      status.remote = await versionAt(`https://raw.githubusercontent.com/${settings.updateRepo}/${settings.updateBranch || 'main'}/manifest.json`);
      status.remoteCheckedAt = Date.now();
    } catch (e) {
      const msg = String(e.message || e);
      status.error = msg.startsWith('404')
        ? `Couldn't find manifest.json in ${settings.updateRepo} (${settings.updateBranch || 'main'}). Has the repo been pushed, and is it public?`
        : `Couldn't reach ${settings.updateRepo}: ${msg}`;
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
