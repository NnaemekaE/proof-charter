import { describe, expect, it } from 'vitest';
import {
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
): Readout {
  const { input } = scenario('SYNTHETIC_enterprise');
  const t = readoutTemplate(input);
  return {
    ...t,
    read_on_day: 90,
    metrics: t.metrics.map((m) =>
      m.metric_id === 'M4_exec_meetings'
        ? { ...m, relative_lift: lift, ci_low: ciLow, ci_high: lift + 0.1 }
        : m,
    ),
    guardrails: t.guardrails.map((g) => ({ ...g, observed: overrides[g.id] ?? 0 })),
    kill_criteria: t.kill_criteria.map((k) => ({ ...k, observed: overrides[k.id] ?? 0 })),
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
    const r = decide(input, filled(0.5, 0.3, { K1_wrong_fact_spike: 0.08 }));
    expect(r.verdict).toBe('Stop');
    expect(r.reasons[0]).toMatch(/K1_wrong_fact_spike/);
    expect(decide(input, filled(0.5, 0.3, { K3_control_drift: -0.25 })).verdict).toBe('Stop');
  });
  it('extends on a guardrail breach, then stops', () => {
    const breach = filled(0.5, 0.3, { G2_wrong_fact_rate: 0.04 });
    expect(decide(input, breach).verdict).toBe('Extend');
    expect(decide(input, { ...breach, extensions_used: 1 }).verdict).toBe('Stop');
  });
  it('refuses incomplete readouts', () => {
    const t = readoutTemplate(input);
    expect(() => decide(input, t)).toThrow(/incomplete/);
  });
});

describe('the readout cannot swap metrics', () => {
  const { input } = scenario('SYNTHETIC_enterprise');
  it('the template carries every compared metric id from the charter', () => {
    const t = readoutTemplate(input);
    expect(t.metrics.map((m) => m.metric_id)).toEqual(
      input.ladder.filter((r) => r.comparable_to_control).map((r) => r.id),
    );
    expect(t.metric_set_sha256).toBe(metricSetFingerprint(input));
    expect(checkReadout(input, t)).toEqual([]);
  });
  it('rejects a swapped primary metric, a renamed metric, or a changed definition', () => {
    const t = readoutTemplate(input);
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
});
