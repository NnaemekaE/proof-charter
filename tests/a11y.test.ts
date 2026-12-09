// @vitest-environment happy-dom
// The live page: every control labeled and reachable, enough contrast, and the main flows work.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { computePower } from '../src/model/charter.ts';
import { resolveNullEffect } from '../src/model/nullEffect.ts';
import { PALETTE, contrastRatio } from '../src/charter/palette.ts';
import { mountApp, type AppHandle } from '../src/ui/App.ts';
import type { PowerClient } from '../src/ui/powerClient.ts';
import { REPO } from './helpers.ts';

const read = (p: string) => readFileSync(join(REPO, p), 'utf8');
const downloads: { name: string; mime: string; text: string }[] = [];
let prints = 0;

// A synchronous stand-in for the Web Worker, with a small run count for speed.
const fakePower: PowerClient = {
  mode: () => 'main thread',
  compute: (input, _runs, seed) => Promise.resolve(computePower(input, { runs: 120, seed })),
};

let root: HTMLElement;
let app: AppHandle;

beforeAll(async () => {
  root = document.createElement('div');
  document.body.appendChild(root);
  app = mountApp(root, {
    scenarios: [
      {
        id: 'SYNTHETIC_enterprise',
        label: 'SYNTHETIC enterprise',
        yaml: read('scenarios/SYNTHETIC_enterprise.yaml'),
      },
      {
        id: 'velocity_example',
        label: 'Velocity example',
        yaml: read('scenarios/velocity_example.yaml'),
      },
    ],
    css: read('src/charter/print.css'),
    sampleCsv: read('data/examples/SYNTHETIC_accounts.csv'),
    nullEffect: resolveNullEffect(null),
    power: fakePower,
    download: (name, mime, text) => downloads.push({ name, mime, text }),
    print: () => prints++,
    debounceMs: 0,
  });
  await app.settled();
}, 120000);

const $ = <T extends HTMLElement>(sel: string): T => root.querySelector<T>(sel)!;
const click = (sel: string) => $(sel).dispatchEvent(new Event('click', { bubbles: true }));

describe('accessibility basics', () => {
  it('every input, select, and textarea has a label', () => {
    const controls = [...root.querySelectorAll<HTMLElement>('input, select, textarea')];
    expect(controls.length).toBeGreaterThan(10);
    const unlabeled = controls.filter((el) => {
      if (el.getAttribute('aria-label')) return false;
      return !el.id || !root.querySelector(`label[for="${el.id}"]`);
    });
    expect(unlabeled.map((el) => el.id || el.outerHTML)).toEqual([]);
  });

  it('every slider is a native range input with a visible label and a spoken value', () => {
    const sliders = [...root.querySelectorAll<HTMLInputElement>('input[type="range"]')];
    expect(sliders.length).toBe(5);
    for (const s of sliders) {
      expect(
        root.querySelector(`label[for="${s.id}"]`)!.textContent!.trim().length,
      ).toBeGreaterThan(3);
      expect(s.getAttribute('aria-valuetext')).toBeTruthy();
      expect(s.getAttribute('tabindex')).not.toBe('-1');
    }
  });

  it('every button has a name and nothing is removed from the tab order', () => {
    for (const b of root.querySelectorAll('button'))
      expect(b.textContent!.trim().length).toBeGreaterThan(2);
    expect(root.querySelectorAll('[tabindex="-1"]').length).toBe(0);
    expect(root.querySelectorAll('div[onclick], span[onclick]').length).toBe(0);
  });

  it('text colors have at least 4.5:1 contrast on every background they sit on', () => {
    const backgrounds = [
      PALETTE.surface,
      PALETTE.plane,
      PALETTE.chipSynthetic,
      PALETTE.chipAssumption,
      PALETTE.chipMeasured,
      PALETTE.chipIllustrative,
      PALETTE.chipNeutral,
      PALETTE.seriesWash,
    ];
    for (const bg of backgrounds)
      expect(contrastRatio(PALETTE.ink, bg)).toBeGreaterThanOrEqual(4.5);
    for (const bg of [PALETTE.surface, PALETTE.plane])
      expect(contrastRatio(PALETTE.inkSecondary, bg)).toBeGreaterThanOrEqual(4.5);
    // Non-text marks and the focus ring need 3:1.
    for (const c of [PALETTE.series, PALETTE.focus])
      expect(contrastRatio(c, PALETTE.surface)).toBeGreaterThanOrEqual(3);
  });

  it('status updates are announced', () => {
    expect($('#status').getAttribute('aria-live')).toBe('polite');
    expect($('#status').textContent).toMatch(/Power computed in a main thread/);
  });
});

