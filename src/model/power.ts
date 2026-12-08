// Power and minimum detectable effect (MDE) by seeded simulation.
//
// Accounts are nested in sellers. Outcomes are binary (did the account reach the rung inside
// the window) or counts (how many times). Seller clustering enters as a seller-level random
// effect with a given intraclass correlation (ICC). Each design is analyzed the way it would be
// analyzed at readout:
//   account         complete randomization of accounts, Wald z test (reference design; this is
//                   the case with a closed form, and the tests compare against it)
//   within_seller   randomization stratified by seller, stratified difference in means with the
//                   pooled within-stratum variance, z test
//   seller_cluster  sellers randomized, two-sample t test on seller means, df = sellers - 2
//   stepped         sellers cross from control to treatment in equal groups at the start of each
//                   period; the last group starts after the window (month 4 for a 90-day proof);
//                   two-way fixed effects (seller and period) on seller-period means, t test
// The same uniforms are reused across effect sizes (common random numbers), so the bisection
// that finds the MDE sees a power curve that is monotone up to the test statistic.

import { normCdf, normInv, tInv } from './stats.ts';
import { Rng, hashString, poissonInv } from './rng.ts';
import type { Outcome } from './schema.ts';

export type SimDesign = 'account' | 'within_seller' | 'seller_cluster' | 'stepped';

export interface PowerSpec {
  outcome: Outcome;
  /** Probability (binary) or mean count (count) per account over the measurement window. */
  baseline: number;
  accounts: number;
  sellers: number;
  /** Seller-level ICC: on the outcome scale for counts, on the probability scale for binary. */
  icc: number;
  /** Negative binomial size k for account-level overdispersion of counts; null for Poisson. */
  overdispersion: number | null;
  design: SimDesign;
  /** Two-sided significance level. */
  alpha: number;
  /** Periods inside the window for the stepped design. */
  periods: number;
}

export interface PowerEstimate {
  power: number;
  /** Monte Carlo standard error of the power estimate. */
  mcse: number;
  runs: number;
}

/** Closed-form power of the two-sided Wald z test for complete randomization, n per arm. */
export function closedFormPower(
  outcome: Outcome,
  baseline: number,
  lift: number,
  nPerArm: number,
  alpha: number,
  overdispersion: number | null = null,
): number {
  const m0 = baseline;
  const m1 = outcome === 'binary' ? Math.min(1, baseline * (1 + lift)) : baseline * (1 + lift);
  const v = (m: number): number =>
    outcome === 'binary' ? m * (1 - m) : m + (overdispersion ? (m * m) / overdispersion : 0);
  const se = Math.sqrt((v(m0) + v(m1)) / nPerArm);
  const z = normInv(1 - alpha / 2);
  const d = Math.abs(m1 - m0) / se;
  return normCdf(d - z) + normCdf(-d - z);
}

/** Variance of the seller random effect implied by an ICC (see docs/METHOD.md). */
export function sellerVarianceForIcc(
  outcome: Outcome,
  baseline: number,
  icc: number,
  overdispersion: number | null,
): number {
  if (icc <= 0) return 0;
  if (outcome === 'binary') return icc; // Beta-distributed seller probability, ICC = 1/(a+b+1).
  const lam = baseline;
  const k = overdispersion;
  // Seller multiplier u ~ Gamma(mean 1, variance v). Total variance of a count:
  // lam + lam^2 v + (k ? lam^2 (1 + v) / k : 0). Covariance within seller: lam^2 v.
  const within = lam + (k ? (lam * lam) / k : 0);
  const denom = lam * lam * (1 - icc * (1 + (k ? 1 / k : 0)));
  if (denom <= 0) throw new Error('ICC too large for this overdispersion');
  return (icc * within) / denom;
}

interface Layout {
  sellerOf: Int32Array;
  sellerStart: Int32Array;
  sellerSize: Int32Array;
}

