// Repository-wide text rules. Name and company screens run outside the repository, so no list
// of names (or of their hashes) is kept here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/model/csv.ts';
import { REPO, repoFiles, textFiles } from './helpers.ts';

// em dash and en dash, built from code points so no tool can turn them into literal characters
const DASHES = [String.fromCodePoint(0x2014), String.fromCodePoint(0x2013)];

// A research-note key (E or S plus a number, inside brackets or parentheses) must not appear.
function bracketKey(text: string): boolean {
  return /[[(;]\s*[ES]\d+\s*[;\])]/.test(text);
}

const files = textFiles();

describe('text hygiene', () => {
  it('sees the repository files', () => {
    const names = files.map((f) => f.path);
    expect(names).toContain('README.md');
    expect(names).toContain('package.json');
    expect(names).toContain('site/index.html');
  });

  it('has no em or en dashes anywhere', () => {
    const bad: string[] = [];
    for (const f of files)
      f.text.split('\n').forEach((line, i) => {
        if (DASHES.some((d) => line.includes(d))) bad.push(`${f.path}:${i + 1}`);
      });
    expect(bad).toEqual([]);
  });

  it('carries no bracketed research keys', () => {
    const bad = files
      .filter((f) => f.path !== 'package-lock.json' && bracketKey(f.text))
      .map((f) => f.path);
    expect(bad).toEqual([]);
  });

  it('the bracketed-key scanner detects planted keys', () => {
    expect(bracketKey(['see (E', '52) and'].join(''))).toBe(true);
    expect(bracketKey(['see [S', '3]'].join(''))).toBe(true);
    expect(bracketKey('SYN-S01 at 10:30, step 2 of 3')).toBe(false);
  });
});

describe('determinism and privacy', () => {
  const src = files.filter((f) => f.path.startsWith('src/') && f.path.endsWith('.ts'));
  it('never uses Math.random (every draw is seeded)', () => {
    expect(src.filter((f) => /Math\.random\s*\(/.test(f.text)).map((f) => f.path)).toEqual([]);
  });
  it('the page code and the built page make no network requests', () => {
    const net = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/;
    const pages = files.filter((f) => f.path === 'site/index.html');
    expect([...src, ...pages].filter((f) => net.test(f.text)).map((f) => f.path)).toEqual([]);
  });
  it('the page forbids network connections in its content security policy', () => {
    for (const p of ['index.html', 'site/index.html']) {
      const text = readFileSync(join(REPO, p), 'utf8');
      expect(text).toMatch(/Content-Security-Policy/);
      expect(text).toContain("connect-src 'none'");
    }
  });
});

describe('labels on data', () => {
  it('every data file is SYNTHETIC or FIXTURE by name, and CSVs carry is_synthetic', () => {
    const data = repoFiles().filter((f) => f.startsWith('data/') && !f.endsWith('README.md'));
    expect(data.length).toBeGreaterThan(0);
    for (const f of data) expect(f).toMatch(/SYNTHETIC|FIXTURE/);
    for (const f of data.filter((x) => x.endsWith('.csv'))) {
      const t = parseCsv(readFileSync(join(REPO, f), 'utf8'));
      const col = t[0]!.indexOf('is_synthetic');
      expect(col).toBeGreaterThanOrEqual(0);
      expect(t.slice(1).every((r) => r[col] === 'true')).toBe(true);
    }
  });
  it('the license is MIT, 2026, and names the author', () => {
    const text = readFileSync(join(REPO, 'LICENSE'), 'utf8');
    expect(text).toMatch(/^MIT License/);
    expect(text).toContain('Copyright (c) 2026 Nnaemeka Egbuhuzor');
  });
});
