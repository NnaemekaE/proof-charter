// The window check: how much of a sales cycle a 90-day proof can see.
//
// Cycle length T is lognormal with a given median and log standard deviation (ASSUMPTION).
// Opportunities arrive at a constant rate (ASSUMPTION), so the pipeline in flight on day 0 has
// the stationary age distribution. Under those two assumptions every quantity below has a
// closed form in E[min(T, w)], and a test checks each one against a seeded Monte Carlo run.

import { lognormCdf, lognormLimitedMean, lognormMean } from './stats.ts';

/** Days per month used everywhere (365.25 / 12). */
export const DAYS_PER_MONTH = 30.4375;
/** Days per quarter (365.25 / 4). */
export const DAYS_PER_QUARTER = 91.3125;

export interface CycleModel {
  medianDays: number;
  logSd: number;
}

export function cycleFromMonths(medianMonths: number, logSd: number): CycleModel {
  return { medianDays: medianMonths * DAYS_PER_MONTH, logSd };
}

export interface WindowCheck {
  windowDays: number;
  medianDays: number;
  logSd: number;
  meanDays: number;
  /** P(T <= w): a deal opened on day 1 closes inside the window. */
  shareOpenedDay1Closing: number;
  /** Share of deals opened during the window that also close inside it. */
  shareNewClosingInWindow: number;
  /** Share of the pipeline in flight on day 0 that closes inside the window. */
  shareInFlightClosingInWindow: number;
  /** Of all closes inside the window, the share that come from deals in flight on day 0. */
  shareOfWindowClosesFromInFlight: number;
}

export function windowCheck(cycle: CycleModel, windowDays: number): WindowCheck {
  const { medianDays, logSd } = cycle;
  const w = windowDays;
  const limited = lognormLimitedMean(w, medianDays, logSd);
  const meanT = lognormMean(medianDays, logSd);
  return {
    windowDays: w,
    medianDays,
    logSd,
    meanDays: meanT,
    shareOpenedDay1Closing: lognormCdf(w, medianDays, logSd),
    // Opened at a uniform time u in [0, w]; closes inside if T <= w - u.
    // (1/w) * integral_0^w F(s) ds = 1 - E[min(T, w)] / w.
    shareNewClosingInWindow: 1 - limited / w,
    // In-flight age density S(a) / E[T]; closing within w: integral_0^w S(u) du / E[T].
    shareInFlightClosingInWindow: limited / meanT,
    // Closes from in-flight: rate * E[min(T, w)]; from new: rate * (w - E[min(T, w)]).
    shareOfWindowClosesFromInFlight: limited / w,
  };
}

/**
 * Probability that an opportunity created at a uniform time inside the window [0, w] has
 * closed by day d (counted from day 0). Used for the new-pipeline deal-won rung.
 */
export function shareClosedByDay(cycle: CycleModel, windowDays: number, d: number): number {
  const w = windowDays;
  const { medianDays, logSd } = cycle;
  // integral_0^x F(s) ds = x - E[min(T, x)]
  const I = (x: number): number => (x <= 0 ? 0 : x - lognormLimitedMean(x, medianDays, logSd));
  if (d <= 0) return 0;
  return (I(d) - I(d - w)) / w;
}
