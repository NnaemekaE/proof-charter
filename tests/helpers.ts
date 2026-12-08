// Shared test helpers.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { REPO, loadScenarioFile } from '../src/node/files.ts';
import type { CharterInput } from '../src/model/schema.ts';

export { REPO };

export function scenario(name: 'velocity_example' | 'SYNTHETIC_enterprise'): {
  input: CharterInput;
  defaulted: string[];
} {
  return loadScenarioFile(join(REPO, 'scenarios', `${name}.yaml`));
}

const SKIP = new Set(['.git', 'node_modules', '.tmp', 'coverage']);

/** Tracked and untracked-but-not-ignored files (falls back to a walk outside git). */
export function repoFiles(): string[] {
  try {
    const out = execFileSync(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      { cwd: REPO },
    ).toString('utf8');
    return out
      .split('\0')
      .filter(Boolean)
      .filter((f) => existsSync(join(REPO, f)))
      .sort();
  } catch {
    const out: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (SKIP.has(name)) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else out.push(relative(REPO, p));
      }
    };
    walk(REPO);
    return out.sort();
  }
}

/** Text files only (skips anything with a NUL byte in its first 8 KB). */
export function textFiles(): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const f of repoFiles()) {
    const buf = readFileSync(join(REPO, f));
    if (buf.subarray(0, 8192).includes(0)) continue;
    out.push({ path: f, text: buf.toString('utf8') });
  }
  return out;
}
