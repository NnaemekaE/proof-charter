import { describe, expect, it } from 'vitest';
import { Rng } from '../src/model/rng.ts';
import {
  DAYS_PER_MONTH,
  cycleFromMonths,
  shareClosedByDay,
  windowCheck,
} from '../src/model/window.ts';

function drawT(r: Rng, median: number, sd: number): number {
  return median * Math.exp(sd * r.normal());
}

describe('window check, closed form against a seeded Monte Carlo', () => {
  const cycle = cycleFromMonths(7, 0.6);
  const w = 90;
  const wc = windowCheck(cycle, w);
  const r = new Rng(2027);
  const n = 200000;

  it('deals opened during the window that close inside it', () => {
    let hit = 0;
    for (let i = 0; i < n; i++) {
      const u = r.uniform() * w;
      if (u + drawT(r, cycle.medianDays, cycle.logSd) <= w) hit++;
    }
    expect(Math.abs(hit / n - wc.shareNewClosingInWindow)).toBeLessThan(0.003);
  });

  it('day-0 in-flight pipeline that closes inside the window', () => {
    // Stationary arrivals: simulate opens over a long past, keep those still open at day 0.
    let open = 0;
    let closeIn = 0;
    const horizon = 3000;
    for (let i = 0; i < n; i++) {
      const start = -r.uniform() * horizon;
      const end = start + drawT(r, cycle.medianDays, cycle.logSd);
      if (end > 0) {
        open++;
        if (end <= w) closeIn++;
      }
    }
    expect(Math.abs(closeIn / open - wc.shareInFlightClosingInWindow)).toBeLessThan(0.012);
  });

  it('most window closes come from day-0 pipeline on a 7-month cycle', () => {
    expect(wc.shareOfWindowClosesFromInFlight).toBeGreaterThan(0.9);
    expect(wc.shareNewClosingInWindow).toBeLessThan(0.1);
    expect(wc.shareOpenedDay1Closing).toBeLessThan(0.5);
  });

  it('shareClosedByDay matches simulation and rises to 1', () => {
    for (const d of [60, 90, 200, 400]) {
      let hit = 0;
      const m = 100000;
      for (let i = 0; i < m; i++) {
        const u = r.uniform() * w;
        if (u + drawT(r, cycle.medianDays, cycle.logSd) <= d) hit++;
      }
      expect(Math.abs(hit / m - shareClosedByDay(cycle, w, d))).toBeLessThan(0.005);
    }
    expect(shareClosedByDay(cycle, w, 90)).toBeCloseTo(wc.shareNewClosingInWindow, 12);
    expect(shareClosedByDay(cycle, w, 1e6)).toBeCloseTo(1, 6);
    expect(shareClosedByDay(cycle, w, 0)).toBe(0);
  });

  it('uses 365.25 / 12 days per month', () => {
    expect(DAYS_PER_MONTH).toBe(30.4375);
    expect(cycle.medianDays).toBeCloseTo(213.0625, 10);
  });
});
