// The one-page charter (page 1) plus its annex, as one HTML document. Print CSS puts page 1
// on a single Letter or A4 sheet; the annex follows on later pages.

import type { CharterModel, PowerCell } from '../model/charter.ts';
import { DESIGN_NAMES, SPILLOVER_NOTES } from '../model/design.ts';
import { addDays } from '../model/fiscal.ts';
import type { NullEffectPanel } from '../model/nullEffect.ts';
import type { DesignId } from '../model/schema.ts';
import { OBSERVABLE_SHARE, PARTLY_OBSERVABLE_SHARE } from '../model/velocity.ts';
import { SMD_FLAG, SHARE_FLAG_PP } from '../model/assign.ts';
import { COLUMN_LABELS, nullEffectChart } from './charts.ts';
import { esc, groupDigits, mdeText, money, num, pct, signedPct } from './format.ts';
import { paletteCss } from './palette.ts';

export interface RenderOptions {
  css: string;
  nullEffect: NullEffectPanel;
  /** MEASURED only when produced by `npm run results`; ILLUSTRATIVE otherwise. */
  numbersLabel: 'MEASURED' | 'ILLUSTRATIVE';
  numbersNote: string;
}

export const ENGINE_VERSION = 'proof-charter 0.1.0';

function chips(model: CharterModel, opts: RenderOptions): string {
  const input = model.input;
  const out: string[] = ['<span class="chip chip-neutral">DRAFT v0.1</span>'];
  if (input.is_synthetic) out.push('<span class="chip chip-synthetic">SYNTHETIC scenario</span>');
  out.push('<span class="chip chip-assumption">ASSUMPTION inputs</span>');
  out.push(
    `<span class="chip chip-measured">${opts.numbersLabel}: power and MDE, seed ${model.power.seed}, ${groupDigits(model.power.runs)} runs</span>`,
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

/** "By day 90" status of each rung under the chosen design. */
export function readableByDay90(model: CharterModel, metricId: string): string {
  const row = model.ladder.find((r) => r.rung.id === metricId)!;
  const r = row.rung;
  if (!r.comparable_to_control) return 'Adoption only: no control comparison';
  if (r.kind === 'deal_won_new_pipeline') {
    const t = model.power.dealWon.find(
      (d) => d.metricId === r.id && d.design === chosenDealWonDesign(model),
    );
    if (!t || !t.applicable) return 'No';
    return t.earliestMonth === null
      ? `No: not detectable within ${model.input.power.max_readout_month} months`
      : `No: month ${t.earliestMonth} at the earliest`;
  }
  const c = cellFor(model, r.id, model.recommendation.chosen);
  if (!c || !c.applicable) return 'n/a';
  if (c.mde !== null && row.hypothesizedLift !== null && c.mde <= row.hypothesizedLift)
    return `Yes: MDE ${signedPct(c.mde)}`;
  return `Measured, underpowered: MDE ${mdeText(c.mde, c.cap)}`;
}

export function detectabilitySummary(model: CharterModel): {
  detectable: string[];
  later: string[];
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
        const ref = `by month ${t.referenceMonth} the smallest detectable win lift is ${mdeText(t.mdeAtReferenceMonth, t.capAtReferenceMonth)}`;
        later.push(
          t.earliestMonth === null
            ? `win rate on new pipeline (${r.id}): the hypothesized ${signedPct(t.hypothesizedLift ?? 0)} is not detectable within ${model.input.power.max_readout_month} months; ${ref}`
            : `win rate on new pipeline (${r.id}): not detectable before month ${t.earliestMonth}; ${ref}`,
        );
      }
      continue;
    }
    const c = cellFor(model, r.id, model.recommendation.chosen);
    if (!c) continue;
    if (c.mde !== null && row.hypothesizedLift !== null && c.mde <= row.hypothesizedLift)
      detectable.push(`${r.name} (${r.id}, MDE ${signedPct(c.mde)})`);
    else underpowered.push(`${r.name} (${r.id}, MDE ${mdeText(c.mde, c.cap)})`);
  }
  return { detectable, later, underpowered };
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
      return `<tr><td>${r.rung}. ${esc(r.name)}</td><td><code>${esc(r.id)}</code></td><td>${window}</td><td>${esc(r.source_of_truth)}</td><td class="n">${conv}</td><td class="n">${rev}</td><td>${esc(readableByDay90(model, r.id))}</td></tr>`;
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
  const s = detectabilitySummary(model);
  const summary = [
    `<strong>Detectable at ${Math.round(100 * input.power.target_power)}% power by day ${w}</strong> (${esc(DESIGN_NAMES[chosen])}): ${s.detectable.length ? esc(s.detectable.join('; ')) : 'none at the hypothesized lifts'}.`,
    s.underpowered.length
      ? ` <strong>Measured but underpowered:</strong> ${esc(s.underpowered.join('; '))}.`
      : '',
    s.later.length ? ` <strong>Later:</strong> ${esc(s.later.join('; '))}.` : '',
  ].join('');
  const ne = opts.nullEffect;
  const neText =
    ne.status === 'imported'
      ? `When the tool does nothing, touched versus untouched still reports a lift of ${signedPct(ne.data.naive_touched_vs_untouched_lift, 1)} (interval ${signedPct(ne.data.ci_low, 1)} to ${signedPct(ne.data.ci_high, 1)}; ${groupDigits(ne.data.n_accounts)} accounts, ${groupDigits(ne.data.n_runs)} runs, generator ${esc(ne.data.generator_git_sha.slice(0, 12))}). SYNTHETIC.`
      : 'When the tool does nothing, touched versus untouched still reports a lift of <strong>pending import</strong>. The SYNTHETIC generator output has not been imported yet.';
  const guard = input.guardrails
    .map(
      (g) =>
        `<li><code>${esc(g.id)}</code> ${esc(g.name)}: ${g.direction === 'at_most' ? 'at most' : 'at least'} ${esc(String(g.threshold))} ${esc(g.unit)}. Source: ${esc(g.source)}</li>`,
    )
    .join('');
  const kill = input.kill_criteria
    .map(
      (k) =>
        `<li><code>${esc(k.id)}</code> ${esc(k.description)} Stop if ${k.direction === 'abs_above' ? 'the absolute value is above' : k.direction === 'above' ? 'above' : 'below'} ${esc(String(k.threshold))} (${esc(k.unit)}).</li>`,
    )
    .join('');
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
<thead><tr><th>Rung</th><th>Metric id</th><th>Window</th><th>Source of truth</th><th>Pre-agreed conversion to next rung</th><th>Projected revenue per unit</th><th>Readable by day ${w}</th></tr></thead>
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
<li><strong>Stop</strong> otherwise, and at once if any kill criterion is met.</li>
</ul>
<p class="k">Guardrails</p><ul class="small">${guard}</ul>
<p class="k">Kill criteria</p><ul class="small">${kill}</ul>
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
        `<tr${r.facts.id === model.recommendation.chosen ? ' class="chosen"' : ''}><td>${esc(r.facts.name)}</td><td>${esc(r.facts.howItWorks)}</td><td>${r.facts.everySellerEquipped ? 'yes' : 'no'}</td><td class="n">${pct(r.facts.untreatedShare, 0)}</td><td>${esc(r.facts.controlGetsTool)}</td><td class="n">${mdeText(r.primaryMde, model.power.cells.find((c) => c.metricId === input.decision_rule.primary_metric)?.cap ?? input.power.max_lift)}</td><td>${r.allowed ? (r.detectable ? 'detects the hypothesized lift' : 'does not') : 'excluded'}</td><td>${esc(SPILLOVER_NOTES.byDesign[r.facts.id])}</td></tr>`,
    )
    .join('\n');
  const freeze = model.freeze
    .map(
      (f) =>
        `<tr><td><code>${esc(f.id)}</code></td><td>${esc(f.what)}</td><td>${esc(f.how)}</td><td>${esc(f.owner)}</td><td class="blank"></td></tr>`,
    )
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
        `<tr><td><code>${esc(d.metricId)}</code></td><td>${esc(DESIGN_NAMES[d.design])}</td><td class="n">${d.hypothesizedLift === null ? 'n/a' : signedPct(d.hypothesizedLift)}</td><td class="n">${d.earliestMonth === null ? `none within ${input.power.max_readout_month} months` : `month ${d.earliestMonth}`}</td><td class="n">${d.powerAtMonth === null ? 'n/a' : pct(d.powerAtMonth, 1)}</td><td class="n">${d.baselineAtMonth === null ? 'n/a' : num(d.baselineAtMonth, 4)}</td><td class="n">${mdeText(d.mdeAtReferenceMonth, d.capAtReferenceMonth)}</td></tr>`,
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
<tr><th>Clustering</th><td>Seller ICC ${num(input.design.seller_icc, 3)}; spillover risk rated ${esc(input.design.spillover_risk)}; sellers without the tool ${input.design.seller_holdout_acceptable ? 'acceptable' : 'not acceptable'}</td></tr>
</tbody></table>
${defaulted}
<h2>Annex B. Velocity decomposition and the window check</h2>
<p>Velocity = opportunities x win rate x deal size / cycle length. Ratio target to baseline: <strong>${num(v.ratio, 4)}</strong>. A lever is tagged observable when at least ${pct(OBSERVABLE_SHARE, 0)} of the deals it needs close inside the window, partly observable from ${pct(PARTLY_OBSERVABLE_SHARE, 0)}, otherwise not observable.</p>
<table class="grid"><thead><tr><th>Lever</th><th>Baseline</th><th>Target</th><th>Factor</th><th>Share of change</th><th>Inside ${input.proof.window_days} days</th><th>Why</th></tr></thead><tbody>
${levers}
</tbody></table>
<table class="grid"><thead><tr><th>Cycle</th><th>Median months</th><th>Opened day 1, closes by day ${input.proof.window_days}</th><th>Opened in window, closes in it</th><th>In flight on day 0, closes in window</th><th>Window closes from day-0 pipeline</th></tr></thead><tbody>
${win('Baseline', wb)}
${wt ? win('Target', wt) : ''}
</tbody></table>
<p class="note">Lognormal cycle model with constant arrivals (ASSUMPTION). Closed revenue inside the window comes mostly from deals already in flight on day 0, which the workflow touched for at most part of their life.</p>
<h2>Annex C. Design choice and spillover</h2>
<table class="grid"><thead><tr><th>Design</th><th>How it works</th><th>Every seller equipped</th><th>Account-days without the tool</th><th>Control gets the tool</th><th>MDE, primary metric</th><th>At the hypothesized lift</th><th>Spillover exposure</th></tr></thead><tbody>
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
<p>Power and MDE come from seeded simulation (seed ${model.power.seed}, ${groupDigits(model.power.runs)} runs per evaluation, common random numbers across effect sizes, MDE found by bisection to one percentage point). Accounts are nested in sellers with a seller-level random effect (ICC ${num(input.design.seller_icc, 3)}); counts carry account-level overdispersion where the ladder sets it. Each design is analyzed as it would be at readout: a stratified difference in means within seller, a t test on seller means for clusters (df = sellers minus 2), and two-way fixed effects on seller-period means for the stepped rollout.</p>
<p>Closed-form power fails here for three reasons: with ${groupDigits(input.population.sellers)} sellers the cluster test has few degrees of freedom; the design-effect shortcut assumes many equal clusters; and the stratified and stepped analyses have no simple formula. The reference column (accounts randomized, no clustering) has a closed form, and the simulation agrees with it:</p>
<table class="grid"><thead><tr><th>Metric</th><th>Outcome</th><th>Simulated MDE</th><th>Closed-form MDE</th><th>Simulated power at the hypothesized lift</th></tr></thead><tbody>
${refRows}
</tbody></table>
${
  model.power.dealWon.length
    ? `<p>New-pipeline wins: earliest readout month with ${Math.round(100 * input.power.target_power)}% power at the hypothesized win-rate lift.</p>
<table class="grid"><thead><tr><th>Metric</th><th>Design</th><th>Hypothesized lift</th><th>Earliest month</th><th>Power then (or at the last month)</th><th>Wins per account by then</th><th>MDE if read at month ${model.power.dealWon[0]?.referenceMonth ?? ''}</th></tr></thead><tbody>
${dealRows}
</tbody></table>`
    : ''
}
<p><strong>Known biases.</strong> Spillover (both directions, above). Hawthorne effects: sellers who know they are in a proof work differently in both arms, and treated sellers also know they are watched. Quarter-end pull-forward (Annex D). Outputs depend entirely on the inputs; every input is an ASSUMPTION until the customer's own history replaces it.</p>
<p class="note">Labels: MEASURED (produced by <code>npm run results</code>, with seed and git SHA in RESULTS.md); SYNTHETIC (generated data or a result on generated data); ASSUMPTION (a parameter set by the user or a documented default); ILLUSTRATIVE (example output, not a performance claim); DRAFT v0.1 (this charter format is a first draft: both sides review it before anyone signs); NOT A CLAIM (nothing here describes any vendor's product, data, terms, or methods).</p>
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
