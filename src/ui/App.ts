// The live page. Plain DOM, no framework. Everything runs locally: scenarios are bundled,
// pasted YAML and CSV are parsed in the page, and the power table runs in a Web Worker.

import {
  assembleCharter,
  computeStatic,
  type CharterModel,
  type PowerTable,
} from '../model/charter.ts';
import {
  assignAccounts,
  assignmentCsv,
  balanceTable,
  parseAccounts,
  type AssignOptions,
} from '../model/assign.ts';
import { DESIGN_NAMES } from '../model/design.ts';
import { loadScenarioText } from '../model/load.ts';
import type { NullEffectPanel } from '../model/nullEffect.ts';
import {
  DESIGN_IDS,
  validateCharterInput,
  type CharterInput,
  type DesignId,
} from '../model/schema.ts';
import { mdeChart } from '../charter/charts.ts';
import { esc, groupDigits, num, pct, signedPct } from '../charter/format.ts';
import { renderReadoutHtml } from '../charter/readout.ts';
import {
  detectabilitySummary,
  killText,
  renderCharterBody,
  renderCharterHtml,
  syntheticTeam,
} from '../charter/render.ts';
import type { PowerClient } from './powerClient.ts';
import { readSlider, setSlider, sliderHtml, type SliderSpec } from './sliders.ts';

export interface ScenarioSource {
  id: string;
  label: string;
  yaml: string;
}

export interface AppDeps {
  scenarios: ScenarioSource[];
  css: string;
  sampleCsv: string;
  nullEffect: NullEffectPanel;
  power: PowerClient;
  download: (name: string, mime: string, text: string) => void;
  print: () => void;
  debounceMs?: number;
  /** Links to the committed, MEASURED charters and RESULTS.md (relative to where the page runs). */
  links?: { label: string; href: string }[];
}

export interface AppHandle {
  /** Resolves when the latest power computation has finished and the charter is drawn. */
  settled(): Promise<void>;
  model(): CharterModel | null;
}

export const LIVE_NOTE =
  'Power and MDE were computed live in this browser from the inputs on the page: ILLUSTRATIVE, not a committed result.';

const RUN_OPTIONS = [
  { value: 400, label: 'Quick: 400 runs per evaluation' },
  { value: 2000, label: 'Full: 2,000 runs per evaluation' },
];

/** The scenario's committed run count when it is an option, so first paint matches RESULTS.md. */
export function defaultRuns(input: CharterInput): number {
  return RUN_OPTIONS.some((o) => o.value === input.power.runs) ? input.power.runs : 2000;
}

export const CUSTOM_SCENARIO = '__custom__';

interface Overrides {
  accounts: number;
  sellers: number;
  icc: number;
  primaryBaseline: number;
  primaryLift: number;
  design: 'auto' | DesignId;
  runs: number;
  seed: number;
}

function primaryRung(input: CharterInput) {
  return input.ladder.find((r) => r.id === input.decision_rule.primary_metric)!;
}

function sliderSpecs(input: CharterInput, o: Overrides): SliderSpec[] {
  const p = primaryRung(input);
  const binary = p.outcome === 'binary';
  return [
    {
      id: 's-accounts',
      label: 'Accounts in the proof',
      min: 40,
      max: 4000,
      step: 10,
      value: o.accounts,
      format: (v) => groupDigits(v),
      hint: 'Split between arms by the design.',
    },
    {
      id: 's-sellers',
      label: 'Sellers',
      min: 4,
      max: 200,
      step: 1,
      value: o.sellers,
      format: (v) => groupDigits(v),
    },
    {
      id: 's-icc',
      label: `Seller ICC at ${p.id} (how alike one seller’s accounts are; held fixed for every rung)`,
      min: 0,
      max: 0.3,
      step: 0.01,
      value: o.icc,
      format: (v) => v.toFixed(2),
    },
    {
      id: 's-baseline',
      label: `Primary metric baseline per account (${p.id})`,
      min: binary ? 0.02 : 0.05,
      max: binary ? 0.9 : 5,
      step: binary ? 0.01 : 0.05,
      value: o.primaryBaseline,
      format: (v) => (binary ? pct(v, 0) : v.toFixed(2)),
    },
    {
      id: 's-lift',
      label: 'Hypothesized lift on the primary metric',
      min: 0.01,
      max: 1,
      step: 0.01,
      value: o.primaryLift,
      format: (v) => signedPct(v),
    },
  ];
}