function layout(accounts: number, sellers: number): Layout {
  const sellerOf = new Int32Array(accounts);
  const sellerStart = new Int32Array(sellers);
  const sellerSize = new Int32Array(sellers);
  const base = Math.floor(accounts / sellers);
  const extra = accounts % sellers;
  let i = 0;
  for (let s = 0; s < sellers; s++) {
    sellerStart[s] = i;
    const size = base + (s < extra ? 1 : 0);
    sellerSize[s] = size;
    for (let j = 0; j < size; j++) sellerOf[i++] = s;
  }
  return { sellerOf, sellerStart, sellerSize };
}

/** Pre-drawn randomness for one run; independent of the effect size. */
interface RunDraws {
  sellerMult: Float64Array; // count: multiplier on the mean; binary: seller probability
  accountMult: Float64Array; // count overdispersion multiplier (1 when Poisson)
  treated: Uint8Array; // account-level arm (account, within_seller, seller_cluster)
  sellerGroup: Int32Array; // stepped: period at which the seller starts treatment
  u: Float64Array; // outcome uniforms, accounts x periods
}

function drawRun(spec: PowerSpec, lay: Layout, rng: Rng, sellerVar: number): RunDraws {
  const { accounts, sellers, outcome, baseline, overdispersion, design } = spec;
  const periods = design === 'stepped' ? spec.periods : 1;
  const sellerMult = new Float64Array(sellers);
  for (let s = 0; s < sellers; s++) {
    if (outcome === 'binary') {
      if (sellerVar > 0) {
        const t = 1 / sellerVar - 1;
        sellerMult[s] = rng.beta(baseline * t, (1 - baseline) * t);
      } else sellerMult[s] = baseline;
    } else {
      sellerMult[s] = sellerVar > 0 ? rng.gamma(1 / sellerVar, sellerVar) : 1;
    }
  }
  const accountMult = new Float64Array(accounts);
  for (let i = 0; i < accounts; i++) {
    accountMult[i] =
      outcome === 'count' && overdispersion ? rng.gamma(overdispersion, 1 / overdispersion) : 1;
  }
  const treated = new Uint8Array(accounts);
  const sellerGroup = new Int32Array(sellers);
  if (design === 'account') {
    const idx = Array.from({ length: accounts }, (_, i) => i);
    rng.shuffle(idx);
    const nT = Math.floor(accounts / 2);
    for (let j = 0; j < nT; j++) treated[idx[j]!] = 1;
  } else if (design === 'within_seller') {
    for (let s = 0; s < sellers; s++) {
      const start = lay.sellerStart[s]!;
      const size = lay.sellerSize[s]!;
      const idx = Array.from({ length: size }, (_, j) => start + j);
      rng.shuffle(idx);
      let nT = Math.floor(size / 2);
      if (size % 2 === 1 && rng.uniform() < 0.5) nT += 1;
      for (let j = 0; j < nT; j++) treated[idx[j]!] = 1;
    }
  } else if (design === 'seller_cluster') {
    const idx = Array.from({ length: sellers }, (_, s) => s);
    rng.shuffle(idx);
    let nT = Math.floor(sellers / 2);
    if (sellers % 2 === 1 && rng.uniform() < 0.5) nT += 1;
    const sellerTreated = new Uint8Array(sellers);
    for (let j = 0; j < nT; j++) sellerTreated[idx[j]!] = 1;
    for (let i = 0; i < accounts; i++) treated[i] = sellerTreated[lay.sellerOf[i]!]!;
  } else {
    // stepped: groups 0..periods; group g starts at period g; group `periods` starts after.
    const idx = Array.from({ length: sellers }, (_, s) => s);
    rng.shuffle(idx);
    const groups = periods + 1;
    for (let j = 0; j < sellers; j++) sellerGroup[idx[j]!] = j % groups;
  }
  const u = new Float64Array(accounts * periods);
  for (let j = 0; j < u.length; j++) u[j] = rng.uniform();
  return { sellerMult, accountMult, treated, sellerGroup, u };
}

