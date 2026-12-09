// The charter input schema: types, documented defaults, and a validator.
// The YAML scenarios and the browser form both go through validateCharterInput().
// schemas/charter.schema.json describes the same raw file format for other tools; a test
// keeps the two in agreement.

export type Label = 'SYNTHETIC' | 'ASSUMPTION';
export type DesignId = 'within_seller' | 'seller_cluster' | 'stepped';
export const DESIGN_IDS: readonly DesignId[] = ['within_seller', 'seller_cluster', 'stepped'];
export type Outcome = 'count' | 'binary';
export type RungKind = 'standard' | 'deal_won_new_pipeline';

export interface Funnel {
  opportunities_per_account_per_quarter: number;
  win_rate: number;
  average_deal_size: number;
  cycle_median_months: number;
}

export interface Baseline extends Funnel {
  cycle_log_sd: number;
}

export interface Rung {
  id: string;
  rung: number;
  name: string;
  definition: string;
  source_of_truth: string;
  outcome: Outcome;
  kind: RungKind;
  window_days: [number, number];
  comparable_to_control: boolean;
  baseline_per_account: number | null;
  hypothesized_lift: number | null;
  overdispersion: number | null;
  conversion_to_next: number | null;
  conversion_source: string;
  /** One line on where the hypothesized lift comes from (ASSUMPTION); empty when none given. */
  hypothesis_rationale: string;
}

export interface Guardrail {
  id: string;
  name: string;
  metric: string;
  source: string;
  direction: 'at_most' | 'at_least';
  threshold: number;
  unit: string;
}

export interface KillCriterion {
  id: string;
  description: string;
  direction: 'above' | 'below' | 'abs_above';
  threshold: number;
  unit: string;
  /** Met only when this many consecutive weekly readings breach the threshold (default 1). */
  consecutive_readings: number;
  /**
   * stop: met means Stop at once. flag: a validity flag about the measurement itself; it never
   * stops a proof that would not convert anyway, but it blocks Convert: Extend if an extension is
   * left, otherwise the result stays unconverted.
   */
  action: 'stop' | 'flag';
}

export interface CharterInput {
  schema_version: 1;
  id: string;
  title: string;
  labels: Label[];
  is_synthetic: boolean;
  description: string;
  currency: string;
  workflow: { name: string; version: string; description: string };
  proof: { day0: string; window_days: number };
  population: { accounts: number; sellers: number; segments: { name: string; share: number }[] };
  baseline: Baseline;
  target: Partial<Funnel>;
  fiscal_calendar: { fiscal_year_start_month: number; pull_forward_days: number };
  design: {
    choice: 'auto' | DesignId;
    seller_icc: number;
    stepped_periods: number;
    spillover_risk: 'low' | 'medium' | 'high';
    seller_holdout_acceptable: boolean;
  };
  ladder: Rung[];
  power: {
    alpha: number;
    target_power: number;
    runs: number;
    seed: number;
    max_lift: number;
    max_readout_month: number;
  };
  decision_rule: {
    primary_metric: string;
    ci_level: number;
    convert_min_lift: number;
    extend_min_lift: number;
    extension_days: number;
    max_extensions: number;
  };
  guardrails: Guardrail[];
  kill_criteria: KillCriterion[];
  signatories: { cro: string; cfo: string; vendor_proof_lead: string };
}

/**
 * Documented defaults. Every value here is an ASSUMPTION: a placeholder a customer replaces
 * with its own numbers. The charter lists every field that came from this table.
 */
export const DEFAULTS: Omit<
  CharterInput,
  'schema_version' | 'id' | 'title' | 'labels' | 'is_synthetic'
