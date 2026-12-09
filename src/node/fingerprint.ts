// Fingerprint of every source that goes into the static site, written to site/BUILD_INFO.json
// at build time. CI recomputes it to prove the committed site matches the committed sources
// without depending on byte-identical bundler output across platforms.
//
// The file list comes from git (tracked files only), so an editor swap file or a CSV dropped
// into data/examples does not change the fingerprint locally but not in CI. Outside a git
// checkout it falls back to walking the folders.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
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

/** Tracked files under the site sources, or null when git cannot answer. */
export function trackedSiteSources(root: string): string[] | null {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '-z', '--', ...SITE_SOURCES], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const files = out.split('\0').filter((f) => f !== '');
    return files.length ? files : null;
  } catch {
    return null;
  }
}

export function siteFingerprint(root: string): { sha256: string; files: number } {
  let files = trackedSiteSources(root);
  if (!files) {
    files = [];
    for (const s of SITE_SOURCES) walk(root, s, files);
  }
  files = files.filter((f) => !f.split('/').includes('node') && existsSync(join(root, f))).sort();
  const parts = files.map((f) => {
    const text = readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n');
    return `${relative(root, join(root, f)).split('\\').join('/')}\0${sha256Text(text)}`;
  });
  return { sha256: sha256Text(parts.join('\n')), files: files.length };
}

/** sha256 of a built file, line endings normalized (so a CRLF checkout does not differ). */
export function outputSha256(path: string): string {
  return sha256Text(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
}

/**
 * The notice for third-party code bundled into the page. yaml is ISC, which asks that the
 * copyright and permission notice travel with every copy. Read from the installed package so
 * it matches the bundled version; e-mail addresses are left out.
 */
export function thirdPartyNotice(root: string): string {
  const license = readFileSync(join(root, 'node_modules', 'yaml', 'LICENSE'), 'utf8')
    .replace(/\s*<[^<>\s]+@[^<>\s]+>/g, '')
    .replace(/--/g, '- -')
    .trim();
  const version = (
    JSON.parse(readFileSync(join(root, 'node_modules', 'yaml', 'package.json'), 'utf8')) as {
      version: string;
    }
  ).version;
  return `<!--\nThird-party code bundled into this page: yaml ${version} (ISC License).\n\n${license}\n-->`;
}
