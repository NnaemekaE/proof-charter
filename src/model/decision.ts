// The decision rule (Convert, Extend, Stop), written before day 0, and the day-90 readout
// template. Both carry the same metric ids and the same fingerprint of the metric definitions,
// so a readout that swaps, renames, or redefines a metric is rejected.

import type { CharterInput, DesignId } from './schema.ts';
import { canonicalJson, sha256Text } from './sha256.ts';

export type Verdict = 'Convert' | 'Extend' | 'Stop';

/**
 * The estimator and interval the readout must use for each design. power.ts simulates exactly
 * these (estimateRun), so the operating characteristics on the charter describe this readout.
 */
export const ANALYSIS_SPEC: Record<DesignId, { estimator: string; interval_method: string }> = {
  within_seller: {
    estimator:
      'Treated and control means stratified by seller (weights: share of accounts); relative lift = treated / control - 1.',
    interval_method:
      'Delta method on log(treated / control), pooled within-seller variance of each arm, normal quantile.',
  },
  seller_cluster: {
    estimator:
      'Mean of treated seller means over mean of control seller means; relative lift = ratio - 1.',
    interval_method:
      'Delta method on the log ratio, between-seller variance of each arm, t quantile with sellers - 2 df.',
  },
  stepped: {
    estimator:
      'Two-way fixed effects (seller, period) on seller-period means; relative lift on the window scale against the mean of untreated seller-periods.',
    interval_method:
      't interval on the fixed-effects coefficient with (sellers - 1)(periods - 1) - 1 df, mapped to the window scale.',
  },
};

/** sha256 over every definition the readout depends on. */
export function metricSetFingerprint(input: CharterInput): string {
  return sha256Text(
    canonicalJson({
      charter_id: input.id,
      proof: input.proof,
      design: input.design,
      analysis: ANALYSIS_SPEC,
      ladder: input.ladder.map((r) => ({
        id: r.id,
        name: r.name,
        definition: r.definition,
        source_of_truth: r.source_of_truth,
        outcome: r.outcome,
        kind: r.kind,
        window_days: r.window_days,
        comparable_to_control: r.comparable_to_control,
      })),
      guardrails: input.guardrails,
      kill_criteria: input.kill_criteria,
      decision_rule: input.decision_rule,
    }),
  );
}

export interface ReadoutMetric {
  metric_id: string;
  name: string;
  treated_mean: number | null;
  control_mean: number | null;
  relative_lift: number | null;
  ci_low: number | null;
  ci_high: number | null;
  n_treated: number | null;
  n_control: number | null;
}

export interface ReadoutAdoption {
  metric_id: string;
  name: string;
  treated_total: number | null;
  per_treated_account: number | null;
}

export interface ReadoutLimit {
  id: string;
  observed: number | null;
}

export interface ReadoutKill extends ReadoutLimit {
  /** Weekly readings, oldest first; required when the criterion needs consecutive readings. */
  readings: number[] | null;
}

export interface ReadoutAnalysis {
  design: DesignId;
  estimator: string;
  interval_method: string;
  day0: string;
  window_days: number;
}

export interface Readout {
  charter_id: string;
  metric_set_sha256: string;
  primary_metric: string;
  ci_level: number;
  analysis: ReadoutAnalysis;
  read_on_day: number | null;
  extensions_used: number;
  metrics: ReadoutMetric[];
  adoption: ReadoutAdoption[];
  guardrails: ReadoutLimit[];
  kill_criteria: ReadoutKill[];
}