describe('flows', () => {
  it('renders the charter with the signature lines and live label', () => {
    const host = $('#charter-host');
    expect(host.textContent).toContain('CRO: name, signature, date');
    expect(host.textContent).toContain('ILLUSTRATIVE: power and MDE');
    expect(app.model()!.input.id).toBe('SYNTHETIC_enterprise');
  });

  it('shows the answer first: a verdict strip above the inputs', () => {
    const v = $('#verdict');
    expect(v.compareDocumentPosition($('#inputs')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(v.textContent).toMatch(/By day 90:/);
    expect(v.textContent).toMatch(/Which result means stop:/);
    expect(v.textContent).toMatch(/SYNTHETIC team/);
  });

  it('labels the live numbers ILLUSTRATIVE, not MEASURED, and opens at the committed run count', () => {
    const chip = [...root.querySelectorAll('.app-head .chip')].find((c) =>
      /live numbers/.test(c.textContent ?? ''),
    )!;
    expect(chip.className).toContain('chip-illustrative');
    expect(chip.className).not.toContain('chip-measured');
    expect($<HTMLSelectElement>('#runs').value).toBe('2000');
  });

  it('moving a slider recomputes the charter, and print waits for it', async () => {
    const lift = $<HTMLInputElement>('#s-lift');
    lift.value = '0.5';
    lift.dispatchEvent(new Event('input', { bubbles: true }));
    expect($<HTMLButtonElement>('#print').disabled).toBe(true);
    expect($<HTMLButtonElement>('#dl-charter').disabled).toBe(true);
    expect($('#charter-state').textContent).toMatch(/Recomputing/);
    await app.settled();
    expect($<HTMLButtonElement>('#print').disabled).toBe(false);
    expect($('#charter-state').textContent).toMatch(/matches the inputs/);
    const m = app.model()!;
    const p = m.input.ladder.find((r) => r.id === m.input.decision_rule.primary_metric)!;
    expect(p.hypothesized_lift).toBe(0.5);
    expect($('#s-lift-out').textContent).toBe('+50%');
  });

  it('switching scenario reloads the inputs', async () => {
    const sel = $<HTMLSelectElement>('#scenario');
    sel.value = 'velocity_example';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await app.settled();
    expect(app.model()!.input.id).toBe('velocity_example');
    expect($('#tiles').textContent).toContain('1.67x (+67%)');
    // A built-in scenario opens at its committed run count, so first paint matches RESULTS.md.
    expect($<HTMLSelectElement>('#runs').value).toBe(String(app.model()!.input.power.runs));
  });

  it('a broken YAML paste shows errors and keeps the current charter', () => {
    $<HTMLTextAreaElement>('#yaml').value = 'schema_version: 1\nid: x\n';
    click('#load-yaml');
    expect($('#yaml-errors').textContent).toMatch(/Not loaded/);
    expect(app.model()!.input.id).toBe('velocity_example');
  });

  it('a loaded YAML shows as "Custom" in the scenario list', async () => {
    const yaml = read('scenarios/velocity_example.yaml').replace(
      /^id: velocity_example$/m,
      'id: custom_paste',
    );
    $<HTMLTextAreaElement>('#yaml').value = yaml;
    click('#load-yaml');
    await app.settled();
    expect(app.model()!.input.id).toBe('custom_paste');
    expect($<HTMLSelectElement>('#scenario').value).toBe('__custom__');
    const sel = $<HTMLSelectElement>('#scenario');
    sel.value = 'velocity_example';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await app.settled();
    expect(app.model()!.input.id).toBe('velocity_example');
  });

  it('assigns the SYNTHETIC sample in the page and offers the CSV', () => {
    click('#load-sample');
    expect($<HTMLTextAreaElement>('#csv').value.startsWith('account_id')).toBe(true);
    const sel = $<HTMLSelectElement>('#assign-design');
    sel.value = 'within_seller';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    click('#run-assign');
    expect($('#assign-out').querySelector('table')).not.toBeNull();
    expect($('#assign-out').textContent).toMatch(/Sellers with accounts in both arms: 12 of 12/);
    expect($<HTMLButtonElement>('#dl-assign').disabled).toBe(false);
    click('#dl-assign');
    const d = downloads.at(-1)!;
    expect(d.name).toMatch(/^assignment_[0-9a-f]+\.csv$/);
    expect(d.text.split('\n')[0]).toContain('arm');
  });

  it('rejects a bad account list without enabling the download', () => {
    $<HTMLTextAreaElement>('#csv').value = 'account_id\nA1\n';
    click('#run-assign');
    expect($('#assign-out').textContent).toMatch(/Not assigned/);
    expect($<HTMLButtonElement>('#dl-assign').disabled).toBe(true);
  });

  it('downloads the charter, readout, and template, and prints', () => {
    const before = downloads.length;
    click('#dl-charter');
    click('#dl-readout');
    click('#dl-template');
    click('#print');
    const got = downloads.slice(before);
    expect(got.map((d) => d.name)).toEqual([
      'velocity_example.charter.html',
      'velocity_example.readout.html',
      'velocity_example.readout_template.json',
    ]);
    expect(got[0]!.text).toContain('ILLUSTRATIVE');
    expect(JSON.parse(got[2]!.text).metric_set_sha256).toBe(app.model()!.fingerprint);
    expect(prints).toBe(1);
  });
});
