import { describe, expect, it } from 'vitest';
import { decomposeVelocity, velocity } from '../src/model/velocity.ts';
import { scenario } from './helpers.ts';

describe('velocity decomposition', () => {
  it('reproduces the illustrative velocity example: (25/21) x (7/5) = 1.6667', () => {
    const { input } = scenario('velocity_example');
    const v = decomposeVelocity(input.baseline, input.target, input.proof.window_days);
    expect(v.ratio.toFixed(4)).toBe('1.6667');
    expect(v.ratio).toBeCloseTo((25 / 21) * (7 / 5), 12);
  });

  it('splits the log change across levers', () => {
    const { input } = scenario('velocity_example');
    const v = decomposeVelocity(input.baseline, input.target, 90);
    const total = v.levers.reduce((a, l) => a + (l.logShare ?? 0), 0);
    expect(total).toBeCloseTo(1, 12);
    const win = v.levers.find((l) => l.id === 'win_rate')!;
    const cycle = v.levers.find((l) => l.id === 'cycle_median_months')!;
    expect(win.factor).toBeCloseTo(25 / 21, 12);
    expect(cycle.factor).toBeCloseTo(7 / 5, 12);
  });

  it('tags levers by what a 90-day window can see', () => {
    const { input } = scenario('velocity_example');
    const v = decomposeVelocity(input.baseline, input.target, 90);
    const tag = (id: string) => v.levers.find((l) => l.id === id)!.observability;
    expect(tag('opportunities_per_account_per_quarter')).toBe('observable');
    expect(tag('win_rate')).toBe('not observable');
    expect(tag('average_deal_size')).toBe('not observable');
    // Only a share of day-1 deals closes by day 90, below one half, so the median cycle is not
    // readable: the tag says so, and the reason names the percentile that is readable.
    const cyc = v.levers.find((l) => l.id === 'cycle_median_months')!;
    expect(cyc.observability).toBe('not observable');
    expect(cyc.why).toMatch(/percentile of cycle length is readable, not the median/);
    // A short cycle is observable inside the window.
    const short = decomposeVelocity(
      { ...input.baseline, cycle_median_months: 1 },
      { win_rate: 0.25 },
      90,
    );
    expect(short.levers.find((l) => l.id === 'win_rate')!.observability).toBe('observable');
  });

  it('computes velocity per account per month', () => {
    expect(
      velocity({
        opportunities_per_account_per_quarter: 1,
        win_rate: 0.5,
        average_deal_size: 100,
        cycle_median_months: 5,
      }),
    ).toBe(10);
  });

  it('reports no shares when nothing changes', () => {
    const { input } = scenario('velocity_example');
    const v = decomposeVelocity(input.baseline, {}, 90);
    expect(v.ratio).toBe(1);
    expect(v.levers.every((l) => l.logShare === null)).toBe(true);
  });
});
