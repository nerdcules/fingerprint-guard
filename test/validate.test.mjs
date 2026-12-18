import assert from 'node:assert/strict';
import { sanitizeEvents, cleanScriptRef, isValidDomain, sanitizeDomainList, isValidRepo, isValidBranch, safeGithubUrl, isValidSite, MAX_LIST_DOMAINS } from '../src/lib/validate.js';

const origin = 'https://shop.example.com';

// Script references
assert.equal(cleanScriptRef('https://cdn.x.io/a.js?token=secret#h', origin), 'https://cdn.x.io/a.js', 'query strings are dropped');
assert.equal(cleanScriptRef(`inline:${origin}`, origin), `inline:${origin}`);
assert.equal(cleanScriptRef('inline:https://other.com', origin), null, 'inline must match the sending frame');
assert.equal(cleanScriptRef('javascript:alert(1)', origin), null);
assert.equal(cleanScriptRef('chrome-extension://abc/x.js', origin), null);
assert.equal(cleanScriptRef('https://x.io/' + 'a'.repeat(3000), origin), null, 'oversized refs rejected');
assert.equal(cleanScriptRef({ toString: () => 'https://x.io' }, origin), null);

// Events
const ev = sanitizeEvents([
  { api: 'canvas.toDataURL', cat: 'canvas', n: 3, scripts: ['https://a.io/x.js', 'inline:https://evil.com'] },
  { api: 'evil.api', cat: 'canvas', n: 1, scripts: [] },                 // unknown API
  { api: 'webgl.unmaskedRenderer', cat: 'canvas', n: 1, scripts: [] },   // wrong category
  { api: 'fonts.measureText', cat: 'fonts', n: 1e12, distinctFonts: 99999, scripts: [] },
  { api: '__proto__', cat: 'canvas' }, null, 'x'
], origin);
assert.equal(ev.length, 2);
assert.deepEqual(ev[0].scripts, ['https://a.io/x.js']);
assert.equal(ev[1].n, 1e6);
assert.equal(ev[1].distinctFonts, 500);
assert.equal(sanitizeEvents(Array(500).fill({ api: 'battery', cat: 'battery', n: 1, scripts: [] }), origin).length, 50, 'event count capped');
assert.deepEqual(sanitizeEvents('nope', origin), []);

// Domains and lists
for (const good of ['fpjs.io', 'cdn.example.co.uk', 'a-b.c-d.com']) assert.ok(isValidDomain(good), good);
for (const bad of ['', 'localhost', '*.x.com', 'x.com/path', 'http://x.com', '-x.com', 'x..com', 'X.COM ', '1.2.3.4', 'a'.repeat(300) + '.com']) assert.ok(!isValidDomain(bad), bad);
assert.deepEqual(sanitizeDomainList(['FPJS.io', 'fpjs.io', 'bad domain', '*.x.com', 42]), ['fpjs.io']);
assert.equal(sanitizeDomainList(Array.from({ length: 20000 }, (_, i) => `d${i}.com`)).length, MAX_LIST_DOMAINS, 'list size capped');
assert.ok(isValidSite('localhost') && isValidSite('127.0.0.1') && isValidSite('example.com'));
assert.ok(!isValidSite('999.1.1.1') && !isValidSite('x.com/evil') && !isValidSite(''));

// Settings that end up in URLs
assert.ok(isValidRepo('nerdcules/fingerprint-guard'));
for (const bad of ['nerdcules', 'a/b/c', '../x/y', 'x/..', 'x y/z', 'evil.com@x/y', 'x/y?z']) assert.ok(!isValidRepo(bad), bad);
assert.ok(isValidBranch('main') && isValidBranch('release/1.0'));
for (const bad of ['', '../main', 'a..b', '/main', 'main/', 'ma in', 'main?x']) assert.ok(!isValidBranch(bad), bad);

// Links
assert.equal(safeGithubUrl('https://github.com/nerdcules/fingerprint-guard/releases/tag/v0.2.1'), 'https://github.com/nerdcules/fingerprint-guard/releases/tag/v0.2.1');
for (const bad of ['javascript:alert(1)', 'http://github.com/x', 'https://github.com.evil.io/x', 'https://evil.io/github.com', null]) assert.equal(safeGithubUrl(bad), null, String(bad));

console.log('validation tests passed');
