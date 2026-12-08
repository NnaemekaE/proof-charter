// Assemble everything a charter shows from one validated input. The cheap parts are computed
// synchronously; the power table is the slow part and runs in a Web Worker in the browser.

import type { CharterInput, DesignId, Outcome } from './schema.ts';
import { DESIGN_IDS } from './schema.ts';
import { decomposeVelocity, type VelocityResult } from './velocity.ts';
import { DAYS_PER_MONTH, cycleFromMonths, windowCheck, type WindowCheck } from './window.ts';
import { buildLadder, newPipelineWinsBaseline, type LadderRow } from './ladder.ts';
import { fiscalCheck, type FiscalCheck } from './fiscal.ts';
import { freezeChecklist, type FreezeItem } from './freeze.ts';
import { metricSetFingerprint, readoutTemplate, type Readout } from './decision.ts';
import { recommendDesign, designFacts, type DesignFacts, type Recommendation } from './design.ts';
import {
  Simulator,
  closedFormPower,
  findMdeWith,
  type PowerSpec,
  type SimDesign,
} from './power.ts';

export type PowerColumn = DesignId | 'reference';
export const POWER_COLUMNS: readonly PowerColumn[] = [...DESIGN_IDS, 'reference'];

export interface PowerCell {
  metricId: string;
  column: PowerColumn;
  outcome: Outcome;
  baseline: number;
  hypothesizedLift: number | null;
  applicable: boolean;
  note: string | null;
  /** Simulated MDE (relative lift) at the target power; null when above the cap. */
  mde: number | null;
  cap: number;
  /** Simulated power at the hypothesized lift. */
  powerAtHypothesis: number | null;
  /** Closed-form MDE, reference column only (no clustering, complete randomization). */
  closedFormMde: number | null;
}

export interface DealWonTiming {
  metricId: string;
  design: DesignId;
  applicable: boolean;
  hypothesizedLift: number | null;
  /** Earliest readout month (after day 0) with power at or above the target; null if none. */
  earliestMonth: number | null;
  powerAtMonth: number | null;
  baselineAtMonth: number | null;
  /** Minimum detectable win lift if the readout waits until the reference month. */
  referenceMonth: number;
  mdeAtReferenceMonth: number | null;
  capAtReferenceMonth: number;
}

/** The later readout month at which the new-pipeline MDE is reported (ASSUMPTION). */
export const DEAL_WON_REFERENCE_MONTH = 12;

export interface PowerTable {
  runs: number;
  seed: number;
  alpha: number;
  targetPower: number;
  icc: number;
  accounts: number;
  sellers: number;
  cells: PowerCell[];
  dealWon: DealWonTiming[];
}

export interface StaticModel {
  input: CharterInput;
  defaulted: string[];
  velocity: VelocityResult;
  windowBaseline: WindowCheck;
  windowTarget: WindowCheck | null;
  ladder: LadderRow[];
  fiscal: FiscalCheck;
  freeze: FreezeItem[];
  readout: Readout;
  fingerprint: string;
  designs: DesignFacts[];
}

export interface CharterModel extends StaticModel {
  power: PowerTable;
  recommendation: Recommendation;
}

export function computeStatic(input: CharterInput, defaulted: string[]): StaticModel {
  const b = input.baseline;
  const w = input.proof.window_days;
  const windowBaseline = windowCheck(cycleFromMonths(b.cycle_median_months, b.cycle_log_sd), w);
  const windowTarget =
    input.target.cycle_median_months !== undefined &&
    input.target.cycle_median_months !== b.cycle_median_months
      ? windowCheck(cycleFromMonths(input.target.cycle_median_months, b.cycle_log_sd), w)
      : null;
  return {
    input,
    defaulted,
    velocity: decomposeVelocity(b, input.target, w),
    windowBaseline,
    windowTarget,
    ladder: buildLadder(input),
    fiscal: fiscalCheck(
      input.fiscal_calendar.fiscal_year_start_month,
      input.proof.day0,
      w,
      input.fiscal_calendar.pull_forward_days,
    ),
    freeze: freezeChecklist(input),
    readout: readoutTemplate(input),
    fingerprint: metricSetFingerprint(input),
    designs: designFacts(input),
  };
}

