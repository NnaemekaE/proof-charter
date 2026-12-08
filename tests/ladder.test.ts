import { describe, expect, it } from 'vitest';
import { buildLadder, dealWonLift, newPipelineWinsBaseline } from '../src/model/ladder.ts';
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
    expect(rev[4]).toBeCloseTo(0.22 * size, 9);
    expect(rev[3]).toBeCloseTo(0.3 * 0.22 * size, 9);
    expect(rev[0]).toBeCloseTo(0.6 * 0.4 * 0.25 * 0.3 * 0.22 * size, 9);
  });

  it('derives the new-pipeline wins baseline from the funnel and cycle', () => {
    const at90 = newPipelineWinsBaseline(input, 90);
    const late = newPipelineWinsBaseline(input, 1e6);
    const opps = 0.35 * (90 / 91.3125);
    expect(late).toBeCloseTo(opps * 0.22, 6);
    expect(at90).toBeLessThan(late * 0.1);
    const won = rows[5]!;
    expect(dealWonLift(input, won.rung)).toBeCloseTo(0.25 / 0.22 - 1, 12);
  });

  it('marks adoption rungs as not comparable', () => {
    expect(rows.filter((r) => !r.comparable).map((r) => r.rung.id)).toEqual([
      'M1_workflow_runs',
      'M2_evidence_opened',
      'M3_used_with_customer',
    ]);
  });
});
