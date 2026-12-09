// Assemble everything a charter shows from one validated input. The cheap parts are computed
// synchronously; the power table is the slow part and runs in a Web Worker in the browser.

import type { CharterInput, DesignId, Outcome } from './schema.ts';
import { DESIGN_IDS } from './schema.ts';
import { decomposeVelocity, type VelocityResult } from './velocity.ts';
import { DAYS_PER_MONTH, cycleFromMonths, windowCheck, type WindowCheck } from './window.ts';
import {
  buildLadder,
  dealWonLiftAt,
  dealWonLiftVaries,
  newPipelineWinsBaseline,
  type LadderRow,
} from './ladder.ts';
import { fiscalCheck, type FiscalCheck } from './fiscal.ts';
import { freezeChecklist, type FreezeItem } from './freeze.ts';
import { metricSetFingerprint, readoutTemplate, type Readout } from './decision.ts';
import { recommendDesign, designFacts, type DesignFacts, type Recommendation } from './design.ts';
import {
  Simulator,
  closedFormPower,
  findMdeWith,
  sellerRelVarFromIcc,
  type DecisionOc,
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
  /**
   * Primary metric only: how often the pre-agreed rule says Convert, Extend, or Stop when the
   * true lift is zero and when it equals the hypothesized lift (no guardrail or kill criterion).
   */
  decisionAtZero: DecisionOc | null;
  decisionAtHypothesis: DecisionOc | null;
}

export interface DealWonTiming {
  metricId: string;
  design: DesignId;
  applicable: boolean;
  /** Hypothesized lift at the reported month (the earliest month, or the last month searched). */
  hypothesizedLift: number | null;
  /** True when the hypothesis changes with the readout month (a target cycle is set). */
  liftVaries: boolean;
  /** Earliest readout month (after day 0) with power at or above the target; null if none. */
  earliestMonth: number | null;
  powerAtMonth: number | null;
  baselineAtMonth: number | null;
  /** Minimum detectable win lift if the readout waits until the reference month. */
  referenceMonth: number;
  mdeAtReferenceMonth: number | null;
  capAtReferenceMonth: number;
  /** Hypothesized lift if read at the reference month. */
  liftAtReferenceMonth: number | null;
}

/** The later readout month at which the new-pipeline MDE is reported (ASSUMPTION). */
export const DEAL_WON_REFERENCE_MONTH = 12;

export interface PowerTable {
  runs: number;
  seed: number;
  alpha: number;
  targetPower: number;
  icc: number;
  /** Metric the ICC is stated at; seller heterogeneity is held fixed from there. */
  iccMetric: string;
  /** Standard deviation of the seller multiplier implied by the ICC at iccMetric. */
  sellerSd: number;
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
  fingerprint: string;
  designs: DesignFacts[];
}

export interface CharterModel extends StaticModel {
  power: PowerTable;
  recommendation: Recommendation;
  /** The day-90 readout template, pinned to the chosen design's estimator. */
  readout: Readout;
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
    fingerprint: metricSetFingerprint(input),
    designs: designFacts(input),
  };
}

/**
 * Seller heterogeneity, stated once: the ICC in the inputs is read at the primary metric, turned
 * into the relative variance of a seller's mean there, and held fixed for every rung and every
 * readout month. (An ICC imposed separately on each rung's own scale would imply sellers that
 * differ more on rare outcomes than on common ones, and more at month 3 than at month 24.)
 */
export function sellerHeterogeneity(input: CharterInput): {
  metric: string;
  relVar: number;
  sd: number;
} {
  const p = input.ladder.find((r) => r.id === input.decision_rule.primary_metric)!;
  const relVar = sellerRelVarFromIcc(
    p.outcome,
    p.baseline_per_account ?? 0.5,
    input.design.seller_icc,
    p.overdispersion,
  );
  return { metric: p.id, relVar, sd: Math.sqrt(relVar) };
}