/** The empty readout a proof lead fills in on day 90, pinned to the charter's design. */
export function readoutTemplate(input: CharterInput, design: DesignId): Readout {
  return {
    charter_id: input.id,
    metric_set_sha256: metricSetFingerprint(input),
    primary_metric: input.decision_rule.primary_metric,
    ci_level: input.decision_rule.ci_level,
    analysis: {
      design,
      ...ANALYSIS_SPEC[design],
      day0: input.proof.day0,
      window_days: input.proof.window_days,
    },
    read_on_day: null,
    extensions_used: 0,
    metrics: input.ladder
      .filter((r) => r.comparable_to_control)
      .map((r) => ({
        metric_id: r.id,
        name: r.name,
        treated_mean: null,
        control_mean: null,
        relative_lift: null,
        ci_low: null,
        ci_high: null,
        n_treated: null,
        n_control: null,
      })),
    adoption: input.ladder
      .filter((r) => !r.comparable_to_control)
      .map((r) => ({
        metric_id: r.id,
        name: r.name,
        treated_total: null,
        per_treated_account: null,
      })),
    guardrails: input.guardrails.map((g) => ({ id: g.id, observed: null })),
    kill_criteria: input.kill_criteria.map((k) => ({ id: k.id, observed: null, readings: null })),
  };
}

/**
 * Problems that make a readout unusable against this charter (empty list when it matches).
 * `design` is the design printed on the charter; without it, an explicit design.choice in the
 * inputs is enforced and an "auto" charter accepts any design whose estimator text matches.
 */
export function checkReadout(input: CharterInput, readout: Readout, design?: DesignId): string[] {
  const problems: string[] = [];
  const want: DesignId | null =
    design ?? (input.design.choice === 'auto' ? null : input.design.choice);
  const a = readout.analysis as ReadoutAnalysis | undefined;
  const t = readoutTemplate(input, want ?? a?.design ?? 'within_seller');
  if (!a) problems.push('analysis is missing: the readout must name its design and estimator');
  else {
    if (want !== null && a.design !== want)
      problems.push(`design differs from the charter: ${a.design} instead of ${want}`);
    const spec = ANALYSIS_SPEC[a.design] as (typeof ANALYSIS_SPEC)[DesignId] | undefined;
    if (!spec) problems.push(`unknown design ${a.design}`);
    else if (a.estimator !== spec.estimator || a.interval_method !== spec.interval_method)
      problems.push('estimator or interval method differs from the one pinned on the charter');
    if (a.day0 !== input.proof.day0 || a.window_days !== input.proof.window_days)
      problems.push('day 0 or window length differs from the charter');
  }
  if (readout.charter_id !== t.charter_id)
    problems.push(`charter_id ${readout.charter_id} does not match ${t.charter_id}`);
  if (readout.metric_set_sha256 !== t.metric_set_sha256)
    problems.push('metric_set_sha256 does not match: metric definitions changed after day 0');
  if (readout.primary_metric !== t.primary_metric)
    problems.push(
      `primary metric swapped: ${readout.primary_metric} instead of ${t.primary_metric}`,
    );
  if (readout.ci_level !== t.ci_level) problems.push('ci_level differs from the charter');
  const same = (a: string[], b: string[], what: string): void => {
    const x = [...a].sort().join(',');
    const y = [...b].sort().join(',');
    if (x !== y) problems.push(`${what} ids differ: readout [${x}] charter [${y}]`);
  };
  same(
    readout.metrics.map((m) => m.metric_id),
    t.metrics.map((m) => m.metric_id),
    'metric',
  );
  same(
    readout.adoption.map((m) => m.metric_id),
    t.adoption.map((m) => m.metric_id),
    'adoption',
  );
  same(
    readout.guardrails.map((g) => g.id),
    t.guardrails.map((g) => g.id),
    'guardrail',
  );
  same(
    readout.kill_criteria.map((k) => k.id),
    t.kill_criteria.map((k) => k.id),
    'kill criterion',
  );
  return problems;
}

export interface DecisionResult {
  verdict: Verdict;
  reasons: string[];
}

function breached(direction: string, observed: number, threshold: number): boolean {
  switch (direction) {
    case 'at_most':
    case 'above':
      return observed > threshold;
    case 'at_least':
    case 'below':
      return observed < threshold;
    case 'abs_above':
      return Math.abs(observed) > threshold;
    default:
      return false;
  }
}

