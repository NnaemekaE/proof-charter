# Method

Every number on a charter comes from the inputs on that charter. The inputs are ASSUMPTION (and SYNTHETIC where labeled). This page says how each number is computed. Code references are to `src/model/`.

## Inputs (`schema.ts`)

A scenario is YAML or JSON validated twice: by `schemas/charter.schema.json` (shape) and by `validateCharterInput()` (shape plus cross-field rules: unique ids, the primary metric must be a rung compared against control, segment shares sum to 1, at least two accounts per seller, SYNTHETIC ids for synthetic scenarios). A test feeds the same broken inputs to both validators. Fields left out take the documented defaults in `DEFAULTS`; the charter lists every defaulted field.

## Velocity decomposition (`velocity.ts`)

Velocity = opportunities x win rate x average deal size / cycle length. The ratio of target to baseline velocity is the product of the four lever factors (cycle enters inverted). Each lever is tagged by how much of its effect can show inside the window:

- opportunities: counted as they are created, so always observable;
- win rate and realized deal size: the share of deals opened in the window that also close inside it (from the window check below). The lever is "observable" if that share is at least `OBSERVABLE_SHARE`, "partly observable" if at least `PARTLY_OBSERVABLE_SHARE`, and "not observable" otherwise;
- cycle length: a median is readable only once half of the deals have closed, so the median cycle is "observable" only if at least `OBSERVABLE_SHARE` (one half) of the deals opened on day 1 close by the last day, and "not observable" otherwise. The day-1 cohort is used because it has the longest exposure, the most favorable case; below one half the charter names the percentile of cycle length that is readable instead.

The thresholds are ASSUMPTION and printed on the charter. A unit test reproduces the illustrative velocity example: (25/21) x (7/5) = 1.6667 to four decimals.

## Window check (`window.ts`)

Cycle length T is lognormal with the given median and log standard deviation. Opportunities arrive at a constant rate, so day-0 pipeline has the stationary age distribution. With w the window length:

- a deal opened on day 1 closes inside the window with probability P(T <= w);
- deals opened uniformly in the window close inside it with probability E[min(T, w)] / w;
- day-0 in-flight deals close inside the window with probability E[min(T, w)] / E[T];
- the share of window closes that come from day-0 pipeline follows from the two rates.

E[min(T, w)] has a closed form for the lognormal. Tests check each quantity against a seeded Monte Carlo run within a stated tolerance: the day-1 share, the in-window share, the in-flight share, the share of window closes from day-0 pipeline, and `shareClosedByDay` at several days.

## Ladder (`ladder.ts`)

Six rungs: workflow run, evidence opened, used with the customer, executive meeting held, opportunity created or advanced, deal won. Each rung has a window, a source of truth, an outcome type (binary or count), a flag for whether it is compared against control, and a pre-agreed conversion to the next rung. Multiplying conversions down the ladder to revenue per won deal gives a projected revenue per unit of each rung, labeled projected, not realized. The first rungs (workflow runs, evidence opened) exist only for treated accounts and are not compared against control.

The deal-won rung on new pipeline is special: its day-T baseline is opportunities opened in the window x win rate x the share of those deals closed by day T (`shareClosedByDay` in `window.ts`). The hypothesized lift is the full target funnel against the baseline: the target's wins by day T (target opportunities, win rate, and cycle) over the baseline's, minus 1. When the target changes only the win rate, that is the same at every month; when it also sets a shorter cycle, the lift is largest early and shrinks toward the win-rate lift as deals close, so the charter prints the lift at each month it reports. Power is searched month by month up to `max_readout_month` for the earliest month with target power at that month's hypothesized lift (bisection on the month when the lift is fixed, a linear scan when it varies).

Each compared rung's hypothesized lift is a round ASSUMPTION with a one-line `hypothesis_rationale`, set without looking at any MDE. A verdict reads "MDE X; detectable only if the true lift is at least X", and the annex reports simulated power at the hypothesized lift for every design, so no verdict rests on the hypothesis.

## Power and MDE (`power.ts`, `charter.ts`)

Accounts are dealt to sellers in equal blocks. Seller clustering enters as a seller-level random effect. The inputs state one intraclass correlation (ICC) at the primary metric; it is converted once into the relative variance of the seller mean, v, and v is held fixed for every rung and every readout month (the same sellers do not get more or less different because a rung is rarer). The charter prints the reference metric and the implied seller multiplier SD, sqrt(v).

