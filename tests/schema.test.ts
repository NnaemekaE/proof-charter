import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { DEFAULTS, applyDefaults, validateCharterInput } from '../src/model/schema.ts';
import { REPO } from './helpers.ts';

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
