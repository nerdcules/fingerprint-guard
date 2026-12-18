// End-to-end test in real Chrome. Loads the extension the same way
// "Load unpacked" does, runs the fingerprinting test page, and checks that
// protection, trust mode, scoring, history and blocking rules all work.
//   CHROME_PATH=/path/to/chrome node test/e2e.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const PORT = 18765, CDP = 19333;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };

// Static server for the test page.
const server = createServer(async (req, res) => {
  if (req.method === 'POST') { req.resume(); res.writeHead(204).end(); return; }
  try {
    // Resolve and confine to test/ so encoded "../" can't escape the folder.
    const base = resolve(root, 'test');
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = resolve(base, '.' + pathname);
    if (!file.startsWith(base + sep)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': extname(pathname) === '.html' ? 'text/html' : 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(PORT);

const profile = await mkdtemp(join(tmpdir(), 'fpg-e2e-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
  '--enable-unsafe-extension-debugging', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, 'about:blank'
], { stdio: 'ignore' });

let browser;
try {
  for (let i = 0; i < 40 && !browser; i++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP}`); } catch { await sleep(250); }
  }
  assert.ok(browser, 'could not connect to Chrome');
  const ctx = browser.contexts()[0];
  const A = `http://localhost:${PORT}/fingerprint-test.html`;
  const B = `http://127.0.0.1:${PORT}/fingerprint-test.html`;

  async function fingerprint(page, url) {
    await page.goto(url);
    await page.waitForFunction(() => window.__fp, null, { timeout: 15000 });
    return page.evaluate(() => window.__fp);
  }

  // 1. Baseline before the extension exists.
  const page = await ctx.newPage();
  const base = await fingerprint(page, A);

  // 2. Load like "Load unpacked" (developer mode on, as it must be for unpacked use).
  const settingsPage = await ctx.newPage();
  await settingsPage.goto('chrome://extensions');
  await settingsPage.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  const cdp = await browser.newBrowserCDPSession();
  const { id: extId } = await cdp.send('Extensions.loadUnpacked', { path: root });
  await sleep(2000);
  console.log(`Loaded extension ${extId}`);

  const ext = await ctx.newPage();
  await ext.goto(`chrome-extension://${extId}/options/options.html`);
  const send = (msg) => ext.evaluate((m) => chrome.runtime.sendMessage(m), msg);

  // 3. Protect mode.
  const p1 = await fingerprint(page, A); await sleep(1500);
  const p2 = await fingerprint(page, A); await sleep(1500);
  const other = await ctx.newPage();
  const p3 = await fingerprint(other, B); await sleep(2500);

  check('protect mode changes the fingerprint', () => assert.notEqual(p1.hash, base.hash));
  check('canvas is blurred', () => assert.notEqual(p1.fp.canvas, base.fp.canvas));
  if (base.fp.gpuRenderer && base.fp.gpuRenderer !== 'n/a') {
    check('GPU name is replaced with a generic one', () => { assert.match(String(p1.fp.gpuRenderer), /^ANGLE \(/); assert.notEqual(p1.fp.gpuRenderer, base.fp.gpuRenderer); });
  } else {
    console.log('  - GPU check skipped: WebGL unavailable on this machine');
  }
  check('CPU cores collapse to 4 or 8', () => assert.ok([4, 8].includes(p1.fp.cores)));
  check('fingerprint is stable on reload (same site, same session)', () => assert.equal(p1.hash, p2.hash));
  check('a different site gets a different canvas', () => assert.notEqual(p3.fp.canvas, p1.fp.canvas));
  const native = await page.evaluate(() => [
    HTMLCanvasElement.prototype.toDataURL.toString(),
    Object.getOwnPropertyDescriptor(Navigator.prototype, 'hardwareConcurrency').get.toString(),
    'prototype' in HTMLCanvasElement.prototype.toDataURL
  ]);
  check('toString reports [native code], no prototype', () => {
    assert.match(native[0], /\[native code\]/); assert.match(native[1], /\[native code\]/); assert.equal(native[2], false);
  });

  // 4. Scoring and analysis for the open tab.
  const tabs = await ext.evaluate(() => chrome.tabs.query({}));
  const tabId = tabs.find(t => (t.url || '').startsWith(`http://localhost:${PORT}`)).id;
  const info = await send({ type: 'get-tab', tabId });
  check('page is scored as aggressive fingerprinting', () => { assert.ok(info.analysis.score >= 70, `score ${info.analysis.score}`); assert.equal(info.analysis.level, 'aggressive'); });
  check('a coordinated script was identified', () => assert.ok(info.analysis.coordinated));
  check('page ran in protect mode', () => assert.equal(info.mode, 'protect'));

  // 5. History and blocking rules.
  await page.goto('about:blank'); await sleep(2500);
  const { history } = await ext.evaluate(() => chrome.storage.local.get('history'));
  check('visits are recorded in history', () => assert.ok(history.some(h => h.site === 'localhost' && h.score >= 70)));
  const rules = await ext.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
  const { ruleStatus } = await ext.evaluate(() => chrome.storage.local.get('ruleStatus'));
  check('every blocking rule was accepted by the browser', () => assert.deepEqual(ruleStatus.skipped, [], JSON.stringify(ruleStatus.skipped)));
  check('ad-network and click-ID rules installed', () => { assert.ok(rules.some(r => r.id === 2 && r.condition.requestDomains.length > 1000)); assert.ok(rules.some(r => r.id === 3 && r.action.type === 'redirect')); });
  check('known-fingerprinter block rule installed', () => assert.ok(rules.some(r => r.id === 1 && r.condition.requestDomains.length > 100)));

  // 5b. With network access (CI), the live list download must work under the
  //     extension's Content Security Policy.
  if (process.env.CI) {
    const r = await send({ type: 'update-lists-now' });
    check('live tracker lists download under the CSP', () => {
      assert.ok(!r.lists.errors?.disconnect, `Disconnect: ${r.lists.errors?.disconnect}`);
      assert.equal(r.lists.source, 'Disconnect (live)');
    });
    const u = await send({ type: 'check-updates-now' });
    check('GitHub update check works under the CSP', () => assert.ok(!/Refused|CSP|Failed to fetch/i.test(u.status.error || ''), u.status.error));
  }

  // 6. A page can forge events. They must not get a domain learned or blocked,
  //    and unknown API names must be dropped.
  await fingerprint(page, A);
  await page.evaluate(() => {
    const evt = 'fpg:9d3b6e2a-events';
    const scripts = ['https://evil-forged.example/fp.js'];
    const events = ['canvas.toDataURL', 'webgl.unmaskedRenderer', 'audio.offlineRender', 'media.enumerateDevices', 'nav.hardwareConcurrency']
      .map(api => ({ api, cat: { 'canvas.toDataURL': 'canvas', 'webgl.unmaskedRenderer': 'webgl', 'audio.offlineRender': 'audio', 'media.enumerateDevices': 'media', 'nav.hardwareConcurrency': 'hardware' }[api], n: 5, scripts }));
    events.push({ api: 'evil.api', cat: 'canvas', n: 1, scripts });
    for (let i = 0; i < 3; i++) window.dispatchEvent(new CustomEvent(evt, { detail: JSON.stringify({ t: Date.now(), mode: 'observe', events }) }));
  });
  await sleep(1500);
  const forged = await send({ type: 'get-tab', tabId });
  const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
  const evil = forged.analysis.scripts.find(x => hostOf(x.script) === 'evil-forged.example');
  check('forged script attributions are marked unverified', () => assert.ok(!evil || evil.verified === false));
  check('unknown API names from a page are dropped', () => assert.ok(!('evil.api' in forged.apis)));
  check('a forged mode claim is ignored', () => assert.equal(forged.mode, 'protect'));
  const { learned = {} } = await ext.evaluate(() => chrome.storage.local.get('learned'));
  check('forged events never reach the learned-tracker list', () => assert.ok(!('evil-forged.example' in learned)));
  const blockAttempt = await page.evaluate(async () => {
    try { return typeof chrome !== 'undefined' && chrome.runtime ? 'has-api' : 'no-api'; } catch { return 'no-api'; }
  });
  check('pages have no route to the extension\'s messaging', () => assert.equal(blockAttempt, 'no-api'));

  // 6b. Retargeting: ad pixels blocked by vendor, click IDs stripped, third-party cookies off.
  const R = `http://localhost:${PORT}/retarget-test.html`;
  await page.goto(`${R}?fbclid=abc123&gclid=def456&keep=1`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  check('click IDs are removed from the link before the page loads', () => assert.equal(page.url(), `${R}?keep=1`));
  const rt = await send({ type: 'get-tab', tabId });
  check('the removed click IDs are reported', () => assert.deepEqual([...rt.clickIds].sort(), ['fbclid', 'gclid']));
  const ads = rt.adBlocked;
  check('Meta pixel blocked', () => assert.ok(ads.meta >= 2, JSON.stringify(ads)));
  check('Google ads/analytics blocked', () => assert.ok(ads.google >= 3, JSON.stringify(ads)));
  check('TikTok, Microsoft, Pinterest, Reddit and LinkedIn pixels blocked', () => {
    for (const v of ['tiktok', 'microsoft', 'pinterest', 'reddit', 'linkedin']) assert.ok(ads[v] >= 1, `${v}: ${JSON.stringify(ads)}`);
  });
  check('ad networks from the list blocked', () => assert.ok(ads.adnetwork >= 1, JSON.stringify(ads)));
  const cookies = await ext.evaluate(() => chrome.privacy.websites.thirdPartyCookiesAllowed.get({}));
  check('third-party cookies are switched off by the extension', () => {
    assert.equal(cookies.value, false);
    assert.equal(cookies.levelOfControl, 'controlled_by_this_extension');
  });
  await page.goto('about:blank'); await sleep(2500);
  const { history: h2 } = await ext.evaluate(() => chrome.storage.local.get('history'));
  check('blocked ad tracking is recorded in history', () => assert.ok(h2.some(v => v.site === 'localhost' && v.ads?.meta >= 2 && v.clickIds === 2)));

  // 7. Trust mode gives real values back.
  await send({ type: 'set-site-mode', site: 'localhost', mode: 'observe' });
  await sleep(500);
  const t1 = await fingerprint(page, A);
  check('trust mode returns the real fingerprint', () => assert.equal(t1.hash, base.hash));
  await page.goto(`${R}?fbclid=abc123&keep=1`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  check('trusted sites keep their links untouched', () => assert.equal(page.url(), `${R}?fbclid=abc123&keep=1`));
  const trusted = await send({ type: 'get-tab', tabId });
  check('nothing is blocked on trusted sites', () => assert.deepEqual(trusted.adBlocked, {}));

  // 8. Pages render without errors.
  for (const path of ['dashboard/dashboard.html', 'popup/popup.html?tab=' + tabId]) {
    const pg = await ctx.newPage();
    const errors = [];
    pg.on('pageerror', e => errors.push(String(e)));
    await pg.goto(`chrome-extension://${extId}/${path}`); await sleep(1000);
    check(`${path.split('?')[0]} renders without script errors`, () => assert.deepEqual(errors, []));
  }

  console.log(`\nend-to-end: ${passed} checks passed`);
} catch (e) {
  console.error('\nend-to-end FAILED:', e.message);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  chrome.kill();
  server.close();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
