# Thin wrappers around the npm scripts. `make ci` runs the CI set. No data is fetched; `npm ci`
# needs the npm registry or a warm cache.

.PHONY: install lint format-check typecheck test build render results import licenses check-drift ci

install:
	npm ci

lint:
	npm run lint

format-check:
	npm run format:check

typecheck:
	npm run typecheck

test:
	npm test

build:
	npm run build

render:
	npm run render

results:
	npm run results

import:
	npm run import

licenses:
	npm run licenses

check-drift:
	npm run check:drift

ci: install lint format-check typecheck test
	npx vite build --outDir .tmp/site-check --emptyOutDir
	node cli/render-charter.ts scenarios/velocity_example.yaml scenarios/SYNTHETIC_enterprise.yaml --runs 200 --out .tmp/ci-charters
	npm run check:drift
	npm run licenses