function outcomeValue(
  spec: PowerSpec,
  draws: RunDraws,
  i: number,
  s: number,
  period: number,
  periods: number,
  isTreated: boolean,
  lift: number,
): number {
  const uu = draws.u[i * periods + period]!;
  if (spec.outcome === 'binary') {
    let p = draws.sellerMult[s]!;
    if (periods > 1) p = 1 - Math.pow(1 - p, 1 / periods);
    if (isTreated) p = Math.min(1, p * (1 + lift));
    return uu < p ? 1 : 0;
  }
  let lam = (spec.baseline * draws.sellerMult[s]! * draws.accountMult[i]!) / periods;
  if (isTreated) lam *= 1 + lift;
  return poissonInv(uu, lam);
}

/** Returns true when the run's test rejects the null at level alpha. */
function analyzeRun(
  spec: PowerSpec,
  lay: Layout,
  draws: RunDraws,
  lift: number,
  crit: { z: number; tCluster: number; tStepped: number },
): boolean {
  const { accounts, sellers, design } = spec;
  if (design === 'account') {
    let n1 = 0,
      s1 = 0,
      q1 = 0,
      n0 = 0,
      s0 = 0,
      q0 = 0;
    for (let i = 0; i < accounts; i++) {
      const t = draws.treated[i] === 1;
      const y = outcomeValue(spec, draws, i, lay.sellerOf[i]!, 0, 1, t, lift);
      if (t) {
        n1++;
        s1 += y;
        q1 += y * y;
      } else {
        n0++;
        s0 += y;
        q0 += y * y;
      }
    }
    const m1 = s1 / n1;
    const m0 = s0 / n0;
    const v1 = (q1 - n1 * m1 * m1) / (n1 - 1);
    const v0 = (q0 - n0 * m0 * m0) / (n0 - 1);
    const se = Math.sqrt(v1 / n1 + v0 / n0);
    const d = m1 - m0;
    if (!(se > 0)) return d !== 0;
    return Math.abs(d / se) > crit.z;
  }
  if (design === 'within_seller') {
    let est = 0;
    let ssw = 0;
    let varFactor = 0;
    for (let s = 0; s < sellers; s++) {
      const start = lay.sellerStart[s]!;
      const size = lay.sellerSize[s]!;
      let n1 = 0,
        s1 = 0,
        q1 = 0,
        n0 = 0,
        s0 = 0,
        q0 = 0;
      for (let j = 0; j < size; j++) {
        const i = start + j;
        const t = draws.treated[i] === 1;
        const y = outcomeValue(spec, draws, i, s, 0, 1, t, lift);
        if (t) {
          n1++;
          s1 += y;
          q1 += y * y;
        } else {
          n0++;
          s0 += y;
          q0 += y * y;
        }
      }
      const w = size / accounts;
      est += w * (s1 / n1 - s0 / n0);
      ssw += q1 - (s1 * s1) / n1 + (q0 - (s0 * s0) / n0);
      varFactor += w * w * (1 / n1 + 1 / n0);
    }
    const sigma2 = ssw / (accounts - 2 * sellers);
    const se = Math.sqrt(sigma2 * varFactor);
    if (!(se > 0)) return est !== 0;
    return Math.abs(est / se) > crit.z;
  }
  if (design === 'seller_cluster') {
    let n1 = 0,
      s1 = 0,
      q1 = 0,
      n0 = 0,
      s0 = 0,
      q0 = 0;
    for (let s = 0; s < sellers; s++) {
      const start = lay.sellerStart[s]!;
      const size = lay.sellerSize[s]!;
      const t = draws.treated[start] === 1;
      let sum = 0;
      for (let j = 0; j < size; j++) sum += outcomeValue(spec, draws, start + j, s, 0, 1, t, lift);
      const m = sum / size;
      if (t) {
        n1++;
        s1 += m;
        q1 += m * m;
      } else {
        n0++;
        s0 += m;
        q0 += m * m;
      }
    }
    const m1 = s1 / n1;
    const m0 = s0 / n0;
    const pooled = (q1 - n1 * m1 * m1 + (q0 - n0 * m0 * m0)) / (n1 + n0 - 2);
    const se = Math.sqrt(pooled * (1 / n1 + 1 / n0));
    const d = m1 - m0;
    if (!(se > 0)) return d !== 0;
    return Math.abs(d / se) > crit.tCluster;
  }
  // stepped: two-way fixed effects on the seller x period table of means.
  const P = spec.periods;
  const S = sellers;
  const y = new Float64Array(S * P);
  const x = new Float64Array(S * P);
  for (let s = 0; s < S; s++) {
    const start = lay.sellerStart[s]!;
    const size = lay.sellerSize[s]!;
    const g = draws.sellerGroup[s]!;
    for (let p = 0; p < P; p++) {
      const t = p >= g;
      let sum = 0;
      for (let j = 0; j < size; j++) sum += outcomeValue(spec, draws, start + j, s, p, P, t, lift);
      y[s * P + p] = sum / size;
      x[s * P + p] = t ? 1 : 0;
    }
  }
  const demean = (a: Float64Array): Float64Array => {
    const rowM = new Float64Array(S);
    const colM = new Float64Array(P);
    let all = 0;
    for (let s = 0; s < S; s++)
      for (let p = 0; p < P; p++) {
        const v = a[s * P + p]!;
        rowM[s] = rowM[s]! + v / P;
        colM[p] = colM[p]! + v / S;
        all += v / (S * P);
      }
    const out = new Float64Array(S * P);
    for (let s = 0; s < S; s++)
      for (let p = 0; p < P; p++) out[s * P + p] = a[s * P + p]! - rowM[s]! - colM[p]! + all;
    return out;
  };
  const xt = demean(x);
  const yt = demean(y);
  let sxx = 0;
  let sxy = 0;
  for (let j = 0; j < S * P; j++) {
    sxx += xt[j]! * xt[j]!;
    sxy += xt[j]! * yt[j]!;
  }
  if (!(sxx > 0)) return false;
  const theta = sxy / sxx;
  let sse = 0;
  for (let j = 0; j < S * P; j++) sse += (yt[j]! - theta * xt[j]!) ** 2;
  const df = (S - 1) * (P - 1) - 1;
  const se = Math.sqrt(sse / df / sxx);
  if (!(se > 0)) return theta !== 0;
  return Math.abs(theta / se) > crit.tStepped;
}

