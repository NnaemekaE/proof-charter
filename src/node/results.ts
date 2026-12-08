// The results block shared by RESULTS.md and README.md. Everything here is recomputed from
// committed inputs with fixed seeds, so a test can check the committed block has not drifted.

import { closedFormPower, simulatePower } from '../model/power.ts';
import type { CharterModel } from '../model/charter.ts';
import { DESIGN_NAMES } from '../model/design.ts';
import type { NullEffectPanel } from '../model/nullEffect.ts';
import { groupDigits, mdeText, num, pct, signedPct } from '../charter/format.ts';
import { chosenDealWonDesign } from '../charter/render.ts';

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

function scenarioSection(model: CharterModel): string {
  const input = model.input;
  const label = input.is_synthetic ? 'SYNTHETIC' : 'ASSUMPTION';
  const v = model.velocity;
  const wb = model.windowBaseline;
  const lines: string[] = [];
  lines.push(`#### ${input.id} (${label}): ${input.title}`);
  lines.push('');
  lines.push('Arithmetic on the inputs (ASSUMPTION inputs, closed form, not a simulation):');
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
    `Power at the day-${input.proof.window_days} readout (MEASURED by simulation: seed ${model.power.seed}, ${groupDigits(model.power.runs)} runs per evaluation, ${groupDigits(input.population.accounts)} accounts, ${groupDigits(input.population.sellers)} sellers, seller ICC ${num(input.design.seller_icc, 3)}). Minimum detectable relative lift at ${Math.round(100 * input.power.target_power)}% power, two-sided alpha ${input.power.alpha}:`,
  );
  lines.push('');
  lines.push(
    '| Metric | Outcome | Baseline per account | Hypothesized lift | Within seller | Seller clusters | Stepped rollout | No clustering, simulated | No clustering, closed form |',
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
  if (model.power.dealWon.length) {
    lines.push('');
    lines.push(
      `New-pipeline wins (MEASURED): earliest readout month with ${Math.round(100 * input.power.target_power)}% power at the hypothesized win-rate lift, searched up to month ${input.power.max_readout_month}.`,
    );
    lines.push('');
    lines.push(
      `| Metric | Design | Hypothesized lift | Earliest month | Power then (or at month ${input.power.max_readout_month}) | MDE if read at month ${model.power.dealWon[0]?.referenceMonth ?? ''} |`,
    );
    lines.push('|---|---|---|---|---|---|');
    for (const d of model.power.dealWon) {
      lines.push(
        `| ${d.metricId} | ${DESIGN_NAMES[d.design]} | ${d.hypothesizedLift === null ? 'n/a' : signedPct(d.hypothesizedLift)} | ${d.earliestMonth === null ? 'none' : `month ${d.earliestMonth}`} | ${d.powerAtMonth === null ? 'n/a' : pct(d.powerAtMonth, 1)} | ${mdeText(d.mdeAtReferenceMonth, d.capAtReferenceMonth)} |`,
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
  out.push('### Power and minimum detectable effect');
  out.push('');
  out.push(
    'Simulation outputs are MEASURED: produced by `npm run results` from the committed scenarios with the seeds shown. The inputs are ASSUMPTION (and SYNTHETIC where labeled), so these numbers describe the inputs, not any real team or product. Lifts are relative. "Not detectable" means the MDE is above the search cap.',
  );
  out.push('');
  for (const m of models) out.push(scenarioSection(m));
  out.push('### Simulation against closed form (no clustering, MEASURED)');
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
    out.push(
      `SYNTHETIC, imported from backcast at ${nullEffect.provenance.producer_git_sha ?? 'unknown'} (generator ${d.generator_git_sha}, seed ${d.seed}): when the true effect is 0, naive touched versus untouched lift ${signedPct(d.naive_touched_vs_untouched_lift, 1)} (interval ${signedPct(d.ci_low, 1)} to ${signedPct(d.ci_high, 1)}), ${groupDigits(d.n_accounts)} accounts, ${groupDigits(d.n_runs)} runs.`,
    );
  } else {
    out.push(`pending import: ${nullEffect.reason}.`);
  }
  out.push(END);
  return out.join('\n');
}
