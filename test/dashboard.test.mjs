import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarise } from '../src/lib/history.js';
import { parseDisconnect, makeMatcher, domainsToBlock } from '../src/lib/lists.js';
import { compareVersions } from '../src/lib/updater.js';

// Versions
assert.equal(compareVersions('0.2.0', '0.1.9'), 1);
assert.equal(compareVersions('0.2', '0.2.0'), 0);
assert.equal(compareVersions('1.0.0', '1.0.10'), -1);
assert.equal(compareVersions('v0.2.1', '0.2.0'), 1);

// Lists
const snap = JSON.parse(readFileSync(new URL('../lists/disconnect.json', import.meta.url)));
assert.ok(snap.invasive.length > 100 && snap.general.length > 50);
const parsed = parseDisconnect({ categories: { FingerprintingInvasive: [{ Acme: { 'https://acme.io': ['acme.io', 'acme-cdn.net'], performance: 'true' } }], FingerprintingGeneral: [{ B: { 'https://b.com': ['b.com'] } }] } });
assert.deepEqual(parsed, { invasive: ['acme-cdn.net', 'acme.io'], general: ['b.com'], advertising: [] });
assert.throws(() => parseDisconnect({}));
const match = makeMatcher({ invasive: ['acme.io'], general: ['b.com'], repo: ['mine.dev'] });
assert.equal(match('cdn.eu.acme.io'), 'invasive');
assert.equal(match('b.com'), 'general');
assert.equal(match('x.mine.dev'), 'yours');
assert.equal(match('example.org'), null);
assert.deepEqual(domainsToBlock({ invasive: ['a.io'], general: ['b.io'], repo: ['c.io'] }, 'invasive').sort(), ['a.io', 'c.io']);
assert.equal(domainsToBlock({ invasive: ['a.io'], general: ['b.io'], repo: [] }, 'all').length, 2);
assert.deepEqual(domainsToBlock({ invasive: ['ok.io', 'bad domain', '*.x.com'] }, 'invasive'), ['ok.io'], 'invalid list entries never reach block rules');
assert.equal(domainsToBlock({ invasive: ['a.io'] }, 'off').length, 0);

// History summary
const now = Date.parse('2026-12-18T12:00:00Z');
const day = 86400000;
const h = [
  { id: 1, t: now - 1000, site: 'shop.com', score: 92, level: 'aggressive', mode: 'protect', fp: [{ domain: 'fpjs.io', known: 'invasive' }], dests: ['api.fpjs.io'] },
  { id: 2, t: now - day, site: 'news.com', score: 55, level: 'likely', mode: 'protect', fp: [{ domain: 'fpjs.io', known: 'invasive' }], dests: ['api.fpjs.io'] },
  { id: 3, t: now - day, site: 'blog.com', score: 0, level: 'none', mode: 'protect', fp: [], dests: [] },
  { id: 4, t: now - 40 * day, site: 'old.com', score: 80, level: 'aggressive', fp: [], dests: [] }
];
const s = summarise(h, 30, now);
assert.equal(s.visits, 3);
assert.equal(s.fingerprinted, 2);
assert.equal(s.fingerprintedPct, 67);
assert.equal(s.daily.length, 30);
assert.equal(s.daily.at(-1).aggressive, 1);
assert.equal(s.daily.at(-2).likely, 1);
assert.equal(s.daily.at(-2).total, 2);
assert.equal(s.worstSites[0].site, 'shop.com');
assert.equal(s.worstSites.length, 2);
assert.equal(s.trackers[0].domain, 'fpjs.io');
assert.equal(s.trackers[0].count, 2);
assert.equal(s.destinations[0].host, 'api.fpjs.io');
assert.equal(summarise(h, 90, now).visits, 4);

console.log('dashboard/list/updater tests passed');
