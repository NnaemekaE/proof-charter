import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { liftUnit, resolveNullEffect, validateNullEffect } from '../src/model/nullEffect.ts';
import { sha256Text } from '../src/model/sha256.ts';
import { importNullEffect, schemaErrors } from '../src/node/importNullEffect.ts';
import {
  NULL_EFFECT_FIXTURE_PATH,
  NULL_EFFECT_PATH,
  NULL_EFFECT_PROVENANCE_PATH,
  readNullEffectPanel,
} from '../src/node/files.ts';
import { fmtLift } from '../src/charter/format.ts';
import { nullEffectChart } from '../src/charter/charts.ts';
import { nullEffectText } from '../src/charter/render.ts';
import { REPO } from './helpers.ts';

const fixtureText = readFileSync(join(REPO, NULL_EFFECT_FIXTURE_PATH), 'utf8');
const fixtureProv = readFileSync(
  join(REPO, 'data/FIXTURE/null_effect.FIXTURE.provenance.json'),
  'utf8',
);
const fixture = JSON.parse(fixtureText) as Record<string, unknown>;

const temps: string[] = [];
const tempDir = (prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  temps.push(d);
  return d;
};
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

/** A throwaway producer repository with one commit, written with git fast-import. */
function producerRepo(files: Record<string, string>): string {
  const dir = tempDir('pc-producer-');
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  const parts: string[] = [];
  let mark = 1;
  const marks: [string, number][] = [];
  for (const [path, text] of Object.entries(files)) {
    parts.push(`blob\nmark :${mark}\ndata ${Buffer.byteLength(text)}\n${text}\n`);
    marks.push([path, mark++]);
  }
  const msg = 'fixture commit\n';
  parts.push(
    `commit refs/heads/main\ncommitter fixture <> 1798761600 +0000\ndata ${Buffer.byteLength(msg)}\n${msg}` +
      marks.map(([p, m]) => `M 100644 :${m} ${p}\n`).join(''),
  );
  execFileSync('git', ['-C', dir, 'fast-import', '--quiet'], { input: parts.join('') });
  return dir;
}

describe('validation', () => {
  it('the FIXTURE is schema-valid under both validators', () => {
    expect(validateNullEffect(fixture)).toEqual([]);
    expect(schemaErrors(fixture)).toEqual([]);
  });
  const mutations: [string, (x: Record<string, unknown>) => void][] = [
    ['true effect not zero', (x) => (x['true_effect'] = 0.1)],
    ['not synthetic', (x) => (x['is_synthetic'] = false)],
    ['wrong label', (x) => (x['label'] = 'MEASURED')],
    ['bad sha', (x) => (x['generator_git_sha'] = 'XYZ')],
    ['missing lift', (x) => delete x['naive_touched_vs_untouched_lift']],
    ['zero runs', (x) => (x['n_runs'] = 0)],
    ['params not an object', (x) => (x['params'] = [])],
    ['lift unit missing', (x) => delete (x['params'] as Record<string, unknown>)['lift_unit']],
    [
      'lift unit not relative or absolute',
      (x) => ((x['params'] as Record<string, unknown>)['lift_unit'] = 'percent'),
    ],
  ];
  for (const [name, mutate] of mutations) {
    it(`both validators reject: ${name}`, () => {
      const x = structuredClone(fixture);
      mutate(x);
      expect(validateNullEffect(x).length).toBeGreaterThan(0);
      expect(schemaErrors(x).length).toBeGreaterThan(0);
    });
  }
});

