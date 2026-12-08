// `npm run check:drift`: fail if the README results block, RESULTS.md, the committed charters,
// or the committed static site have drifted from the committed sources.

import {
  checkChartersAreFresh,
  checkReadmeMatchesResults,
  checkResultsAreFresh,
  checkSiteIsFresh,
} from '../src/node/drift.ts';

const t0 = Date.now();
const problems = [
  ...checkReadmeMatchesResults(),
  ...checkResultsAreFresh(),
  ...checkChartersAreFresh(),
  ...checkSiteIsFresh(),
];
if (problems.length) {
  console.error(`drift check failed:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `drift check passed: README block equals RESULTS.md, RESULTS.md and charters/ are fresh, site/ matches its sources (${((Date.now() - t0) / 1000).toFixed(1)} s)`,
);
