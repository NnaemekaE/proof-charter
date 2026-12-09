// The one-page charter (page 1) plus its annex, as one HTML document. Print CSS puts page 1
// on a single Letter or A4 sheet; the annex follows on later pages.

import type { CharterModel, PowerCell } from '../model/charter.ts';
import { ANALYSIS_SPEC } from '../model/decision.ts';
import { DESIGN_NAMES, SPILLOVER_NOTES } from '../model/design.ts';
import { addDays } from '../model/fiscal.ts';
import type { LiftUnit, NullEffectPanel } from '../model/nullEffect.ts';
import type { DecisionOc } from '../model/power.ts';
import type { DesignId } from '../model/schema.ts';
import { OBSERVABLE_SHARE, PARTLY_OBSERVABLE_SHARE } from '../model/velocity.ts';
import { SMD_FLAG, SHARE_FLAG_PP } from '../model/assign.ts';
import { COLUMN_LABELS, nullEffectChart } from './charts.ts';
import { esc, fmtLift, groupDigits, mdeText, money, num, pct, signedPct } from './format.ts';
import { paletteCss } from './palette.ts';

export interface RenderOptions {
  css: string;
  nullEffect: NullEffectPanel;
  /** MEASURED only when produced by `npm run results`; ILLUSTRATIVE otherwise. */
  numbersLabel: 'MEASURED' | 'ILLUSTRATIVE';
  numbersNote: string;
  /** For MEASURED charters: the code SHA and UTC time recorded in RESULTS.md. */
  stamp?: { sha: string; utc: string };
}

export const ENGINE_VERSION = 'proof-charter 0.1.0';

/**
 * SYNTHETIC applies to the whole charter when the scenario is synthetic, or when the team it
 * describes (population or ladder) comes from the documented defaults: a made-up team either way.
 */
export function syntheticTeam(model: Pick<CharterModel, 'input' | 'defaulted'>): boolean {
  return (
    model.input.is_synthetic ||
    model.defaulted.some((d) => d === 'population' || d.startsWith('population.') || d === 'ladder')
  );
}

export function scenarioLabel(model: Pick<CharterModel, 'input' | 'defaulted'>): string {
  if (model.input.is_synthetic) return 'SYNTHETIC';
  return syntheticTeam(model) ? 'ASSUMPTION, SYNTHETIC team from the defaults' : 'ASSUMPTION';
}

function chips(model: CharterModel, opts: RenderOptions): string {
  const input = model.input;
  const out: string[] = ['<span class="chip chip-neutral">DRAFT v0.1</span>'];
  if (input.is_synthetic) out.push('<span class="chip chip-synthetic">SYNTHETIC scenario</span>');
  else if (syntheticTeam(model))
    out.push(
      '<span class="chip chip-synthetic">SYNTHETIC team: population and ladder are documented defaults</span>',
    );
  out.push('<span class="chip chip-assumption">ASSUMPTION inputs</span>');
  const cls = opts.numbersLabel === 'MEASURED' ? 'chip-measured' : 'chip-illustrative';
  const stamp = opts.stamp
    ? `, code ${esc(opts.stamp.sha.slice(0, 7))}, ${esc(opts.stamp.utc)}`
    : '';
  out.push(
    `<span class="chip ${cls}">${opts.numbersLabel}: power and MDE, seed ${model.power.seed}, ${groupDigits(model.power.runs)} runs${stamp}</span>`,
  );
  out.push('<span class="chip chip-neutral">NOT A CLAIM</span>');
  return `<div class="chips">${out.join('')}</div>`;
}

export function chosenDealWonDesign(model: CharterModel): DesignId {
  const d = model.recommendation.chosen;
  return d === 'stepped' ? 'within_seller' : d;
}

function cellFor(
  model: CharterModel,
  metricId: string,
  column: PowerCell['column'],
): PowerCell | undefined {
  return model.power.cells.find((c) => c.metricId === metricId && c.column === column);
}

/**
 * The verdict for one compared rung, written so that it never rests on the hypothesized lift:
 * "MDE X; detectable only if the true lift is at least X", with the hypothesis alongside.
 */
export function mdeVerdict(mde: number | null, cap: number, hyp: number | null): string {
  const h = hyp === null ? '' : ` (hypothesized ${signedPct(hyp)})`;
  if (mde === null)
    return `MDE above ${signedPct(cap)}: not detectable at any lift up to ${signedPct(cap)}${h}`;
  return `MDE ${signedPct(mde)}; detectable only if the true lift is at least ${signedPct(mde)}${h}`;
}

