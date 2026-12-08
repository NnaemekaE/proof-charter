import { describe, expect, it } from 'vitest';
import {
  Simulator,
  closedFormPower,
  findMde,
  sellerVarianceForIcc,
  simulatePower,
  specProblem,
  type PowerSpec,
} from '../src/model/power.ts';
import { closedFormMde } from '../src/model/charter.ts';
import { CHECK_CONFIGS, closedFormChecks } from '../src/node/results.ts';

const base: Omit<PowerSpec, 'outcome' | 'baseline' | 'design'> = {
  accounts: 800,
  sellers: 25,
  icc: 0,
  overdispersion: null,
  alpha: 0.05,
  periods: 3,
};

describe('simulated power against closed form, unclustered', () => {
  it('agrees within 0.03 for binary and count outcomes (complete randomization)', () => {
    const checks = closedFormChecks();
    expect(checks).toHaveLength(CHECK_CONFIGS.length);
    for (const c of checks) {
      expect(Math.abs(c.simulated - c.closedForm)).toBeLessThan(0.03);
    }
  });

  it('within-seller randomization with ICC 0 also matches the closed form', () => {
    for (const [outcome, baseline, lift] of [
      ['binary', 0.3, 0.25],
      ['count', 0.9, 0.2],
    ] as const) {
      const sim = simulatePower(
        { ...base, outcome, baseline, design: 'within_seller' },
        lift,
        3000,
        11,
      );
      const cf = closedFormPower(outcome, baseline, lift, 400, 0.05);
      expect(Math.abs(sim.power - cf)).toBeLessThan(0.03);
    }
  });

  it('closed-form MDE inverts closed-form power', () => {
    const m = closedFormMde('binary', 0.3, 400, 0.05, 0.8, 2, null)!;
    expect(closedFormPower('binary', 0.3, m, 400, 0.05)).toBeCloseTo(0.8, 6);
    expect(closedFormMde('count', 0.001, 50, 0.05, 0.8, 0.5, null)).toBeNull();
  });
});

describe('type I error at zero effect', () => {
  for (const design of ['account', 'within_seller', 'seller_cluster', 'stepped'] as const) {
    it(`${design} rejects about alpha of the time`, () => {
      const p = simulatePower(
        { ...base, icc: 0.05, overdispersion: 2, outcome: 'count', baseline: 0.9, design },
        0,
        2000,
        3,
      ).power;
      expect(p).toBeGreaterThan(0.025);
      expect(p).toBeLessThan(0.08);
    });
  }
});

describe('clustering', () => {
  it('lowers seller-cluster power as the ICC grows', () => {
    const at = (icc: number) =>
      simulatePower(
        { ...base, icc, outcome: 'count', baseline: 0.9, design: 'seller_cluster' },
        0.3,
        1500,
        5,
      ).power;
    const p0 = at(0);
    const p1 = at(0.05);
    const p2 = at(0.15);
    expect(p0).toBeGreaterThan(p1);
    expect(p1).toBeGreaterThan(p2);
  });

  it('costs seller clusters more than within-seller randomization', () => {
    const spec = { ...base, icc: 0.05, outcome: 'binary' as const, baseline: 0.35 };
    const within = simulatePower({ ...spec, design: 'within_seller' }, 0.25, 1500, 8).power;
    const cluster = simulatePower({ ...spec, design: 'seller_cluster' }, 0.25, 1500, 8).power;
    expect(within).toBeGreaterThan(cluster + 0.1);
  });

  it('maps an ICC to a seller variance that reproduces it', () => {
    const v = sellerVarianceForIcc('count', 0.9, 0.05, null);
    // ICC = lam v / (1 + lam v) for Poisson-gamma.
    expect((0.9 * v) / (1 + 0.9 * v)).toBeCloseTo(0.05, 12);
    expect(sellerVarianceForIcc('binary', 0.3, 0.1, null)).toBe(0.1);
    expect(sellerVarianceForIcc('count', 0.9, 0, 2)).toBe(0);
  });
});

describe('MDE search', () => {
  it('is deterministic in the seed', () => {
    const spec: PowerSpec = { ...base, outcome: 'count', baseline: 0.9, design: 'within_seller' };
    const a = findMde(spec, { targetPower: 0.8, runs: 400, seed: 42, maxLift: 3 });
    const b = findMde(spec, { targetPower: 0.8, runs: 400, seed: 42, maxLift: 3 });
    expect(a).toEqual(b);
    expect(a.powerAtMde!).toBeGreaterThanOrEqual(0.8);
  });

  it('shrinks as accounts grow', () => {
    const m = (accounts: number) =>
      findMde(
        { ...base, accounts, outcome: 'count', baseline: 0.9, design: 'within_seller' },
        { targetPower: 0.8, runs: 600, seed: 1, maxLift: 3, tolerance: 0.01 },
      ).mde!;
    expect(m(400)).toBeGreaterThan(m(1600));
  });

  it('returns null above the cap, and caps binary lifts at p = 1', () => {
    const tiny = findMde(
      { ...base, outcome: 'count', baseline: 0.001, design: 'within_seller' },
      { targetPower: 0.8, runs: 300, seed: 1, maxLift: 3 },
    );
    expect(tiny.mde).toBeNull();
    const bin = findMde(
      { ...base, outcome: 'binary', baseline: 0.6, design: 'within_seller' },
      { targetPower: 0.8, runs: 300, seed: 1, maxLift: 3 },
    );
    expect(bin.cap).toBeCloseTo(1 / 0.6 - 1, 12);
  });

  it('reuses cached draws: a simulator gives the same answer twice', () => {
    const sim = new Simulator(
      { ...base, outcome: 'binary', baseline: 0.3, design: 'stepped' },
      300,
      9,
    );
    expect(sim.power(0.3)).toEqual(sim.power(0.3));
  });
});

describe('spec checks', () => {
  it('rejects specs that cannot be analyzed', () => {
    expect(
      specProblem({
        ...base,
        accounts: 30,
        outcome: 'count',
        baseline: 1,
        design: 'within_seller',
      }),
    ).not.toBeNull();
    expect(
      specProblem({ ...base, sellers: 3, outcome: 'count', baseline: 1, design: 'seller_cluster' }),
    ).not.toBeNull();
    expect(
      specProblem({ ...base, sellers: 3, outcome: 'count', baseline: 1, design: 'stepped' }),
    ).not.toBeNull();
    expect(
      specProblem({ ...base, outcome: 'binary', baseline: 1, design: 'account' }),
    ).not.toBeNull();
    expect(() =>
      simulatePower({ ...base, outcome: 'binary', baseline: 1.2, design: 'account' }, 0.1, 10, 1),
    ).toThrow();
  });
});
