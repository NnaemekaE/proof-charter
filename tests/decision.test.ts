import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_SPEC,
  checkReadout,
  decide,
  metricSetFingerprint,
  readoutTemplate,
  type Readout,
} from '../src/model/decision.ts';
import { scenario } from './helpers.ts';

// ILLUSTRATIVE readouts, made up for the tests. Not results.
function filled(
  lift: number,
  ciLow: number,
  overrides: Partial<Record<string, number>> = {},
  weekly: Partial<Record<string, number[]>> = {},
): Readout {
  const { input } = scenario('SYNTHETIC_enterprise');
  const t = readoutTemplate(input, 'within_seller');
  return {
    ...t,
    read_on_day: 90,
    metrics: t.metrics.map((m) =>
      m.metric_id === 'M4_exec_meetings'
        ? { ...m, relative_lift: lift, ci_low: ciLow, ci_high: lift + 0.1 }
        : m,
    ),
    guardrails: t.guardrails.map((g) => ({ ...g, observed: overrides[g.id] ?? 0 })),
    kill_criteria: t.kill_criteria.map((k) => ({
      ...k,
      observed: overrides[k.id] ?? 0,
      readings: weekly[k.id] ?? [0.01, 0.02, 0.01, 0.02],
    })),
  };
}

describe('decision rule', () => {
  const { input } = scenario('SYNTHETIC_enterprise');
  it('converts when the lift clears the bar and the interval excludes zero', () => {
    expect(decide(input, filled(0.15, 0.02)).verdict).toBe('Convert');
  });
  it('extends when the lift clears only the extend bar', () => {
    expect(decide(input, filled(0.07, -0.02)).verdict).toBe('Extend');
    expect(decide(input, filled(0.12, -0.01)).verdict).toBe('Extend');
  });
  it('stops below the extend bar, or when no extension is left', () => {
    expect(decide(input, filled(0.02, -0.05)).verdict).toBe('Stop');
    expect(decide(input, { ...filled(0.07, -0.02), extensions_used: 1 }).verdict).toBe('Stop');
  });
  it('stops at once on a kill criterion, whatever the lift', () => {
    const r = decide(input, filled(0.5, 0.3, { K2_control_contamination: 0.08 }));
    expect(r.verdict).toBe('Stop');
    expect(r.reasons[0]).toMatch(/K2_control_contamination/);
  });
  it('K1 needs two consecutive weekly readings above the threshold', () => {
    const one = filled(0.5, 0.3, {}, { K1_wrong_fact_spike: [0.02, 0.08, 0.02, 0.07] });
    expect(decide(input, one).verdict).toBe('Convert');
    const two = filled(0.5, 0.3, {}, { K1_wrong_fact_spike: [0.02, 0.08, 0.06, 0.01] });
    const r = decide(input, two);
    expect(r.verdict).toBe('Stop');
    expect(r.reasons[0]).toMatch(/K1_wrong_fact_spike/);
    const missing = filled(0.5, 0.3);
    missing.kill_criteria = missing.kill_criteria.map((k) => ({ ...k, readings: null }));
    expect(() => decide(input, missing)).toThrow(/weekly readings/);
  });
  it('K3 control drift is a validity flag: it blocks Convert but never stops on its own', () => {
    const up = decide(input, filled(0.5, 0.3, { K3_control_drift: 0.25 }));
    expect(up.verdict).toBe('Extend');
    expect(up.reasons.join(' ')).toMatch(/validity flag K3_control_drift/);
    const down = decide(input, filled(0.07, -0.02, { K3_control_drift: -0.25 }));
    expect(down.verdict).toBe('Extend');
    const weak = decide(input, filled(0.02, -0.05, { K3_control_drift: 0.25 }));
    expect(weak.verdict).toBe('Stop');
    expect(weak.reasons[0]).toMatch(/below the extend bar/);
    const noExt = decide(input, {
      ...filled(0.5, 0.3, { K3_control_drift: 0.25 }),
      extensions_used: 1,
    });
    expect(noExt.verdict).toBe('Stop');
    expect(noExt.reasons.join(' ')).toMatch(/no extension left to clear the flag/);
  });
  it('extends on a guardrail breach, then stops', () => {
    const breach = filled(0.5, 0.3, { G2_wrong_fact_rate: 0.04 });
    expect(decide(input, breach).verdict).toBe('Extend');
    expect(decide(input, { ...breach, extensions_used: 1 }).verdict).toBe('Stop');
  });
  it('refuses incomplete readouts', () => {
    const t = readoutTemplate(input, 'within_seller');
    expect(() => decide(input, t)).toThrow(/incomplete/);
  });
});

describe('the readout cannot swap metrics or analysis', () => {
  const { input } = scenario('SYNTHETIC_enterprise');
  it('the template carries every compared metric id and the pinned estimator', () => {
    const t = readoutTemplate(input, 'within_seller');
    expect(t.metrics.map((m) => m.metric_id)).toEqual(
      input.ladder.filter((r) => r.comparable_to_control).map((r) => r.id),
    );
    expect(t.metric_set_sha256).toBe(metricSetFingerprint(input));
    expect(t.analysis.estimator).toBe(ANALYSIS_SPEC.within_seller.estimator);
    expect(t.analysis.day0).toBe(input.proof.day0);
    expect(checkReadout(input, t, 'within_seller')).toEqual([]);
  });
  it('rejects a swapped primary metric, a renamed metric, or a changed definition', () => {
    const t = readoutTemplate(input, 'within_seller');
    expect(
      checkReadout(input, { ...t, primary_metric: 'M5_opp_created_or_advanced' }).join(' '),
    ).toMatch(/swapped/);
    const renamed = {
      ...t,
      metrics: t.metrics.map((m, i) => (i === 0 ? { ...m, metric_id: 'M4_meetings_any' } : m)),
    };
    expect(checkReadout(input, renamed).join(' ')).toMatch(/metric ids differ/);
    const changed = structuredClone(input);
    changed.ladder[3]!.definition = 'Any meeting at all.';
    expect(checkReadout(changed, t).join(' ')).toMatch(/fingerprint|metric_set_sha256/);
    expect(() => decide(changed, filled(0.2, 0.1))).toThrow(/rejected/);
  });
  it('rejects a moved day 0, a different design, or a different estimator', () => {
    const t = readoutTemplate(input, 'within_seller');
    const moved = structuredClone(input);
    moved.proof.day0 = '2027-04-01';
    expect(checkReadout(moved, t).join(' ')).toMatch(/metric_set_sha256/);
    expect(
      checkReadout(input, { ...t, analysis: { ...t.analysis, day0: '2027-04-01' } }).join(' '),
    ).toMatch(/day 0/);
    expect(
      checkReadout(input, readoutTemplate(input, 'stepped'), 'within_seller').join(' '),
    ).toMatch(/design differs/);
    const otherEstimator = {
      ...t,
      analysis: { ...t.analysis, estimator: 'Unadjusted difference in means.' },
    };
    expect(checkReadout(input, otherEstimator).join(' ')).toMatch(/estimator/);
    const reDesigned = structuredClone(input);
    reDesigned.design.choice = 'seller_cluster';
    expect(metricSetFingerprint(reDesigned)).not.toBe(metricSetFingerprint(input));
  });
});