function overridesFrom(input: CharterInput): Overrides {
  const p = primaryRung(input);
  return {
    accounts: input.population.accounts,
    sellers: input.population.sellers,
    icc: input.design.seller_icc,
    primaryBaseline: p.baseline_per_account ?? 0.5,
    primaryLift: p.hypothesized_lift ?? input.decision_rule.convert_min_lift,
    design: input.design.choice,
    runs: defaultRuns(input),
    seed: input.power.seed,
  };
}

export function applyOverrides(input: CharterInput, o: Overrides): CharterInput {
  const x = structuredClone(input);
  x.population.accounts = o.accounts;
  x.population.sellers = o.sellers;
  x.design.seller_icc = o.icc;
  x.design.choice = o.design;
  x.power.seed = o.seed;
  const p = x.ladder.find((r) => r.id === x.decision_rule.primary_metric)!;
  p.baseline_per_account = o.primaryBaseline;
  p.hypothesized_lift = o.primaryLift;
  return x;
}

function optionList(options: { value: string; label: string }[], selected: string): string {
  return options
    .map(
      (op) =>
        `<option value="${esc(op.value)}"${op.value === selected ? ' selected' : ''}>${esc(op.label)}</option>`,
    )
    .join('');
}

function shell(deps: AppDeps): string {
  const scen = optionList(
    [
      ...deps.scenarios.map((s) => ({ value: s.id, label: s.label })),
      { value: CUSTOM_SCENARIO, label: 'Custom (loaded YAML)' },
    ],
    deps.scenarios[0]?.id ?? '',
  );
  const links = deps.links?.length
    ? `<p class="links">The committed charters, with MEASURED numbers: ${deps.links.map((l) => `<a href="${esc(l.href)}">${esc(l.label)}</a>`).join(' · ')}.</p>`
    : '';
  const designs = optionList(
    [
      { value: 'auto', label: 'Recommended by the rules' },
      ...DESIGN_IDS.map((d) => ({ value: d, label: DESIGN_NAMES[d] })),
    ],
    'auto',
  );
  const assignDesigns = optionList(
    DESIGN_IDS.map((d) => ({ value: d, label: DESIGN_NAMES[d] })),
    'within_seller',
  );
  return `<header class="app-head">
<p class="eyebrow">proof-charter</p>
<h1>What will this proof of value be judged on, by whom, and which result means stop?</h1>
<p class="lede">The one page a CRO and a CFO sign on day 0 of a 90-day AI proof of value: what can move by day 90 and what only later, against which control, with how much power, and which result means stop.</p>
<div class="chips"><span class="chip chip-synthetic">SYNTHETIC teams</span><span class="chip chip-assumption">ASSUMPTION inputs</span><span class="chip chip-illustrative">ILLUSTRATIVE live numbers</span><span class="chip chip-neutral">NOT A CLAIM</span></div>
<section id="verdict" class="verdict" aria-labelledby="verdict-h" aria-live="polite"><h2 id="verdict-h" class="visually-hidden">The answer for the current inputs</h2><p>Computing the answer for the first scenario...</p></section>
${links}
<p class="privacy"><strong>Nothing leaves this page.</strong> Pasted YAML and account lists are read in the browser. The page makes no network requests; its content security policy forbids them.</p>
</header>
<main>
<section id="inputs" class="panel" aria-labelledby="inputs-h">
<h2 id="inputs-h">1. Inputs</h2>
<div class="row">
<div class="field"><label for="scenario">Scenario</label><select id="scenario">${scen}</select></div>
<div class="field"><label for="design">Design</label><select id="design">${designs}</select></div>
<div class="field"><label for="runs">Simulation size</label><select id="runs">${optionList(
    RUN_OPTIONS.map((r) => ({ value: String(r.value), label: r.label })),
    '400',
  )}</select></div>
<div class="field"><label for="seed">Seed</label><input type="number" id="seed" min="0" step="1"></div>
</div>
<div class="sliders" id="sliders"></div>
<details><summary>Load your own scenario (YAML)</summary>
<label for="yaml">Scenario YAML</label>
<textarea id="yaml" rows="10" spellcheck="false"></textarea>
<button type="button" id="load-yaml">Load this YAML</button>
<div id="yaml-errors" role="alert"></div>
</details>
</section>
<section id="live" class="panel" aria-labelledby="live-h">
<h2 id="live-h">2. What can move by day 90</h2>
<div class="tiles" id="tiles"></div>
<p id="status" class="status" role="status" aria-live="polite"></p>
<div id="mde-chart" class="chart-host"></div>
<p class="note">ILLUSTRATIVE: computed live from the inputs above with the seed shown. The committed, MEASURED values for the two shipped scenarios are in RESULTS.md.</p>
</section>
<section id="assign" class="panel" aria-labelledby="assign-h">
<h2 id="assign-h">3. Assignment file (seeded, stratified)</h2>
<p>Paste an account list as CSV with <code>account_id</code> and <code>seller_id</code>, and optionally <code>segment</code> and <code>pre_period_pipeline</code>. The assignment and its balance table are computed in this page.</p>
<label for="csv">Account list (CSV)</label>
<textarea id="csv" rows="8" spellcheck="false"></textarea>
<div class="row">
<div class="field"><label for="assign-design">Design</label><select id="assign-design">${assignDesigns}</select></div>
<div class="field"><label for="assign-seed">Assignment seed</label><input type="number" id="assign-seed" min="0" step="1" value="20270101"></div>
<div class="field check"><input type="checkbox" id="by-segment"><label for="by-segment">Stratify within seller by segment</label></div>
</div>
<div class="actions">
<button type="button" id="load-sample">Load the SYNTHETIC sample list</button>
<button type="button" id="run-assign">Assign accounts</button>
<button type="button" id="dl-assign" disabled>Download assignment (CSV)</button>
</div>
<div id="assign-out" aria-live="polite"></div>
</section>
<section id="charter-section" class="panel" aria-labelledby="charter-h">
<h2 id="charter-h">4. The charter</h2>
<div class="actions">
<button type="button" id="print" disabled>Print the charter</button>
<button type="button" id="dl-charter" disabled>Download the charter (HTML)</button>
<button type="button" id="dl-readout" disabled>Download the day-90 readout (HTML)</button>
<button type="button" id="dl-template" disabled>Download the readout template (JSON)</button>
</div>
<p id="charter-state" class="note" aria-live="polite">Computing the charter...</p>
<div id="charter-host" aria-busy="true"></div>
</section>
</main>`;
}

