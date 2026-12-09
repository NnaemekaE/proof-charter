// The cheap drift checks. The full recomputation (RESULTS.md and charters against a fresh
// simulation) runs once in CI as `npm run check:drift`, not here, so the suite stays fast.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkReadmeMatchesResults, checkSiteIsFresh, readStamp } from '../src/node/drift.ts';
import { outputSha256, trackedSiteSources } from '../src/node/fingerprint.ts';
import { REPO } from './helpers.ts';
import { extract, replaceBlock, START, END } from '../src/node/results.ts';

describe('results block helpers', () => {
  it('extracts and replaces the marked block', () => {
    const doc = `a\n${START}\nold\n${END}\nb\n`;
    expect(extract(doc)).toBe(`${START}\nold\n${END}`);
    expect(replaceBlock(doc, `${START}\nnew\n${END}`)).toBe(`a\n${START}\nnew\n${END}\nb\n`);
  });
});

describe('drift', () => {
  it('README results block is byte-identical to RESULTS.md', () => {
    expect(checkReadmeMatchesResults()).toEqual([]);
  });
  it('reads the code SHA and time from the RESULTS.md header', () => {
    const head =
      '- git SHA (code the numbers were computed from): `0123abc`\n- generated (UTC): 2027-01-01T00:00:00Z\n';
    expect(readStamp(head)).toEqual({ sha: '0123abc', utc: '2027-01-01T00:00:00Z' });
    expect(readStamp('no header')).toBeNull();
  });
  it('site/ was built from the current sources', () => {
    expect(checkSiteIsFresh()).toEqual([]);
  });
});

describe('the built page', () => {
  it('carries the ISC notice of the bundled yaml package', () => {
    const page = readFileSync(join(REPO, 'site', 'index.html'), 'utf8');
    expect(page).toContain('Third-party code bundled into this page: yaml');
    expect(page).toContain('Permission to use, copy, modify, and/or distribute this software');
    // The charset declaration stays inside the first 1024 bytes.
    expect(page.indexOf('<meta charset')).toBeLessThan(1024);
  });

  it('its recorded hash ignores line endings but catches an edit', () => {
    const d = mkdtempSync(join(tmpdir(), 'pc-site-'));
    try {
      const a = join(d, 'a.html');
      writeFileSync(a, '<p>one</p>\n<p>two</p>\n');
      const h = outputSha256(a);
      writeFileSync(a, '<p>one</p>\r\n<p>two</p>\r\n');
      expect(outputSha256(a)).toBe(h);
      writeFileSync(a, '<p>one</p>\n<p>tw0</p>\n');
      expect(outputSha256(a)).not.toBe(h);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('is fingerprinted from tracked sources only', () => {
    const files = trackedSiteSources(REPO);
    expect(files).not.toBeNull();
    expect(files!).toContain('index.html');
    expect(files!.some((f) => f.startsWith('src/model/'))).toBe(true);
  });
});
