// Import the null-effect export from the sibling repository backcast.
//
// The file is read from a commit (git show <sha>:exports/null_effect.json), not from the
// producer's working tree, so the provenance stamp names exactly what was copied. The bytes
// are copied unchanged; the stamp records producer repo, producer git SHA, file sha256, and
// import time.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { sha256Text } from '../model/sha256.ts';
import { validateNullEffect, type NullEffectProvenance } from '../model/nullEffect.ts';
import { NULL_EFFECT_PATH, NULL_EFFECT_PROVENANCE_PATH, REPO } from './files.ts';

export const PRODUCER_REPO = 'backcast';
export const PRODUCER_PATH = 'exports/null_effect.json';

export type ImportOutcome =
  | { status: 'imported'; sha: string; fileSha256: string }
  | { status: 'pending'; reason: string }
  | { status: 'invalid'; errors: string[] };

function git(dir: string, args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function schemaErrors(data: unknown, root = REPO): string[] {
  const schema = JSON.parse(readFileSync(join(root, 'schemas', 'null_effect.schema.json'), 'utf8'));
  // ajv ships CommonJS; under Node ESM the class may sit on .default.
  const Ctor = (Ajv2020 as unknown as { default?: typeof Ajv2020 }).default ?? Ajv2020;
  const ajv = new Ctor({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  if (validate(data)) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message ?? ''}`);
}

export function importNullEffect(opts: {
  producerDir: string;
  rev?: string;
  destRoot?: string;
  now?: Date;
}): ImportOutcome {
  const dest = opts.destRoot ?? REPO;
  let sha: string;
  try {
    sha = git(opts.producerDir, ['rev-parse', '--verify', `${opts.rev ?? 'HEAD'}^{commit}`]).trim();
  } catch {
    return { status: 'pending', reason: `no git commit found in ${opts.producerDir}` };
  }
  let text: string;
  try {
    text = git(opts.producerDir, ['show', `${sha}:${PRODUCER_PATH}`]);
  } catch {
    return {
      status: 'pending',
      reason: `${PRODUCER_REPO} has not committed ${PRODUCER_PATH} at ${sha.slice(0, 12)}`,
    };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { status: 'invalid', errors: [`not JSON: ${(e as Error).message}`] };
  }
  const errors = [...validateNullEffect(data), ...schemaErrors(data)];
  if (errors.length) return { status: 'invalid', errors: [...new Set(errors)] };
  const fileSha256 = sha256Text(text);
  const provenance: NullEffectProvenance = {
    status: 'IMPORTED',
    producer_repo: PRODUCER_REPO,
    producer_path: PRODUCER_PATH,
    producer_git_sha: sha,
    file_sha256: fileSha256,
    imported_at_utc: (opts.now ?? new Date()).toISOString().replace(/\.\d+Z$/, 'Z'),
    importer: 'scripts/import-null-effect.ts',
    note: 'Copied byte for byte from the committed producer file. SYNTHETIC.',
  };
  mkdirSync(join(dest, 'data', 'SYNTHETIC'), { recursive: true });
  writeFileSync(join(dest, NULL_EFFECT_PATH), text);
  writeFileSync(
    join(dest, NULL_EFFECT_PROVENANCE_PATH),
    `${JSON.stringify(provenance, null, 2)}\n`,
  );
  return { status: 'imported', sha, fileSha256 };
}
