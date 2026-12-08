# Method

Every number on a charter comes from the inputs on that charter. The inputs are ASSUMPTION (and SYNTHETIC where labeled). This page says how each number is computed. Code references are to `src/model/`.

## Inputs (`schema.ts`)

A scenario is YAML or JSON validated twice: by `schemas/charter.schema.json` (shape) and by `validateCharterInput()` (shape plus cross-field rules: unique ids, the primary metric must be a rung compared against control, segment shares sum to 1, at least two accounts per seller, SYNTHETIC ids for synthetic scenarios). A test feeds the same broken inputs to both validators. Fields left out take the documented defaults in `DEFAULTS`; the charter lists every defaulted field.

## Velocity decomposition (`velocity.ts`)

Velocity = opportunities x win rate x average deal size / cycle length. The ratio of target to baseline velocity is the product of the four lever factors (cycle enters inverted). Each lever is tagged by how much of its effect can show inside the window:

- opportunities: counted as they are created, so always observable;
- win rate and realized deal size: the share of deals opened in the window that also close inside it (from the window check below);
- cycle length: the chance that a deal opened on day 1 has closed by the last day, because a median is readable only once half of the deals have closed.

A lever is "observable" if that share is at least `OBSERVABLE_SHARE`, "partly observable" if at least `PARTLY_OBSERVABLE_SHARE`, and "not observable" otherwise. The thresholds are ASSUMPTION and printed on the charter. A unit test reproduces the illustrative velocity example: (25/21) x (7/5) = 1.6667 to four decimals.

## Window check (`window.ts`)

Cycle length T is lognormal with the given median and log standard deviation. Opportunities arrive at a constant rate, so day-0 pipeline has the stationary age distribution. With w the window length:

- a deal opened on day 1 closes inside the window with probability P(T <= w);
- deals opened uniformly in the window close inside it with probability E[min(T, w)] / w;
- day-0 in-flight deals close inside the window with probability E[min(T, w)] / E[T];
- the share of window closes that come from day-0 pipeline follows from the two rates.

E[min(T, w)] has a closed form for the lognormal. A test checks every quantity against a seeded Monte Carlo run.

## Ladder (`ladder.ts`)

Six rungs: workflow run, evidence opened, used with the customer, executive meeting held, opportunity created or advanced, deal won. Each rung has a window, a source of truth, an outcome type (binary or count), a flag for whether it is compared against control, and a pre-agreed conversion to the next rung. Multiplying conversions down the ladder to revenue per won deal gives a projected revenue per unit of each rung, labeled projected, not realized. The first rungs (workflow runs, evidence opened) exist only for treated accounts and are not compared against control.

The deal-won rung on new pipeline is special: its day-T baseline is opportunities opened in the window x win rate x the share of those deals closed by day T (`shareClosedByDay` in `window.ts`). Its power is searched month by month up to `max_readout_month` for the earliest month with target power at the hypothesized win-rate lift.

## Power and MDE (`power.ts`, `charter.ts`)

Accounts are dealt to sellers in equal blocks. Seller clustering enters as a seller-level random effect with intraclass correlation (ICC):

- binary outcomes: each seller's probability is Beta with mean equal to the baseline and a + b = 1/ICC - 1, so the ICC on the probability scale equals the stated ICC;
- counts: each seller's mean is the baseline times a Gamma multiplier with mean 1 and variance v. With optional negative binomial overdispersion k, Var(Y) = lam + lam^2 v + lam^2 (1 + v) / k and Cov within seller = lam^2 v; v is solved so that Cov / Var equals the ICC (`sellerVarianceForIcc`).

Treatment multiplies the account's mean (or probability, capped below 1) by (1 + lift). Each design is analyzed the way it would be at readout:

| Design | Randomization | Analysis |
|---|---|---|
| reference (no clustering) | accounts, complete | difference in means, Wald z |
| within seller | accounts, stratified by seller | stratified difference in means, pooled within-stratum variance, z |
| seller clusters | sellers | two-sample t on seller means, df = sellers - 2 |
| stepped rollout | sellers in P + 1 groups; group g starts at period g; the last group starts after the window | two-way fixed effects (seller, period) on seller-period means, t with df = (S - 1)(P - 1) - 1 |

