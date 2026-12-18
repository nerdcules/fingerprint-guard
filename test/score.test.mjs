import assert from 'node:assert/strict';
import { classifyScripts, scorePage, correlateDestinations, explain } from '../src/lib/score.js';
import { registrableDomain, siteOf, sitePatterns } from '../src/lib/domain.js';

// Domains
assert.equal(registrableDomain('signin.account.gov.uk'), 'account.gov.uk');
assert.equal(registrableDomain('cdn.tracker.example.com'), 'example.com');
assert.equal(registrableDomain('localhost'), 'localhost');
assert.deepEqual(sitePatterns('example.com'), ['*://example.com/*', '*://*.example.com/*']);

const fpjs = 'https://cdn.fpcollector.io/v3/agent.js';
const page = 'shop.example.co.uk';

// 1. Innocent page: one getImageData call from its own script.
{
  const apis = { 'canvas.getImageData': { cat: 'canvas', n: 3, scripts: ['https://shop.example.co.uk/app.js'] } };
  const scripts = classifyScripts(apis, siteOf('https://' + page), siteOf);
  const r = scorePage(apis, scripts);
  assert.ok(r.score <= 20, 'single canvas read should stay low-ish: ' + r.score);
  assert.notEqual(r.level, 'likely');
  assert.equal(r.coordinated, false);
}

// 2. Light font use (5 fonts) must not count as font probing.
{
  const apis = { 'fonts.measureText': { cat: 'fonts', n: 40, scripts: ['inline:https://x.com'], distinctFonts: 5 } };
  const r = scorePage(apis, classifyScripts(apis, 'x.com', siteOf));
  assert.equal(r.score, 0);
}

// 3. Classic third-party fingerprinter.
{
  const apis = {
    'canvas.toDataURL': { cat: 'canvas', n: 1, scripts: [fpjs] },
    'webgl.unmaskedRenderer': { cat: 'webgl', n: 2, scripts: [fpjs] },
    'audio.offlineRender': { cat: 'audio', n: 1, scripts: [fpjs] },
    'fonts.measureText': { cat: 'fonts', n: 60, scripts: [fpjs], distinctFonts: 30 },
    'media.enumerateDevices': { cat: 'media', n: 1, scripts: [fpjs] },
    'nav.hardwareConcurrency': { cat: 'hardware', n: 1, scripts: [fpjs] }
  };
  const site = siteOf('https://' + page);
  const scripts = classifyScripts(apis, site, siteOf);
  const r = scorePage(apis, scripts);
  assert.equal(r.level, 'aggressive');
  assert.equal(r.coordinated, true);
  assert.equal(scripts[0].domain, 'fpcollector.io');
  assert.equal(scripts[0].thirdParty, true);
  assert.ok(scripts[0].confidence >= 0.99);

  const reqs = [
    { host: 'api.fpcollector.io', type: 'xmlhttprequest', t: 1000, bytes: 4200 },
    { host: 'shop.example.co.uk', type: 'ping', t: 1200, bytes: 300 },
    { host: 'late.example.net', type: 'ping', t: 60000, bytes: 10 }
  ];
  const dests = correlateDestinations(reqs, 900, 1500, site, siteOf);
  assert.equal(dests.length, 2);
  assert.equal(dests[0].host, 'api.fpcollector.io');
  assert.equal(dests[0].thirdParty, true);
  const reasons = explain(r, scripts, dests);
  assert.ok(reasons.some(x => x.startsWith('Data sent to third parties') && x.split(': ')[1].split(', ').some(h => h === 'api.fpcollector.io')));
}

console.log('score tests passed');
