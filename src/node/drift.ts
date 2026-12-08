// Drift checks shared by `npm run check:drift` and the test suite:
//   1. the README results block is byte-identical to the block in RESULTS.md;
//   2. the RESULTS.md block equals a fresh recomputation from the committed inputs;
//   3. the committed charters equal a fresh render;
//   4. the committed static site was built from the current sources.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MEASURED_NOTE,
  REPO,
  SCENARIO_FILES,
  loadScenarioFile,
  outputNames,
  readNullEffectPanel,
  readRepoText,
  renderScenario,
  type RenderedScenario,
} from './files.ts';
import { closedFormChecks, extract, resultsBlock, START, END } from './results.ts';
import { siteFingerprint } from './fingerprint.ts';

export function renderAllMeasured(): RenderedScenario[] {
  return SCENARIO_FILES.map((f) => {
    const { input, defaulted } = loadScenarioFile(join(REPO, f));
    return renderScenario(input, defaulted, {
      numbersLabel: 'MEASURED',
      numbersNote: MEASURED_NOTE,
    });
  });
}

let blockCache: string | null = null;

export function freshResultsBlock(): string {
  if (blockCache === null) {
    blockCache = resultsBlock(
      renderAllMeasured().map((r) => r.model),
      closedFormChecks(),
      readNullEffectPanel(),
    );
  }
  return blockCache;
}

export function checkReadmeMatchesResults(): string[] {
  const a = extract(readRepoText('README.md'));
  const b = extract(readRepoText('RESULTS.md'));
  if (a === null) return [`README.md is missing ${START} ... ${END}`];
  if (b === null) return [`RESULTS.md is missing ${START} ... ${END}`];
  return a === b ? [] : ['README results block drifted from RESULTS.md: run `npm run results`'];
}

export function checkResultsAreFresh(): string[] {
  const b = extract(readRepoText('RESULTS.md'));
  if (b === null) return ['RESULTS.md has no results block'];
  return b === freshResultsBlock() ? [] : ['RESULTS.md is stale: run `npm run results`'];
}

export function checkChartersAreFresh(): string[] {
  const problems: string[] = [];
  for (const r of renderAllMeasured()) {
    const names = outputNames(r.model.input.id);
    const pairs: [string, string][] = [
      [names.charter, r.charterHtml],
      [names.readout, r.readoutHtml],
      [names.template, r.readoutJson],
    ];
    for (const [name, fresh] of pairs) {
      const p = join(REPO, 'charters', name);
      if (!existsSync(p)) problems.push(`charters/${name} is missing: run \`npm run results\``);
      else if (readFileSync(p, 'utf8') !== fresh)
        problems.push(`charters/${name} is stale: run \`npm run results\``);
    }
  }
  return problems;
}

export function checkSiteIsFresh(): string[] {
  const p = join(REPO, 'site', 'BUILD_INFO.json');
  if (!existsSync(p)) return ['site/BUILD_INFO.json is missing: run `npm run build`'];
  const info = JSON.parse(readFileSync(p, 'utf8')) as { sources_sha256?: string };
  const now = siteFingerprint(REPO).sha256;
  return info.sources_sha256 === now
    ? []
    : ['site/ was built from different sources: run `npm run build` and commit site/'];
}
