// The results block shared by RESULTS.md and README.md. Everything here is recomputed from
// committed inputs with fixed seeds, so a test can check the committed block has not drifted.

import { closedFormPower, simulatePower } from '../model/power.ts';
import type { CharterModel } from '../model/charter.ts';
import { DESIGN_NAMES } from '../model/design.ts';
import type { NullEffectPanel } from '../model/nullEffect.ts';
import { fmtLift, groupDigits, mdeText, num, pct, signedPct } from '../charter/format.ts';
import {
  chosenDealWonDesign,
  detectabilitySummary,
  liftMeaning,
  mdeVerdict,
  scenarioLabel,
  syntheticTeam,
} from '../charter/render.ts';
import type { DecisionOc } from '../model/power.ts';

export const START = '<!-- results:start -->';
export const END = '<!-- results:end -->';

export function extract(text: string): string | null {
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a < 0 || b < 0 || b < a) return null;
  return text.slice(a, b + END.length);
}

export function replaceBlock(text: string, block: string): string {
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a < 0 || b < 0) throw new Error('results markers not found');
  return text.slice(0, a) + block + text.slice(b + END.length);
}

export interface ClosedFormCheck {
  outcome: 'binary' | 'count';
  baseline: number;
  lift: number;
  nPerArm: number;
  overdispersion: number | null;
  simulated: number;
  closedForm: number;
  mcse: number;
}

export const CHECK_SEED = 1;
export const CHECK_RUNS = 4000;

export const CHECK_CONFIGS: Omit<ClosedFormCheck, 'simulated' | 'closedForm' | 'mcse'>[] = [
  { outcome: 'binary', baseline: 0.3, lift: 0.25, nPerArm: 400, overdispersion: null },
  { outcome: 'binary', baseline: 0.1, lift: 0.5, nPerArm: 500, overdispersion: null },
  { outcome: 'count', baseline: 0.9, lift: 0.2, nPerArm: 400, overdispersion: null },
  { outcome: 'count', baseline: 0.9, lift: 0.3, nPerArm: 400, overdispersion: 2 },
];

export function closedFormChecks(): ClosedFormCheck[] {
  return CHECK_CONFIGS.map((c) => {
    const sim = simulatePower(
      {
        outcome: c.outcome,
        baseline: c.baseline,
        accounts: 2 * c.nPerArm,
        sellers: 1,
        icc: 0,
        overdispersion: c.overdispersion,
        design: 'account',
        alpha: 0.05,
        periods: 1,
      },
      c.lift,
      CHECK_RUNS,
      CHECK_SEED,
      'closed-form-check',
    );
    return {
      ...c,
      simulated: sim.power,
      mcse: sim.mcse,
      closedForm: closedFormPower(c.outcome, c.baseline, c.lift, c.nPerArm, 0.05, c.overdispersion),
    };
  });
}

const oc = (o: DecisionOc | null): string =>
  o ? `${pct(o.convert, 1)} / ${pct(o.extend, 1)} / ${pct(o.stop, 1)}` : 'n/a';

/** Two or three plain sentences per scenario, built from the same numbers as the tables. */
export function plainSummary(model: CharterModel): string {
  const input = model.input;
  const s = detectabilitySummary(model);
  const team = syntheticTeam(model)
    ? `the SYNTHETIC team in ${input.id} (${groupDigits(input.population.accounts)} accounts, ${groupDigits(input.population.sellers)} sellers)`
    : `the team in ${input.id}`;
  const rungs = model.ladder.filter(
    (r) => r.rung.comparable_to_control && r.rung.kind === 'standard',
  );
  const need = rungs
    .map((r) => {
      const c = model.power.cells.find(
        (x) => x.metricId === r.rung.id && x.column === model.recommendation.chosen,
      );
      if (!c || !c.applicable) return null;
      const hyp =
        r.hypothesizedLift === null ? '' : ` (hypothesized ${signedPct(r.hypothesizedLift)})`;
      return c.mde === null
        ? `${r.rung.name.toLowerCase()} is not detectable at any lift up to ${signedPct(c.cap)}${hyp}`
        : `${r.rung.name.toLowerCase()} is detectable only if its true lift is at least ${signedPct(c.mde)}${hyp}`;
    })
    .filter((x): x is string => x !== null);
  const primary = model.power.cells.find(
    (c) =>
      c.metricId === input.decision_rule.primary_metric && c.column === model.recommendation.chosen,
  );
  const zero = primary?.decisionAtZero;
  const wins = model.power.dealWon.find((d) => d.design === chosenDealWonDesign(model));
  const winsLine = wins
    ? wins.earliestMonth === null
      ? ` Wins on new pipeline are not detectable at the hypothesized lift within ${input.power.max_readout_month} months.`
      : ` Wins on new pipeline become detectable at month ${wins.earliestMonth}.`
    : '';
  const zeroLine = zero
    ? ` If the tool does nothing, the pre-agreed rule still says Convert ${pct(zero.convert, 0)} of the time.`
    : '';
  return `On ${team}, by day ${input.proof.window_days} with ${DESIGN_NAMES[model.recommendation.chosen].toLowerCase()}: ${need.join('; ')}.${winsLine}${zeroLine}${s.detectable.length === 0 ? ' No compared rung has an MDE at or below its hypothesized lift.' : ''}`;
}

