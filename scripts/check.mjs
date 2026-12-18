// Static checks: manifest is valid, every file it references exists, every
// script parses, and bundled data is well-formed.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); };

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
ok(manifest.manifest_version === 3, 'manifest_version must be 3');
ok(/^\d+\.\d+\.\d+$/.test(manifest.version), `version "${manifest.version}" must be x.y.z`);

const referenced = [
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  manifest.options_page,
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  ...(manifest.content_scripts || []).flatMap(c => c.js || []),
  'src/content/injected.js', 'src/content/flag-protect.js', 'src/content/flag-observe.js',
  'dashboard/dashboard.html', 'lists/disconnect.json', 'lists/fingerprinters.json'
].filter(Boolean);
for (const f of referenced) ok(existsSync(join(root, f)), `missing file: ${f}`);

const seeds = readdirSync(join(root, 'src/content/seeds')).filter(f => /^b-\d{3}\.js$/.test(f));
ok(seeds.length === 256, `expected 256 seed files, found ${seeds.length}`);
ok(readdirSync(join(root, 'src/content/seeds')).length === 256, 'unexpected files in src/content/seeds');

const lists = JSON.parse(readFileSync(join(root, 'lists/disconnect.json'), 'utf8'));
ok(lists.invasive?.length > 100, 'bundled invasive list looks too small');
ok(lists.advertising?.length > 1000, 'bundled advertising list looks too small');
const own = JSON.parse(readFileSync(join(root, 'lists/fingerprinters.json'), 'utf8'));
ok(Array.isArray(own.domains), 'lists/fingerprinters.json needs a "domains" array');
for (const d of own.domains || []) ok(/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d), `bad domain in your list: ${d}`);

function walk(dir) {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    if (['node_modules', '.git', 'dist'].includes(n)) return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
for (const f of walk(root).filter(p => /\.(m?js)$/.test(p))) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  ok(r.status === 0, `syntax error in ${f.slice(root.length + 1)}: ${r.stderr.split('\n').slice(0, 4).join(' ')}`);
}
for (const f of walk(root).filter(p => p.endsWith('.json') && !p.includes('package-lock'))) {
  try { JSON.parse(readFileSync(f, 'utf8')); } catch (e) { fail.push(`invalid JSON: ${f.slice(root.length + 1)}`); }
}

if (fail.length) { console.error('Static checks failed:\n - ' + fail.join('\n - ')); process.exit(1); }
console.log(`static checks passed (v${manifest.version}, ${referenced.length} referenced files)`);
