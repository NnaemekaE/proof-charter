# Proof-of-value charter: Pre-meeting account brief (v1)

`DRAFT v0.1` · `SYNTHETIC team: population and ladder are documented defaults` · `ASSUMPTION inputs` · `MEASURED: power and MDE, seed 20270104, 2,000 runs, code 4104d67, 2026-12-09T07:27:02Z` · `NOT A CLAIM`

An illustrative velocity example. This page fixes, before day 0, what the proof will be judged on, by whom, and which result means stop. The printable page with its annex is [velocity_example.charter.html](velocity_example.charter.html) (download it and open it in a browser).

| Accounts | Sellers | Window | Readout | Design | Primary metric |
|---|---|---|---|---|---|
| 400 | 20 | 2027-01-04 to 2027-04-03 (90 days) | 2027-04-04 | Account randomization within seller | `M4_exec_meetings` |

## 1. The ladder: what can move by day 90, and what only later

| Rung | Metric id | Window | Source of truth | Pre-agreed conversion to next rung | Projected revenue per unit | Readable by day 90 |
|---|---|---|---|---|---|---|
| 1. Workflow run | `M1_workflow_runs` | days 1 to 90 | Workflow run log (one event per completed run). | 0.60 | USD 454 | Adoption only: no control comparison |
| 2. Evidence opened | `M2_evidence_opened` | days 1 to 90 | Workflow event log (evidence-open event). | 0.40 | USD 756 | Adoption only: no control comparison |
| 3. Used with the customer | `M3_used_with_customer` | days 1 to 90 | CRM activity record (meeting or task) carrying the workflow tag. | 0.25 | USD 1,890 | Adoption only: no control comparison |
| 4. Executive meeting held | `M4_exec_meetings` | days 1 to 90 | CRM meeting record with attendee title, status held. | 0.30 | USD 7,560 | MDE +42%; detectable only if the true lift is at least +42% (hypothesized +25%) |
| 5. Opportunity created or stage advanced | `M5_opp_created_or_advanced` | days 1 to 90 | CRM opportunity created date and opportunity stage history. | 0.21 | USD 25,200 | MDE +38%; detectable only if the true lift is at least +38% (hypothesized +15%) |
| 6. Deal won (new pipeline) | `M6_deals_won_new_pipeline` | opened days 1 to 90 | CRM opportunity won flag, close date, and created date. | n/a | USD 120,000 | No: the hypothesis is not detectable within 24 months |

Revenue on this page is projected through the pre-agreed conversions, never realized.

## 2. Power at the day-90 readout (minimum detectable lift, 80% power, two-sided alpha 0.05)

| Metric | Baseline per account | Hypothesized lift | Within seller | Seller clusters | Stepped rollout |
|---|---|---|---|---|---|
| `M4_exec_meetings` (primary) | 0.90 | +25% | **+42%** | +71% | +69% |
| `M5_opp_created_or_advanced` | 35.0% | +15% | **+38%** | +67% | +64% |
| `M6_deals_won_new_pipeline` | 0.0010 | +256% | **not detectable (above +300%)** | not detectable (above +300%) | n/a |

**By day 90, at 80% power (Account randomization within seller):** No compared rung has an MDE at or below its hypothesized lift. **Underpowered at the hypothesized lift:** Executive meeting held (M4_exec_meetings): MDE +42%; detectable only if the true lift is at least +42% (hypothesized +25%); Opportunity created or stage advanced (M5_opp_created_or_advanced): MDE +38%; detectable only if the true lift is at least +38% (hypothesized +15%). **Later:** wins on new pipeline (M6_deals_won_new_pipeline): the hypothesized target funnel (win rate and cycle) is not detectable within 24 months; read at month 12, the MDE is +176%; detectable only if the true lift is at least +176% (hypothesized +42% by then).

## 3. Why a control: the null-effect panel

When the tool does nothing, touched versus untouched still reports an average relative lift of +33.0% (touched win rate divided by untouched, minus 1: a relative lift, not percentage points). Range -9.4% to +102.7%: 2.5th and 97.5th percentiles of the per-run lift across runs; 30 accounts, 200 runs. SYNTHETIC, imported from backcast 41e07be (generator d017e6c). A control arm removes this bias; a touched versus untouched comparison does not.

## 4. Decision rule, written before day 0

- **Convert** if `M4_exec_meetings` lift is at least +10% and the lower bound of the 90% interval is above 0, with no guardrail breached.
- **Extend** 60 days (at most 1 time) if the lift is at least +5% but the Convert bar is not met, or a guardrail is breached.
- **Stop** otherwise, and at once if any kill criterion is met. A validity flag blocks Convert (Extend if an extension is left) and never stops on its own.

Estimator: Treated and control means stratified by seller (weights: share of accounts); relative lift = treated / control - 1. Interval: 90%, Delta method on log(treated / control), pooled within-seller variance of each arm, normal quantile.

What the rule does (MEASURED, simulated, no guardrail or kill criterion firing): if the tool does nothing: Convert 6%, Extend 29%, Stop 65%. If the hypothesized +25% is real: Convert 55%, Extend 37%, Stop 8%.

Guardrails:

- `G1_seller_hours` Seller hours in the workflow: at most 2 hours per seller per week. Source: Workflow session log, checked against a two-question weekly seller pulse.
- `G2_wrong_fact_rate` Wrong-fact rate: at most 0.03 share of reviewed outputs. Source: The weekly quality line (sampled outputs, confirmed by a reviewer).

Kill criteria and validity flags:

- K1_wrong_fact_spike Wrong-fact rate on the weekly quality line. Stop if above 0.05 (share of reviewed outputs) in 2 consecutive weekly readings.
- K2_control_contamination Share of control accounts with any workflow run (assignment broken). Stop if above 0.05 (share of control accounts).
- K3_control_drift Control-account executive meetings per account, change against the same accounts in the same weeks one year earlier (spillover diagnostic). Validity flag if the absolute value is above 0.2 (relative change): blocks Convert, never stops on its own.

## 5. Signatures

| CRO: name, signature, date | CFO: name, signature, date | Vendor proof lead: name, signature, date |
|---|---|---|
|   |   |   |

Charter `velocity_example`. Metric-set fingerprint `7f104ffb489aa9d7` (the day-90 readout must carry the same). MEASURED by `npm run results` (seed, code SHA, and time in the label at the top; full provenance in RESULTS.md). NOT A CLAIM: nothing here describes any vendor's product, data, terms, or methods.