function specFor(
  input: CharterInput,
  outcome: Outcome,
  baseline: number,
  overdispersion: number | null,
  column: PowerColumn,
): PowerSpec {
  const design: SimDesign = column === 'reference' ? 'account' : column;
  return {
    outcome,
    baseline,
    accounts: input.population.accounts,
    sellers: input.population.sellers,
    icc: column === 'reference' ? 0 : input.design.seller_icc,
    overdispersion,
    design,
    alpha: input.power.alpha,
    periods: input.design.stepped_periods,
  };
}

/** Closed-form MDE for complete randomization without clustering (bisection on the formula). */
export function closedFormMde(
  outcome: Outcome,
  baseline: number,
  nPerArm: number,
  alpha: number,
  targetPower: number,
  cap: number,
  overdispersion: number | null,
): number | null {
  const at = (l: number): number =>
    closedFormPower(outcome, baseline, l, nPerArm, alpha, overdispersion);
  if (at(cap) < targetPower) return null;
  let lo = 0;
  let hi = cap;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) >= targetPower) hi = mid;
    else lo = mid;
  }
  return hi;
}

export interface PowerOptions {
  runs: number;
  seed: number;
  /** Runs after each cell, for progress display. */
  onProgress?: (done: number, total: number) => void;
}

/** MDE tolerance on the relative lift (one percentage point). */
export const MDE_TOLERANCE = 0.01;

