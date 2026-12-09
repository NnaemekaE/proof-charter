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
import { mdeChart, tickStep } from '../src/charter/charts.ts';
import { renderCharterMarkdown } from '../src/charter/markdown.ts';
import { sha256Text } from '../src/model/sha256.ts';
import { renderReadoutHtml } from '../src/charter/readout.ts';
import { ILLUSTRATIVE_NOTE, NULL_EFFECT_FIXTURE_PATH, readCss } from '../src/node/files.ts';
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

  it('verdicts say which true lift is detectable, never "Measured"', () => {
    for (const name of ['velocity_example', 'SYNTHETIC_enterprise'] as const) {
      const page = html(model(name));
      expect(page).toContain('detectable only if the true lift is at least');
      expect(page).toContain('A rung is detectable only if its true lift is at least its MDE.');
      expect(page).not.toMatch(/Measured,/);
      // The rule's operating characteristics and the pinned estimator sit on page 1.
      const page1 = page.slice(0, page.indexOf('Annex A'));
      expect(page1).toMatch(/What the rule does \(ILLUSTRATIVE, simulated/);
      expect(page1).toContain('if the tool does nothing: Convert');
      expect(page1).toContain('Estimator');
    }
  });

  it('labels a made-up team SYNTHETIC even when the scenario is ASSUMPTION', () => {
    const page = html(model('velocity_example'));
    expect(page).toContain('SYNTHETIC team');
    expect(page).toContain('chip-illustrative');
    expect(page).not.toMatch(/chip-measured">ILLUSTRATIVE/);
  });

  it('stamps the code SHA and time on a committed charter', () => {
    const m = model('SYNTHETIC_enterprise');
    const opts = {
      css: readCss(),
      nullEffect: resolveNullEffect(null),
      numbersLabel: 'MEASURED' as const,
      numbersNote: 'n',
      stamp: { sha: 'abcdef0123456789', utc: '2027-01-01T00:00:00Z' },
    };
    expect(renderCharterHtml(m, opts)).toContain('code abcdef0, 2027-01-01T00:00:00Z');
    expect(renderCharterMarkdown(m, opts)).toContain('code abcdef0, 2027-01-01T00:00:00Z');
  });

  it('K3 is a validity flag and K1 needs two weekly readings', () => {
    const page = html(model('SYNTHETIC_enterprise'));
    expect(page).toMatch(/K3_control_drift[^<]*Validity flag if/);
    expect(page).toMatch(/K1_wrong_fact_spike[^<]*in 2 consecutive weekly readings/);
  });

  it('an imported null-effect panel says "average relative lift", names the producer commit, and prints the interval definition', () => {
    const text = readFileSync(join(REPO, NULL_EFFECT_FIXTURE_PATH), 'utf8');
    const prov = JSON.stringify({
      status: 'IMPORTED',
      producer_repo: 'backcast',
      producer_path: 'exports/null_effect.json',
      producer_git_sha: 'abc1234',
      file_sha256: sha256Text(text),
      imported_at_utc: '2027-01-01T00:00:00Z',
      importer: 'test',
      note: 'test',
    });
    const ne = resolveNullEffect({ text, provenanceText: prov });
    expect(ne.status).toBe('imported');
    const page = renderCharterHtml(model('SYNTHETIC_enterprise'), {
      css: readCss(),
      nullEffect: ne,
      numbersLabel: 'ILLUSTRATIVE',
      numbersNote: ILLUSTRATIVE_NOTE,
    });
    expect(page).toContain('reports an average relative lift of +20.0%');
    expect(page).toContain('not percentage points');
    expect(page).toContain('imported from backcast abc1234 (generator 0000000)');
    expect(page).toContain('FIXTURE placeholder: 2.5th and 97.5th percentiles of the per-run lift');
    expect(page).toContain('whiskers: middle 95% of runs');
    expect(page).not.toContain('Result pending import');
  });

  it('the recommendation names spillover in both directions', () => {
    const page = html(model('SYNTHETIC_enterprise'));
    expect(page).toMatch(/toward zero/i);
    expect(page).toMatch(/upward|inflat/i);
  });
});

describe('the MDE chart', () => {
  const m = model('SYNTHETIC_enterprise');
  const svg = mdeChart(m.power, m.input, { inputs: 'SYNTHETIC', numbers: 'ILLUSTRATIVE' });

  it('has a visible title with both labels, an axis title, and a 0 tick', () => {
    expect(svg).toMatch(
      /<text[^>]*font-weight="600"[^>]*>SYNTHETIC inputs, ILLUSTRATIVE numbers<\/text>/,
    );
    expect(svg).toContain('minimum detectable relative lift');
    expect(svg).toMatch(/>0%<\/text>/);
  });

  it('uses round tick steps', () => {
    expect(tickStep(3)).toBe(1);
    expect(tickStep(1 / 0.35 - 1)).toBe(0.5);
    expect(tickStep(0.4)).toBe(0.1);
  });

  it('keeps the hypothesized label between the panel title and the plot', () => {
    const titles = [...svg.matchAll(/<text x="0" y="([\d.]+)" font-size="12"/g)].map((x) =>
      Number(x[1]),
    );
    const hyps = [...svg.matchAll(/<text x="[\d.]+" y="([\d.]+)"[^>]*>hypothesized /g)].map((x) =>
      Number(x[1]),
    );
    expect(hyps.length).toBeGreaterThan(0);
    for (const y of hyps) {
      const title = Math.max(...titles.filter((t) => t < y));
      // At least one line of 9-12 px type between the title baseline and the label baseline.
      expect(y - title).toBeGreaterThanOrEqual(11);
    }
  });
});

describe('render-charter CLI', () => {
  it('writes the four files per scenario and labels them ILLUSTRATIVE', () => {
    const out = mkdtempSync(join(tmpdir(), 'pc-cli-'));
    temps.push(out);
    execFileSync(
      process.execPath,
      ['cli/render-charter.ts', 'scenarios/velocity_example.yaml', '--out', out, '--runs', '200'],
      { cwd: REPO, stdio: 'pipe' },
    );
    expect(readdirSync(out).sort()).toEqual([
      'velocity_example.charter.html',
      'velocity_example.charter.md',
      'velocity_example.readout.html',
      'velocity_example.readout_template.json',
    ]);
    const page = readFileSync(join(out, 'velocity_example.charter.html'), 'utf8');
    expect(page).toContain('ILLUSTRATIVE: power and MDE');
    expect(page).not.toContain('MEASURED: power and MDE');
    const md = readFileSync(join(out, 'velocity_example.charter.md'), 'utf8');
    expect(md).toContain('ILLUSTRATIVE: power and MDE');
    expect(md).toContain('CRO: name, signature, date');
    expect(md).not.toMatch(/<[a-z]+[ >]/);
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