export function mountApp(root: HTMLElement, deps: AppDeps): AppHandle {
  root.innerHTML = shell(deps);
  const $ = <T extends HTMLElement>(sel: string): T => root.querySelector<T>(sel)!;
  const debounceMs = deps.debounceMs ?? 300;

  let base: { input: CharterInput; defaulted: string[] };
  let overrides: Overrides;
  let model: CharterModel | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let settledPromise: Promise<void> = Promise.resolve();
  let lastAssign: { csv: string; name: string } | null = null;
  let isCustom = false;

  const setScenario = (input: CharterInput, defaulted: string[], custom = false): void => {
    base = { input, defaulted };
    isCustom = custom;
    overrides = overridesFrom(input);
    $<HTMLSelectElement>('#scenario').value = custom ? CUSTOM_SCENARIO : input.id;
    $<HTMLInputElement>('#seed').value = String(overrides.seed);
    $<HTMLSelectElement>('#design').value = overrides.design;
    $<HTMLSelectElement>('#runs').value = String(overrides.runs);
    $('#sliders').innerHTML = sliderSpecs(input, overrides).map(sliderHtml).join('');
    $<HTMLTextAreaElement>('#yaml').value =
      deps.scenarios.find((s) => s.id === input.id)?.yaml ?? $<HTMLTextAreaElement>('#yaml').value;
    schedule(0);
  };

  const current = (): { input: CharterInput; errors: string[] } => {
    const x = applyOverrides(base.input, overrides);
    const v = validateCharterInput(x);
    return v.ok ? { input: v.value, errors: [] } : { input: x, errors: v.errors };
  };

  const drawTiles = (input: CharterInput): void => {
    const s = computeStatic(input, base.defaulted);
    const r = s.velocity.ratio;
    const tiles = [
      {
        label: 'Velocity ratio, target over baseline',
        value: `${num(r, 2)}x (${signedPct(r - 1)})`,
      },
      {
        label: `Deals opened in the window that close inside it`,
        value: pct(s.windowBaseline.shareNewClosingInWindow),
      },
      {
        label: 'Window closes that come from day-0 pipeline',
        value: pct(s.windowBaseline.shareOfWindowClosesFromInFlight),
      },
      {
        label: 'Window straddles a fiscal quarter end',
        value: s.fiscal.straddles ? 'yes' : 'no',
      },
    ];
    $('#tiles').innerHTML = tiles
      .map(
        (t) =>
          `<div class="tile"><div class="tile-label">${esc(t.label)}</div><div class="tile-value">${esc(t.value)}</div></div>`,
      )
      .join('');
  };

  const charterButtons = ['#print', '#dl-charter', '#dl-readout', '#dl-template'];
  const setBusy = (busy: boolean): void => {
    for (const id of charterButtons) $<HTMLButtonElement>(id).disabled = busy || model === null;
    $('#charter-host').setAttribute('aria-busy', busy ? 'true' : 'false');
    $('#charter-state').textContent = busy
      ? model
        ? 'Recomputing: the charter below still shows the previous inputs. Print and downloads wait until it is current.'
        : 'Computing the charter...'
      : 'The charter below matches the inputs above.';
  };

  const drawVerdict = (m: CharterModel): void => {
    const s = detectabilitySummary(m);
    const w = m.input.proof.window_days;
    const stop = m.input.kill_criteria.filter((k) => k.action === 'stop');
    const lines = [
      `<p><strong>${esc(m.input.title)}</strong> (${esc(syntheticTeam(m) ? 'SYNTHETIC team' : 'ASSUMPTION inputs')}, ILLUSTRATIVE numbers, ${esc(DESIGN_NAMES[m.recommendation.chosen])}).</p>`,
      `<p><strong>By day ${w}:</strong> ${s.detectable.length ? esc(s.detectable.join('; ')) : 'no compared rung has an MDE at or below its hypothesized lift'}.</p>`,
      s.underpowered.length
        ? `<p><strong>Underpowered at the hypothesized lift:</strong> ${esc(s.underpowered.join('; '))}.</p>`
        : '',
      s.later.length ? `<p><strong>Later:</strong> ${esc(s.later.join('; '))}.</p>` : '',
      `<p><strong>Which result means stop:</strong> a primary-metric lift below ${signedPct(m.input.decision_rule.extend_min_lift)}, or below the Convert bar with no extension left${stop.length ? `, or a kill criterion: ${esc(stop.map((k) => killText(k)).join(' '))}` : '.'}</p>`,
    ];
    $('#verdict').innerHTML =
      `<h2 id="verdict-h" class="visually-hidden">The answer for the current inputs</h2>${lines.join('')}`;
  };

  const draw = (input: CharterInput, power: PowerTable): void => {
    model = assembleCharter(computeStatic(input, base.defaulted), power);
    $('#mde-chart').innerHTML = mdeChart(power, input, {
      inputs: syntheticTeam(model) ? 'SYNTHETIC' : 'ASSUMPTION',
      numbers: 'ILLUSTRATIVE',
    });
    $('#charter-host').innerHTML = renderCharterBody(model, {
      css: deps.css,
      nullEffect: deps.nullEffect,
      numbersLabel: 'ILLUSTRATIVE',
      numbersNote: LIVE_NOTE,
    });
    drawVerdict(model);
    const ad = $<HTMLSelectElement>('#assign-design');
    if (!ad.dataset['touched']) ad.value = model.recommendation.chosen;
  };

  const recompute = (): Promise<void> => {
    const gen = ++generation;
    const { input, errors } = current();
    const status = $('#status');
    if (errors.length) {
      status.textContent = `Inputs not valid: ${errors.join('; ')}`;
      setBusy(true);
      $('#charter-host').setAttribute('aria-busy', 'false');
      $('#charter-state').textContent =
        'Inputs not valid: the charter below is from the last valid inputs. Print and downloads wait until the inputs are valid.';
      return Promise.resolve();
    }
    drawTiles(input);
    setBusy(true);
    status.textContent = `Computing power in a ${deps.power.mode()} (seed ${input.power.seed}, ${groupDigits(overrides.runs)} runs per evaluation)...`;
    return deps.power
      .compute(input, overrides.runs, input.power.seed, (d, t) => {
        if (gen === generation)
          status.textContent = `Computing power in a ${deps.power.mode()}: ${d} of ${t} cells...`;
      })
      .then((table) => {
        if (gen !== generation) return;
        draw(input, table);
        setBusy(false);
        status.textContent = `Power computed in a ${deps.power.mode()}: seed ${table.seed}, ${groupDigits(table.runs)} runs per evaluation.`;
      })
      .catch((e: Error) => {
        if (gen !== generation || e.message === 'superseded') return;
        setBusy(false);
        $('#charter-state').textContent =
          'The charter below is from the last inputs that computed; the current inputs failed.';
        status.textContent = `Power computation failed: ${e.message}`;
      });
  };

  function schedule(ms: number): void {
    if (timer) clearTimeout(timer);
    // The charter on screen no longer matches the inputs from this moment, not from when the
    // debounced computation starts.
    setBusy(true);
    settledPromise = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        timer = null;
        void recompute().then(resolve);
      }, ms);
    });
  }

  // Scenario and option controls.
  $<HTMLSelectElement>('#scenario').addEventListener('change', (ev) => {
    const id = (ev.target as HTMLSelectElement).value;
    const src = deps.scenarios.find((s) => s.id === id);
    if (!src) {
      // "Custom" is selected by loading YAML, not chosen directly: keep the current inputs.
      $<HTMLSelectElement>('#scenario').value = isCustom ? CUSTOM_SCENARIO : base.input.id;
      return;
    }
    const res = loadScenarioText(src.yaml);
    if (res.ok) setScenario(res.value, res.defaulted);
  });
  $<HTMLSelectElement>('#design').addEventListener('change', (ev) => {
    overrides.design = (ev.target as HTMLSelectElement).value as Overrides['design'];
    schedule(debounceMs);
  });
  $<HTMLSelectElement>('#runs').addEventListener('change', (ev) => {
    overrides.runs = Number((ev.target as HTMLSelectElement).value);
    schedule(debounceMs);
  });
  $<HTMLInputElement>('#seed').addEventListener('change', (ev) => {
    const v = Number((ev.target as HTMLInputElement).value);
    if (Number.isInteger(v) && v >= 0) {
      overrides.seed = v;
      schedule(debounceMs);
    }
  });
  $('#sliders').addEventListener('input', (ev) => {
    const el = ev.target as HTMLInputElement;
    if (el.type !== 'range') return;
    overrides.accounts = readSlider(root, 's-accounts');
    overrides.sellers = readSlider(root, 's-sellers');
    overrides.icc = readSlider(root, 's-icc');
    overrides.primaryBaseline = readSlider(root, 's-baseline');
    overrides.primaryLift = readSlider(root, 's-lift');
    for (const s of sliderSpecs(base.input, overrides)) if (s.id === el.id) setSlider(root, s);
    schedule(debounceMs);
  });
  $('#load-yaml').addEventListener('click', () => {
    const res = loadScenarioText($<HTMLTextAreaElement>('#yaml').value);
    const box = $('#yaml-errors');
    if (!res.ok) {
      box.innerHTML = `<p>Not loaded:</p><ul>${res.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
      return;
    }
    box.textContent = `Loaded ${res.value.id}. ${res.defaulted.length} field(s) came from the documented defaults.`;
    setScenario(res.value, res.defaulted, true);
  });

  // Assignment tool.
  $('#load-sample').addEventListener('click', () => {
    $<HTMLTextAreaElement>('#csv').value = deps.sampleCsv;
  });
  $('#assign-design').addEventListener('change', (ev) => {
    (ev.target as HTMLElement).dataset['touched'] = '1';
  });
  $('#run-assign').addEventListener('click', () => {
    const out = $('#assign-out');
    const parsed = parseAccounts($<HTMLTextAreaElement>('#csv').value);
    if (parsed.errors.length) {
      out.innerHTML = `<p role="alert">Not assigned:</p><ul>${parsed.errors
        .slice(0, 12)
        .map((e) => `<li>${esc(e)}</li>`)
        .join('')}</ul>`;
      $<HTMLButtonElement>('#dl-assign').disabled = true;
      return;
    }
    const seed = Number($<HTMLInputElement>('#assign-seed').value);
    const { input } = current();
    const opts: AssignOptions = {
      design: $<HTMLSelectElement>('#assign-design').value as DesignId,
      seed: Number.isInteger(seed) && seed >= 0 ? seed : 0,
      stratifyBySegment: $<HTMLInputElement>('#by-segment').checked,
      periods: input.design.stepped_periods,
      windowDays: input.proof.window_days,
    };
    const res = assignAccounts(parsed.rows, opts);
    const bal = balanceTable(res, opts.design);
    lastAssign = {
      csv: assignmentCsv(res, opts, parsed.extraColumns),
      name: `assignment_${res.assignmentId}.csv`,
    };
    $<HTMLButtonElement>('#dl-assign').disabled = false;
    const head = bal.arms
      .map((a, i) => `<th scope="col">${esc(a)} (n=${bal.counts[i]})</th>`)
      .join('');
    const rows = bal.rows
      .map(
        (r) =>
          `<tr><th scope="row">${esc(r.variable)}</th>${r.values.map((v) => `<td>${esc(v)}</td>`).join('')}<td>${r.unit === 'SMD' ? num(r.maxAbsDiff, 3) : `${num(r.maxAbsDiff, 1)} pp`}</td><td>${r.flagged ? 'check' : 'ok'}</td></tr>`,
      )
      .join('');
    out.innerHTML = `<p>Assignment <code>${esc(res.assignmentId)}</code> (seed ${opts.seed}, ${esc(DESIGN_NAMES[opts.design])}). Input sha256 <code>${esc(res.inputSha256.slice(0, 16))}</code>. Record both in freeze item F3.</p>
${[...parsed.warnings, ...res.notes].map((w) => `<p class="note">${esc(w)}</p>`).join('')}
<table class="grid"><caption>Balance against the control arm (${esc(res.controlArm)})</caption><thead><tr><th scope="col">Variable</th>${head}<th scope="col">Largest difference</th><th scope="col">Flag</th></tr></thead><tbody>${rows}</tbody></table>
${bal.sellersSplit ? `<p>Sellers with accounts in both arms: ${bal.sellersSplit.both} of ${bal.sellersSplit.total}.</p>` : ''}`;
  });
  $('#dl-assign').addEventListener('click', () => {
    if (lastAssign) deps.download(lastAssign.name, 'text/csv', lastAssign.csv);
  });

  // Charter actions.
  $('#print').addEventListener('click', () => {
    if (model && $('#charter-host').getAttribute('aria-busy') !== 'true') deps.print();
  });
  $('#dl-charter').addEventListener('click', () => {
    if (!model) return;
    deps.download(
      `${model.input.id}.charter.html`,
      'text/html',
      renderCharterHtml(model, {
        css: deps.css,
        nullEffect: deps.nullEffect,
        numbersLabel: 'ILLUSTRATIVE',
        numbersNote: LIVE_NOTE,
      }),
    );
  });
  $('#dl-readout').addEventListener('click', () => {
    if (model)
      deps.download(
        `${model.input.id}.readout.html`,
        'text/html',
        renderReadoutHtml(model, deps.css),
      );
  });
  $('#dl-template').addEventListener('click', () => {
    if (model)
      deps.download(
        `${model.input.id}.readout_template.json`,
        'application/json',
        `${JSON.stringify(model.readout, null, 2)}\n`,
      );
  });

  const first = deps.scenarios[0];
  if (first) {
    const res = loadScenarioText(first.yaml);
    if (res.ok) setScenario(res.value, res.defaulted);
    else $('#status').textContent = `Bundled scenario failed to load: ${res.errors.join('; ')}`;
  }
  return {
    settled: () => settledPromise,
    model: () => model,
  };
}
