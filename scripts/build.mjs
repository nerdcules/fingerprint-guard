// Builds dist/fingerprint-guard-v<version>.zip: just the extension, ready for
// the Chrome Web Store, Edge Add-ons, or manual "Load unpacked" after unzipping.
import { readFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const INCLUDE = ['manifest.json', 'src', 'popup', 'options', 'dashboard', 'icons', 'lists', 'README.md'];
const dist = join(root, 'dist');
const out = join(dist, `fingerprint-guard-v${version}.zip`);

mkdirSync(dist, { recursive: true });
if (existsSync(out)) rmSync(out);
const r = spawnSync('zip', ['-qr', '-X', out, ...INCLUDE], { cwd: root, stdio: 'inherit' });
if (r.status !== 0) { console.error('zip failed (is the zip command installed?)'); process.exit(1); }
console.log(out);