export function computePower(input: CharterInput, opts: PowerOptions): PowerTable {
  const ladder = buildLadder(input);
  const compared = ladder.filter((r) => r.comparable && r.baselineAtDay90 !== null);
  const cells: PowerCell[] = [];
  const dealWon: DealWonTiming[] = [];
  const dealRows = compared.filter((r) => r.rung.kind === 'deal_won_new_pipeline');
  const total = compared.length * POWER_COLUMNS.length + dealRows.length * 2;
  let done = 0;
  const tick = (): void => {
    done += 1;
    opts.onProgress?.(done, total);
  };
  for (const row of compared) {
    const r = row.rung;
    const baseline = row.baselineAtDay90!;
    for (const column of POWER_COLUMNS) {
      const notApplicable =
        r.kind === 'deal_won_new_pipeline' && column === 'stepped'
          ? 'Stepped periods are shorter than the sales cycle.'
          : null;
      const cap =
        r.outcome === 'binary'
          ? Math.min(input.power.max_lift, 1 / baseline - 1)
          : input.power.max_lift;
      if (notApplicable) {
        cells.push({
          metricId: r.id,
          column,
          outcome: r.outcome,
          baseline,
          hypothesizedLift: row.hypothesizedLift,
          applicable: false,
          note: notApplicable,
          mde: null,
          cap,
          powerAtHypothesis: null,
          closedFormMde: null,
        });
        tick();
        continue;
      }
      const spec = specFor(input, r.outcome, baseline, r.overdispersion, column);
      const sim = new Simulator(spec, opts.runs, opts.seed, `cell|${r.id}`);
      const m = findMdeWith(sim, {
        targetPower: input.power.target_power,
        runs: opts.runs,
        seed: opts.seed,
        maxLift: input.power.max_lift,
        tolerance: MDE_TOLERANCE,
      });
      const pHyp =
        row.hypothesizedLift !== null && row.hypothesizedLift <= m.cap
          ? sim.power(row.hypothesizedLift).power
          : null;
      cells.push({
        metricId: r.id,
        column,
        outcome: r.outcome,
        baseline,
        hypothesizedLift: row.hypothesizedLift,
        applicable: true,
        note: null,
        mde: m.mde,
        cap: m.cap,
        powerAtHypothesis: pHyp,
        closedFormMde:
          column === 'reference'
            ? closedFormMde(
                r.outcome,
                baseline,
                input.population.accounts / 2,
                input.power.alpha,
                input.power.target_power,
                m.cap,
                r.overdispersion,
              )
            : null,
      });
      tick();
    }
  }
  for (const row of dealRows) {
    const r = row.rung;
    for (const design of ['within_seller', 'seller_cluster'] as const) {
      const lift = row.hypothesizedLift;
      const refMonth = Math.min(DEAL_WON_REFERENCE_MONTH, input.power.max_readout_month);
      const refSpec = specFor(
        input,
        'count',
        newPipelineWinsBaseline(input, refMonth * DAYS_PER_MONTH),
        r.overdispersion,
        design,
      );
      const refMde = findMdeWith(new Simulator(refSpec, opts.runs, opts.seed, `ref|${r.id}`), {
        targetPower: input.power.target_power,
        runs: opts.runs,
        seed: opts.seed,
        maxLift: input.power.max_lift,
        tolerance: MDE_TOLERANCE,
      });
      const base0: DealWonTiming = {
        metricId: r.id,
        design,
        applicable: true,
        hypothesizedLift: lift,
        earliestMonth: null,
        powerAtMonth: null,
        baselineAtMonth: null,
        referenceMonth: refMonth,
        mdeAtReferenceMonth: refMde.mde,
        capAtReferenceMonth: refMde.cap,
      };
      if (lift === null || !(lift > 0)) {
        dealWon.push({ ...base0, applicable: false });
        tick();
        continue;
      }
      const powerAtMonth = (month: number): { p: number; base: number } => {
        const base = newPipelineWinsBaseline(input, month * DAYS_PER_MONTH);
        const spec = specFor(input, 'count', base, r.overdispersion, design);
        return {
          p: new Simulator(spec, opts.runs, opts.seed, `month|${r.id}`).power(lift).power,
          base,
        };
      };
      const firstMonth = Math.ceil(input.proof.window_days / DAYS_PER_MONTH);
      const maxMonth = input.power.max_readout_month;
      let result: DealWonTiming = base0;
      const last = powerAtMonth(maxMonth);
      if (last.p >= input.power.target_power) {
        let lo = firstMonth - 1;
        let hi = maxMonth;
        let best = last;
        while (hi - lo > 1) {
          const mid = Math.floor((lo + hi) / 2);
          const pm = powerAtMonth(mid);
          if (pm.p >= input.power.target_power) {
            hi = mid;
            best = pm;
          } else lo = mid;
        }
        result = { ...result, earliestMonth: hi, powerAtMonth: best.p, baselineAtMonth: best.base };
      } else {
        result = { ...result, powerAtMonth: last.p, baselineAtMonth: last.base };
      }
      dealWon.push(result);
      tick();
    }
  }
  return {
    runs: opts.runs,
    seed: opts.seed,
    alpha: input.power.alpha,
    targetPower: input.power.target_power,
    icc: input.design.seller_icc,
    accounts: input.population.accounts,
    sellers: input.population.sellers,
    cells,
    dealWon,
  };
}

export function assembleCharter(s: StaticModel, power: PowerTable): CharterModel {
  const primary = s.input.decision_rule.primary_metric;
  const primaryRow = s.ladder.find((r) => r.rung.id === primary);
  const mdes = {} as Record<DesignId, number | null>;
  for (const d of DESIGN_IDS) {
    mdes[d] = power.cells.find((c) => c.metricId === primary && c.column === d)?.mde ?? null;
  }
  const lift = primaryRow?.hypothesizedLift ?? s.input.decision_rule.convert_min_lift;
  return { ...s, power, recommendation: recommendDesign(s.input, mdes, lift) };
}

export function computeCharter(
  input: CharterInput,
  defaulted: string[],
  opts: PowerOptions,
): CharterModel {
  return assembleCharter(computeStatic(input, defaulted), computePower(input, opts));
}