/** Whether the MDE is at or below the hypothesized lift (used for design choice only). */
function atOrBelow(mde: number | null, hyp: number | null): boolean {
  return mde !== null && hyp !== null && mde <= hyp;
}

/** "By day 90" status of each rung under the chosen design. */
export function readableByDay90(model: CharterModel, metricId: string, withHyp = true): string {
  const row = model.ladder.find((r) => r.rung.id === metricId)!;
  const r = row.rung;
  if (!r.comparable_to_control) return 'Adoption only: no control comparison';
  if (r.kind === 'deal_won_new_pipeline') {
    const t = model.power.dealWon.find(
      (d) => d.metricId === r.id && d.design === chosenDealWonDesign(model),
    );
    if (!t || !t.applicable) return 'No';
    return t.earliestMonth === null
      ? `No: the hypothesis is not detectable within ${model.input.power.max_readout_month} months`
      : `No: month ${t.earliestMonth} at the earliest`;
  }
  const c = cellFor(model, r.id, model.recommendation.chosen);
  if (!c || !c.applicable) return 'n/a';
  return mdeVerdict(c.mde, c.cap, withHyp ? row.hypothesizedLift : null);
}

export function detectabilitySummary(
  model: CharterModel,
  compact = false,
): {
  /** Rungs whose MDE is at or below the hypothesized lift. */
  detectable: string[];
  later: string[];
  /** Rungs whose MDE is above the hypothesized lift. */
  underpowered: string[];
} {
  const detectable: string[] = [];
  const underpowered: string[] = [];
  const later: string[] = [];
  for (const row of model.ladder) {
    const r = row.rung;
    if (!r.comparable_to_control) continue;
    if (r.kind === 'deal_won_new_pipeline') {
      const t = model.power.dealWon.find(
        (d) => d.metricId === r.id && d.design === chosenDealWonDesign(model),
      );
      if (t && t.applicable) {
        const hypRef =
          t.liftAtReferenceMonth === null
            ? ''
            : ` (hypothesized ${signedPct(t.liftAtReferenceMonth)} by then)`;
        const ref =
          t.mdeAtReferenceMonth === null
            ? `read at month ${t.referenceMonth}, no win lift up to ${signedPct(t.capAtReferenceMonth)} is detectable${hypRef}`
            : `read at month ${t.referenceMonth}, the MDE is ${signedPct(t.mdeAtReferenceMonth)}; detectable only if the true lift is at least ${signedPct(t.mdeAtReferenceMonth)}${hypRef}`;
        const what = t.liftVaries
          ? 'the hypothesized target funnel (win rate and cycle)'
          : `the hypothesized ${signedPct(t.hypothesizedLift ?? 0)}`;
        const shortRef =
          t.mdeAtReferenceMonth === null
            ? `at month ${t.referenceMonth} no lift up to ${signedPct(t.capAtReferenceMonth)} is detectable`
            : `at month ${t.referenceMonth} the MDE is ${signedPct(t.mdeAtReferenceMonth)}`;
        later.push(
          compact
            ? t.earliestMonth === null
              ? `wins on new pipeline, ${what} not detectable within ${model.input.power.max_readout_month} months (${shortRef})`
              : `wins on new pipeline, detectable from month ${t.earliestMonth} (${shortRef})`
            : t.earliestMonth === null
              ? `wins on new pipeline (${r.id}): ${what} is not detectable within ${model.input.power.max_readout_month} months; ${ref}`
              : `wins on new pipeline (${r.id}): not detectable before month ${t.earliestMonth}; ${ref}`,
        );
      }
      continue;
    }
    const c = cellFor(model, r.id, model.recommendation.chosen);
    if (!c) continue;
    const hyp =
      row.hypothesizedLift === null ? '' : ` vs ${signedPct(row.hypothesizedLift)} hypothesized`;
    const line = compact
      ? `${r.name}, ${c.mde === null ? `MDE above ${signedPct(c.cap)}` : `MDE ${signedPct(c.mde)}`}${hyp}`
      : `${r.name} (${r.id}): ${mdeVerdict(c.mde, c.cap, row.hypothesizedLift)}`;
    if (atOrBelow(c.mde, row.hypothesizedLift)) detectable.push(line);
    else underpowered.push(line);
  }
  return { detectable, later, underpowered };
}

