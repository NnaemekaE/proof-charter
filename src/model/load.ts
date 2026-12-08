// Parse a scenario from YAML text (Node CLI and browser share this).

import { parse } from 'yaml';
import { validateCharterInput, type ValidationResult } from './schema.ts';

export function loadScenarioText(text: string): ValidationResult {
  let raw: unknown;
  try {
    raw = parse(text, { prettyErrors: true });
  } catch (e) {
    return { ok: false, errors: [`YAML: ${(e as Error).message}`] };
  }
  return validateCharterInput(raw);
}
