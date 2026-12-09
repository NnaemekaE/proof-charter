import { describe, expect, it } from 'vitest';
import {
  buildLadder,
  dealWonLift,
  dealWonLiftAt,
  dealWonLiftVaries,
  newPipelineWinsBaseline,
} from '../src/model/ladder.ts';
import { scenario } from './helpers.ts';

describe('the ladder', () => {
  const { input } = scenario('SYNTHETIC_enterprise');
  const rows = buildLadder(input);

  it('has the six rungs in order', () => {
    expect(rows.map((r) => r.rung.name)).toEqual([
      'Workflow run',
      'Evidence opened',
      'Used with the customer',
      'Executive meeting held',
      'Opportunity created or stage advanced',
      'Deal won (new pipeline)',
    ]);
  });

  it('chains pre-agreed conversions into projected revenue per unit', () => {
    const size = input.baseline.average_deal_size;
    const rev = rows.map((r) => r.projectedRevenuePerUnit!);
    expect(rev[5]).toBe(size);
    expect(rev[4]).toBeCloseTo(0.2 * size, 9);
    expect(rev[3]).toBeCloseTo(0.3 * 0.2 * size, 9);
    expect(rev[0]).toBeCloseTo(0.6 * 0.4 * 0.25 * 0.3 * 0.2 * size, 9);
  });

  it('derives the new-pipeline wins baseline from the funnel and cycle', () => {
    const at90 = newPipelineWinsBaseline(input, 90);
    const late = newPipelineWinsBaseline(input, 1e6);
    const opps = 0.35 * (90 / 91.3125);
    expect(late).toBeCloseTo(opps * 0.2, 6);
    expect(at90).toBeLessThan(late * 0.1);
    const won = rows[5]!;
    // Only the win rate moves (20% to 23%), so the lift is the same at every month.
    expect(dealWonLiftVaries(input)).toBe(false);
    expect(dealWonLift(input, won.rung)).toBeCloseTo(0.23 / 0.2 - 1, 12);
    expect(dealWonLiftAt(input, won.rung, 365)).toBeCloseTo(0.23 / 0.2 - 1, 12);
  });

  it('a shorter target cycle makes the win lift depend on the month', () => {
    const faster = structuredClone(input);
    faster.target.cycle_median_months = input.baseline.cycle_median_months * 0.75;
    const won = buildLadder(faster)[5]!;
    expect(dealWonLiftVaries(faster)).toBe(true);
    const early = dealWonLiftAt(faster, won.rung, 120)!;
    const late = dealWonLiftAt(faster, won.rung, 3650)!;
    // Early on, a faster cycle adds many more closed wins; after every deal has closed, only
    // the win rate is left.
    expect(early).toBeGreaterThan(late);
    expect(late).toBeCloseTo(0.23 / 0.2 - 1, 3);
  });

  it('marks adoption rungs as not comparable', () => {
    expect(rows.filter((r) => !r.comparable).map((r) => r.rung.id)).toEqual([
      'M1_workflow_runs',
      'M2_evidence_opened',
      'M3_used_with_customer',
    ]);
  });
});