- counts: each seller's mean is the baseline times a Gamma multiplier with mean 1 and variance v. At the reference rung, with optional negative binomial overdispersion k, Var(Y) = lam + lam^2 v + lam^2 (1 + v) / k and Cov within seller = lam^2 v; v is solved so that Cov / Var equals the stated ICC (`sellerVarianceForIcc`);
- binary outcomes: each seller's probability is Beta with mean p and probability-scale ICC v p / (1 - p) (capped at 0.9), which gives the same relative variance v of the seller mean.

Every lift is relative and on the window scale. Treatment multiplies the account's mean (or its window probability, capped at 1) by (1 + lift). In the stepped design a binary rung is read per period: an account-period's outcome is "the event happened in this period", drawn with the per-period probability 1 - (1 - min(1, p (1 + lift)))^(1/P), so an account in one arm for the whole window reaches the rung with window probability p (1 + lift), the same scale as the other columns. An account can count in more than one period; the estimator maps the per-period effect back to the window scale. Count rungs need no mapping, because Poisson rates add across periods.

Each design is analyzed the way it would be at readout:

| Design | Randomization | Analysis |
|---|---|---|
| reference (no clustering) | accounts, complete | difference in means, Wald z |
| within seller | accounts, stratified by seller | stratified difference in means, pooled within-stratum variance, z |
| seller clusters | sellers | two-sample t on seller means, df = sellers - 2 |
| stepped rollout | sellers in P + 1 groups; group g starts at period g; the last group starts after the window | two-way fixed effects (seller, period) on seller-period means, t with df = (S - 1)(P - 1) - 1 |

Power is the share of runs that reject at two-sided alpha. Tests check that the stepped readout recovers a window-scale lift for a binary rung, that per-period probabilities add up to the window probability, and that the seller multiplier is the same for every rung.

## What the decision rule does (`decision.ts`, `power.ts`)

The power table answers "how often does a two-sided test at alpha reject?". The signed rule is different: Convert if the relative lift is at least the Convert bar and the lower bound of the readout interval is above 0. The readout's estimator and interval are pinned per design in `ANALYSIS_SPEC` and in the metric-set fingerprint:

| Design | Estimator | Interval |
|---|---|---|
| within seller | treated and control means stratified by seller, lift = T / C - 1 | delta method on log(T / C), pooled within-seller variance, normal quantile |
| seller clusters | mean of treated seller means over mean of control seller means | delta method on the log ratio, between-seller variance, t with sellers - 2 df |
| stepped rollout | two-way fixed effects on seller-period means, mapped to the window scale against the untreated seller-periods | t interval on the coefficient, (S - 1)(P - 1) - 1 df, mapped the same way |

`Simulator.decisionOc` applies exactly that estimator, interval, and rule to the simulated runs and reports the share that ends Convert, Extend, or Stop when the true lift is 0 and when it equals the hypothesized lift. Guardrails and kill criteria are not simulated; the sentence on the charter says so. The MDE is the smallest relative lift with power at or above the target, found by bisection to a tolerance of `MDE_TOLERANCE`, up to the cap `max_lift` (for binary outcomes also 1/p0 - 1). Draws are reused across lifts (common random numbers), so the power curve seen by the bisection is smooth in the lift. The RNG is xoshiro128** seeded through splitmix32 from the seed, a hash of the cell name, and the run index; nothing uses `Math.random`, and a test checks that.

Why not a closed form: with a few dozen sellers a cluster test has few degrees of freedom and a t reference that the normal approximation misses; the design effect 1 + (m - 1) ICC assumes many equal clusters and a simple analysis; and the stratified and stepped analyses have no simple formula. In the unclustered case there is a closed form (Wald z with the binary or Poisson or negative binomial variance), and the tests require the simulation to match it within 0.03. The results block reports that comparison.

## Design recommender (`design.ts`)

Rules, printed in the charter annex:

1. If the inputs say a seller-level holdout is not acceptable, designs that leave a seller without the tool are excluded.
2. If spillover risk is rated high and a design without within-seller spillover has an MDE at or below the hypothesized lift on the primary metric, take the one with the smallest MDE.
3. Otherwise, if randomizing within seller has an MDE at or below the hypothesized lift, take it (every seller stays equipped).
4. Otherwise take the design with the smallest MDE among those at or below the hypothesized lift.
5. Otherwise take the design with the smallest MDE and say plainly that no allowed design has an MDE at or below the hypothesized lift by day 90.
6. An explicit `design.choice` in the inputs is honored, with a note if it differs from the rules.

