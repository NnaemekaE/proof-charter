// Sales velocity decomposition: opportunities x win rate x deal size / cycle length.
// Each lever is tagged by whether a proof window can observe it, using the cycle model.

import type { Baseline, Funnel } from './schema.ts';
import { cycleFromMonths, windowCheck } from './window.ts';
import { lognormCdf } from './stats.ts';

export type LeverId = keyof Funnel;

export type Observability = 'observable' | 'partly observable' | 'not observable';

export interface Lever {
  id: LeverId;
  name: string;
  baseline: number;
  target: number;
  /** Multiplier this lever contributes to velocity (cycle enters inverted). */
  factor: number;
  /** Share of the log change in velocity carried by this lever (sums to 1 when change != 0). */
  logShare: number | null;
  observability: Observability;
  why: string;
}

export interface VelocityResult {
  baselineVelocity: number;
  targetVelocity: number;
  ratio: number;
  levers: Lever[];
}

/** Velocity per account per month: opps per quarter x win rate x size / cycle months. */
export function velocity(f: Funnel): number {
  return (
    (f.opportunities_per_account_per_quarter * f.win_rate * f.average_deal_size) /
    f.cycle_median_months
  );
}

/**
 * Thresholds for the observability tags. ASSUMPTION, documented in the charter annex. Win rate
 * and deal size use the share of deals opened in the window that close inside it; the cycle
 * median uses the day-1 cohort (the most favorable case) and needs half of it closed.
 */
export const OBSERVABLE_SHARE = 0.5;
export const PARTLY_OBSERVABLE_SHARE = 0.1;

function tag(share: number): Observability {
  if (share >= OBSERVABLE_SHARE) return 'observable';
  if (share >= PARTLY_OBSERVABLE_SHARE) return 'partly observable';
  return 'not observable';
}

const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;

export function decomposeVelocity(
  baseline: Baseline,
  target: Partial<Funnel>,
  windowDays: number,
): VelocityResult {
  const t: Funnel = {
    opportunities_per_account_per_quarter:
      target.opportunities_per_account_per_quarter ??
      baseline.opportunities_per_account_per_quarter,
    win_rate: target.win_rate ?? baseline.win_rate,
    average_deal_size: target.average_deal_size ?? baseline.average_deal_size,
    cycle_median_months: target.cycle_median_months ?? baseline.cycle_median_months,
  };
  const v0 = velocity(baseline);
  const v1 = velocity(t);
  const ratio = v1 / v0;
  const lnTotal = Math.log(ratio);
  const cycle = cycleFromMonths(baseline.cycle_median_months, baseline.cycle_log_sd);
  const wc = windowCheck(cycle, windowDays);
  const newShare = wc.shareNewClosingInWindow;
  const day1Share = lognormCdf(windowDays, cycle.medianDays, cycle.logSd);

  const make = (
    id: LeverId,
    name: string,
    factor: number,
    observability: Observability,
    why: string,
  ): Lever => ({
    id,
    name,
    baseline: baseline[id],
    target: t[id],
    factor,
    logShare: Math.abs(lnTotal) > 1e-12 ? Math.log(factor) / lnTotal : null,
    observability,
    why,
  });

  const levers: Lever[] = [
    make(
      'opportunities_per_account_per_quarter',
      'Opportunities',
      t.opportunities_per_account_per_quarter / baseline.opportunities_per_account_per_quarter,
      'observable',
      'Opportunity creation is counted as it happens, inside the window.',
    ),
    make(
      'win_rate',
      'Win rate',
      t.win_rate / baseline.win_rate,
      tag(newShare),
      `Needs closed deals: ${pct(newShare)} of deals opened in the window close inside it.`,
    ),
    make(
      'average_deal_size',
      'Deal size',
      t.average_deal_size / baseline.average_deal_size,
      tag(newShare),
      `Realized size needs closed deals (${pct(newShare)} close inside the window); amounts on new opportunities are projections.`,
    ),
    make(
      'cycle_median_months',
      'Cycle length (inverted)',
      baseline.cycle_median_months / t.cycle_median_months,
      day1Share >= OBSERVABLE_SHARE ? 'observable' : 'not observable',
      day1Share >= OBSERVABLE_SHARE
        ? `A median is readable once half of the deals have closed: ${pct(day1Share)} of deals opened on day 1 close by the last day.`
        : `A median is readable only once half of the deals have closed. Even for deals opened on day 1, the cohort with the longest exposure, only ${pct(day1Share)} close by the last day, so at most the ${Math.floor(100 * day1Share)}th percentile of cycle length is readable, not the median.`,
    ),
  ];
  return { baselineVelocity: v0, targetVelocity: v1, ratio, levers };
}