Power is the share of runs that reject at two-sided alpha. The MDE is the smallest relative lift with power at or above the target, found by bisection to a tolerance of `MDE_TOLERANCE`, up to the cap `max_lift` (for binary outcomes also 1/p0 - 1). Draws are reused across lifts (common random numbers), so the power curve seen by the bisection is smooth in the lift. The RNG is xoshiro128** seeded through splitmix32 from the seed, a hash of the cell name, and the run index; nothing uses `Math.random`, and a test checks that.

Why not a closed form: with a few dozen sellers a cluster test has few degrees of freedom and a t reference that the normal approximation misses; the design effect 1 + (m - 1) ICC assumes many equal clusters and a simple analysis; and the stratified and stepped analyses have no simple formula. In the unclustered case there is a closed form (Wald z with the binary or Poisson or negative binomial variance), and the tests require the simulation to match it within 0.03. The results block reports that comparison.

## Design recommender (`design.ts`)

Rules, printed in the charter annex:

1. If the inputs say a seller-level holdout is not acceptable, designs that leave a seller without the tool are excluded.
2. If spillover risk is rated high and a design without within-seller spillover detects the hypothesized lift on the primary metric, take the one with the smallest MDE.
3. Otherwise, if randomizing within seller detects the hypothesized lift, take it (every seller stays equipped).
4. Otherwise take the detectable design with the smallest MDE.
5. Otherwise take the design with the smallest MDE and say plainly that the hypothesized lift is not detectable by day 90.
6. An explicit `design.choice` in the inputs is honored, with a note if it differs from the rules.

Spillover is written down in both directions (shared knowledge biases toward zero; shifted attention biases upward) with its diagnostic: control-account activity in the window against the same accounts over the prior window.

## Fiscal-calendar check (`fiscal.ts`)

Quarter ends are computed from the fiscal-year start month. A window straddles a quarter end when one falls between day 0 and the last day; the check reports the day number and suggests the first day 0 that keeps the whole window clear of quarter ends (and of the pull-forward days before them).

## Assignment and balance (`assign.ts`)

Inside each stratum (seller, or seller and segment) accounts are sorted by id, shuffled with a seeded RNG, and the first half goes to treatment; when a stratum has an odd count, a seeded coin decides which arm gets the extra account. Seller clusters shuffle sellers; the stepped design deals sellers into P + 1 groups with start days. The assignment id is a hash of the input file's sha256, the seed, and the options, so the same list and seed always give the same file regardless of row order. The balance table reports the standardized mean difference on pre-period pipeline (flag above `SMD_FLAG`) and segment shares (flag above `SHARE_FLAG_PP` percentage points).

## Decision rule (`decision.ts`)

Applied to a filled readout in this order: any kill criterion met means Stop; any guardrail breached means Extend if an extension is left, otherwise Stop; the primary metric's lift at or above the convert bar with the interval's lower bound above zero means Convert; at or above the extend bar means Extend if an extension is left; otherwise Stop. A readout whose metric-set fingerprint, primary metric, or metric list differs from the charter is rejected before the rule runs.

## Null-effect panel (`nullEffect.ts`, `src/node/importNullEffect.ts`)

`npm run import` reads `exports/null_effect.json` from a commit of the sibling repository `backcast` (`git show <sha>:exports/null_effect.json`), validates it against `schemas/null_effect.schema.json` and the TypeScript validator, and copies the bytes unchanged into `data/SYNTHETIC/null_effect.json` with a provenance stamp (producer repo, producer git SHA, file sha256, import time). The panel shows the number only if the stamp's sha256 matches the file; otherwise it says "pending import". The FIXTURE in `data/FIXTURE/` exists for tests and is never shown as a result. The lift is read as a relative fraction (0.2 means +20%).