/** Whether a kill criterion is met: one reading, or n consecutive weekly readings. */
export function killMet(
  k: CharterInput['kill_criteria'][number],
  entry: ReadoutKill | undefined,
): boolean {
  if (k.consecutive_readings > 1) {
    const r = entry?.readings;
    if (!r || r.some((x) => typeof x !== 'number' || !Number.isFinite(x)))
      throw new Error(`readout incomplete: ${k.id} needs its weekly readings`);
    let run = 0;
    for (const x of r) {
      run = breached(k.direction, x, k.threshold) ? run + 1 : 0;
      if (run >= k.consecutive_readings) return true;
    }
    return false;
  }
  const obs = entry?.observed;
  if (obs === null || obs === undefined) throw new Error(`readout incomplete: ${k.id}`);
  return breached(k.direction, obs, k.threshold);
}

/** Apply the pre-agreed rule to a filled readout. Throws if the readout does not match. */
export function decide(input: CharterInput, readout: Readout, design?: DesignId): DecisionResult {
  const problems = checkReadout(input, readout, design);
  if (problems.length) throw new Error(`readout rejected: ${problems.join('; ')}`);
  const rule = input.decision_rule;
  const reasons: string[] = [];
  const flags: string[] = [];
  for (const k of input.kill_criteria) {
    const met = killMet(
      k,
      readout.kill_criteria.find((x) => x.id === k.id),
    );
    if (!met) continue;
    if (k.action === 'flag') flags.push(k.id);
    else reasons.push(`kill criterion ${k.id} met`);
  }
  if (reasons.length) return { verdict: 'Stop', reasons };
  const canExtend = readout.extensions_used < rule.max_extensions;
  const flagNote = flags.length
    ? [`validity flag ${flags.join(', ')} raised: check spillover and assignment before converting`]
    : [];
  const breaches: string[] = [];
  for (const g of input.guardrails) {
    const obs = readout.guardrails.find((x) => x.id === g.id)?.observed;
    if (obs === null || obs === undefined) throw new Error(`readout incomplete: ${g.id}`);
    if (breached(g.direction, obs, g.threshold)) breaches.push(g.id);
  }
  if (breaches.length) {
    const why = `guardrail breached: ${breaches.join(', ')}`;
    return canExtend
      ? {
          verdict: 'Extend',
          reasons: [why, `extend ${rule.extension_days} days to fix it`, ...flagNote],
        }
      : { verdict: 'Stop', reasons: [why, 'no extension left', ...flagNote] };
  }
  const m = readout.metrics.find((x) => x.metric_id === rule.primary_metric);
  if (!m || m.relative_lift === null || m.ci_low === null)
    throw new Error(`readout incomplete: ${rule.primary_metric}`);
  if (m.relative_lift >= rule.convert_min_lift && m.ci_low > 0) {
    const why = `${rule.primary_metric} lift ${m.relative_lift} meets ${rule.convert_min_lift} and the lower bound is above 0`;
    if (!flags.length) return { verdict: 'Convert', reasons: [why] };
    return canExtend
      ? { verdict: 'Extend', reasons: [why, ...flagNote, 'Convert waits for the flag to clear'] }
      : { verdict: 'Stop', reasons: [why, ...flagNote, 'no extension left to clear the flag'] };
  }
  if (m.relative_lift >= rule.extend_min_lift && canExtend)
    return {
      verdict: 'Extend',
      reasons: [
        `${rule.primary_metric} lift ${m.relative_lift} meets the extend bar ${rule.extend_min_lift} but not the convert bar`,
        ...flagNote,
      ],
    };
  return {
    verdict: 'Stop',
    reasons: [
      `${rule.primary_metric} lift ${m.relative_lift} is below the ${canExtend ? 'extend' : 'convert'} bar, or no extension is left`,
      ...flagNote,
    ],
  };
}
