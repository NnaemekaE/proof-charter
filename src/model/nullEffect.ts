// The null-effect panel: when the tool does nothing, how big a lift does a naive
// touched-versus-untouched comparison still report? The numbers come from the sibling
// repository backcast (a SYNTHETIC generator with a tool-exposure switch), imported with a
// provenance stamp. Until that import exists the panel says the result is pending import.
// ci_low and ci_high are whatever the producer says they are (params.interval_definition): for
// backcast, a spread of per-run lifts, not a confidence interval of the mean.
//
// The unit of the lift is read from the producer, never assumed. params.lift_unit must begin
// with "relative" (touched win rate divided by untouched, minus 1; 0.2 means +20%) or
// "absolute" (touched win rate minus untouched; 0.02 means +2 percentage points). backcast
// exports a RELATIVE lift. A file that does not state its unit, or whose lift_definition
// contradicts its lift_unit, is rejected, so the panel can never print the wrong unit.

import { sha256Text } from './sha256.ts';

export type LiftUnit = 'relative' | 'absolute';

/** The unit a lift_unit string states: it must begin with "relative" or "absolute". */
export const LIFT_UNIT_PATTERN = /^(relative|absolute)\b/;

/** The unit a free-text lift_definition names in its first word, if any (case-insensitive). */
function unitInDefinition(def: unknown): LiftUnit | null {
  if (typeof def !== 'string') return null;
  const m = /^\s*(relative|absolute)\b/i.exec(def);
  return m ? (m[1]!.toLowerCase() as LiftUnit) : null;
}

/** The lift's unit as the producer states it in params.lift_unit (null when not stated). */
export function liftUnit(params: Record<string, unknown>): LiftUnit | null {
  const u = params['lift_unit'];
  if (typeof u !== 'string') return null;
  const m = LIFT_UNIT_PATTERN.exec(u);
  return m ? (m[1] as LiftUnit) : null;
}

export interface NullEffect {
  generator_git_sha: string;
  seed: number;
  params: Record<string, unknown>;
  true_effect: 0;
  naive_touched_vs_untouched_lift: number;
  ci_low: number;
  ci_high: number;
  n_accounts: number;
  n_runs: number;
  is_synthetic: true;
  label: 'SYNTHETIC';
}

export interface NullEffectProvenance {
  status: 'IMPORTED' | 'FIXTURE';
  producer_repo: string;
  producer_path: string;
  producer_git_sha: string | null;
  file_sha256: string;
  imported_at_utc: string | null;
  importer: string;
  note: string;
}

export type NullEffectPanel =
  | { status: 'pending import'; reason: string }
  | { status: 'imported'; data: NullEffect; provenance: NullEffectProvenance; unit: LiftUnit };

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isInt = (x: unknown): x is number => isNum(x) && Number.isInteger(x);

/** Mirrors schemas/null_effect.schema.json (a test keeps the two in agreement). */
export function validateNullEffect(x: unknown): string[] {
  const e: string[] = [];
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return ['must be an object'];
  const o = x as Record<string, unknown>;
  if (
    typeof o['generator_git_sha'] !== 'string' ||
    !/^[0-9a-f]{7,40}$/.test(o['generator_git_sha'])
  )
    e.push('generator_git_sha must be 7 to 40 lowercase hex characters');
  if (!isInt(o['seed'])) e.push('seed must be an integer');
  if (typeof o['params'] !== 'object' || o['params'] === null || Array.isArray(o['params']))
    e.push('params must be an object');
  else {
    const params = o['params'] as Record<string, unknown>;
    for (const k of ['lift_definition', 'lift_unit', 'interval_definition']) {
      const v = params[k];
      if (v !== undefined && typeof v !== 'string') e.push(`params.${k} must be a string`);
    }
    const unit = liftUnit(params);
    if (unit === null) e.push('params.lift_unit must begin with "relative" or "absolute"');
    const named = unitInDefinition(params['lift_definition']);
    if (unit !== null && named !== null && named !== unit)
      e.push(`params.lift_definition says ${named} but params.lift_unit says ${unit}`);
  }
  if (o['true_effect'] !== 0) e.push('true_effect must be 0');
  for (const k of ['naive_touched_vs_untouched_lift', 'ci_low', 'ci_high'])
    if (!isNum(o[k])) e.push(`${k} must be a number`);
  if (isNum(o['ci_low']) && isNum(o['ci_high']) && o['ci_low'] > o['ci_high'])
    e.push('ci_low must not exceed ci_high');
  for (const k of ['n_accounts', 'n_runs'])
    if (!isInt(o[k]) || (o[k] as number) < 1) e.push(`${k} must be a positive integer`);
  if (o['is_synthetic'] !== true) e.push('is_synthetic must be true');
  if (o['label'] !== 'SYNTHETIC') e.push('label must be "SYNTHETIC"');
  return e;
}

/** Decide what the panel shows from the imported file text and its provenance text. */
export function resolveNullEffect(
  imported: { text: string; provenanceText: string } | null,
): NullEffectPanel {
  if (!imported)
    return {
      status: 'pending import',
      reason:
        'no import yet: `npm run import` reads exports/null_effect.json from a backcast commit',
    };
  let data: unknown;
  let prov: NullEffectProvenance;
  try {
    data = JSON.parse(imported.text);
    prov = JSON.parse(imported.provenanceText) as NullEffectProvenance;
  } catch {
    return { status: 'pending import', reason: 'imported files are not valid JSON' };
  }
  if (prov.status !== 'IMPORTED')
    return { status: 'pending import', reason: 'the data on disk is a FIXTURE, not an import' };
  if (sha256Text(imported.text) !== prov.file_sha256)
    return { status: 'pending import', reason: 'file sha256 does not match its provenance stamp' };
  const errors = validateNullEffect(data);
  if (errors.length) return { status: 'pending import', reason: `invalid: ${errors.join('; ')}` };
  const d = data as NullEffect;
  // validateNullEffect has already required a stated unit.
  return { status: 'imported', data: d, provenance: prov, unit: liftUnit(d.params)! };
}
