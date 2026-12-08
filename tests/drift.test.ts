// The committed numbers, charters, README block, and static site must match a fresh run.
import { describe, expect, it } from 'vitest';
import {
  checkChartersAreFresh,
  checkReadmeMatchesResults,
  checkResultsAreFresh,
  checkSiteIsFresh,
} from '../src/node/drift.ts';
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
  it('RESULTS.md equals a fresh recomputation', () => {
    expect(checkResultsAreFresh()).toEqual([]);
  });
  it('committed charters equal a fresh render', () => {
    expect(checkChartersAreFresh()).toEqual([]);
  });
  it('site/ was built from the current sources', () => {
    expect(checkSiteIsFresh()).toEqual([]);
  });
});
