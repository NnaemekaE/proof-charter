// Writes data/examples/SYNTHETIC_accounts.csv: a SYNTHETIC account list for the assignment
// demo on the live page. Seeded, so the file is reproducible:
//   node scripts/make-sample-accounts.ts
// Account and seller ids are made up; no row names or describes a real company.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Rng } from '../src/model/rng.ts';
import { toCsv } from '../src/model/csv.ts';
import { REPO } from '../src/node/files.ts';

export const SAMPLE_SEED = 20261208;
const SELLERS = 12;
const ACCOUNTS = 240;

export function sampleAccountsCsv(): string {
  const rng = new Rng(SAMPLE_SEED);
  const rows: (string | number)[][] = [];
  for (let i = 1; i <= ACCOUNTS; i++) {
    const seller = `SYN-S${String(((i - 1) % SELLERS) + 1).padStart(2, '0')}`;
    const enterprise = rng.uniform() < 0.4;
    // Pre-period pipeline: lognormal, larger for enterprise accounts (SYNTHETIC).
    const mu = enterprise ? Math.log(400000) : Math.log(150000);
    const pipe =
      rng.uniform() < 0.25 ? 0 : Math.round(Math.exp(mu + 0.9 * rng.normal()) / 1000) * 1000;
    rows.push([
      `SYN-ACC-${String(i).padStart(4, '0')}`,
      seller,
      enterprise ? 'Enterprise' : 'Upper mid-market',
      pipe,
      'true',
    ]);
  }
  return toCsv(['account_id', 'seller_id', 'segment', 'pre_period_pipeline', 'is_synthetic'], rows);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = join(REPO, 'data', 'examples', 'SYNTHETIC_accounts.csv');
  writeFileSync(out, sampleAccountsCsv());
  console.log(`wrote ${out}`);
}