> = {
  description: '',
  currency: 'USD',
  workflow: {
    name: 'Pre-meeting account brief',
    version: 'v1',
    description:
      'An AI workflow that prepares a brief with evidence before a seller meets an account.',
  },
  proof: { day0: '2027-01-04', window_days: 90 },
  population: {
    accounts: 400,
    sellers: 20,
    segments: [
      { name: 'Enterprise', share: 0.5 },
      { name: 'Upper mid-market', share: 0.5 },
    ],
  },
  baseline: {
    opportunities_per_account_per_quarter: 0.3,
    win_rate: 0.21,
    average_deal_size: 120000,
    cycle_median_months: 7,
    cycle_log_sd: 0.6,
  },
  target: {},
  fiscal_calendar: { fiscal_year_start_month: 1, pull_forward_days: 14 },
  design: {
    choice: 'auto',
    seller_icc: 0.05,
    stepped_periods: 3,
    spillover_risk: 'medium',
    seller_holdout_acceptable: false,
  },
  ladder: [
    {
      id: 'M1_workflow_runs',
      rung: 1,
      name: 'Workflow run',
      definition: 'Count of completed workflow runs per treated account.',
      source_of_truth: 'Workflow run log (one event per completed run).',
      outcome: 'count',
      kind: 'standard',
      window_days: [1, 90],
      comparable_to_control: false,
      baseline_per_account: null,
      hypothesized_lift: null,
      overdispersion: null,
      conversion_to_next: 0.6,
      conversion_source:
        'Evidence opens per run. No history exists for a new workflow; agreed estimate, re-read at day 14.',
      hypothesis_rationale: '',
    },
    {
      id: 'M2_evidence_opened',
      rung: 2,
      name: 'Evidence opened',
      definition: 'Count of runs where the seller opened at least one cited source.',
      source_of_truth: 'Workflow event log (evidence-open event).',
      outcome: 'count',
      kind: 'standard',
      window_days: [1, 90],
      comparable_to_control: false,
      baseline_per_account: null,
      hypothesized_lift: null,
      overdispersion: null,
      conversion_to_next: 0.4,
      conversion_source: 'Uses with the customer per evidence open. Agreed estimate.',
      hypothesis_rationale: '',
    },
    {
      id: 'M3_used_with_customer',
      rung: 3,
      name: 'Used with the customer',
      definition: 'Count of customer meetings logged with the workflow output attached or tagged.',
      source_of_truth: 'CRM activity record (meeting or task) carrying the workflow tag.',
      outcome: 'count',
      kind: 'standard',
      window_days: [1, 90],
      comparable_to_control: false,
      baseline_per_account: null,
      hypothesized_lift: null,
      overdispersion: null,
      conversion_to_next: 0.25,
      conversion_source: 'Executive meetings per tagged use. Agreed estimate.',
      hypothesis_rationale: '',
    },
    {
      id: 'M4_exec_meetings',
      rung: 4,
      name: 'Executive meeting held',
      definition:
        'Count of held meetings per account with a customer attendee at VP level or above.',
      source_of_truth: 'CRM meeting record with attendee title, status held.',
      outcome: 'count',
      kind: 'standard',
      window_days: [1, 90],
      comparable_to_control: true,
      baseline_per_account: 0.9,
      hypothesized_lift: 0.25,
      overdispersion: 2,
      conversion_to_next: 0.3,
      conversion_source:
        "Opportunities created or advanced within 60 days per executive meeting, from the customer's trailing four quarters.",
      hypothesis_rationale:
        'ASSUMPTION: the rung the workflow is built for, so the largest lift on the ladder; a round placeholder, not tuned to any MDE.',
    },
    {
      id: 'M5_opp_created_or_advanced',
      rung: 5,
      name: 'Opportunity created or stage advanced',
      definition:
        'Account has at least one opportunity created, or one stage advance, inside the window.',
      source_of_truth: 'CRM opportunity created date and opportunity stage history.',
      outcome: 'binary',
      kind: 'standard',
      window_days: [1, 90],
      comparable_to_control: true,
      baseline_per_account: 0.35,
      hypothesized_lift: 0.15,
      overdispersion: null,
      conversion_to_next: 0.21,
      conversion_source:
        "Wins per created or advanced opportunity, from the customer's trailing four quarters.",
      hypothesis_rationale:
        'ASSUMPTION: smaller than the executive-meeting lift, because not every meeting yields an opportunity; a round placeholder.',
    },
    {
      id: 'M6_deals_won_new_pipeline',
      rung: 6,
      name: 'Deal won (new pipeline)',
      definition:
        'Count of won deals per account among opportunities created inside the window, read at a later month.',
      source_of_truth: 'CRM opportunity won flag, close date, and created date.',
      outcome: 'count',
      kind: 'deal_won_new_pipeline',
      window_days: [1, 90],
      comparable_to_control: true,
      baseline_per_account: null,
      hypothesized_lift: 0.19,
      overdispersion: null,
      conversion_to_next: null,
      conversion_source: 'Revenue per won deal: the baseline average deal size.',
      hypothesis_rationale:
        'ASSUMPTION: used only when no target funnel is set; otherwise the lift comes from the target win rate, cycle, and volume.',
    },
  ],
  power: {
    alpha: 0.05,
    target_power: 0.8,
    runs: 2000,
    seed: 20270104,
    max_lift: 3,
    max_readout_month: 24,
  },
  decision_rule: {
    primary_metric: 'M4_exec_meetings',
    ci_level: 0.9,
    convert_min_lift: 0.1,
    extend_min_lift: 0.05,
    extension_days: 60,
    max_extensions: 1,
  },
  guardrails: [
    {
      id: 'G1_seller_hours',
      name: 'Seller hours in the workflow',
      metric: 'Mean hours per seller per week spent operating the workflow.',
      source: 'Workflow session log, checked against a two-question weekly seller pulse.',
      direction: 'at_most',
      threshold: 2,
      unit: 'hours per seller per week',
    },
    {
      id: 'G2_wrong_fact_rate',
      name: 'Wrong-fact rate',
      metric: 'Share of reviewed outputs with at least one confirmed wrong fact.',
      source: 'The weekly quality line (sampled outputs, confirmed by a reviewer).',
      direction: 'at_most',
      threshold: 0.03,
      unit: 'share of reviewed outputs',
    },
  ],
  kill_criteria: [
    {
      id: 'K1_wrong_fact_spike',
      description: 'Wrong-fact rate on the weekly quality line.',
      direction: 'above',
      threshold: 0.05,
      unit: 'share of reviewed outputs',
      consecutive_readings: 2,
      action: 'stop',
    },
    {
      id: 'K2_control_contamination',
      description: 'Share of control accounts with any workflow run (assignment broken).',
      direction: 'above',
      threshold: 0.05,
      unit: 'share of control accounts',
      consecutive_readings: 1,
      action: 'stop',
    },
    {
      id: 'K3_control_drift',
      description:
        'Control-account executive meetings per account, change against the same accounts in the same weeks one year earlier (spillover diagnostic).',
      direction: 'abs_above',
      threshold: 0.2,
      unit: 'relative change',
      consecutive_readings: 1,
      action: 'flag',
    },
  ],
  signatories: { cro: '', cfo: '', vendor_proof_lead: '' },
};