function scenarioSection(model: CharterModel): string {
  const input = model.input;
  const label = scenarioLabel(model);
  const v = model.velocity;
  const wb = model.windowBaseline;
  const lines: string[] = [];
  lines.push(`#### ${input.id} (${label}): ${input.title}`);
  lines.push('');
  lines.push(
    'Arithmetic on the inputs (ASSUMPTION inputs, closed form, not a simulation, not MEASURED):',
  );
  lines.push('');
  lines.push('| Item | Value |');
  lines.push('|---|---|');
  const factors = v.levers
    .filter((l) => Math.abs(l.factor - 1) > 1e-12)
    .map((l) => `${l.name.toLowerCase()} x ${num(l.factor, 4)}`);
  lines.push(
    `| Velocity ratio, target over baseline${factors.length ? ` (${factors.join(', ')})` : ''} | ${num(v.ratio, 4)} |`,
  );
  for (const l of v.levers) {
    if (Math.abs(l.factor - 1) > 1e-12)
      lines.push(
        `| ... ${l.name.toLowerCase()}: inside ${input.proof.window_days} days | ${l.observability} |`,
      );
  }
  const wLine = (name: string, x: typeof wb): void => {
    lines.push(
      `| Window check, ${name} median cycle ${num(x.medianDays / 30.4375, 1)} months: deal opened on day 1 closes by day ${input.proof.window_days} | ${pct(x.shareOpenedDay1Closing)} |`,
    );
    lines.push(
      `| ... deals opened in the window that close inside it | ${pct(x.shareNewClosingInWindow)} |`,
    );
    lines.push(
      `| ... day-0 pipeline that closes inside the window | ${pct(x.shareInFlightClosingInWindow)} |`,
    );
    lines.push(
      `| ... window closes that come from day-0 pipeline | ${pct(x.shareOfWindowClosesFromInFlight)} |`,
    );
  };
  wLine('baseline', wb);
  if (model.windowTarget) wLine('target', model.windowTarget);
  lines.push('');
  lines.push(
    `Power at the day-${input.proof.window_days} readout (simulated columns MEASURED: seed ${model.power.seed}, ${groupDigits(model.power.runs)} runs per evaluation, ${groupDigits(input.population.accounts)} accounts, ${groupDigits(input.population.sellers)} sellers, seller ICC ${num(input.design.seller_icc, 3)} at ${model.power.iccMetric}, seller multiplier SD ${num(model.power.sellerSd, 3)} held fixed for every rung). Minimum detectable relative lift (MDE) at ${Math.round(100 * input.power.target_power)}% power, two-sided alpha ${input.power.alpha}; a rung is detectable only if its true lift is at least its MDE:`,
  );
  lines.push('');
  lines.push(
    '| Metric | Outcome | Baseline per account | Hypothesized lift (ASSUMPTION) | Within seller | Seller clusters | Stepped rollout | No clustering, simulated | No clustering, closed form (not MEASURED) |',
  );
  lines.push('|---|---|---|---|---|---|---|---|---|');
  const metrics = [...new Set(model.power.cells.map((c) => c.metricId))];
  for (const m of metrics) {
    const cell = (col: string) =>
      model.power.cells.find((c) => c.metricId === m && c.column === col);
    const any = cell('reference') ?? cell('within_seller')!;
    const base =
      any.outcome === 'binary'
        ? pct(any.baseline, 1)
        : num(any.baseline, any.baseline < 0.1 ? 4 : 2);
    const cols = (['within_seller', 'seller_cluster', 'stepped', 'reference'] as const).map(
      (col) => {
        const c = cell(col);
        return !c || !c.applicable ? 'n/a' : mdeText(c.mde, c.cap);
      },
    );
    const ref = cell('reference');
    const cf = ref && ref.applicable ? mdeText(ref.closedFormMde, ref.cap) : 'n/a';
    const hyp = any.hypothesizedLift === null ? 'n/a' : signedPct(any.hypothesizedLift);
    lines.push(`| ${m} | ${any.outcome} | ${base} | ${hyp} | ${cols.join(' | ')} | ${cf} |`);
  }
  lines.push('');
  lines.push(
    'Simulated power at the hypothesized lift (MEASURED), and the verdict under the chosen design:',
  );
  lines.push('');
  lines.push(
    `| Metric | Hypothesized lift | Within seller | Seller clusters | Stepped rollout | Verdict (${DESIGN_NAMES[model.recommendation.chosen]}) |`,
  );
  lines.push('|---|---|---|---|---|---|');
  for (const row of model.ladder.filter(
    (r) => r.rung.comparable_to_control && r.rung.kind === 'standard',
  )) {
    const p = (col: string): string => {
      const c = model.power.cells.find((x) => x.metricId === row.rung.id && x.column === col);
      return !c || !c.applicable || c.powerAtHypothesis === null
        ? 'n/a'
        : pct(c.powerAtHypothesis, 1);
    };
    const chosen = model.power.cells.find(
      (x) => x.metricId === row.rung.id && x.column === model.recommendation.chosen,
    );
    lines.push(
      `| ${row.rung.id} | ${row.hypothesizedLift === null ? 'n/a' : signedPct(row.hypothesizedLift)} | ${p('within_seller')} | ${p('seller_cluster')} | ${p('stepped')} | ${chosen ? mdeVerdict(chosen.mde, chosen.cap, row.hypothesizedLift) : 'n/a'} |`,
    );
  }
  const primary = input.decision_rule.primary_metric;
  const prim = (['within_seller', 'seller_cluster', 'stepped'] as const)
    .map((d) => model.power.cells.find((c) => c.metricId === primary && c.column === d))
    .filter((c): c is NonNullable<typeof c> => c !== undefined && c.applicable);
  if (prim.length) {
    lines.push('');
    lines.push(
      `What the decision rule does (MEASURED by simulation of the pinned estimator and interval; no guardrail or kill criterion firing). Share of runs that end Convert / Extend / Stop on ${primary}:`,
    );
    lines.push('');
    lines.push('| Design | True lift 0 | True lift = hypothesized |');
    lines.push('|---|---|---|');
    for (const c of prim)
      lines.push(
        `| ${DESIGN_NAMES[c.column as keyof typeof DESIGN_NAMES]} | ${oc(c.decisionAtZero)} | ${oc(c.decisionAtHypothesis)} |`,
      );
  }
  if (model.power.dealWon.length) {
    lines.push('');
    lines.push(
      `New-pipeline wins (MEASURED): earliest readout month with ${Math.round(100 * input.power.target_power)}% power at the hypothesized lift, searched up to month ${input.power.max_readout_month}. The hypothesis is the target funnel's wins by that month over the baseline's${model.power.dealWon[0]?.liftVaries ? ', so it changes with the month (a target cycle is set)' : ''}.`,
    );
    lines.push('');
    lines.push(
      `| Metric | Design | Hypothesized lift then | Earliest month | Power then (or at month ${input.power.max_readout_month}) | Wins per account by then | MDE if read at month ${model.power.dealWon[0]?.referenceMonth ?? ''} | Hypothesized lift at that month |`,
    );
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const d of model.power.dealWon) {
      lines.push(
        `| ${d.metricId} | ${DESIGN_NAMES[d.design]} | ${d.hypothesizedLift === null ? 'n/a' : signedPct(d.hypothesizedLift)} | ${d.earliestMonth === null ? 'none' : `month ${d.earliestMonth}`} | ${d.powerAtMonth === null ? 'n/a' : pct(d.powerAtMonth, 1)} | ${d.baselineAtMonth === null ? 'n/a' : num(d.baselineAtMonth, 4)} | ${mdeText(d.mdeAtReferenceMonth, d.capAtReferenceMonth)} | ${d.liftAtReferenceMonth === null ? 'n/a' : signedPct(d.liftAtReferenceMonth)} |`,
      );
    }
  }
  lines.push('');
  const rec = model.recommendation;
  lines.push(
    `Design the rules recommend: ${DESIGN_NAMES[rec.recommended]}. New-pipeline win timing is read under ${DESIGN_NAMES[chosenDealWonDesign(model)]}.`,
  );
  lines.push('');
  return lines.join('\n');
}