/** One kill criterion or validity flag in words. */
export function killText(k: CharterModel['input']['kill_criteria'][number]): string {
  const cond = `${k.direction === 'abs_above' ? 'the absolute value is above' : k.direction === 'above' ? 'above' : 'below'} ${k.threshold} (${k.unit})${k.consecutive_readings > 1 ? ` in ${k.consecutive_readings} consecutive weekly readings` : ''}`;
  return k.action === 'flag'
    ? `${k.id} ${k.description} Validity flag if ${cond}: blocks Convert, never stops on its own.`
    : `${k.id} ${k.description} Stop if ${cond}.`;
}

function ocShare(oc: DecisionOc): string {
  return `Convert ${pct(oc.convert, 0)}, Extend ${pct(oc.extend, 0)}, Stop ${pct(oc.stop, 0)}`;
}

/** The rule's simulated operating characteristics, in one sentence. */
export function decisionOcText(
  zero: DecisionOc | null,
  hyp: DecisionOc | null,
  lift: number | null,
  label: 'MEASURED' | 'ILLUSTRATIVE',
): string {
  if (!zero) return '';
  const atHyp =
    hyp && lift !== null
      ? ` If the hypothesized ${signedPct(lift)} is real: ${ocShare(hyp)}.`
      : ' The hypothesized lift is above the search cap.';
  return `<span class="k">What the rule does (${label}, simulated, no guardrail or kill criterion firing):</span> if the tool does nothing: ${ocShare(zero)}.${atHyp}`;
}

/** What the null-effect lift is, in words, for the unit its producer states. */
export function liftMeaning(unit: LiftUnit): string {
  return unit === 'relative'
    ? 'touched win rate divided by untouched, minus 1: a relative lift, not percentage points'
    : 'touched win rate minus untouched, in percentage points';
}

/**
 * The null-effect sentence: an average with its run-to-run spread, in the producer's unit, with
 * the producer commit it was imported from; or a plain pending note.
 */
export function nullEffectText(ne: NullEffectPanel): string {
  if (ne.status !== 'imported')
    return 'Result pending import from backcast: when the tool does nothing, how big a lift does touched versus untouched report? The SYNTHETIC generator output has not been imported yet.';
  const d = ne.data;
  const u = ne.unit;
  const noun = u === 'relative' ? 'relative lift' : 'win-rate difference';
  const def =
    typeof d.params['interval_definition'] === 'string' ? d.params['interval_definition'] : null;
  const range = `${fmtLift(d.ci_low, u)} to ${fmtLift(d.ci_high, u)}`;
  const spread = def
    ? `${range}: ${esc(def)}`
    : `${range}; the producer does not say how this range is defined`;
  const producer = (ne.provenance.producer_git_sha ?? 'unknown').slice(0, 7);
  return `When the tool does nothing, touched versus untouched still reports an average ${noun} of ${fmtLift(d.naive_touched_vs_untouched_lift, u)} (${liftMeaning(u)}). Range ${spread}; ${groupDigits(d.n_accounts)} accounts, ${groupDigits(d.n_runs)} runs. SYNTHETIC, imported from backcast ${esc(producer)} (generator ${esc(d.generator_git_sha.slice(0, 7))}). A control arm removes this bias; a touched versus untouched comparison does not.`;
}