/** Check a spec can be simulated; returns a reason when it cannot. */
export function specProblem(spec: PowerSpec): string | null {
  if (!(spec.baseline > 0)) return 'baseline must be positive';
  if (spec.outcome === 'binary' && !(spec.baseline < 1)) return 'binary baseline must be below 1';
  if (spec.accounts < 2 * spec.sellers && spec.design !== 'account')
    return 'needs at least two accounts per seller';
  if (spec.design === 'within_seller' && spec.accounts - 2 * spec.sellers < 1)
    return 'needs more than two accounts per seller on average';
  if (spec.design === 'seller_cluster' && spec.sellers < 4) return 'needs at least four sellers';
  if (spec.design === 'stepped') {
    if (spec.periods < 2) return 'needs at least two periods';
    if (spec.sellers < spec.periods + 1) return 'needs at least one seller per step';
    if ((spec.sellers - 1) * (spec.periods - 1) - 1 < 1) return 'too few sellers for the model';
  }
  return null;
}

/** Upper bound on cached uniforms (runs x accounts x periods) before caching is skipped. */
export const MAX_CACHED_DRAWS = 12_000_000;

/**
 * A seeded simulator for one spec. Draws that do not depend on the effect size (seller effects,
 * overdispersion, assignment, outcome uniforms) are cached per run, so evaluating many effect
 * sizes costs one draw pass plus one analysis pass per effect size.
 */
export class Simulator {
  readonly spec: PowerSpec;
  readonly runs: number;
  private readonly seed: number;
  private readonly streamId: number;
  private readonly lay: Layout;
  private readonly sellerVar: number;
  private readonly crit: { z: number; tCluster: number; tStepped: number };
  private readonly cache: (RunDraws | undefined)[] | null;

