// The leading-indicator ladder: workflow run, evidence opened, used with the customer,
// executive meeting held, opportunity created or stage advanced, deal won.
// Each rung has a window, a source of truth, and a pre-agreed conversion to the next rung, so a
// day-90 lift on an early rung converts to projected (never realized) revenue.

import type { CharterInput, Rung } from './schema.ts';
import { DAYS_PER_QUARTER, cycleFromMonths, shareClosedByDay } from './window.ts';

export interface LadderRow {
  rung: Rung;
  /** Projected revenue per unit of this rung through the pre-agreed conversions; null if a link is missing. */
  projectedRevenuePerUnit: number | null;
  /** Whether a treated-versus-control comparison is possible at all. */
  comparable: boolean;
  /** Baseline per account over the measurement window (derived for the deal-won rung at day 90). */
  baselineAtDay90: number | null;
  hypothesizedLift: number | null;
}

/** Expected wins per account from window-opened opportunities, closed by day d. */
export function newPipelineWinsBaseline(input: CharterInput, day: number): number {
  const b = input.baseline;
  const w = input.proof.window_days;
  const oppsInWindow = b.opportunities_per_account_per_quarter * (w / DAYS_PER_QUARTER);
  const cycle = cycleFromMonths(b.cycle_median_months, b.cycle_log_sd);
  return oppsInWindow * b.win_rate * shareClosedByDay(cycle, w, day);
}

/** Lift hypothesized for the deal-won rung: the target win rate if one is set. */
export function dealWonLift(input: CharterInput, rung: Rung): number | null {
  if (input.target.win_rate !== undefined)
    return input.target.win_rate / input.baseline.win_rate - 1;
  return rung.hypothesized_lift;
}

export function buildLadder(input: CharterInput): LadderRow[] {
  const rows = input.ladder;
  const revenue: (number | null)[] = new Array<number | null>(rows.length).fill(null);
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.kind === 'deal_won_new_pipeline') revenue[i] = input.baseline.average_deal_size;
    else if (i === rows.length - 1 || r.conversion_to_next === null) revenue[i] = null;
    else {
      const next = revenue[i + 1];
      revenue[i] = next === null || next === undefined ? null : r.conversion_to_next * next;
    }
  }
  return rows.map((r, i) => ({
    rung: r,
    projectedRevenuePerUnit: revenue[i] ?? null,
    comparable: r.comparable_to_control,
    baselineAtDay90:
      r.kind === 'deal_won_new_pipeline'
        ? newPipelineWinsBaseline(input, input.proof.window_days)
        : r.baseline_per_account,
    hypothesizedLift:
      r.kind === 'deal_won_new_pipeline' ? dealWonLift(input, r) : r.hypothesized_lift,
  }));
}
