---
inclusion: always
---

# Structure, naming and tests

Source: PRD 6.3, design "Folder layout"; amended by Addendum 02 section 2.2. Requirements: AC-R16.1, AC-R16.2, AC-R33.8,
CR2-R4.5.

## Folder layout

```
/.kiro/            specs, steering, hooks, settings, agents (committed, never ignored)
/app/              signed-in pages, public pages (c/e, c/g, c/r, trust, verify), ops/ (operator zone), api/
/components/       shared UI; shell/ holds AppPage, the V1 page wrapper (CR-02)
/styles/           design tokens, the four themes, pages/<page>.css
/src/modules/      capture, cards, imports, import-whatsapp, import-mailbox, upload, extract, identity, people,
                   pipeline, consent, guardian, erasure, revival, drafts, outcomes, next-action, today,
                   scheduler-jobs, mcp-key, demo, campaigns (CR-02)
/src/platform/     auth, tenancy, audit, config, ai-gateway, ai-live, ports, simulators, jobs, storage, security,
                   clock, keys, injection-check, limits, heartbeat, expo, health, log
/src/views/        pure view-models, one file per page or part (flat)
/src/ops/          the operator console's auth, stores and costing
/prompts/          one folder per AI purpose: prompt.md, schema.ts, fixtures/, redteam/
/db/migrations/    numbered, forward-only SQL
/tests/            unit/, property/, e2e/, fixtures/ (synthetic only)
/mcp/  /power/  /docs/  /seed/  /infra/ (AWS CDK)  docker-compose.yml  Caddyfile
```

## Naming

- Folders and files: kebab-case. React components: PascalCase exports in kebab-case files.
- Modules live in `src/modules/<name>/`; one folder per importer, named `import-<source>`.
- Migrations: `NNNN_short_name.sql`, numbered, forward-only. Never edit a merged migration.
- AI purposes: snake_case names (`chat_extract`), one folder each under `prompts/`.
- Env variables: UPPER_SNAKE_CASE, read only through `src/platform/config`.
- Requirement ids: `AC-R<n>.<m>` (original), `CR1-R<n>.<m>` (CR-01), `CR2-R<n>.<m>` (CR-02); property ids `AC-P<n>`,
  `CR1-P<n>`, `CR2-P<n>`; task ids `<n>.<m>`, and wave ids `W<wave>-<zone><n>` in CR-02.
- Contracts between modules live in `contracts.ts` next to the module that implements them (CR-02).

## Where tests go

| Kind | Location | Notes |
|---|---|---|
| Unit | `tests/unit/` | `node:test` and `node:assert/strict`; `*-pg.test.ts` files need `AP_TEST_DATABASE_URL` |
| Property | `tests/unit/` and `tests/property/` | the seeded PRNG helper (`mulberry32`), at least 100 runs, seed from `FAST_CHECK_SEED`, seed printed on failure; cite the property id |
| End to end | `tests/e2e/` | Playwright with axe at 1440, 360 and 320 px, in every theme |
| Fixtures | `tests/fixtures/` | Synthetic only: reserved phone ranges and reserved email domains |
| Red-team | `prompts/<purpose>/redteam/` | Run with the Simulator by `npm run redteam` |

Every test cites the requirement ids it covers. A test that did not run is reported as not run, never skipped to get
green.

## Working rules for every task

Run the task from `tasks.md`; give every page loading, empty, error, offline and partial states; check 320 px and all
four themes; update the docs page; append a build-log entry in `docs/build-log.md`.