  constructor(spec: PowerSpec, runs: number, seed: number, stream = 'power') {
    const problem = specProblem(spec);
    if (problem) throw new Error(`cannot simulate: ${problem}`);
    this.spec = spec;
    this.runs = runs;
    this.seed = seed;
    this.streamId = hashString(`${stream}|${spec.design}|${spec.outcome}`);
    this.lay = layout(spec.accounts, spec.sellers);
    this.sellerVar = sellerVarianceForIcc(
      spec.outcome,
      spec.baseline,
      spec.icc,
      spec.overdispersion,
    );
    this.crit = {
      z: normInv(1 - spec.alpha / 2),
      tCluster: spec.design === 'seller_cluster' ? tInv(1 - spec.alpha / 2, spec.sellers - 2) : 0,
      tStepped:
        spec.design === 'stepped'
          ? tInv(1 - spec.alpha / 2, (spec.sellers - 1) * (spec.periods - 1) - 1)
          : 0,
    };
    const periods = spec.design === 'stepped' ? spec.periods : 1;
    this.cache = runs * spec.accounts * periods <= MAX_CACHED_DRAWS ? new Array(runs) : null;
  }

  private draws(r: number): RunDraws {
    const hit = this.cache?.[r];
    if (hit) return hit;
    const d = drawRun(this.spec, this.lay, new Rng(this.seed, this.streamId, r), this.sellerVar);
    if (this.cache) this.cache[r] = d;
    return d;
  }

  power(lift: number): PowerEstimate {
    let rejections = 0;
    for (let r = 0; r < this.runs; r++) {
      if (analyzeRun(this.spec, this.lay, this.draws(r), lift, this.crit)) rejections++;
    }
    const power = rejections / this.runs;
    return { power, mcse: Math.sqrt((power * (1 - power)) / this.runs), runs: this.runs };
  }
}

/** Simulated power at a relative lift. Deterministic in (spec, lift, runs, seed, stream). */
export function simulatePower(
  spec: PowerSpec,
  lift: number,
  runs: number,
  seed: number,
  stream = 'power',
): PowerEstimate {
  return new Simulator(spec, runs, seed, stream).power(lift);
}

export interface MdeResult {
  /** Smallest relative lift with simulated power at or above the target; null if above the cap. */
  mde: number | null;
  powerAtMde: number | null;
  /** Largest lift searched (the cap). For binary outcomes the cap also keeps p below 1. */
  cap: number;
  runs: number;
  seed: number;
}

/** Bisection on the relative lift, with common random numbers across evaluations. */
export function findMde(
  spec: PowerSpec,
  opts: { targetPower: number; runs: number; seed: number; maxLift: number; tolerance?: number },
  stream = 'mde',
): MdeResult {
  return findMdeWith(new Simulator(spec, opts.runs, opts.seed, stream), opts);
}

/** Bisection using an existing simulator (so its cached draws are reused). */
export function findMdeWith(
  sim: Simulator,
  opts: { targetPower: number; runs: number; seed: number; maxLift: number; tolerance?: number },
): MdeResult {
  const spec = sim.spec;
  const tol = opts.tolerance ?? 0.005;
  const cap =
    spec.outcome === 'binary' ? Math.min(opts.maxLift, 1 / spec.baseline - 1) : opts.maxLift;
  const at = (lift: number): number => sim.power(lift).power;
  const pCap = at(cap);
  if (pCap < opts.targetPower)
    return { mde: null, powerAtMde: null, cap, runs: opts.runs, seed: opts.seed };
  let lo = 0;
  let hi = cap;
  let pHi = pCap;
  while (hi - lo > tol) {
    const mid = (lo + hi) / 2;
    const p = at(mid);
    if (p >= opts.targetPower) {
      hi = mid;
      pHi = p;
    } else lo = mid;
  }
  return { mde: hi, powerAtMde: pHi, cap, runs: opts.runs, seed: opts.seed };
}
