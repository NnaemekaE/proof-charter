import { describe, expect, it } from 'vitest';
import { Rng, hashString, poissonInv } from '../src/model/rng.ts';

describe('seeded generator', () => {
  it('is deterministic per seed and stream', () => {
    const a = new Rng(7, 1);
    const b = new Rng(7, 1);
    const c = new Rng(7, 2);
    const xs = Array.from({ length: 5 }, () => a.nextU32());
    expect(Array.from({ length: 5 }, () => b.nextU32())).toEqual(xs);
    expect(Array.from({ length: 5 }, () => c.nextU32())).not.toEqual(xs);
  });
  it('has sensible moments', () => {
    const r = new Rng(123);
    const n = 200000;
    let su = 0;
    let sn = 0;
    let sn2 = 0;
    let sg = 0;
    for (let i = 0; i < n; i++) {
      su += r.uniform();
      const z = r.normal();
      sn += z;
      sn2 += z * z;
      sg += r.gamma(2, 0.5);
    }
    expect(su / n).toBeCloseTo(0.5, 2);
    expect(sn / n).toBeCloseTo(0, 2);
    expect(sn2 / n).toBeCloseTo(1, 1);
    expect(sg / n).toBeCloseTo(1, 1);
  });
  it('gamma with shape below 1 and beta have the right means', () => {
    const r = new Rng(9);
    const n = 100000;
    let g = 0;
    let b = 0;
    for (let i = 0; i < n; i++) {
      g += r.gamma(0.4, 2);
      b += r.beta(2, 6);
    }
    expect(g / n).toBeCloseTo(0.8, 1);
    expect(b / n).toBeCloseTo(0.25, 2);
  });
  it('hashString is stable', () => {
    expect(hashString('power')).toBe(hashString('power'));
    expect(hashString('a')).not.toBe(hashString('b'));
  });
});

describe('Poisson by inversion', () => {
  it('is monotone in the mean for a fixed uniform (common random numbers)', () => {
    for (const u of [0.01, 0.3, 0.5, 0.9, 0.999]) {
      let prev = -1;
      for (const lam of [0.1, 0.5, 1, 2, 5, 20]) {
        const k = poissonInv(u, lam);
        expect(k).toBeGreaterThanOrEqual(prev);
        prev = k;
      }
    }
  });
  it('has mean lambda', () => {
    const r = new Rng(5);
    let s = 0;
    const n = 100000;
    for (let i = 0; i < n; i++) s += poissonInv(r.uniform(), 1.7);
    expect(s / n).toBeCloseTo(1.7, 1);
    expect(poissonInv(0.5, 0)).toBe(0);
  });
});
