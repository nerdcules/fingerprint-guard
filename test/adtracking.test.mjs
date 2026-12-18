import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pixelVendorFor, urlFilterToRegExp, clickIdRegex, clickIdRules, findClickIds, paramsToStrip, pixelRules, PIXEL_VENDORS, NEVER_BLOCK_DOMAINS, CLICK_ID_PARAMS } from '../src/lib/adtracking.js';
import { parseDisconnect, adDomainsToBlock, makeListClassifier } from '../src/lib/lists.js';
import { summarise } from '../src/lib/history.js';

// urlFilter → RegExp follows declarativeNetRequest semantics
const tr = urlFilterToRegExp('||facebook.com/tr^');
assert.ok(tr.test('https://www.facebook.com/tr?id=1&ev=PageView'));
assert.ok(tr.test('https://facebook.com/tr/'));
assert.ok(!tr.test('https://www.facebook.com/translate'), '"^" must stop /tr matching /translate');
assert.ok(!tr.test('https://notfacebook.com/tr?x'), '"||" anchors to the domain or a subdomain');
assert.ok(urlFilterToRegExp('||connect.facebook.net^*/fbevents.js').test('https://connect.facebook.net/en_US/fbevents.js'));

// Vendor attribution
const cases = {
  'https://www.facebook.com/tr?id=1': 'meta',
  'https://connect.facebook.net/en_US/fbevents.js': 'meta',
  'https://googleads.g.doubleclick.net/pagead/viewthroughconversion/1/': 'google',
  'https://www.google.co.uk/pagead/1p-user-list/1/': 'google',
  'https://www.google.com/ads/ga-audiences?x=1': 'google',
  'https://analytics.tiktok.com/i18n/pixel/events.js': 'tiktok',
  'https://bat.bing.com/action/0?ti=1': 'microsoft',
  'https://px.ads.linkedin.com/collect?pid=1': 'linkedin',
  'https://ct.pinterest.com/v3/?tid=1': 'pinterest',
  'https://tr.snapchat.com/p': 'snap',
  'https://t.co/i/adsct?txn_id=1': 'x',
  'https://alb.reddit.com/rp.gif?ts=1': 'reddit',
  'https://aax-eu.amazon-adsystem.com/x': 'amazon',
  'https://dis.criteo.com/dis/rtb': 'criteo'
};
for (const [url, vendor] of Object.entries(cases)) assert.equal(pixelVendorFor(url), vendor, url);
for (const url of ['https://www.facebook.com/somepage', 'https://www.google.com/search?q=x', 'https://www.tiktok.com/@user/video/1', 'https://www.youtube.com/embed/x', 'https://t.co/abc123']) {
  assert.equal(pixelVendorFor(url), null, `normal content must not match: ${url}`);
}

// Block rules: one per filter, third-party only, trusted sites exempt
const rules = pixelRules(10, { trusted: ['bank.co.uk'] });
assert.equal(rules.length, PIXEL_VENDORS.reduce((n, v) => n + v.filters.length, 0));
assert.equal(rules[0].id, 10);
assert.ok(rules.every(r => r.condition.domainType === 'thirdParty' && r.condition.excludedInitiatorDomains[0] === 'bank.co.uk'));
assert.equal(new Set(rules.map(r => r.id)).size, rules.length, 'rule ids unique');
assert.ok(rules.at(-1).id < 200, 'pixel rules stay below the learned-block range');

// Click IDs
const re = new RegExp(clickIdRegex(paramsToStrip(false)));
assert.ok(re.test('https://shop.example/p?x=1&fbclid=abc'));
assert.ok(re.test('https://shop.example/?gclid=abc'));
assert.ok(!re.test('https://shop.example/?myfbclid=abc'), 'must match the whole parameter name');
assert.ok(!re.test('https://shop.example/?utm_source=x'), 'utm tags only when enabled');
assert.ok(new RegExp(clickIdRegex(paramsToStrip(true))).test('https://shop.example/?utm_source=x'));
assert.deepEqual(findClickIds('https://shop.example/?a=1&fbclid=x&gclid=y&fbclid=z', CLICK_ID_PARAMS), ['fbclid', 'gclid']);
assert.deepEqual(findClickIds('not a url', CLICK_ID_PARAMS), []);
for (const utm of [false, true]) {
  const params = paramsToStrip(utm);
  const cr = clickIdRules(3, params, { trusted: ['bank.co.uk'] });
  assert.ok(cr[0].id === 3 && cr.at(-1).id <= 9, 'click-ID rules stay within ids 3–9');
  assert.ok(cr.every(r => r.condition.regexFilter.length < 200 && r.condition.isUrlFilterCaseSensitive), 'small, case-sensitive regexes');
  const covered = new Set(cr.flatMap(r => r.condition.regexFilter.slice(5, -2).split('|')));
  for (const p of params) assert.ok(covered.has(p.replace(/[.+?${}()|[\]\\]/g, '\\$&')), `${p} matched by some rule`);
  assert.ok(cr.every(r => r.action.redirect.transform.queryTransform.removeParams.length === params.length), 'each rule removes every tracking param');
  assert.ok(cr.every(r => r.condition.excludedRequestDomains[0] === 'bank.co.uk'));
}

// Advertising list: platforms that serve normal content are never blocked wholesale
const snap = JSON.parse(readFileSync(new URL('../lists/disconnect.json', import.meta.url)));
assert.ok(snap.advertising.length > 1000, 'bundled advertising list present');
const ad = adDomainsToBlock(snap, ['taboola.com']);
for (const d of NEVER_BLOCK_DOMAINS) assert.ok(!ad.includes(d), `${d} must not be blocked wholesale`);
assert.ok(!ad.includes('taboola.com'), 'allowed domains are skipped');
assert.ok(ad.includes('doubleclick.net'));
for (const core of ['google.com', 'facebook.com', 'youtube.com', 'microsoft.com', 'amazon.com', 'apple.com']) assert.ok(!ad.includes(core), `${core} never blocked wholesale`);
const parsed = parseDisconnect({ categories: { FingerprintingInvasive: [{ A: { 'https://a.io': ['a.io'] } }], Advertising: [{ B: { 'https://b.io': ['b.io', 'bad domain'] } }] } });
assert.deepEqual(parsed.advertising, ['b.io']);

const cls = makeListClassifier({ invasive: ['fp.io'], advertising: ['ads.io', 'tiktok.com'] }, []);
assert.equal(cls('x.fp.io'), 'fingerprinter');
assert.equal(cls('cdn.ads.io'), 'adnetwork');
assert.equal(cls('www.tiktok.com'), null, 'never-block domains are not ours to count');
assert.equal(cls('example.com'), null);

// History totals
const now = Date.parse('2026-12-18T12:00:00Z');
const s = summarise([
  { id: 1, t: now - 1000, site: 'shop.com', score: 0, level: 'none', ads: { meta: 3, google: 2 }, clickIds: 1 },
  { id: 2, t: now - 2000, site: 'news.com', score: 0, level: 'none', ads: { google: 4, adnetwork: 7 }, clickIds: 0 },
  { id: 3, t: now - 3000, site: 'old.com', score: 0, level: 'none' }
], 30, now);
assert.equal(s.adsBlocked, 16);
assert.equal(s.pagesWithAds, 2);
assert.equal(s.clickIds, 1);
assert.deepEqual(s.adVendors.map(v => v.vendor), ['adnetwork', 'google', 'meta']);

console.log('ad-tracking tests passed');
