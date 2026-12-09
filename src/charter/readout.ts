// The day-90 readout template. It repeats the charter's metric ids and fingerprint, so the
// readout cannot swap a metric, and it restates the decision rule it will be judged by.

import type { CharterModel } from '../model/charter.ts';
import { addDays } from '../model/fiscal.ts';
import { DESIGN_NAMES } from '../model/design.ts';
import { esc, money, signedPct } from './format.ts';
import { paletteCss } from './palette.ts';
import { ENGINE_VERSION, killText } from './render.ts';

export function renderReadoutBody(model: CharterModel): string {
  const input = model.input;
  const t = model.readout;
  const w = input.proof.window_days;
  const rule = input.decision_rule;
  const blank = '<td class="blank"></td>';
  const metricRows = t.metrics
    .map((m) => {
      const row = model.ladder.find((r) => r.rung.id === m.metric_id)!;
      const when =
        row.rung.kind === 'deal_won_new_pipeline'
          ? 'read at the month in the charter'
          : `days ${row.rung.window_days[0]} to ${row.rung.window_days[1]}`;
      return `<tr><td><code>${esc(m.metric_id)}</code>${m.metric_id === t.primary_metric ? ' (primary)' : ''}</td><td>${esc(m.name)}</td><td>${when}</td>${blank.repeat(7)}</tr>`;
    })
    .join('\n');
  const adoptionRows = t.adoption
    .map(
      (a) =>
        `<tr><td><code>${esc(a.metric_id)}</code></td><td>${esc(a.name)}</td>${blank.repeat(2)}</tr>`,
    )
    .join('\n');
  const guardRows = input.guardrails
    .map(
      (g) =>
        `<tr><td><code>${esc(g.id)}</code></td><td>${esc(g.name)}</td><td>${g.direction === 'at_most' ? 'at most' : 'at least'} ${esc(String(g.threshold))} ${esc(g.unit)}</td>${blank}${blank}</tr>`,
    )
    .join('\n');
  const killRows = input.kill_criteria
    .map((k) => {
      const limit = `${k.direction === 'abs_above' ? '|value| above' : k.direction} ${esc(String(k.threshold))} ${esc(k.unit)}${k.consecutive_readings > 1 ? `, ${k.consecutive_readings} weekly readings in a row` : ''}`;
      const observed =
        k.consecutive_readings > 1
          ? '<td class="blank">weekly readings, oldest first:</td>'
          : blank;
      return `<tr><td><code>${esc(k.id)}</code> (${k.action === 'flag' ? 'validity flag' : 'kill'})</td><td>${esc(killText(k).slice(k.id.length + 1))}</td><td>${limit}</td>${observed}<td class="blank"></td></tr>`;
    })
    .join('\n');
  const primaryRow = model.ladder.find((r) => r.rung.id === rule.primary_metric);
  const perUnit = primaryRow?.projectedRevenuePerUnit;
  return `<article class="charter readout">
<section class="page page-1" aria-label="Day ${w} readout template">
<div class="chips"><span class="chip chip-neutral">TEMPLATE: filled in on day ${w}</span>${input.is_synthetic ? '<span class="chip chip-synthetic">SYNTHETIC scenario</span>' : ''}<span class="chip chip-neutral">NOT A CLAIM</span></div>
<h1>Day-${w} readout: ${esc(input.workflow.name)} (${esc(input.workflow.version)})</h1>
<p class="lede">Charter <code>${esc(input.id)}</code>. Metric-set fingerprint <code>${model.fingerprint}</code>. A readout with a different fingerprint, primary metric, metric list, design, or estimator is rejected (<code>checkReadout</code>). Day 0 ${input.proof.day0}; readout date ${addDays(input.proof.day0, w)}.</p>
<p><strong>Analysis, fixed on day 0.</strong> Design: ${esc(DESIGN_NAMES[t.analysis.design])}. Estimator: ${esc(t.analysis.estimator)} Interval: ${Math.round(100 * t.ci_level)}%, ${esc(t.analysis.interval_method)}</p>
<h2>1. Compared metrics (treated against control)</h2>
<table class="grid"><thead><tr><th>Metric id</th><th>Name</th><th>Window</th><th>Treated mean</th><th>Control mean</th><th>Relative lift</th><th>${Math.round(100 * t.ci_level)}% interval low</th><th>High</th><th>n treated</th><th>n control</th></tr></thead><tbody>
${metricRows}
</tbody></table>
<h2>2. Adoption (treated accounts only)</h2>
<table class="grid"><thead><tr><th>Metric id</th><th>Name</th><th>Treated total</th><th>Per treated account</th></tr></thead><tbody>
${adoptionRows}
</tbody></table>
<h2>3. Guardrails and kill criteria</h2>
<table class="grid"><thead><tr><th>Id</th><th>What</th><th>Limit</th><th>Observed</th><th>Met (yes or no)</th></tr></thead><tbody>
${guardRows}
${killRows}
</tbody></table>
<h2>4. Projected revenue (never realized)</h2>
<p>Projected revenue from the primary metric = (treated mean minus control mean) x treated accounts x projected revenue per unit (${perUnit === null || perUnit === undefined ? 'n/a' : money(perUnit, input.currency)}). Write it as projected.</p>
<h2>5. Decision (apply the rule as written on day 0)</h2>
<ul class="rule">
<li><strong>Convert</strong>: lift at least ${signedPct(rule.convert_min_lift)}, interval lower bound above 0, no guardrail breached.</li>
<li><strong>Extend</strong> ${rule.extension_days} days: lift at least ${signedPct(rule.extend_min_lift)}, or a guardrail breached, with an extension left (at most ${rule.max_extensions}).</li>
<li><strong>Stop</strong>: otherwise, or any kill criterion met. A validity flag blocks Convert (Extend if an extension is left, otherwise Stop) and never stops the proof on its own.</li>
</ul>
<p class="decision">Verdict (circle one): Convert / Extend / Stop</p>
<div class="sigs">
<div class="sig"><div class="line">&nbsp;</div><div class="role">CRO: name, signature, date</div></div>
<div class="sig"><div class="line">&nbsp;</div><div class="role">CFO: name, signature, date</div></div>
<div class="sig"><div class="line">&nbsp;</div><div class="role">Vendor proof lead: name, signature, date</div></div>
</div>
<footer class="foot">${ENGINE_VERSION}. Machine-readable template: the matching <code>readout_template.json</code>. NOT A CLAIM: nothing here describes any vendor's product, data, terms, or methods.</footer>
</section>
</article>`;
}

export function renderReadoutHtml(model: CharterModel, css: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>Day-${model.input.proof.window_days} readout: ${esc(model.input.id)}</title>
<style>
${paletteCss()}${css}
</style>
</head>
<body>
${renderReadoutBody(model)}
</body>
</html>
`;
}
