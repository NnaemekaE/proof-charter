// `npm run import` (or `make import`): copy backcast's committed exports/null_effect.json into
// data/SYNTHETIC/ with a provenance stamp.
//
//   node scripts/import-null-effect.ts [--from ../backcast] [--rev HEAD] [--strict]
//
// If the producer has not committed the file yet, this prints "import pending" and exits 0
// (exit 3 with --strict). An invalid file is never written (exit 1).

import { join, resolve } from 'node:path';
import { REPO } from '../src/node/files.ts';
import { importNullEffect } from '../src/node/importNullEffect.ts';

let from = join(REPO, '..', 'backcast');
let rev = 'HEAD';
let strict = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--from') from = resolve(args[++i] ?? '');
  else if (a === '--rev') rev = args[++i] ?? 'HEAD';
  else if (a === '--strict') strict = true;
  else {
    console.error(`unknown argument ${a}`);
    process.exit(2);
  }
}

const out = importNullEffect({ producerDir: from, rev });
if (out.status === 'imported') {
  console.log(
    `imported ${out.fileSha256.slice(0, 16)} from backcast at ${out.sha}. Run \`npm run results\` and \`npm run build\` to refresh the panel.`,
  );
} else if (out.status === 'pending') {
  console.log(
    `import pending: ${out.reason}. The null-effect panel keeps showing "pending import".`,
  );
  process.exit(strict ? 3 : 0);
} else {
  console.error(`import rejected, nothing written:\n  ${out.errors.join('\n  ')}`);
  process.exit(1);
}
