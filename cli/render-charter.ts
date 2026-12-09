// render-charter: render the same charter the live page prints, from a YAML scenario.
//
//   node cli/render-charter.ts <scenario.yaml> [more.yaml ...] [--out DIR] [--runs N] [--seed S]
//
// Writes <id>.charter.html, <id>.charter.md, <id>.readout.html, and <id>.readout_template.json
// into DIR
// (default .tmp/charters). Numbers rendered here are ILLUSTRATIVE; the committed, MEASURED
// charters come from `npm run results`.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  ILLUSTRATIVE_NOTE,
  REPO,
  loadScenarioFile,
  outputNames,
  renderScenario,
} from '../src/node/files.ts';

function usage(msg?: string): never {
  if (msg) console.error(`render-charter: ${msg}`);
  console.error(
    'usage: node cli/render-charter.ts <scenario.yaml> [...] [--out DIR] [--runs N] [--seed S]',
  );
  process.exit(2);
}

const files: string[] = [];
let out = join(REPO, '.tmp', 'charters');
let runs: number | undefined;
let seed: number | undefined;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  const next = (): string => args[++i] ?? usage(`${a} needs a value`);
  if (a === '--out') out = resolve(next());
  else if (a === '--runs') runs = Number(next());
  else if (a === '--seed') seed = Number(next());
  else if (a === '--help' || a === '-h') usage();
  else if (a.startsWith('--')) usage(`unknown option ${a}`);
  else files.push(a);
}
if (!files.length) usage('no scenario given');
if (runs !== undefined && !(Number.isInteger(runs) && runs >= 100))
  usage('--runs must be an integer >= 100');
if (seed !== undefined && !(Number.isInteger(seed) && seed >= 0))
  usage('--seed must be a non-negative integer');

mkdirSync(out, { recursive: true });
let failed = false;
for (const f of files) {
  try {
    const { input, defaulted } = loadScenarioFile(f);
    const t0 = Date.now();
    const r = renderScenario(input, defaulted, {
      ...(runs !== undefined ? { runs } : {}),
      ...(seed !== undefined ? { seed } : {}),
      numbersLabel: 'ILLUSTRATIVE',
      numbersNote: ILLUSTRATIVE_NOTE,
    });
    const n = outputNames(input.id);
    writeFileSync(join(out, n.charter), r.charterHtml);
    writeFileSync(join(out, n.charterMd), r.charterMd);
    writeFileSync(join(out, n.readout), r.readoutHtml);
    writeFileSync(join(out, n.template), r.readoutJson);
    console.log(
      `${f}: wrote ${n.charter}, ${n.charterMd}, ${n.readout}, ${n.template} to ${out} (${((Date.now() - t0) / 1000).toFixed(1)} s, seed ${r.model.power.seed}, ${r.model.power.runs} runs)`,
    );
  } catch (e) {
    failed = true;
    console.error((e as Error).message);
  }
}
process.exit(failed ? 1 : 0);