function specFor(
  input: CharterInput,
  outcome: Outcome,
  baseline: number,
  overdispersion: number | null,
  column: PowerColumn,
  relVar: number,
): PowerSpec {
  const design: SimDesign = column === 'reference' ? 'account' : column;
  return {
    outcome,
    baseline,
    accounts: input.population.accounts,
    sellers: input.population.sellers,
    icc: column === 'reference' ? 0 : input.design.seller_icc,
    sellerRelVar: column === 'reference' ? null : relVar,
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
  const het = sellerHeterogeneity(input);
  const rule = input.decision_rule;
  const ruleSpec = {
    ciLevel: rule.ci_level,
    convertMinLift: rule.convert_min_lift,
    extendMinLift: rule.extend_min_lift,
    canExtend: rule.max_extensions > 0,
  };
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
          decisionAtZero: null,
          decisionAtHypothesis: null,
        });
        tick();
        continue;
      }
      const spec = specFor(input, r.outcome, baseline, r.overdispersion, column, het.relVar);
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
      const isPrimary = r.id === rule.primary_metric && column !== 'reference';
      const decisionAtZero = isPrimary ? sim.decisionOc(0, ruleSpec) : null;
      const decisionAtHypothesis =
        isPrimary && row.hypothesizedLift !== null && row.hypothesizedLift <= m.cap
          ? sim.decisionOc(row.hypothesizedLift, ruleSpec)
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
        decisionAtZero,
        decisionAtHypothesis,
      });
      tick();
    }
  }
  const varies = dealWonLiftVaries(input);
  for (const row of dealRows) {
    const r = row.rung;
    for (const design of ['within_seller', 'seller_cluster'] as const) {
      const refMonth = Math.min(DEAL_WON_REFERENCE_MONTH, input.power.max_readout_month);
      const liftAt = (month: number): number | null =>
        dealWonLiftAt(input, r, month * DAYS_PER_MONTH);
      const refSpec = specFor(
        input,
        'count',
        newPipelineWinsBaseline(input, refMonth * DAYS_PER_MONTH),
        r.overdispersion,
        design,
        het.relVar,
      );
      const refMde = findMdeWith(new Simulator(refSpec, opts.runs, opts.seed, `ref|${r.id}`), {
        targetPower: input.power.target_power,
        runs: opts.runs,
        seed: opts.seed,
        maxLift: input.power.max_lift,
        tolerance: MDE_TOLERANCE,
      });
      const maxMonth = input.power.max_readout_month;
      const base0: DealWonTiming = {
        metricId: r.id,
        design,
        applicable: true,
        hypothesizedLift: liftAt(maxMonth),
        liftVaries: varies,
        earliestMonth: null,
        powerAtMonth: null,
        baselineAtMonth: null,
        referenceMonth: refMonth,
        mdeAtReferenceMonth: refMde.mde,
        capAtReferenceMonth: refMde.cap,
        liftAtReferenceMonth: liftAt(refMonth),
      };
      const anyLift = varies ? true : (liftAt(maxMonth) ?? 0) > 0;
      if (!anyLift) {
        dealWon.push({ ...base0, applicable: false });
        tick();
        continue;
      }
      const powerAtMonth = (month: number): { p: number; base: number; lift: number | null } => {
        const base = newPipelineWinsBaseline(input, month * DAYS_PER_MONTH);
        const lift = liftAt(month);
        const spec = specFor(input, 'count', base, r.overdispersion, design, het.relVar);
        return {
          p:
            lift !== null && lift > 0
              ? new Simulator(spec, opts.runs, opts.seed, `month|${r.id}`).power(lift).power
              : 0,
          base,
          lift,
        };
      };
      const firstMonth = Math.ceil(input.proof.window_days / DAYS_PER_MONTH);
      const target = input.power.target_power;
      let result: DealWonTiming = base0;
      if (varies) {
        // The hypothesis shrinks as the month grows while the baseline grows, so power need not
        // be monotone in the month: scan every month in order.
        let found: { month: number; p: number; base: number; lift: number | null } | null = null;
        let last = { p: 0, base: 0, lift: null as number | null };
        for (let month = firstMonth; month <= maxMonth; month++) {
          last = powerAtMonth(month);
          if (last.p >= target) {
            found = { month, ...last };
            break;
          }
        }
        result = found
          ? {
              ...result,
              earliestMonth: found.month,
              powerAtMonth: found.p,
              baselineAtMonth: found.base,
              hypothesizedLift: found.lift,
            }
          : { ...result, powerAtMonth: last.p, baselineAtMonth: last.base };
      } else {
        // A fixed lift on a baseline that grows with the month: power rises with the month.
        const last = powerAtMonth(maxMonth);
        if (last.p >= target) {
          let lo = firstMonth - 1;
          let hi = maxMonth;
          let best = last;
          while (hi - lo > 1) {
            const mid = Math.floor((lo + hi) / 2);
            const pm = powerAtMonth(mid);
            if (pm.p >= target) {
              hi = mid;
              best = pm;
            } else lo = mid;
          }
          result = {
            ...result,
            earliestMonth: hi,
            powerAtMonth: best.p,
            baselineAtMonth: best.base,
            hypothesizedLift: best.lift,
          };
        } else {
          result = { ...result, powerAtMonth: last.p, baselineAtMonth: last.base };
        }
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
    iccMetric: het.metric,
    sellerSd: het.sd,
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
  const recommendation = recommendDesign(s.input, mdes, lift);
  return {
    ...s,
    power,
    recommendation,
    readout: readoutTemplate(s.input, recommendation.chosen),
  };
}

export function computeCharter(
  input: CharterInput,
  defaulted: string[],
  opts: PowerOptions,
): CharterModel {
  return assembleCharter(computeStatic(input, defaulted), computePower(input, opts));
}