Spillover is written down in both directions (shared knowledge biases toward zero; shifted attention biases upward) with its diagnostic: control-account activity in the window against the same accounts in the same weeks one year earlier, so the season and quarter ends match. It is a validity flag on the measurement, not a commercial result.

## Fiscal-calendar check (`fiscal.ts`)

Quarter ends are computed from the fiscal-year start month. A window straddles a quarter end when one falls between day 0 and the last day; the check reports the day number and suggests the first day 0 that keeps every quarter end out of the window. It counts the window days that fall in the pull-forward zone before a quarter end, for the planned window and for the suggested one, and says how many remain: with a 14-day zone, a 90-day window cannot avoid both inside a quarter of about 91 days. Randomization shares the zone across arms; the check does not model pull-forward.

## Assignment and balance (`assign.ts`)

Inside each stratum (seller, or seller and segment) accounts are sorted by id, shuffled with a seeded RNG, and the first half goes to treatment; when a stratum has an odd count, a seeded coin decides which arm gets the extra account. Seller clusters shuffle sellers; the stepped design deals sellers into P + 1 groups with start days. The assignment id is a hash of the input file's sha256, the seed, and the options, so the same list and seed always give the same file regardless of row order. The balance table reports the standardized mean difference on pre-period pipeline, (mean treated - mean control) / sqrt((s_t^2 + s_c^2) / 2) with sample standard deviations (flag above `SMD_FLAG`; a test checks it against a hand-computed value), and segment shares (flag above `SHARE_FLAG_PP` percentage points).

## Decision rule (`decision.ts`)

Applied to a filled readout in this order: any kill criterion with action `stop` met means Stop; any guardrail breached means Extend if an extension is left, otherwise Stop; the primary metric's lift at or above the convert bar with the interval's lower bound above zero means Convert, unless a validity flag (a kill criterion with action `flag`) is raised, in which case it means Extend if an extension is left, otherwise Stop; at or above the extend bar means Extend if an extension is left; otherwise Stop. A criterion with `consecutive_readings: n` is met only when the last n weekly readings in the readout are all past the threshold; the readout carries the weekly series for it. A readout whose metric-set fingerprint, primary metric, metric list, design, estimator, interval method, day 0, or window differs from the charter is rejected before the rule runs.

In the SYNTHETIC enterprise scenario, K1 (wrong-fact rate) needs two consecutive weekly readings; K2 (control contamination) stops on one; K3 (control-account drift against the same weeks one year earlier) is a validity flag, because a rise in control activity can mean shared knowledge and a fall can mean shifted attention: both are reasons to check the measurement, not commercial results.

## Null-effect panel (`nullEffect.ts`, `src/node/importNullEffect.ts`)

`npm run import` reads `exports/null_effect.json` from a commit of the sibling repository `backcast` (`git show <sha>:exports/null_effect.json`), validates it against `schemas/null_effect.schema.json` and the TypeScript validator, and copies the bytes unchanged into `data/SYNTHETIC/null_effect.json` with a provenance stamp (producer repo, producer git SHA, file sha256, import time). The panel shows the number only if the stamp's sha256 matches the file; otherwise it says the result is pending import. The FIXTURE in `data/FIXTURE/` exists for tests and is never shown as a result. The lift unit and the range come from the producer, never from an assumption here. `params.lift_unit` is required and must begin with `relative` or `absolute`; a file without it, or whose `params.lift_definition` names the other unit, is rejected and the panel stays pending. backcast states `relative (ratio minus 1)`: the win rate at tool-exposed accounts divided by the win rate at other accounts, minus 1, so 0.33 means exposed accounts won 33% more often in relative terms, not 33 percentage points more. The panel prints a relative lift as a percent and calls it an average relative lift; an absolute difference would print in percentage points. Both share the scale of the MDE table, which is also relative. `params.interval_definition` (backcast: the 2.5th and 97.5th percentiles of the per-run lift, a spread of runs rather than a confidence interval) is printed next to the numbers. The panel and RESULTS.md name the backcast commit the file was copied from and the generator commit inside the file. `tests/nullEffect.test.ts` pins this reading to the committed import.