export function resultsBlock(
  models: CharterModel[],
  checks: ClosedFormCheck[],
  nullEffect: NullEffectPanel,
): string {
  const out: string[] = [START];
  out.push('### In plain English');
  out.push('');
  for (const m of models) out.push(`- ${plainSummary(m)}`);
  out.push(
    '- Every number below describes made-up inputs (ASSUMPTION, on SYNTHETIC teams), not any real team or product.',
  );
  out.push('');
  out.push('### Power and minimum detectable effect');
  out.push('');
  out.push(
    'Simulation outputs are MEASURED: produced by `npm run results` from the committed scenarios with the seeds shown. Closed-form columns and the arithmetic tables are not MEASURED; they are formulas applied to the inputs. The inputs are ASSUMPTION (and SYNTHETIC where labeled), so these numbers describe the inputs, not any real team or product. Lifts are relative and on the window scale. "Not detectable" means the MDE is above the search cap.',
  );
  out.push('');
  for (const m of models) out.push(scenarioSection(m));
  out.push(
    '### Simulation against closed form (no clustering; simulated power MEASURED, closed form is arithmetic)',
  );
  out.push('');
  out.push(
    `Complete randomization of accounts, two-sided Wald z test, alpha 0.05, seed ${CHECK_SEED}, ${groupDigits(CHECK_RUNS)} runs each. The tests require agreement within 0.03.`,
  );
  out.push('');
  out.push(
    '| Outcome | Baseline | Lift | Accounts per arm | Simulated power | Closed form | Difference |',
  );
  out.push('|---|---|---|---|---|---|---|');
  for (const c of checks) {
    const base =
      c.outcome === 'binary'
        ? pct(c.baseline, 0)
        : `${num(c.baseline, 2)}${c.overdispersion ? ` (NB k=${c.overdispersion})` : ''}`;
    out.push(
      `| ${c.outcome} | ${base} | ${signedPct(c.lift)} | ${c.nPerArm} | ${pct(c.simulated, 1)} | ${pct(c.closedForm, 1)} | ${(100 * (c.simulated - c.closedForm)).toFixed(1)} pp |`,
    );
  }
  out.push('');
  out.push('### Null-effect panel');
  out.push('');
  if (nullEffect.status === 'imported') {
    const d = nullEffect.data;
    const def =
      typeof d.params['interval_definition'] === 'string'
        ? d.params['interval_definition']
        : 'not defined by the producer';
    const u = nullEffect.unit;
    const p = nullEffect.provenance;
    out.push(
      `SYNTHETIC, imported from backcast commit ${p.producer_git_sha ?? 'unknown'} (\`${p.producer_path}\`, sha256 ${p.file_sha256}; generator ${d.generator_git_sha}, seed ${d.seed}): when the true effect is 0, naive touched versus untouched reports an average ${u === 'relative' ? 'relative lift' : 'win-rate difference'} of ${fmtLift(d.naive_touched_vs_untouched_lift, u)} (${liftMeaning(u)}, as the producer's \`params.lift_unit\` states); range ${fmtLift(d.ci_low, u)} to ${fmtLift(d.ci_high, u)} (${def}); ${groupDigits(d.n_accounts)} accounts, ${groupDigits(d.n_runs)} runs.`,
    );
  } else {
    out.push(`Result pending import from backcast (${nullEffect.reason}).`);
  }
  out.push(END);
  return out.join('\n');
}
