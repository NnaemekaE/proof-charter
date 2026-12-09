// The leading-indicator ladder: workflow run, evidence opened, used with the customer,
// executive meeting held, opportunity created or stage advanced, deal won.
// Each rung has a window, a source of truth, and a pre-agreed conversion to the next rung, so a
// day-90 lift on an early rung converts to projected (never realized) revenue.

import type { CharterInput, Funnel, Rung } from './schema.ts';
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

type WinsFunnel = Pick<
  Funnel,
  'opportunities_per_account_per_quarter' | 'win_rate' | 'cycle_median_months'
>;

function winsByDay(input: CharterInput, f: WinsFunnel, day: number): number {
  const w = input.proof.window_days;
  const oppsInWindow = f.opportunities_per_account_per_quarter * (w / DAYS_PER_QUARTER);
  const cycle = cycleFromMonths(f.cycle_median_months, input.baseline.cycle_log_sd);
  return oppsInWindow * f.win_rate * shareClosedByDay(cycle, w, day);
}

/** Expected wins per account from window-opened opportunities, closed by day d. */
export function newPipelineWinsBaseline(input: CharterInput, day: number): number {
  return winsByDay(input, input.baseline, day);
}

/** The target funnel: the baseline with every target field (volume, win rate, cycle) applied. */
export function targetWinsFunnel(input: CharterInput): WinsFunnel {
  const b = input.baseline;
  const t = input.target;
  return {
    opportunities_per_account_per_quarter:
      t.opportunities_per_account_per_quarter ?? b.opportunities_per_account_per_quarter,
    win_rate: t.win_rate ?? b.win_rate,
    cycle_median_months: t.cycle_median_months ?? b.cycle_median_months,
  };
}

/** Whether the target sets any lever that changes new-pipeline wins. */
function targetMovesWins(input: CharterInput): boolean {
  const t = input.target;
  return (
    t.opportunities_per_account_per_quarter !== undefined ||
    t.win_rate !== undefined ||
    t.cycle_median_months !== undefined
  );
}

/**
 * Lift hypothesized for the deal-won rung when read on day d. With a target funnel, it is the
 * target's expected wins by day d over the baseline's, minus 1: volume, win rate, and cycle all
 * count, so a shorter target cycle makes the hypothesis larger early and smaller later. Without
 * a target, the rung's own hypothesized_lift.
 */
export function dealWonLiftAt(input: CharterInput, rung: Rung, day: number): number | null {
  if (!targetMovesWins(input)) return rung.hypothesized_lift;
  const base = newPipelineWinsBaseline(input, day);
  if (!(base > 0)) return null;
  return winsByDay(input, targetWinsFunnel(input), day) / base - 1;
}

/** True when the deal-won hypothesis depends on the readout day (a target cycle is set). */
export function dealWonLiftVaries(input: CharterInput): boolean {
  const c = input.target.cycle_median_months;
  return c !== undefined && c !== input.baseline.cycle_median_months;
}

/** Lift hypothesized for the deal-won rung at the day-0 window length (the day-90 readout). */
export function dealWonLift(input: CharterInput, rung: Rung): number | null {
  return dealWonLiftAt(input, rung, input.proof.window_days);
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
