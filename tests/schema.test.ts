import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { DEFAULTS, applyDefaults, validateCharterInput } from '../src/model/schema.ts';
import { REPO, scenario } from './helpers.ts';

const Ctor = (Ajv2020 as unknown as { default?: typeof Ajv2020 }).default ?? Ajv2020;
const ajv = new Ctor({ allErrors: true, strict: false });
const validate = ajv.compile(
  JSON.parse(readFileSync(join(REPO, 'schemas', 'charter.schema.json'), 'utf8')),
);

const raw = (name: string): Record<string, unknown> =>
  parse(readFileSync(join(REPO, 'scenarios', `${name}.yaml`), 'utf8')) as Record<string, unknown>;

describe('scenario files', () => {
  for (const name of ['velocity_example', 'SYNTHETIC_enterprise']) {
    it(`${name} passes the JSON Schema and the TypeScript validator`, () => {
      const r = raw(name);
      expect(validate(r), JSON.stringify(validate.errors)).toBe(true);
      const v = validateCharterInput(r);
      expect(v.ok, v.ok ? '' : v.errors.join('\n')).toBe(true);
    });
  }
  it('the velocity example is ASSUMPTION, not SYNTHETIC, and mostly defaults', () => {
    const v = validateCharterInput(raw('velocity_example'));
    if (!v.ok) throw new Error(v.errors.join('\n'));
    expect(v.value.labels).toEqual(['ASSUMPTION']);
    expect(v.value.is_synthetic).toBe(false);
    expect(v.defaulted).toContain('ladder');
    expect(v.defaulted).not.toContain('baseline.win_rate');
  });
  it('the enterprise scenario sets every field and is labeled SYNTHETIC', () => {
    const v = validateCharterInput(raw('SYNTHETIC_enterprise'));
    if (!v.ok) throw new Error(v.errors.join('\n'));
    expect(v.defaulted).toEqual([]);
    expect(v.value.labels).toContain('SYNTHETIC');
    expect(v.value.id.startsWith('SYNTHETIC')).toBe(true);
  });
  it('kill rules default to one reading and Stop; rungs default to an empty rationale', () => {
    const x = structuredClone(raw('SYNTHETIC_enterprise'));
    const k = (x['kill_criteria'] as Record<string, unknown>[])[1]!;
    delete k['consecutive_readings'];
    delete k['action'];
    delete (x['ladder'] as Record<string, unknown>[])[3]!['hypothesis_rationale'];
    expect(validate(x)).toBe(true);
    const v = validateCharterInput(x);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.value.kill_criteria[1]).toMatchObject({ consecutive_readings: 1, action: 'stop' });
      expect(v.value.ladder[3]!.hypothesis_rationale).toBe('');
    }
  });
  it('every compared rung in the enterprise scenario states why its lift was chosen', () => {
    const { input } = scenario('SYNTHETIC_enterprise');
    for (const r of input.ladder.filter((r) => r.comparable_to_control))
      expect(r.hypothesis_rationale.length).toBeGreaterThan(20);
  });
  it('the defaults themselves form a valid input', () => {
    const v = validateCharterInput({
      schema_version: 1,
      id: 'defaults',
      title: 'Defaults',
      labels: ['ASSUMPTION'],
      is_synthetic: false,
    });
    expect(v.ok).toBe(true);
    expect(applyDefaults({}).defaulted.length).toBeGreaterThan(Object.keys(DEFAULTS).length - 1);
  });
});

describe('both validators reject the same broken inputs', () => {
  const base = raw('SYNTHETIC_enterprise');
  const cases: [string, (x: Record<string, unknown>) => void][] = [
    ['unknown top-level field', (x) => (x['colour'] = 'blue')],
    ['bad schema version', (x) => (x['schema_version'] = 2)],
    ['win rate above 1', (x) => ((x['baseline'] as Record<string, unknown>)['win_rate'] = 1.2)],
    ['unknown design', (x) => ((x['design'] as Record<string, unknown>)['choice'] = 'coin_flip')],
    ['negative seed', (x) => ((x['power'] as Record<string, unknown>)['seed'] = -1)],
    ['bad label', (x) => (x['labels'] = ['REAL'])],
    ['bad id', (x) => (x['id'] = '9 lives')],
    [
      'ladder outcome typo',
      (x) => ((x['ladder'] as Record<string, unknown>[])[0]!['outcome'] = 'counts'),
    ],
    ['missing required title', (x) => delete x['title']],
    [
      'kill rule needs zero readings',
      (x) => ((x['kill_criteria'] as Record<string, unknown>[])[0]!['consecutive_readings'] = 0),
    ],
    [
      'kill rule action typo',
      (x) => ((x['kill_criteria'] as Record<string, unknown>[])[0]!['action'] = 'halt'),
    ],
    [
      'rationale not a string',
      (x) => ((x['ladder'] as Record<string, unknown>[])[3]!['hypothesis_rationale'] = 3),
    ],
  ];
  for (const [name, mutate] of cases) {
    it(name, () => {
      const x = structuredClone(base);
      mutate(x);
      expect(validate(x)).toBe(false);
      expect(validateCharterInput(x).ok).toBe(false);
    });
  }
  it('the TypeScript validator also enforces cross-field rules', () => {
    const x = structuredClone(base);
    (x['decision_rule'] as Record<string, unknown>)['primary_metric'] = 'M1_workflow_runs';
    const v = validateCharterInput(x);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors.join(' ')).toMatch(/compared against control/);
    const y = structuredClone(base);
    (y['population'] as Record<string, unknown>)['sellers'] = 500;
    expect(validateCharterInput(y).ok).toBe(false);
    const z = structuredClone(base);
    z['is_synthetic'] = false;
    expect(validateCharterInput(z).ok).toBe(false);
  });
});