function page1(model: CharterModel, opts: RenderOptions): string {
  const input = model.input;
  const w = input.proof.window_days;
  const lastDay = addDays(input.proof.day0, w - 1);
  const readoutDay = addDays(input.proof.day0, w);
  const chosen = model.recommendation.chosen;
  const primary = input.decision_rule.primary_metric;
  const rule = input.decision_rule;
  const ladderRows = model.ladder
    .map((row) => {
      const r = row.rung;
      const window =
        r.kind === 'deal_won_new_pipeline'
          ? `opened days ${r.window_days[0]} to ${r.window_days[1]}`
          : `days ${r.window_days[0]} to ${r.window_days[1]}`;
      const conv = r.conversion_to_next === null ? 'n/a' : num(r.conversion_to_next, 2);
      const rev =
        row.projectedRevenuePerUnit === null
          ? 'n/a'
          : money(row.projectedRevenuePerUnit, input.currency);
      return `<tr><td>${r.rung}. ${esc(r.name)}<br><code>${esc(r.id)}</code></td><td>${window}</td><td>${esc(r.source_of_truth)}</td><td class="n">${conv}</td><td class="n">${rev}</td><td>${esc(readableByDay90(model, r.id, false))}</td></tr>`;
    })
    .join('\n');
  const metrics = [...new Set(model.power.cells.map((c) => c.metricId))];
  const mdeRows = metrics
    .map((m) => {
      const row = model.ladder.find((r) => r.rung.id === m)!;
      const base =
        row.rung.outcome === 'binary'
          ? pct(row.baselineAtDay90!, 1)
          : num(row.baselineAtDay90!, row.baselineAtDay90! < 0.1 ? 4 : 2);
      const cells = (['within_seller', 'seller_cluster', 'stepped'] as const)
        .map((d) => {
          const c = cellFor(model, m, d);
          const txt = !c || !c.applicable ? 'n/a' : mdeText(c.mde, c.cap);
          return `<td class="n${d === chosen ? ' chosen' : ''}">${txt}</td>`;
        })
        .join('');
      const hyp = row.hypothesizedLift === null ? 'n/a' : signedPct(row.hypothesizedLift);
      return `<tr><td><code>${esc(m)}</code>${m === primary ? ' (primary)' : ''}</td><td class="n">${base}</td><td class="n">${hyp}</td>${cells}</tr>`;
    })
    .join('\n');
  const s = detectabilitySummary(model, true);
  const summary = [
    `<strong>By day ${w}, at ${Math.round(100 * input.power.target_power)}% power (${esc(DESIGN_NAMES[chosen])}):</strong> `,
    s.detectable.length
      ? `MDE at or below the hypothesized lift: ${esc(s.detectable.join('; '))}. `
      : 'no compared rung has an MDE at or below its hypothesized lift. ',
    s.underpowered.length
      ? `<strong>Underpowered at the hypothesized lift:</strong> ${esc(s.underpowered.join('; '))}.`
      : '',
    s.later.length ? ` <strong>Later:</strong> ${esc(s.later.join('; '))}.` : '',
    ' A rung is detectable only if its true lift is at least its MDE.',
  ].join('');
  const neText = nullEffectText(opts.nullEffect);
  const primaryCell = cellFor(model, primary, chosen);
  const ocText = decisionOcText(
    primaryCell?.decisionAtZero ?? null,
    primaryCell?.decisionAtHypothesis ?? null,
    primaryCell?.hypothesizedLift ?? null,
    opts.numbersLabel,
  );
  const guard = input.guardrails
    .map(
      (g) =>
        `<li><code>${esc(g.id)}</code> ${esc(g.name)}: ${g.direction === 'at_most' ? 'at most' : 'at least'} ${esc(String(g.threshold))} ${esc(g.unit)}. Source: ${esc(g.source)}</li>`,
    )
    .join('');
  const kill = input.kill_criteria.map((k) => `<li>${esc(killText(k))}</li>`).join('');
  const name = (n: string): string => (n ? esc(n) : '&nbsp;');
  return `<section class="page page-1" aria-label="Charter, page 1">
${chips(model, opts)}
<h1>Proof-of-value charter: ${esc(input.workflow.name)} (${esc(input.workflow.version)})</h1>
<p class="lede">${esc(input.title)}. This page fixes, before day 0, what the proof will be judged on, by whom, and which result means stop.</p>
<table class="facts"><tr>
<td><span class="k">Accounts</span> ${groupDigits(input.population.accounts)}</td>
<td><span class="k">Sellers</span> ${groupDigits(input.population.sellers)}</td>
<td><span class="k">Window</span> ${input.proof.day0} to ${lastDay} (${w} days)</td>
<td><span class="k">Readout</span> ${readoutDay}</td>
<td><span class="k">Design</span> ${esc(DESIGN_NAMES[chosen])}</td>
<td><span class="k">Primary metric</span> <code>${esc(primary)}</code></td>
</tr></table>
<h2>1. The ladder: what can move by day ${w}, and what only later</h2>
<table class="grid ladder">
<thead><tr><th>Rung and metric id</th><th>Window</th><th>Source of truth</th><th>Pre-agreed conversion to next rung</th><th>Projected revenue per unit</th><th>Readable by day ${w} (hypothesized lifts in section 2)</th></tr></thead>
<tbody>
${ladderRows}
</tbody></table>
<p class="note">Revenue on this page is projected through the pre-agreed conversions, never realized. Day-${w} revenue is labeled projected.</p>
<h2>2. Power at the day-${w} readout (minimum detectable lift, ${Math.round(100 * input.power.target_power)}% power, two-sided alpha ${input.power.alpha})</h2>
<table class="grid mde">
<thead><tr><th>Metric</th><th>Baseline per account</th><th>Hypothesized lift</th><th>${COLUMN_LABELS.within_seller}</th><th>${COLUMN_LABELS.seller_cluster}</th><th>${COLUMN_LABELS.stepped}</th></tr></thead>
<tbody>
${mdeRows}
</tbody></table>
<p class="summary">${summary}</p>
<div class="two-col">
<div class="col">
<h2>3. Why a control: the null-effect panel</h2>
<figure>${nullEffectChart(opts.nullEffect)}<figcaption>${neText}</figcaption></figure>
</div>
<div class="col">
<h2>4. Decision rule, written before day 0</h2>
<ul class="rule">
<li><strong>Convert</strong> if <code>${esc(primary)}</code> lift is at least ${signedPct(rule.convert_min_lift)} and the lower bound of the ${Math.round(100 * rule.ci_level)}% interval is above 0, with no guardrail breached.</li>
<li><strong>Extend</strong> ${rule.extension_days} days (at most ${rule.max_extensions} time${rule.max_extensions === 1 ? '' : 's'}) if the lift is at least ${signedPct(rule.extend_min_lift)} but the Convert bar is not met, or a guardrail is breached.</li>
<li><strong>Stop</strong> otherwise, and at once if any kill criterion is met. A validity flag blocks Convert (Extend if an extension is left) and never stops on its own.</li>
</ul>
<p class="small"><span class="k">Estimator</span> ${esc(ANALYSIS_SPEC[chosen].estimator)} <span class="k">Interval</span> ${Math.round(100 * rule.ci_level)}%, ${esc(ANALYSIS_SPEC[chosen].interval_method)}</p>
<p class="small">${ocText}</p>
<p class="k">Guardrails</p><ul class="small">${guard}</ul>
<p class="k">Kill criteria and validity flags</p><ul class="small">${kill}</ul>
</div>
</div>
<h2>5. Signatures</h2>
<div class="sigs">
<div class="sig"><div class="line">${name(input.signatories.cro)}</div><div class="role">CRO: name, signature, date</div></div>
<div class="sig"><div class="line">${name(input.signatories.cfo)}</div><div class="role">CFO: name, signature, date</div></div>
<div class="sig"><div class="line">${name(input.signatories.vendor_proof_lead)}</div><div class="role">Vendor proof lead: name, signature, date</div></div>
</div>
<footer class="foot">Charter <code>${esc(input.id)}</code>. Metric-set fingerprint <code>${model.fingerprint.slice(0, 16)}</code> (the day-${w} readout must carry the same). ${esc(opts.numbersNote)} ${ENGINE_VERSION}. NOT A CLAIM: nothing here describes any vendor's product, data, terms, or methods.</footer>
</section>`;
}

