// Page 1 of the charter as Markdown, so it reads on a code host that shows .html files as
// source. Same model and same sentences as render.ts; `npm run results` writes it next to the
// HTML charter and the drift check compares it byte for byte.

import type { CharterModel } from '../model/charter.ts';
import { ANALYSIS_SPEC } from '../model/decision.ts';
import { DESIGN_NAMES } from '../model/design.ts';
import { addDays } from '../model/fiscal.ts';
import {
  decisionOcText,
  detectabilitySummary,
  killText,
  nullEffectText,
  readableByDay90,
  syntheticTeam,
  type RenderOptions,
} from './render.ts';
import { groupDigits, mdeText, money, num, pct, signedPct } from './format.ts';

/** Strip tags and entities from a sentence written for HTML. */
function plain(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderCharterMarkdown(model: CharterModel, opts: RenderOptions): string {
  const input = model.input;
  const w = input.proof.window_days;
  const rule = input.decision_rule;
  const chosen = model.recommendation.chosen;
  const primary = rule.primary_metric;
  const labels = [
    'DRAFT v0.1',
    input.is_synthetic
      ? 'SYNTHETIC scenario'
      : syntheticTeam(model)
        ? 'SYNTHETIC team: population and ladder are documented defaults'
        : null,
    'ASSUMPTION inputs',
    `${opts.numbersLabel}: power and MDE, seed ${model.power.seed}, ${groupDigits(model.power.runs)} runs${opts.stamp ? `, code ${opts.stamp.sha.slice(0, 12)}, ${opts.stamp.utc}` : ''}`,
    'NOT A CLAIM',
  ].filter((x): x is string => x !== null);
  const out: string[] = [];
  out.push(
    `# Proof-of-value charter: ${input.workflow.name} (${input.workflow.version})`,
    '',
    labels.map((l) => `\`${l}\``).join(' · '),
    '',
    `${input.title}. This page fixes, before day 0, what the proof will be judged on, by whom, and which result means stop. The printable page with its annex is [${input.id}.charter.html](${input.id}.charter.html) (download it and open it in a browser).`,
    '',
    '| Accounts | Sellers | Window | Readout | Design | Primary metric |',
    '|---|---|---|---|---|---|',
    `| ${groupDigits(input.population.accounts)} | ${groupDigits(input.population.sellers)} | ${input.proof.day0} to ${addDays(input.proof.day0, w - 1)} (${w} days) | ${addDays(input.proof.day0, w)} | ${DESIGN_NAMES[chosen]} | \`${primary}\` |`,
    '',
    `## 1. The ladder: what can move by day ${w}, and what only later`,
    '',
    `| Rung | Metric id | Window | Source of truth | Pre-agreed conversion to next rung | Projected revenue per unit | Readable by day ${w} |`,
    '|---|---|---|---|---|---|---|',
  );
  for (const row of model.ladder) {
    const r = row.rung;
    const win =
      r.kind === 'deal_won_new_pipeline'
        ? `opened days ${r.window_days[0]} to ${r.window_days[1]}`
        : `days ${r.window_days[0]} to ${r.window_days[1]}`;
    const conv = r.conversion_to_next === null ? 'n/a' : num(r.conversion_to_next, 2);
    const rev =
      row.projectedRevenuePerUnit === null
        ? 'n/a'
        : money(row.projectedRevenuePerUnit, input.currency);
    out.push(
      `| ${r.rung}. ${cell(r.name)} | \`${r.id}\` | ${win} | ${cell(r.source_of_truth)} | ${conv} | ${rev} | ${cell(readableByDay90(model, r.id))} |`,
    );
  }
  out.push(
    '',
    `Revenue on this page is projected through the pre-agreed conversions, never realized.`,
    '',
    `## 2. Power at the day-${w} readout (minimum detectable lift, ${Math.round(100 * input.power.target_power)}% power, two-sided alpha ${input.power.alpha})`,
    '',
    '| Metric | Baseline per account | Hypothesized lift | Within seller | Seller clusters | Stepped rollout |',
    '|---|---|---|---|---|---|',
  );
  for (const m of [...new Set(model.power.cells.map((c) => c.metricId))]) {
    const row = model.ladder.find((r) => r.rung.id === m)!;
    const base =
      row.rung.outcome === 'binary'
        ? pct(row.baselineAtDay90!, 1)
        : num(row.baselineAtDay90!, row.baselineAtDay90! < 0.1 ? 4 : 2);
    const cols = (['within_seller', 'seller_cluster', 'stepped'] as const).map((d) => {
      const c = model.power.cells.find((x) => x.metricId === m && x.column === d);
      const t = !c || !c.applicable ? 'n/a' : mdeText(c.mde, c.cap);
      return d === chosen ? `**${t}**` : t;
    });
    const hyp = row.hypothesizedLift === null ? 'n/a' : signedPct(row.hypothesizedLift);
    out.push(
      `| \`${m}\`${m === primary ? ' (primary)' : ''} | ${base} | ${hyp} | ${cols.join(' | ')} |`,
    );
  }
  const s = detectabilitySummary(model);
  out.push(
    '',
    `**By day ${w}, at ${Math.round(100 * input.power.target_power)}% power (${DESIGN_NAMES[chosen]}):** ${s.detectable.length ? `MDE at or below the hypothesized lift: ${s.detectable.join('; ')}.` : 'No compared rung has an MDE at or below its hypothesized lift.'}${s.underpowered.length ? ` **Underpowered at the hypothesized lift:** ${s.underpowered.join('; ')}.` : ''}${s.later.length ? ` **Later:** ${s.later.join('; ')}.` : ''}`,
    '',
    '## 3. Why a control: the null-effect panel',
    '',
    plain(nullEffectText(opts.nullEffect)),
    '',
    '## 4. Decision rule, written before day 0',
    '',
    `- **Convert** if \`${primary}\` lift is at least ${signedPct(rule.convert_min_lift)} and the lower bound of the ${Math.round(100 * rule.ci_level)}% interval is above 0, with no guardrail breached.`,
    `- **Extend** ${rule.extension_days} days (at most ${rule.max_extensions} time${rule.max_extensions === 1 ? '' : 's'}) if the lift is at least ${signedPct(rule.extend_min_lift)} but the Convert bar is not met, or a guardrail is breached.`,
    '- **Stop** otherwise, and at once if any kill criterion is met. A validity flag blocks Convert (Extend if an extension is left) and never stops on its own.',
    '',
    `Estimator: ${ANALYSIS_SPEC[chosen].estimator} Interval: ${Math.round(100 * rule.ci_level)}%, ${ANALYSIS_SPEC[chosen].interval_method}`,
    '',
  );
  const pc = model.power.cells.find((c) => c.metricId === primary && c.column === chosen);
  const ocLine = plain(
    decisionOcText(
      pc?.decisionAtZero ?? null,
      pc?.decisionAtHypothesis ?? null,
      pc?.hypothesizedLift ?? null,
      opts.numbersLabel,
    ),
  );
  if (ocLine) out.push(ocLine, '');
  out.push('Guardrails:', '');
  for (const g of input.guardrails)
    out.push(
      `- \`${g.id}\` ${g.name}: ${g.direction === 'at_most' ? 'at most' : 'at least'} ${g.threshold} ${g.unit}. Source: ${g.source}`,
    );
  out.push('', 'Kill criteria and validity flags:', '');
  for (const k of input.kill_criteria) out.push(`- ${killText(k)}`);
  out.push(
    '',
    '## 5. Signatures',
    '',
    '| CRO: name, signature, date | CFO: name, signature, date | Vendor proof lead: name, signature, date |',
    '|---|---|---|',
    `| ${cell(input.signatories.cro) || ' '} | ${cell(input.signatories.cfo) || ' '} | ${cell(input.signatories.vendor_proof_lead) || ' '} |`,
    '',
    `Charter \`${input.id}\`. Metric-set fingerprint \`${model.fingerprint.slice(0, 16)}\` (the day-${w} readout must carry the same). ${opts.numbersNote} NOT A CLAIM: nothing here describes any vendor's product, data, terms, or methods.`,
    '',
  );
  return out.join('\n');
}