export type ValidationResult =
  { ok: true; value: CharterInput; defaulted: string[] } | { ok: false; errors: string[] };

type Obj = Record<string, unknown>;

function isObj(x: unknown): x is Obj {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Fill missing keys from DEFAULTS (objects merge key by key, arrays are replaced whole). */
export function applyDefaults(raw: Obj): { merged: Obj; defaulted: string[] } {
  const defaulted: string[] = [];
  const merge = (base: unknown, over: unknown, path: string): unknown => {
    if (over === undefined) {
      defaulted.push(path);
      return structuredClone(base);
    }
    if (isObj(base) && isObj(over) && Object.keys(base).length > 0) {
      const out: Obj = { ...over };
      for (const [k, v] of Object.entries(base)) {
        out[k] = merge(v, over[k], path ? `${path}.${k}` : k);
      }
      return out;
    }
    return over;
  };
  const merged = merge(DEFAULTS, raw, '') as Obj;
  return { merged, defaulted: defaulted.sort() };
}

class Checker {
  errors: string[] = [];
  fail(path: string, msg: string): void {
    this.errors.push(`${path}: ${msg}`);
  }
  keys(o: Obj, path: string, allowed: string[]): void {
    for (const k of Object.keys(o)) {
      if (!allowed.includes(k)) this.fail(path ? `${path}.${k}` : k, 'unknown field');
    }
  }
  obj(x: unknown, path: string): Obj {
    if (!isObj(x)) {
      this.fail(path, 'must be a mapping');
      return {};
    }
    return x;
  }
  str(x: unknown, path: string, opts: { nonEmpty?: boolean; pattern?: RegExp } = {}): string {
    if (typeof x !== 'string') {
      this.fail(path, 'must be a string');
      return '';
    }
    if (opts.nonEmpty && x.trim() === '') this.fail(path, 'must not be empty');
    if (opts.pattern && !opts.pattern.test(x)) this.fail(path, `must match ${opts.pattern}`);
    return x;
  }
  num(
    x: unknown,
    path: string,
    opts: { min?: number; max?: number; gt?: number; lt?: number; int?: boolean } = {},
  ): number {
    if (typeof x !== 'number' || !Number.isFinite(x)) {
      this.fail(path, 'must be a finite number');
      return Number.NaN;
    }
    if (opts.int && !Number.isInteger(x)) this.fail(path, 'must be an integer');
    if (opts.min !== undefined && x < opts.min) this.fail(path, `must be >= ${opts.min}`);
    if (opts.max !== undefined && x > opts.max) this.fail(path, `must be <= ${opts.max}`);
    if (opts.gt !== undefined && !(x > opts.gt)) this.fail(path, `must be > ${opts.gt}`);
    if (opts.lt !== undefined && !(x < opts.lt)) this.fail(path, `must be < ${opts.lt}`);
    return x;
  }
  numOrNull(x: unknown, path: string, opts: Parameters<Checker['num']>[2] = {}): number | null {
    if (x === null) return null;
    return this.num(x, path, opts);
  }
  bool(x: unknown, path: string): boolean {
    if (typeof x !== 'boolean') this.fail(path, 'must be true or false');
    return x === true;
  }
  oneOf<T extends string>(x: unknown, path: string, options: readonly T[]): T {
    if (typeof x !== 'string' || !options.includes(x as T)) {
      this.fail(path, `must be one of ${options.join(', ')}`);
      return options[0]!;
    }
    return x as T;
  }
  arr(x: unknown, path: string, minItems = 0): unknown[] {
    if (!Array.isArray(x)) {
      this.fail(path, 'must be a list');
      return [];
    }
    if (x.length < minItems) this.fail(path, `must have at least ${minItems} item(s)`);
    return x;
  }
}

export const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(s: string): boolean {
  if (!DATE_PATTERN.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Validate a raw parsed YAML or JSON object, after filling defaults. */
export function validateCharterInput(raw: unknown): ValidationResult {
  const c = new Checker();
  if (!isObj(raw)) return { ok: false, errors: ['(root): must be a mapping'] };
  const { merged, defaulted } = applyDefaults(raw);
  const top = ['schema_version', 'id', 'title', 'labels', 'is_synthetic', ...Object.keys(DEFAULTS)];
  c.keys(merged, '', top);
  if (merged['schema_version'] !== 1) c.fail('schema_version', 'must be 1');
  const id = c.str(merged['id'], 'id', { nonEmpty: true, pattern: ID_PATTERN });
  const title = c.str(merged['title'], 'title', { nonEmpty: true });
  const labels = c
    .arr(merged['labels'], 'labels', 1)
    .map((l, i) => c.oneOf(l, `labels[${i}]`, ['SYNTHETIC', 'ASSUMPTION'] as const));
  const isSynthetic = c.bool(merged['is_synthetic'], 'is_synthetic');
  if (isSynthetic && !labels.includes('SYNTHETIC'))
    c.fail('labels', 'must include SYNTHETIC when is_synthetic is true');
  if (!isSynthetic && labels.includes('SYNTHETIC'))
    c.fail('labels', 'must not include SYNTHETIC when is_synthetic is false');
  if (isSynthetic && !id.startsWith('SYNTHETIC'))
    c.fail('id', 'synthetic scenarios carry SYNTHETIC at the start of the id');
  const description = c.str(merged['description'], 'description');
  const currency = c.str(merged['currency'], 'currency', { pattern: /^[A-Z]{3}$/ });

  const wf = c.obj(merged['workflow'], 'workflow');
  c.keys(wf, 'workflow', ['name', 'version', 'description']);
  const workflow = {
    name: c.str(wf['name'], 'workflow.name', { nonEmpty: true }),
    version: c.str(wf['version'], 'workflow.version', { nonEmpty: true }),
    description: c.str(wf['description'], 'workflow.description'),
  };

  const pr = c.obj(merged['proof'], 'proof');
  c.keys(pr, 'proof', ['day0', 'window_days']);
  const day0 = c.str(pr['day0'], 'proof.day0');
  if (typeof pr['day0'] === 'string' && !isValidIsoDate(day0))
    c.fail('proof.day0', 'must be a calendar date YYYY-MM-DD');
  const proof = {
    day0,
    window_days: c.num(pr['window_days'], 'proof.window_days', { int: true, min: 14, max: 365 }),
  };

  const po = c.obj(merged['population'], 'population');
  c.keys(po, 'population', ['accounts', 'sellers', 'segments']);
  const accounts = c.num(po['accounts'], 'population.accounts', { int: true, min: 8, max: 20000 });
  const sellers = c.num(po['sellers'], 'population.sellers', { int: true, min: 2, max: 2000 });
  if (accounts < sellers * 2)
    c.fail('population.accounts', 'needs at least two accounts per seller');
  const segments = c.arr(po['segments'], 'population.segments', 1).map((s, i) => {
    const so = c.obj(s, `population.segments[${i}]`);
    c.keys(so, `population.segments[${i}]`, ['name', 'share']);
    return {
      name: c.str(so['name'], `population.segments[${i}].name`, { nonEmpty: true }),
      share: c.num(so['share'], `population.segments[${i}].share`, { gt: 0, max: 1 }),
    };
  });
  const shareSum = segments.reduce((a, s) => a + s.share, 0);
  if (segments.length && Math.abs(shareSum - 1) > 1e-6)
    c.fail('population.segments', 'shares must sum to 1');

  const funnelKeys = [
    'opportunities_per_account_per_quarter',
    'win_rate',
    'average_deal_size',
    'cycle_median_months',
  ] as const;
  const funnelCheck = (o: Obj, path: string, key: (typeof funnelKeys)[number]): number => {
    if (key === 'win_rate') return c.num(o[key], `${path}.${key}`, { gt: 0, lt: 1 });
    if (key === 'cycle_median_months') return c.num(o[key], `${path}.${key}`, { gt: 0, max: 60 });
    return c.num(o[key], `${path}.${key}`, { gt: 0 });
  };
  const bo = c.obj(merged['baseline'], 'baseline');
  c.keys(bo, 'baseline', [...funnelKeys, 'cycle_log_sd']);
  const baseline: Baseline = {
    opportunities_per_account_per_quarter: funnelCheck(
      bo,
      'baseline',
      'opportunities_per_account_per_quarter',
    ),
    win_rate: funnelCheck(bo, 'baseline', 'win_rate'),
    average_deal_size: funnelCheck(bo, 'baseline', 'average_deal_size'),
    cycle_median_months: funnelCheck(bo, 'baseline', 'cycle_median_months'),
    cycle_log_sd: c.num(bo['cycle_log_sd'], 'baseline.cycle_log_sd', { gt: 0, max: 3 }),
  };
  const to = c.obj(merged['target'], 'target');
  c.keys(to, 'target', [...funnelKeys]);
  const target: Partial<Funnel> = {};
  for (const k of funnelKeys) {
    if (to[k] !== undefined) target[k] = funnelCheck(to, 'target', k);
  }

  const fc = c.obj(merged['fiscal_calendar'], 'fiscal_calendar');
  c.keys(fc, 'fiscal_calendar', ['fiscal_year_start_month', 'pull_forward_days']);
  const fiscal_calendar = {
    fiscal_year_start_month: c.num(
      fc['fiscal_year_start_month'],
      'fiscal_calendar.fiscal_year_start_month',
      { int: true, min: 1, max: 12 },
    ),
    pull_forward_days: c.num(fc['pull_forward_days'], 'fiscal_calendar.pull_forward_days', {
      int: true,
      min: 0,
      max: 45,
    }),
  };

  const de = c.obj(merged['design'], 'design');
  c.keys(de, 'design', [
    'choice',
    'seller_icc',
    'stepped_periods',
    'spillover_risk',
    'seller_holdout_acceptable',
  ]);
  const design = {
    choice: c.oneOf(de['choice'], 'design.choice', ['auto', ...DESIGN_IDS] as const),
    seller_icc: c.num(de['seller_icc'], 'design.seller_icc', { min: 0, max: 0.5 }),
    stepped_periods: c.num(de['stepped_periods'], 'design.stepped_periods', {
      int: true,
      min: 2,
      max: 6,
    }),
    spillover_risk: c.oneOf(de['spillover_risk'], 'design.spillover_risk', [
      'low',
      'medium',
      'high',
    ] as const),
    seller_holdout_acceptable: c.bool(
      de['seller_holdout_acceptable'],
      'design.seller_holdout_acceptable',
    ),
  };

  const rungKeys = [
    'id',
    'rung',
    'name',
    'definition',
    'source_of_truth',
    'outcome',
    'kind',
    'window_days',
    'comparable_to_control',
    'baseline_per_account',
    'hypothesized_lift',
    'overdispersion',
    'conversion_to_next',
    'conversion_source',
    'hypothesis_rationale',
  ];
  const ladder: Rung[] = c.arr(merged['ladder'], 'ladder', 1).map((r, i) => {
    const p = `ladder[${i}]`;
    const ro = c.obj(r, p);
    c.keys(ro, p, rungKeys);
    const outcome = c.oneOf(ro['outcome'], `${p}.outcome`, ['count', 'binary'] as const);
    const kind = c.oneOf(ro['kind'] ?? 'standard', `${p}.kind`, [
      'standard',
      'deal_won_new_pipeline',
    ] as const);
    const comparable = c.bool(ro['comparable_to_control'], `${p}.comparable_to_control`);
    const wd = c.arr(ro['window_days'], `${p}.window_days`, 2);
    const w0 = c.num(wd[0], `${p}.window_days[0]`, { int: true, min: 1 });
    const w1 = c.num(wd[1], `${p}.window_days[1]`, { int: true, min: 1 });
    if (wd.length !== 2) c.fail(`${p}.window_days`, 'must be [start_day, end_day]');
    if (w1 < w0) c.fail(`${p}.window_days`, 'end day must not precede start day');
    if (w1 > proof.window_days) c.fail(`${p}.window_days`, 'must sit inside the proof window');
    const baselineVal = c.numOrNull(ro['baseline_per_account'], `${p}.baseline_per_account`, {
      gt: 0,
    });
    if (outcome === 'binary' && baselineVal !== null && !(baselineVal < 1))
      c.fail(`${p}.baseline_per_account`, 'a binary baseline is a probability below 1');
    const rung: Rung = {
      id: c.str(ro['id'], `${p}.id`, { pattern: ID_PATTERN }),
      rung: c.num(ro['rung'], `${p}.rung`, { int: true, min: 1, max: 6 }),
      name: c.str(ro['name'], `${p}.name`, { nonEmpty: true }),
      definition: c.str(ro['definition'], `${p}.definition`, { nonEmpty: true }),
      source_of_truth: c.str(ro['source_of_truth'], `${p}.source_of_truth`, { nonEmpty: true }),
      outcome,
      kind,
      window_days: [w0, w1],
      comparable_to_control: comparable,
      baseline_per_account: baselineVal,
      hypothesized_lift: c.numOrNull(ro['hypothesized_lift'], `${p}.hypothesized_lift`, {
        gt: -1,
      }),
      overdispersion: c.numOrNull(ro['overdispersion'], `${p}.overdispersion`, { gt: 0 }),
      conversion_to_next: c.numOrNull(ro['conversion_to_next'], `${p}.conversion_to_next`, {
        min: 0,
      }),
      conversion_source: c.str(ro['conversion_source'], `${p}.conversion_source`),
      hypothesis_rationale:
        ro['hypothesis_rationale'] === undefined
          ? ''
          : c.str(ro['hypothesis_rationale'], `${p}.hypothesis_rationale`),
    };
    if (kind === 'standard' && comparable && baselineVal === null)
      c.fail(`${p}.baseline_per_account`, 'a rung compared against control needs a baseline');
    if (kind === 'deal_won_new_pipeline' && outcome !== 'count')
      c.fail(`${p}.outcome`, 'the new-pipeline deal-won rung is a count');
    if (kind === 'deal_won_new_pipeline' && !comparable)
      c.fail(`${p}.comparable_to_control`, 'the new-pipeline deal-won rung is compared');
    if (outcome === 'binary' && rung.overdispersion !== null)
      c.fail(`${p}.overdispersion`, 'applies to count outcomes only');
    return rung;
  });
  const ids = new Set<string>();
  const rungNums = new Set<number>();
  for (const r of ladder) {
    if (ids.has(r.id)) c.fail('ladder', `duplicate metric id ${r.id}`);
    if (rungNums.has(r.rung)) c.fail('ladder', `duplicate rung number ${r.rung}`);
    ids.add(r.id);
    rungNums.add(r.rung);
  }
  if (ladder.filter((r) => r.kind === 'deal_won_new_pipeline').length > 1)
    c.fail('ladder', 'at most one new-pipeline deal-won rung');
  ladder.sort((a, b) => a.rung - b.rung);

  const pw = c.obj(merged['power'], 'power');
  c.keys(pw, 'power', ['alpha', 'target_power', 'runs', 'seed', 'max_lift', 'max_readout_month']);
  const power = {
    alpha: c.num(pw['alpha'], 'power.alpha', { gt: 0, lt: 0.5 }),
    target_power: c.num(pw['target_power'], 'power.target_power', { gt: 0.5, lt: 1 }),
    runs: c.num(pw['runs'], 'power.runs', { int: true, min: 100, max: 100000 }),
    seed: c.num(pw['seed'], 'power.seed', { int: true, min: 0, max: 4294967295 }),
    max_lift: c.num(pw['max_lift'], 'power.max_lift', { gt: 0, max: 20 }),
    max_readout_month: c.num(pw['max_readout_month'], 'power.max_readout_month', {
      int: true,
      min: 3,
      max: 60,
    }),
  };

  const dr = c.obj(merged['decision_rule'], 'decision_rule');
  c.keys(dr, 'decision_rule', [
    'primary_metric',
    'ci_level',
    'convert_min_lift',
    'extend_min_lift',
    'extension_days',
    'max_extensions',
  ]);
  const decision_rule = {
    primary_metric: c.str(dr['primary_metric'], 'decision_rule.primary_metric', {
      pattern: ID_PATTERN,
    }),
    ci_level: c.num(dr['ci_level'], 'decision_rule.ci_level', { gt: 0.5, lt: 1 }),
    convert_min_lift: c.num(dr['convert_min_lift'], 'decision_rule.convert_min_lift', { min: 0 }),
    extend_min_lift: c.num(dr['extend_min_lift'], 'decision_rule.extend_min_lift', { min: 0 }),
    extension_days: c.num(dr['extension_days'], 'decision_rule.extension_days', {
      int: true,
      min: 0,
      max: 180,
    }),
    max_extensions: c.num(dr['max_extensions'], 'decision_rule.max_extensions', {
      int: true,
      min: 0,
      max: 3,
    }),
  };
  if (decision_rule.extend_min_lift > decision_rule.convert_min_lift)
    c.fail('decision_rule.extend_min_lift', 'must not exceed convert_min_lift');
  const primary = ladder.find((r) => r.id === decision_rule.primary_metric);
  if (!primary) c.fail('decision_rule.primary_metric', 'must name a metric id in the ladder');
  else if (!primary.comparable_to_control)
    c.fail('decision_rule.primary_metric', 'must be a rung compared against control');
  else if (primary.kind !== 'standard')
    c.fail('decision_rule.primary_metric', 'must be readable at day 90 (a standard rung)');

  const guardrails: Guardrail[] = c.arr(merged['guardrails'], 'guardrails').map((g, i) => {
    const p = `guardrails[${i}]`;
    const go = c.obj(g, p);
    c.keys(go, p, ['id', 'name', 'metric', 'source', 'direction', 'threshold', 'unit']);
    return {
      id: c.str(go['id'], `${p}.id`, { pattern: ID_PATTERN }),
      name: c.str(go['name'], `${p}.name`, { nonEmpty: true }),
      metric: c.str(go['metric'], `${p}.metric`, { nonEmpty: true }),
      source: c.str(go['source'], `${p}.source`, { nonEmpty: true }),
      direction: c.oneOf(go['direction'], `${p}.direction`, ['at_most', 'at_least'] as const),
      threshold: c.num(go['threshold'], `${p}.threshold`),
      unit: c.str(go['unit'], `${p}.unit`, { nonEmpty: true }),
    };
  });
  const kill_criteria: KillCriterion[] = c
    .arr(merged['kill_criteria'], 'kill_criteria')
    .map((k, i) => {
      const p = `kill_criteria[${i}]`;
      const ko = c.obj(k, p);
      c.keys(ko, p, [
        'id',
        'description',
        'direction',
        'threshold',
        'unit',
        'consecutive_readings',
        'action',
      ]);
      return {
        id: c.str(ko['id'], `${p}.id`, { pattern: ID_PATTERN }),
        description: c.str(ko['description'], `${p}.description`, { nonEmpty: true }),
        direction: c.oneOf(ko['direction'], `${p}.direction`, [
          'above',
          'below',
          'abs_above',
        ] as const),
        threshold: c.num(ko['threshold'], `${p}.threshold`),
        unit: c.str(ko['unit'], `${p}.unit`, { nonEmpty: true }),
        consecutive_readings:
          ko['consecutive_readings'] === undefined
            ? 1
            : c.num(ko['consecutive_readings'], `${p}.consecutive_readings`, {
                int: true,
                min: 1,
                max: 13,
              }),
        action: c.oneOf(ko['action'] ?? 'stop', `${p}.action`, ['stop', 'flag'] as const),
      };
    });
  const allIds = [...ladder.map((r) => r.id), ...guardrails.map((g) => g.id)];
  allIds.push(...kill_criteria.map((k) => k.id));
  const seen = new Set<string>();
  for (const x of allIds) {
    if (seen.has(x)) c.fail('ids', `metric, guardrail, and kill ids must be unique: ${x}`);
    seen.add(x);
  }

  const sg = c.obj(merged['signatories'], 'signatories');
  c.keys(sg, 'signatories', ['cro', 'cfo', 'vendor_proof_lead']);
  const signatories = {
    cro: c.str(sg['cro'], 'signatories.cro'),
    cfo: c.str(sg['cfo'], 'signatories.cfo'),
    vendor_proof_lead: c.str(sg['vendor_proof_lead'], 'signatories.vendor_proof_lead'),
  };

  if (c.errors.length) return { ok: false, errors: c.errors };
  return {
    ok: true,
    defaulted,
    value: {
      schema_version: 1,
      id,
      title,
      labels,
      is_synthetic: isSynthetic,
      description,
      currency,
      workflow,
      proof,
      population: { accounts, sellers, segments },
      baseline,
      target,
      fiscal_calendar,
      design,
      ladder,
      power,
      decision_rule,
      guardrails,
      kill_criteria,
      signatories,
    },
  };
}
