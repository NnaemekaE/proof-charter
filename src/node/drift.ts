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
import { outputSha256, siteFingerprint } from './fingerprint.ts';

export interface ResultsStamp {
  sha: string;
  utc: string;
}

/** The code SHA and UTC time recorded in the RESULTS.md header (null if absent). */
export function readStamp(text: string): ResultsStamp | null {
  const sha = /^- git SHA \(code the numbers were computed from\): `([^`]+)`/m.exec(text)?.[1];
  const utc = /^- generated \(UTC\): (\S+)$/m.exec(text)?.[1];
  return sha && utc ? { sha, utc } : null;
}

export function renderAllMeasured(stamp?: ResultsStamp | null): RenderedScenario[] {
  const st =
    stamp === undefined
      ? existsSync(join(REPO, 'RESULTS.md'))
        ? readStamp(readRepoText('RESULTS.md'))
        : null
      : stamp;
  return SCENARIO_FILES.map((f) => {
    const { input, defaulted } = loadScenarioFile(join(REPO, f));
    return renderScenario(input, defaulted, {
      numbersLabel: 'MEASURED',
      numbersNote: MEASURED_NOTE,
      ...(st ? { stamp: st } : {}),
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
      [names.charterMd, r.charterMd],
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
  const info = JSON.parse(readFileSync(p, 'utf8')) as {
    sources_sha256?: string;
    output_sha256?: string;
  };
  const problems: string[] = [];
  if (info.sources_sha256 !== siteFingerprint(REPO).sha256)
    problems.push('site/ was built from different sources: run `npm run build` and commit site/');
  const page = join(REPO, 'site', 'index.html');
  if (!existsSync(page)) problems.push('site/index.html is missing: run `npm run build`');
  else if (info.output_sha256 !== outputSha256(page))
    problems.push(
      'site/index.html does not match the page the build recorded: run `npm run build` and commit site/',
    );
  return problems;
}
