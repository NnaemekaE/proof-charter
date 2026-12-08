// `npm run licenses`: every installed package must carry a permissive license. MPL-2.0 is
// allowed only for the named build-time tools below, which are used unmodified and never
// shipped in the built page. Reads package-lock.json only (offline).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../src/node/files.ts';

const PERMISSIVE = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Python-2.0',
]);
// lightningcss: the CSS transformer inside Vite 8. Build-time only, unmodified.
const BUILD_ONLY_MPL = /^lightningcss(-[a-z0-9-]+)?$/;

const lock = JSON.parse(readFileSync(join(REPO, 'package-lock.json'), 'utf8')) as {
  packages: Record<string, { license?: string; dev?: boolean }>;
};
const bad: string[] = [];
let count = 0;
for (const [path, meta] of Object.entries(lock.packages)) {
  if (!path) continue;
  count++;
  const name = path.replace(/^.*node_modules\//, '');
  const lic = meta.license ?? '(none)';
  const parts = lic.replace(/[()]/g, '').split(/\s+OR\s+/);
  if (parts.some((p) => PERMISSIVE.has(p.trim()))) continue;
  if (lic === 'MPL-2.0' && BUILD_ONLY_MPL.test(name) && meta.dev) continue;
  bad.push(`${name}: ${lic}${meta.dev ? ' (dev)' : ''}`);
}
if (bad.length) {
  console.error(`license check failed:\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `license check passed: ${count} packages, all permissive (MPL-2.0 only for build-time lightningcss)`,
);