function annex(model: CharterModel): string {
  const input = model.input;
  const v = model.velocity;
  const wb = model.windowBaseline;
  const wt = model.windowTarget;
  const levers = v.levers
    .map(
      (l) =>
        `<tr><td>${esc(l.name)}</td><td class="n">${fmtLever(l.id, l.baseline, input.currency)}</td><td class="n">${fmtLever(l.id, l.target, input.currency)}</td><td class="n">${num(l.factor, 4)}</td><td class="n">${l.logShare === null ? 'n/a' : pct(l.logShare, 0)}</td><td>${esc(l.observability)}</td><td>${esc(l.why)}</td></tr>`,
    )
    .join('\n');
  const win = (label: string, x: typeof wb): string =>
    `<tr><td>${label}</td><td class="n">${num(x.medianDays / 30.4375, 1)}</td><td class="n">${pct(x.shareOpenedDay1Closing)}</td><td class="n">${pct(x.shareNewClosingInWindow)}</td><td class="n">${pct(x.shareInFlightClosingInWindow)}</td><td class="n">${pct(x.shareOfWindowClosesFromInFlight)}</td></tr>`;
  const designRows = model.recommendation.rows
    .map(
      (r) =>
        `<tr${r.facts.id === model.recommendation.chosen ? ' class="chosen"' : ''}><td>${esc(r.facts.name)}</td><td>${esc(r.facts.howItWorks)}</td><td>${r.facts.everySellerEquipped ? 'yes' : 'no'}</td><td class="n">${pct(r.facts.untreatedShare, 0)}</td><td>${esc(r.facts.controlGetsTool)}</td><td class="n">${mdeText(r.primaryMde, model.power.cells.find((c) => c.metricId === input.decision_rule.primary_metric)?.cap ?? input.power.max_lift)}</td><td>${r.allowed ? (r.detectable ? 'MDE at or below it' : 'MDE above it') : 'excluded'}</td><td>${esc(SPILLOVER_NOTES.byDesign[r.facts.id])}</td></tr>`,
    )
    .join('\n');
  const freeze = model.freeze
    .map(
      (f) =>
        `<tr><td><code>${esc(f.id)}</code></td><td>${esc(f.what)}</td><td>${esc(f.how)}</td><td>${esc(f.owner)}</td><td class="blank"></td></tr>`,
    )
    .join('\n');
  const hypRows = model.ladder
    .filter((row) => row.rung.comparable_to_control && row.rung.kind === 'standard')
    .map((row) => {
      const cells = (['within_seller', 'seller_cluster', 'stepped'] as const)
        .map((d) => {
          const c = cellFor(model, row.rung.id, d);
          return `<td class="n">${!c || !c.applicable || c.powerAtHypothesis === null ? 'n/a' : pct(c.powerAtHypothesis, 1)}</td>`;
        })
        .join('');
      return `<tr><td><code>${esc(row.rung.id)}</code></td><td class="n">${row.hypothesizedLift === null ? 'n/a' : signedPct(row.hypothesizedLift)}</td><td>${esc(row.rung.hypothesis_rationale || 'No rationale given (ASSUMPTION).')}</td>${cells}</tr>`;
    })
    .join('\n');
  const reference = model.power.cells.filter((c) => c.column === 'reference' && c.applicable);
  const refRows = reference
    .map(
      (c) =>
        `<tr><td><code>${esc(c.metricId)}</code></td><td>${c.outcome}</td><td class="n">${mdeText(c.mde, c.cap)}</td><td class="n">${mdeText(c.closedFormMde, c.cap)}</td><td class="n">${c.powerAtHypothesis === null ? 'n/a' : pct(c.powerAtHypothesis, 1)}</td></tr>`,
    )
    .join('\n');
  const dealRows = model.power.dealWon
    .map(
      (d) =>
        `<tr><td><code>${esc(d.metricId)}</code></td><td>${esc(DESIGN_NAMES[d.design])}</td><td class="n">${d.hypothesizedLift === null ? 'n/a' : signedPct(d.hypothesizedLift)}</td><td class="n">${d.earliestMonth === null ? `none within ${input.power.max_readout_month} months` : `month ${d.earliestMonth}`}</td><td class="n">${d.powerAtMonth === null ? 'n/a' : pct(d.powerAtMonth, 1)}</td><td class="n">${d.baselineAtMonth === null ? 'n/a' : num(d.baselineAtMonth, 4)}</td><td class="n">${mdeText(d.mdeAtReferenceMonth, d.capAtReferenceMonth)}</td><td class="n">${d.liftAtReferenceMonth === null ? 'n/a' : signedPct(d.liftAtReferenceMonth)}</td></tr>`,
    )
    .join('\n');
  const defaulted = model.defaulted.length
    ? `<p>Fields filled from the documented defaults (ASSUMPTION): ${model.defaulted.map((d) => `<code>${esc(d)}</code>`).join(', ')}.</p>`
    : '<p>Every field was set in the scenario file; none came from the defaults.</p>';
  const b = input.baseline;
  return `<section class="page annex" aria-label="Charter annex">
<h2>Annex A. Inputs (all ASSUMPTION${input.is_synthetic ? ', SYNTHETIC scenario' : ''})</h2>
<p>${esc(input.description)}</p>
<table class="grid"><tbody>
<tr><th>Baseline funnel</th><td>${num(b.opportunities_per_account_per_quarter, 2)} opportunities per account per quarter; win rate ${pct(b.win_rate, 0)}; average deal ${money(b.average_deal_size, input.currency)}; median cycle ${num(b.cycle_median_months, 1)} months (lognormal, log sd ${num(b.cycle_log_sd, 2)})</td></tr>
<tr><th>Population</th><td>${groupDigits(input.population.accounts)} accounts, ${groupDigits(input.population.sellers)} sellers; segments ${input.population.segments.map((s) => `${esc(s.name)} ${pct(s.share, 0)}`).join(', ')}</td></tr>
<tr><th>Clustering</th><td>Seller ICC ${num(input.design.seller_icc, 3)} at <code>${esc(model.power.iccMetric)}</code> (seller multiplier SD ${num(model.power.sellerSd, 3)}, held fixed for every rung and readout month); spillover risk rated ${esc(input.design.spillover_risk)}; sellers without the tool ${input.design.seller_holdout_acceptable ? 'acceptable' : 'not acceptable'}</td></tr>
</tbody></table>
${defaulted}
<h2>Annex B. Velocity decomposition and the window check</h2>
<p>Velocity = opportunities x win rate x deal size / cycle length. Ratio target to baseline: <strong>${num(v.ratio, 4)}</strong>. Win rate and deal size are tagged observable when at least ${pct(OBSERVABLE_SHARE, 0)} of the deals opened in the window close inside it, partly observable from ${pct(PARTLY_OBSERVABLE_SHARE, 0)}, otherwise not observable. The cycle median needs half of the deals closed, so it is observable only when at least ${pct(OBSERVABLE_SHARE, 0)} of the day-1 cohort (the cohort with the longest exposure) closes inside the window.</p>
<table class="grid"><thead><tr><th>Lever</th><th>Baseline</th><th>Target</th><th>Factor</th><th>Share of change</th><th>Inside ${input.proof.window_days} days</th><th>Why</th></tr></thead><tbody>
${levers}
</tbody></table>
<table class="grid"><thead><tr><th>Cycle</th><th>Median months</th><th>Opened day 1, closes by day ${input.proof.window_days}</th><th>Opened in window, closes in it</th><th>In flight on day 0, closes in window</th><th>Window closes from day-0 pipeline</th></tr></thead><tbody>
${win('Baseline', wb)}
${wt ? win('Target', wt) : ''}
</tbody></table>
<p class="note">Lognormal cycle model with constant arrivals (ASSUMPTION). Closed revenue inside the window comes mostly from deals already in flight on day 0, which the workflow touched for at most part of their life.</p>
<h2>Annex C. Design choice and spillover</h2>
<table class="grid"><thead><tr><th>Design</th><th>How it works</th><th>Every seller equipped</th><th>Account-days without the tool</th><th>Control gets the tool</th><th>MDE, primary metric</th><th>Against the hypothesized lift</th><th>Spillover exposure</th></tr></thead><tbody>
${designRows}
</tbody></table>
<ul>${model.recommendation.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
<p>Spillover runs both ways. ${esc(SPILLOVER_NOTES.towardZero)} ${esc(SPILLOVER_NOTES.upward)} ${esc(SPILLOVER_NOTES.diagnostic)}</p>
<h2>Annex D. Fiscal-calendar check</h2>
<p>Fiscal year starts in month ${input.fiscal_calendar.fiscal_year_start_month}. Quarter ends inside the window: ${model.fiscal.quarterEnds.length ? model.fiscal.quarterEnds.map((q) => `${q.date} (day ${q.day})`).join(', ') : 'none'}.</p>
<ul>${model.fiscal.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
<h2>Annex E. Assignment</h2>
<p>The assignment file is generated on the live page from the customer's account list, in the browser, with a recorded seed. Within-seller randomization splits each seller's accounts in half (optionally within segment); seller clusters split sellers; the stepped rollout deals sellers into ${input.design.stepped_periods + 1} groups. Rows are sorted by account id inside each stratum before the seeded shuffle, so row order never changes the result. The balance table compares pre-period pipeline (standardized mean difference flagged above ${SMD_FLAG}) and segment shares (flagged above ${SHARE_FLAG_PP} percentage points). The file's assignment id and input sha256 go into freeze item F3.</p>
<h2>Annex F. Day-0 freeze checklist</h2>
<table class="grid freeze"><thead><tr><th>Item</th><th>What is frozen</th><th>How</th><th>Owner</th><th>sha256 or initials</th></tr></thead><tbody>
${freeze}
</tbody></table>
<h2>Annex G. Method and limits</h2>
<p>Power and MDE come from seeded simulation (seed ${model.power.seed}, ${groupDigits(model.power.runs)} runs per evaluation, common random numbers across effect sizes, MDE found by bisection to one percentage point). Accounts are nested in sellers with a seller-level random effect: the ICC of ${num(input.design.seller_icc, 3)} is stated at <code>${esc(model.power.iccMetric)}</code> and the implied seller multiplier (SD ${num(model.power.sellerSd, 3)}) is held fixed for every rung and month. Counts carry account-level overdispersion where the ladder sets it. Every lift is relative and on the window scale, including the stepped rollout, where a binary rung is read per period with per-period probabilities that add up to the window probability. Each design is analyzed as it would be at readout: a stratified difference in means within seller, a t test on seller means for clusters (df = sellers minus 2), and two-way fixed effects on seller-period means for the stepped rollout.</p>
<p>Hypothesized lifts (ASSUMPTION) and the simulated power at each. A verdict on page 1 never rests on these: a rung is detectable only if its true lift is at least its MDE.</p>
<table class="grid"><thead><tr><th>Metric</th><th>Hypothesized lift</th><th>Rationale</th><th>Power, within seller</th><th>Power, seller clusters</th><th>Power, stepped</th></tr></thead><tbody>
${hypRows}
</tbody></table>
<p>Closed-form power fails here for three reasons: with ${groupDigits(input.population.sellers)} sellers the cluster test has few degrees of freedom; the design-effect shortcut assumes many equal clusters; and the stratified and stepped analyses have no simple formula. The reference column (accounts randomized, no clustering) has a closed form, and the simulation agrees with it:</p>
<table class="grid"><thead><tr><th>Metric</th><th>Outcome</th><th>Simulated MDE</th><th>Closed-form MDE (arithmetic, not MEASURED)</th><th>Simulated power at the hypothesized lift</th></tr></thead><tbody>
${refRows}
</tbody></table>
${
  model.power.dealWon.length
    ? `<p>New-pipeline wins: earliest readout month with ${Math.round(100 * input.power.target_power)}% power at the hypothesized lift. The hypothesis is the target funnel's expected wins by that month over the baseline's (volume, win rate, and cycle all count), so it changes with the month when a target cycle is set.</p>
<table class="grid"><thead><tr><th>Metric</th><th>Design</th><th>Hypothesized lift then</th><th>Earliest month</th><th>Power then (or at the last month)</th><th>Wins per account by then</th><th>MDE if read at month ${model.power.dealWon[0]?.referenceMonth ?? ''}</th><th>Hypothesized lift at that month</th></tr></thead><tbody>
${dealRows}
</tbody></table>${(() => {
        const rr = model.ladder.find((r) => r.rung.kind === 'deal_won_new_pipeline')?.rung;
        return rr?.hypothesis_rationale
          ? `<p class="note">Why this hypothesis (${esc(rr.id)}): ${esc(rr.hypothesis_rationale)}</p>`
          : '';
      })()}`
    : ''
}
<p><strong>Known biases.</strong> Spillover (both directions, above). Hawthorne effects: sellers who know they are in a proof work differently in both arms, and treated sellers also know they are watched. Quarter-end pull-forward (Annex D). Outputs depend entirely on the inputs; every input is an ASSUMPTION until the customer's own history replaces it.</p>
<p class="note">Labels: MEASURED (simulation outputs produced by <code>npm run results</code>, with seed, code SHA, and time on page 1 and in RESULTS.md; closed-form columns are arithmetic, not MEASURED); SYNTHETIC (generated data or a result on generated data); ASSUMPTION (a parameter set by the user or a documented default); ILLUSTRATIVE (example output, not a performance claim); DRAFT v0.1 (this charter format is a first draft: both sides review it before anyone signs); NOT A CLAIM (nothing here describes any vendor's product, data, terms, or methods).</p>
</section>`;
}

function fmtLever(id: string, value: number, currency: string): string {
  if (id === 'win_rate') return pct(value, 1);
  if (id === 'average_deal_size') return money(value, currency);
  if (id === 'cycle_median_months') return `${num(value, 1)} months`;
  return num(value, 2);
}

/** The charter body (page 1 and annex), without the document wrapper. */
export function renderCharterBody(model: CharterModel, opts: RenderOptions): string {
  return `<article class="charter">\n${page1(model, opts)}\n${annex(model)}\n</article>`;
}

/** A standalone HTML document. */
export function renderCharterHtml(model: CharterModel, opts: RenderOptions): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>Proof-of-value charter: ${esc(model.input.id)}</title>
<style>
${paletteCss()}${opts.css}
</style>
</head>
<body>
${renderCharterBody(model, opts)}
</body>
</html>
`;
}
