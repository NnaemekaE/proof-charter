import { describe, expect, it } from 'vitest';
import {
  assignAccounts,
  assignmentCsv,
  balanceTable,
  parseAccounts,
  type AssignOptions,
} from '../src/model/assign.ts';
import { parseCsv, toCsv } from '../src/model/csv.ts';
import { sampleAccountsCsv } from '../scripts/make-sample-accounts.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './helpers.ts';

const opts: AssignOptions = {
  design: 'within_seller',
  seed: 20270101,
  stratifyBySegment: false,
  periods: 3,
  windowDays: 90,
};

describe('CSV', () => {
  it('round-trips quotes, commas, and newlines', () => {
    const rows = [
      ['a', 'b, c', 'say "hi"'],
      ['line\nbreak', '', '3'],
    ];
    const text = toCsv(['x', 'y', 'z'], rows);
    expect(parseCsv(text)).toEqual([['x', 'y', 'z'], ...rows]);
    expect(parseCsv('﻿a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});

describe('parsing an account list', () => {
  it('reads the SYNTHETIC sample and keeps extra columns', () => {
    const p = parseAccounts(sampleAccountsCsv());
    expect(p.errors).toEqual([]);
    expect(p.rows).toHaveLength(240);
    expect(p.extraColumns).toEqual(['is_synthetic']);
    expect(p.rows[0]!.extra['is_synthetic']).toBe('true');
  });
  it('the committed sample equals the generator output', () => {
    expect(readFileSync(join(REPO, 'data', 'examples', 'SYNTHETIC_accounts.csv'), 'utf8')).toBe(
      sampleAccountsCsv(),
    );
  });
  it('reports missing columns, duplicates, and bad numbers', () => {
    expect(parseAccounts('account_id\nA1\n').errors[0]).toMatch(/seller_id/);
    const p = parseAccounts('account_id,seller_id,pre_period_pipeline\nA1,S1,10\nA1,S1,x\n');
    expect(p.errors.join(' ')).toMatch(/duplicate account_id A1/);
    expect(p.errors.join(' ')).toMatch(/not a number/);
  });
});

describe('within-seller assignment', () => {
  const rows = parseAccounts(sampleAccountsCsv()).rows;
  const res = assignAccounts(rows, opts);

  it('splits every seller in half', () => {
    const bySeller = new Map<string, { t: number; c: number }>();
    for (const a of res.assignments) {
      const x = bySeller.get(a.seller_id) ?? { t: 0, c: 0 };
      if (a.arm === 'treatment') x.t++;
      else x.c++;
      bySeller.set(a.seller_id, x);
    }
    for (const { t, c } of bySeller.values()) expect(Math.abs(t - c)).toBeLessThanOrEqual(1);
    const bal = balanceTable(res, 'within_seller');
    expect(bal.sellersSplit).toEqual({ both: 12, total: 12 });
  });

  it('is deterministic and ignores input row order', () => {
    const again = assignAccounts([...rows].reverse(), opts);
    expect(again.assignments).toEqual(res.assignments);
    expect(again.assignmentId).toBe(res.assignmentId);
    const other = assignAccounts(rows, { ...opts, seed: 1 });
    expect(other.assignmentId).not.toBe(res.assignmentId);
    expect(other.assignments.map((a) => a.arm)).not.toEqual(res.assignments.map((a) => a.arm));
  });

  it('builds a balance table with standardized differences', () => {
    const bal = balanceTable(res, 'within_seller');
    expect(bal.arms).toEqual(['treatment', 'control']);
    expect(bal.counts.reduce((a, b) => a + b, 0)).toBe(240);
    const pipe = bal.rows.find((r) => r.variable.startsWith('pre_period_pipeline'))!;
    expect(pipe.unit).toBe('SMD');
    expect(Number.isFinite(pipe.maxAbsDiff)).toBe(true);
    expect(bal.rows.some((r) => r.variable.startsWith('segment = Enterprise'))).toBe(true);
  });

  it('computes the standardized difference by hand on a small list', () => {
    const acct = (id: string, arm: string, pipe: number) => ({
      account_id: id,
      seller_id: 'S1',
      segment: 'Mid',
      pre_period_pipeline: pipe,
      extra: {},
      arm,
      stratum: 'S1',
      start_day: arm === 'treatment' ? 1 : null,
    });
    const tiny = {
      assignments: [
        ...[1, 2, 3, 6].map((v, i) => acct(`T${i}`, 'treatment', v)),
        ...[2, 4, 4, 6].map((v, i) => acct(`C${i}`, 'control', v)),
      ],
      inputSha256: 'x',
      assignmentId: 'x',
      arms: ['treatment', 'control'],
      controlArm: 'control',
      notes: [],
    };
    // Treated mean 3, sample variance 14 / 3; control mean 4, sample variance 8 / 3.
    // SMD = (3 - 4) / sqrt((14 / 3 + 8 / 3) / 2) = -0.52223.
    const row = balanceTable(tiny, 'seller_cluster').rows[0]!;
    expect(row.unit).toBe('SMD');
    expect(row.maxAbsDiff).toBeCloseTo(1 / Math.sqrt(11 / 3), 12);
    expect(row.maxAbsDiff).toBeCloseTo(0.52223, 5);
    expect(row.flagged).toBe(true);
  });

  it('stratifies by segment when asked', () => {
    const seg = assignAccounts(rows, { ...opts, stratifyBySegment: true });
    const strata = new Set(seg.assignments.map((a) => a.stratum));
    expect([...strata].every((s) => s.includes('|'))).toBe(true);
  });

  it('writes a CSV with the seed, ids, and extra columns', () => {
    const csv = assignmentCsv(res, opts, ['is_synthetic']);
    const t = parseCsv(csv);
    expect(t[0]).toContain('assignment_id');
    expect(t[0]!.at(-1)).toBe('is_synthetic');
    expect(t).toHaveLength(241);
    expect(t[1]![t[0]!.indexOf('seed')]).toBe('20270101');
  });
});

describe('seller-cluster and stepped assignment', () => {
  const rows = parseAccounts(sampleAccountsCsv()).rows;
  it('keeps each seller in one arm for clusters', () => {
    const res = assignAccounts(rows, { ...opts, design: 'seller_cluster' });
    const arms = new Map<string, Set<string>>();
    for (const a of res.assignments) {
      const s = arms.get(a.seller_id) ?? new Set<string>();
      s.add(a.arm);
      arms.set(a.seller_id, s);
    }
    expect([...arms.values()].every((s) => s.size === 1)).toBe(true);
    expect(res.assignments.filter((a) => a.arm === 'treatment').length).toBe(120);
  });
  it('deals sellers into P + 1 groups with start days, the last after the readout', () => {
    const res = assignAccounts(rows, { ...opts, design: 'stepped' });
    expect(res.arms).toEqual(['group_1', 'group_2', 'group_3', 'group_4']);
    expect(res.controlArm).toBe('group_4');
    const starts = new Map(res.assignments.map((a) => [a.arm, a.start_day]));
    expect(starts.get('group_1')).toBe(1);
    expect(starts.get('group_2')).toBe(31);
    expect(starts.get('group_3')).toBe(61);
    expect(starts.get('group_4')).toBeNull();
    const bal = balanceTable(res, 'stepped');
    expect(bal.counts).toHaveLength(4);
  });
});
