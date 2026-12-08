import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  computeCharter,
  DEAL_WON_REFERENCE_MONTH,
  type CharterModel,
} from '../src/model/charter.ts';
import { checkReadout, metricSetFingerprint } from '../src/model/decision.ts';
import { renderCharterHtml } from '../src/charter/render.ts';
import { renderReadoutHtml } from '../src/charter/readout.ts';
import { ILLUSTRATIVE_NOTE, readCss } from '../src/node/files.ts';
import { resolveNullEffect } from '../src/model/nullEffect.ts';
import { REPO, scenario } from './helpers.ts';

const RUNS = 300; // small, for speed; ILLUSTRATIVE only

const models = new Map<string, CharterModel>();
function model(name: 'velocity_example' | 'SYNTHETIC_enterprise'): CharterModel {
  let m = models.get(name);
  if (!m) {
    const { input, defaulted } = scenario(name);
    m = computeCharter(input, defaulted, { runs: RUNS, seed: 7 });
    models.set(name, m);
  }
  return m;
}
const html = (m: CharterModel) =>
  renderCharterHtml(m, {
    css: readCss(),
    nullEffect: resolveNullEffect(null),
    numbersLabel: 'ILLUSTRATIVE',
    numbersNote: ILLUSTRATIVE_NOTE,
  });

const temps: string[] = [];
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

describe('the charter page', () => {
  for (const name of ['velocity_example', 'SYNTHETIC_enterprise'] as const) {
    it(`${name}: signature lines, labels, metric ids, and no network`, () => {
      const m = model(name);
      const page = html(m);
      for (const role of [
        'CRO: name, signature, date',
        'CFO: name, signature, date',
        'Vendor proof lead: name, signature, date',
      ])
        expect(page).toContain(role);
      for (const label of ['ASSUMPTION', 'ILLUSTRATIVE', 'DRAFT v0.1', 'NOT A CLAIM'])
        expect(page).toContain(label);
      expect(page.includes('SYNTHETIC scenario')).toBe(m.input.is_synthetic);
      expect(page).toContain('pending import');
      expect(page).not.toMatch(/<script/i);
      expect(page).toContain("default-src 'none'");
      for (const r of m.input.ladder) expect(page).toContain(r.id);
      for (const g of m.input.guardrails) expect(page).toContain(g.id);
      for (const k of m.input.kill_criteria) expect(page).toContain(k.id);
      expect(page).toContain(m.fingerprint.slice(0, 16));
    });
  }

  it('the readout shares the charter metric ids and fingerprint', () => {
    const m = model('SYNTHETIC_enterprise');
    const page = renderReadoutHtml(m, readCss());
    expect(page).toContain(m.fingerprint);
    expect(m.fingerprint).toBe(metricSetFingerprint(m.input));
    for (const x of m.readout.metrics) expect(page).toContain(x.metric_id);
    expect(checkReadout(m.input, m.readout)).toEqual([]);
  });

  it('the velocity example shows the 1.6667 ratio and tags each lever', () => {
    const m = model('velocity_example');
    expect(m.velocity.ratio.toFixed(4)).toBe('1.6667');
    expect(html(m)).toContain('1.6667');
    const obs = Object.fromEntries(m.velocity.levers.map((l) => [l.id, l.observability]));
    expect(obs['cycle_median_months']).not.toBe('observable');
  });

  it('every power cell has a seed-reproducible MDE and a closed-form reference', () => {
    const m = model('SYNTHETIC_enterprise');
    const again = computeCharter(m.input, m.defaulted, { runs: RUNS, seed: 7 });
    expect(again.power).toEqual(m.power);
    expect(m.power.cells.some((c) => c.column === 'reference')).toBe(true);
    for (const dw of m.power.dealWon) expect(dw.referenceMonth).toBe(DEAL_WON_REFERENCE_MONTH);
  });

  it('the recommendation names spillover in both directions', () => {
    const page = html(model('SYNTHETIC_enterprise'));
    expect(page).toMatch(/toward zero/i);
    expect(page).toMatch(/upward|inflat/i);
  });
});

describe('render-charter CLI', () => {
  it('writes the three files per scenario and labels them ILLUSTRATIVE', () => {
    const out = mkdtempSync(join(tmpdir(), 'pc-cli-'));
    temps.push(out);
    execFileSync(
      process.execPath,
      ['cli/render-charter.ts', 'scenarios/velocity_example.yaml', '--out', out, '--runs', '200'],
      { cwd: REPO, stdio: 'pipe' },
    );
    expect(readdirSync(out).sort()).toEqual([
      'velocity_example.charter.html',
      'velocity_example.readout.html',
      'velocity_example.readout_template.json',
    ]);
    const page = readFileSync(join(out, 'velocity_example.charter.html'), 'utf8');
    expect(page).toContain('ILLUSTRATIVE: power and MDE');
    expect(page).not.toContain('MEASURED: power and MDE');
    const t = JSON.parse(readFileSync(join(out, 'velocity_example.readout_template.json'), 'utf8'));
    expect(t.metric_set_sha256).toBe(metricSetFingerprint(scenario('velocity_example').input));
  });
  it('fails clearly on a bad scenario', () => {
    const r = (() => {
      try {
        execFileSync(process.execPath, ['cli/render-charter.ts', 'package.json'], {
          cwd: REPO,
          stdio: 'pipe',
        });
        return 0;
      } catch (e) {
        return (e as { status: number }).status;
      }
    })();
    expect(r).not.toBe(0);
  });
});
