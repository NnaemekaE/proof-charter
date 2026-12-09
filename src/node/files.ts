// Node-only helpers: read scenarios, styles, and the imported null-effect data; render a
// scenario to the three charter files. Never imported by the browser bundle.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeCharter, type CharterModel } from '../model/charter.ts';
import { loadScenarioText } from '../model/load.ts';
import { resolveNullEffect, type NullEffectPanel } from '../model/nullEffect.ts';
import type { CharterInput } from '../model/schema.ts';
import { renderCharterHtml } from '../charter/render.ts';
import { renderReadoutHtml } from '../charter/readout.ts';
import { renderCharterMarkdown } from '../charter/markdown.ts';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const SCENARIO_FILES = [
  'scenarios/velocity_example.yaml',
  'scenarios/SYNTHETIC_enterprise.yaml',
];

export const NULL_EFFECT_PATH = 'data/SYNTHETIC/null_effect.json';
export const NULL_EFFECT_PROVENANCE_PATH = 'data/SYNTHETIC/null_effect.provenance.json';
export const NULL_EFFECT_FIXTURE_PATH = 'data/FIXTURE/null_effect.FIXTURE.json';

export function readRepoText(rel: string): string {
  return readFileSync(join(REPO, rel), 'utf8');
}

export function readCss(): string {
  return readRepoText('src/charter/print.css');
}

export function loadScenarioFile(path: string): { input: CharterInput; defaulted: string[] } {
  const res = loadScenarioText(readFileSync(resolve(path), 'utf8'));
  if (!res.ok)
    throw new Error(`${path} is not a valid charter input:\n  ${res.errors.join('\n  ')}`);
  return { input: res.value, defaulted: res.defaulted };
}

export function readNullEffectPanel(root = REPO): NullEffectPanel {
  const data = join(root, NULL_EFFECT_PATH);
  const prov = join(root, NULL_EFFECT_PROVENANCE_PATH);
  if (!existsSync(data) || !existsSync(prov)) return resolveNullEffect(null);
  return resolveNullEffect({
    text: readFileSync(data, 'utf8'),
    provenanceText: readFileSync(prov, 'utf8'),
  });
}

export interface RenderedScenario {
  model: CharterModel;
  charterHtml: string;
  charterMd: string;
  readoutHtml: string;
  readoutJson: string;
}

const modelCache = new Map<string, CharterModel>();

/** Compute (memoized per process) and render one scenario. */
export function renderScenario(
  input: CharterInput,
  defaulted: string[],
  opts: {
    runs?: number;
    seed?: number;
    numbersLabel: 'MEASURED' | 'ILLUSTRATIVE';
    numbersNote: string;
    stamp?: { sha: string; utc: string };
  },
): RenderedScenario {
  const runs = opts.runs ?? input.power.runs;
  const seed = opts.seed ?? input.power.seed;
  const key = JSON.stringify([input, defaulted, runs, seed]);
  let model = modelCache.get(key);
  if (!model) {
    model = computeCharter(input, defaulted, { runs, seed });
    modelCache.set(key, model);
  }
  const css = readCss();
  const renderOpts = {
    css,
    nullEffect: readNullEffectPanel(),
    numbersLabel: opts.numbersLabel,
    numbersNote: opts.numbersNote,
    ...(opts.stamp ? { stamp: opts.stamp } : {}),
  };
  return {
    model,
    charterHtml: renderCharterHtml(model, renderOpts),
    charterMd: renderCharterMarkdown(model, renderOpts),
    readoutHtml: renderReadoutHtml(model, css),
    readoutJson: `${JSON.stringify(model.readout, null, 2)}\n`,
  };
}

export const MEASURED_NOTE =
  'Power and MDE are MEASURED by `npm run results`: seed, code SHA, and UTC time are in the label at the top; RESULTS.md has the full provenance.';
export const ILLUSTRATIVE_NOTE =
  'Power and MDE were computed by render-charter from these inputs: ILLUSTRATIVE, not a committed result.';

export function outputNames(id: string): {
  charter: string;
  charterMd: string;
  readout: string;
  template: string;
} {
  return {
    charter: `${id}.charter.html`,
    charterMd: `${id}.charter.md`,
    readout: `${id}.readout.html`,
    template: `${id}.readout_template.json`,
  };
}
