import { describe, expect, it } from 'vitest';
import {
  incBeta,
  lnGamma,
  lognormCdf,
  lognormLimitedMean,
  lognormMean,
  normCdf,
  normInv,
  tCdf,
  tInv,
} from '../src/model/stats.ts';

describe('normal distribution', () => {
  it('matches reference values', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 15);
    expect(normCdf(1.959963984540054)).toBeCloseTo(0.975, 12);
    expect(normCdf(-1)).toBeCloseTo(0.15865525393145707, 12);
    expect(normCdf(3)).toBeCloseTo(0.9986501019683699, 12);
  });
  it('inverts its CDF', () => {
    for (const p of [1e-6, 0.001, 0.025, 0.2, 0.5, 0.8, 0.975, 0.999999]) {
      expect(normCdf(normInv(p))).toBeCloseTo(p, 10);
    }
    expect(normInv(0.975)).toBeCloseTo(1.959963984540054, 9);
  });
});

describe('gamma, beta, t', () => {
  it('lnGamma matches factorials', () => {
    expect(Math.exp(lnGamma(5))).toBeCloseTo(24, 9);
    expect(Math.exp(lnGamma(0.5))).toBeCloseTo(Math.sqrt(Math.PI), 10);
  });
  it('incBeta matches closed forms', () => {
    expect(incBeta(0.3, 1, 1)).toBeCloseTo(0.3, 12);
    expect(incBeta(0.3, 2, 1)).toBeCloseTo(0.09, 12);
  });
  it('t quantiles match published tables', () => {
    expect(tInv(0.975, 10)).toBeCloseTo(2.228139, 5);
    expect(tInv(0.975, 23)).toBeCloseTo(2.068658, 5);
    expect(tInv(0.975, 47)).toBeCloseTo(2.011741, 5);
    expect(tCdf(0, 5)).toBeCloseTo(0.5, 12);
    expect(tInv(0.025, 10)).toBeCloseTo(-2.228139, 5);
  });
});

describe('lognormal helpers', () => {
  it('limited mean tends to the mean and is bounded by w', () => {
    expect(lognormLimitedMean(1e9, 200, 0.6)).toBeCloseTo(lognormMean(200, 0.6), 6);
    expect(lognormLimitedMean(90, 200, 0.6)).toBeLessThan(90);
    expect(lognormCdf(200, 200, 0.6)).toBeCloseTo(0.5, 12);
  });
});
