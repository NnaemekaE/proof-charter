// Fingerprint of every source that goes into the static site, written to site/BUILD_INFO.json
// at build time. CI recomputes it to prove the committed site matches the committed sources
// without depending on byte-identical bundler output across platforms.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sha256Text } from '../model/sha256.ts';

export const SITE_SOURCES = [
  'index.html',
  'vite.config.ts',
  'package-lock.json',
  'tsconfig.json',
  'src',
  'scenarios',
  'data/FIXTURE',
  'data/SYNTHETIC',
  'data/examples',
];

function walk(root: string, rel: string, out: string[]): void {
  const p = join(root, rel);
  let st;
  try {
    st = statSync(p);
  } catch {
    return;
  }
  if (st.isDirectory()) {
    for (const name of readdirSync(p).sort()) {
      if (name === '.DS_Store' || name === 'node') continue;
      walk(root, join(rel, name), out);
    }
  } else out.push(rel);
}

export function siteFingerprint(root: string): { sha256: string; files: number } {
  const files: string[] = [];
  for (const s of SITE_SOURCES) walk(root, s, files);
  files.sort();
  const parts = files.map((f) => {
    const text = readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n');
    return `${relative(root, join(root, f)).split('\\').join('/')}\0${sha256Text(text)}`;
  });
  return { sha256: sha256Text(parts.join('\n')), files: files.length };
}
