# data/SYNTHETIC

`npm run import` writes two files here:

- `null_effect.json`: a byte-for-byte copy of `exports/null_effect.json` from the sibling
  repository backcast, read from a commit (not a working tree). SYNTHETIC.
- `null_effect.provenance.json`: producer repo, producer git SHA, file sha256, and import time.

Until both exist, the null-effect panel shows "pending import". The schema-valid placeholder in
`data/FIXTURE/` is used by tests only and is never shown as a result.