describe('what the panel shows', () => {
  it('shows "pending import" with no import, and for the FIXTURE', () => {
    expect(resolveNullEffect(null).status).toBe('pending import');
    expect(resolveNullEffect({ text: fixtureText, provenanceText: fixtureProv }).status).toBe(
      'pending import',
    );
    expect(readNullEffectPanel(tempDir('pc-empty-')).status).toBe('pending import');
  });
  it('shows an import only when the stamp matches the bytes', () => {
    const prov = (sha: string) =>
      JSON.stringify({
        status: 'IMPORTED',
        producer_repo: 'backcast',
        producer_path: 'exports/null_effect.json',
        producer_git_sha: 'abc1234',
        file_sha256: sha,
        imported_at_utc: '2027-01-01T00:00:00Z',
        importer: 'test',
        note: 'test',
      });
    expect(
      resolveNullEffect({ text: fixtureText, provenanceText: prov(sha256Text(fixtureText)) })
        .status,
    ).toBe('imported');
    expect(
      resolveNullEffect({ text: `${fixtureText} `, provenanceText: prov(sha256Text(fixtureText)) })
        .status,
    ).toBe('pending import');
  });
});

describe('importing from the producer repository', () => {
  const good = JSON.stringify({ ...fixture, generator_git_sha: 'abcdef1' }, null, 2) + '\n';

  it('copies the committed bytes and stamps provenance', () => {
    const producer = producerRepo({ 'exports/null_effect.json': good });
    const dest = tempDir('pc-dest-');
    mkdirSync(join(dest, 'data', 'SYNTHETIC'), { recursive: true });
    const out = importNullEffect({
      producerDir: producer,
      destRoot: dest,
      now: new Date('2027-01-02T03:04:05Z'),
    });
    expect(out.status).toBe('imported');
    const head = execFileSync('git', ['-C', producer, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const copied = readFileSync(join(dest, 'data/SYNTHETIC/null_effect.json'), 'utf8');
    expect(copied).toBe(good);
    const prov = JSON.parse(
      readFileSync(join(dest, 'data/SYNTHETIC/null_effect.provenance.json'), 'utf8'),
    );
    expect(prov).toMatchObject({
      status: 'IMPORTED',
      producer_repo: 'backcast',
      producer_git_sha: head,
      file_sha256: sha256Text(good),
      imported_at_utc: '2027-01-02T03:04:05Z',
    });
    const panel = readNullEffectPanel(dest);
    expect(panel.status).toBe('imported');
  });

  it('reports pending when the producer has not committed the file', () => {
    const producer = producerRepo({ 'README.md': 'nothing yet\n' });
    const dest = tempDir('pc-dest-');
    const out = importNullEffect({ producerDir: producer, destRoot: dest });
    expect(out.status).toBe('pending');
    expect(existsSync(join(dest, 'data/SYNTHETIC/null_effect.json'))).toBe(false);
    expect(importNullEffect({ producerDir: tempDir('pc-nogit-'), destRoot: dest }).status).toBe(
      'pending',
    );
  });

  it('rejects an invalid file and writes nothing', () => {
    const bad = JSON.stringify({ ...fixture, true_effect: 0.2 });
    const producer = producerRepo({ 'exports/null_effect.json': bad });
    const dest = tempDir('pc-dest-');
    const out = importNullEffect({ producerDir: producer, destRoot: dest });
    expect(out.status).toBe('invalid');
    expect(existsSync(join(dest, 'data/SYNTHETIC/null_effect.json'))).toBe(false);
  });
});

/** An imported panel for `data` with a stamp that matches its bytes. */
function importedPanel(data: Record<string, unknown>) {
  const text = JSON.stringify(data, null, 2) + '\n';
  const provenanceText = JSON.stringify({
    status: 'IMPORTED',
    producer_repo: 'backcast',
    producer_path: 'exports/null_effect.json',
    producer_git_sha: '41e07bebfda200d8295590ffce786bba7b50e584',
    file_sha256: sha256Text(text),
    imported_at_utc: '2027-01-01T00:00:00Z',
    importer: 'test',
    note: 'test',
  });
  return resolveNullEffect({ text, provenanceText });
}

describe('lift semantics: the unit comes from the producer, never assumed', () => {
  const withParams = (params: Record<string, unknown>, lift = 0.329694299909) => ({
    ...structuredClone(fixture),
    naive_touched_vs_untouched_lift: lift,
    ci_low: -0.0942357401629,
    ci_high: 1.02732859058,
    params,
  });

  it('reads the unit from params.lift_unit', () => {
    expect(liftUnit({ lift_unit: 'relative (ratio minus 1); 0.2 means +20%' })).toBe('relative');
    expect(liftUnit({ lift_unit: 'absolute (difference in win rates)' })).toBe('absolute');
    expect(liftUnit({ lift_unit: 'percent' })).toBeNull();
    expect(liftUnit({})).toBeNull();
  });

  it('formats a relative lift as a percent and an absolute one as percentage points', () => {
    expect(fmtLift(0.329694299909, 'relative')).toBe('+33.0%');
    expect(fmtLift(0.329694299909, 'absolute')).toBe('+33.0 pp');
    expect(fmtLift(-0.0942357401629, 'relative')).toBe('-9.4%');
  });

  it('rejects a lift_definition that names the other unit', () => {
    const x = withParams({
      lift_definition: 'ABSOLUTE difference in win rates',
      lift_unit: 'relative (ratio minus 1)',
    });
    expect(validateNullEffect(x)).toContain(
      'params.lift_definition says absolute but params.lift_unit says relative',
    );
    expect(importedPanel(x).status).toBe('pending import');
  });

  it('prints a relative lift as a relative percent, never as percentage points', () => {
    const ne = importedPanel(
      withParams({
        lift_definition: 'RELATIVE lift, not a difference in win rates',
        lift_unit: 'relative (ratio minus 1); 0.2 means +20%',
        interval_definition: '2.5th and 97.5th percentiles of the per-run lift across runs',
      }),
    );
    expect(ne.status).toBe('imported');
    const text = nullEffectText(ne);
    expect(text).toContain('average relative lift of +33.0%');
    expect(text).toContain('divided by untouched, minus 1');
    expect(text).toContain('not percentage points');
    expect(text).toContain('Range -9.4% to +102.7%');
    expect(text).toContain('imported from backcast 41e07be');
    expect(text).not.toMatch(/\d pp\b/);
    const svg = nullEffectChart(ne);
    expect(svg).toContain('SYNTHETIC: naive relative lift when the true effect is 0');
    expect(svg).toContain('>+33.0%</text>');
  });

  it('prints an absolute lift as a win-rate difference in percentage points', () => {
    const ne = importedPanel(withParams({ lift_unit: 'absolute (difference in win rates)' }, 0.05));
    expect(ne.status).toBe('imported');
    const text = nullEffectText(ne);
    expect(text).toContain('average win-rate difference of +5.0 pp');
    expect(text).toContain('in percentage points');
    expect(text).not.toContain('relative lift');
    expect(nullEffectChart(ne)).toContain('naive win-rate difference');
  });

  it("the committed import is backcast's RELATIVE lift and the panel shows it with the producer commit", () => {
    const data = JSON.parse(readFileSync(join(REPO, NULL_EFFECT_PATH), 'utf8'));
    const prov = JSON.parse(readFileSync(join(REPO, NULL_EFFECT_PROVENANCE_PATH), 'utf8'));
    // backcast's own definition, in its words: RELATIVE, ratio minus 1.
    expect(data.params.lift_definition).toMatch(/^RELATIVE lift, not a difference in win rates/);
    expect(data.params.lift_unit).toMatch(/^relative \(ratio minus 1\)/);
    const panel = readNullEffectPanel();
    expect(panel.status).toBe('imported');
    if (panel.status !== 'imported') return;
    expect(panel.unit).toBe('relative');
    expect(prov.producer_repo).toBe('backcast');
    expect(prov.producer_git_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(prov.file_sha256).toBe(sha256Text(readFileSync(join(REPO, NULL_EFFECT_PATH), 'utf8')));
    const text = nullEffectText(panel);
    expect(text).toContain(
      `average relative lift of ${fmtLift(data.naive_touched_vs_untouched_lift, 'relative')}`,
    );
    expect(text).toContain(`imported from backcast ${prov.producer_git_sha.slice(0, 7)}`);
  });
});
