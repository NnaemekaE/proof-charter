import { describe, expect, it } from 'vitest';
import {
  Simulator,
  closedFormPower,
  findMde,
  periodProbability,
  sellerParameter,
  sellerRelVarFromIcc,
  sellerVarianceForIcc,
  simulatePower,
  specProblem,
  windowProbability,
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
    const opts = { targetPower: 0.8, runs: 400, seed: 42, maxLift: 3, tolerance: 0.01 };
    const a = findMde(spec, opts);
    const b = findMde(spec, opts);
    expect(a).toEqual(b);
    // The bracket is tight: the same draws give at least 80% power at the MDE and less than 80%
    // one tolerance step below it.
    const sim = new Simulator(spec, 400, 42, 'mde');
    expect(sim.power(a.mde!).power).toBe(a.powerAtMde);
    expect(a.powerAtMde!).toBeGreaterThanOrEqual(0.8);
    expect(sim.power(a.mde! - 0.01).power).toBeLessThan(0.8);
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

describe('one scale for every design', () => {
  it('per-period probabilities add up to the window probability', () => {
    for (const [p, lift, periods] of [
      [0.35, 0, 3],
      [0.35, 0.25, 3],
      [0.1, 1.5, 4],
      [0.6, 1 / 0.6 - 1, 3],
    ] as const) {
      const h = periodProbability(p, lift, periods);
      expect(windowProbability(h, periods)).toBeCloseTo(Math.min(1, p * (1 + lift)), 12);
    }
    expect(periodProbability(0.35, 0.2, 1)).toBeCloseTo(0.42, 12);
  });

  it('the stepped readout recovers a window-scale lift for a binary rung', () => {
    // A treated seller-period draws at the per-period probability of the treated window rate,
    // and the estimator maps back to the window scale, so the average estimate is the lift.
    const spec: PowerSpec = { ...base, outcome: 'binary', baseline: 0.35, design: 'stepped' };
    const sim = new Simulator(spec, 600, 5);
    expect(sim.meanEstimate(0)).toBeCloseTo(0, 1);
    expect(Math.abs(sim.meanEstimate(0.3) - 0.3)).toBeLessThan(0.03);
    // The within-seller readout of the same rung agrees.
    const within = new Simulator({ ...spec, design: 'within_seller' }, 600, 5);
    expect(Math.abs(within.meanEstimate(0.3) - 0.3)).toBeLessThan(0.03);
  });

  it('one seller heterogeneity for every rung: the seller multiplier does not depend on the rung', () => {
    // Stated as an ICC at a reference count rung, carried to other rungs as a fixed relative
    // variance of the seller mean.
    const rv = sellerRelVarFromIcc('count', 0.9, 0.05, 2);
    for (const baseline of [0.9, 0.05, 0.002]) {
      const spec: PowerSpec = { ...base, outcome: 'count', baseline, design: 'within_seller' };
      expect(sellerParameter({ ...spec, sellerRelVar: rv })).toBeCloseTo(rv, 12);
    }
    for (const p of [0.35, 0.1]) {
      const spec: PowerSpec = { ...base, outcome: 'binary', baseline: p, design: 'within_seller' };
      const iccP = sellerParameter({ ...spec, sellerRelVar: rv });
      // Beta ICC on the probability scale: Var(p_s) = icc p (1 - p); relative variance / p^2.
      expect((iccP * p * (1 - p)) / (p * p)).toBeCloseTo(rv, 12);
    }
    // Without a fixed relative variance, the old per-rung ICC mapping still applies.
    const rare: PowerSpec = {
      ...base,
      icc: 0.05,
      outcome: 'count',
      baseline: 0.002,
      design: 'within_seller',
    };
    expect(sellerParameter(rare)).toBeGreaterThan(10 * rv);
  });
});

describe('what the decision rule does', () => {
  const spec: PowerSpec = {
    ...base,
    icc: 0.05,
    overdispersion: 2,
    outcome: 'count',
    baseline: 0.9,
    design: 'within_seller',
  };
  const rule = { ciLevel: 0.9, convertMinLift: 0.1, extendMinLift: 0.05, canExtend: true };
  const sim = new Simulator(spec, 800, 11);

  it('shares add to one, and Convert is rare when the tool does nothing', () => {
    const z = sim.decisionOc(0, rule);
    expect(z.convert + z.extend + z.stop).toBeCloseTo(1, 12);
    // Convert needs the 90% lower bound above 0 (at most 5% one-sided) and a +10% point.
    expect(z.convert).toBeLessThan(0.07);
  });

  it('Convert becomes likely at a large true lift, and no extension means no Extend', () => {
    expect(sim.decisionOc(0.4, rule).convert).toBeGreaterThan(0.9);
    expect(sim.decisionOc(0.1, { ...rule, canExtend: false }).extend).toBe(0);
  });
});
