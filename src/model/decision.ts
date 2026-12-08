// The decision rule (Convert, Extend, Stop), written before day 0, and the day-90 readout
// template. Both carry the same metric ids and the same fingerprint of the metric definitions,
// so a readout that swaps, renames, or redefines a metric is rejected.

import type { CharterInput } from './schema.ts';
import { canonicalJson, sha256Text } from './sha256.ts';

export type Verdict = 'Convert' | 'Extend' | 'Stop';

/** sha256 over every definition the readout depends on. */
export function metricSetFingerprint(input: CharterInput): string {
  return sha256Text(
    canonicalJson({
      charter_id: input.id,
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

export interface Readout {
  charter_id: string;
  metric_set_sha256: string;
  primary_metric: string;
  ci_level: number;
  read_on_day: number | null;
  extensions_used: number;
  metrics: ReadoutMetric[];
  adoption: ReadoutAdoption[];
  guardrails: ReadoutLimit[];
  kill_criteria: ReadoutLimit[];
}

/** The empty readout a proof lead fills in on day 90. */
export function readoutTemplate(input: CharterInput): Readout {
  return {
    charter_id: input.id,
    metric_set_sha256: metricSetFingerprint(input),
    primary_metric: input.decision_rule.primary_metric,
    ci_level: input.decision_rule.ci_level,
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
    kill_criteria: input.kill_criteria.map((k) => ({ id: k.id, observed: null })),
  };
}

/** Problems that make a readout unusable against this charter (empty list when it matches). */
export function checkReadout(input: CharterInput, readout: Readout): string[] {
  const problems: string[] = [];
  const t = readoutTemplate(input);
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

/** Apply the pre-agreed rule to a filled readout. Throws if the readout does not match. */
export function decide(input: CharterInput, readout: Readout): DecisionResult {
  const problems = checkReadout(input, readout);
  if (problems.length) throw new Error(`readout rejected: ${problems.join('; ')}`);
  const rule = input.decision_rule;
  const reasons: string[] = [];
  for (const k of input.kill_criteria) {
    const obs = readout.kill_criteria.find((x) => x.id === k.id)?.observed;
    if (obs === null || obs === undefined) throw new Error(`readout incomplete: ${k.id}`);
    if (breached(k.direction, obs, k.threshold)) reasons.push(`kill criterion ${k.id} met`);
  }
  if (reasons.length) return { verdict: 'Stop', reasons };
  const canExtend = readout.extensions_used < rule.max_extensions;
  const breaches: string[] = [];
  for (const g of input.guardrails) {
    const obs = readout.guardrails.find((x) => x.id === g.id)?.observed;
    if (obs === null || obs === undefined) throw new Error(`readout incomplete: ${g.id}`);
    if (breached(g.direction, obs, g.threshold)) breaches.push(g.id);
  }
  if (breaches.length) {
    const why = `guardrail breached: ${breaches.join(', ')}`;
    return canExtend
      ? { verdict: 'Extend', reasons: [why, `extend ${rule.extension_days} days to fix it`] }
      : { verdict: 'Stop', reasons: [why, 'no extension left'] };
  }
  const m = readout.metrics.find((x) => x.metric_id === rule.primary_metric);
  if (!m || m.relative_lift === null || m.ci_low === null)
    throw new Error(`readout incomplete: ${rule.primary_metric}`);
  if (m.relative_lift >= rule.convert_min_lift && m.ci_low > 0)
    return {
      verdict: 'Convert',
      reasons: [
        `${rule.primary_metric} lift ${m.relative_lift} meets ${rule.convert_min_lift} and the lower bound is above 0`,
      ],
    };
  if (m.relative_lift >= rule.extend_min_lift && canExtend)
    return {
      verdict: 'Extend',
      reasons: [
        `${rule.primary_metric} lift ${m.relative_lift} meets the extend bar ${rule.extend_min_lift} but not the convert bar`,
      ],
    };
  return {
    verdict: 'Stop',
    reasons: [
      `${rule.primary_metric} lift ${m.relative_lift} is below the ${canExtend ? 'extend' : 'convert'} bar, or no extension is left`,
    ],
  };
}
