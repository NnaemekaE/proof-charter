# data/SYNTHETIC

`npm run import` writes two files here:

- `null_effect.json`: a byte-for-byte copy of `exports/null_effect.json` from the sibling
  repository backcast, read from a commit (not a working tree). SYNTHETIC.
- `null_effect.provenance.json`: producer repo, producer git SHA, file sha256, and import time.

Until both exist, the null-effect panel says the result is pending import. The schema-valid
placeholder in `data/FIXTURE/` is used by tests only and is never shown as a result. The schema
requires `label: SYNTHETIC` and `is_synthetic: true`, so the hand-written FIXTURE carries both
even though no generator produced it.

The producer also states the lift's unit in `params.lift_unit`, which must begin with `relative`
or `absolute`; the import is rejected without it. backcast's lift is relative (touched win rate
divided by untouched, minus 1), so the panel prints it as a percent, not in percentage points.

The producer defines `ci_low` and `ci_high` in `params.interval_definition`. For backcast they
are percentiles of the per-run lift (a spread of runs, not a confidence interval of the mean),
and the panel prints that definition next to the numbers.
