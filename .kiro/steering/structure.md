---
inclusion: always
---

# Structure, naming and tests

Source: PRD 6.3, design "Folder layout". Requirements: AC-R16.1, AC-R16.2, AC-R33.8.

## Folder layout

```
/.kiro/            specs, steering, hooks, settings, agents (committed, never ignored)
/app/              (app) signed-in pages, (public) consent/receipt pages, api/
/components/       shared UI
/styles/           design tokens and the four themes
/src/modules/      capture, import-whatsapp, import-email, import-cards, import-csv [PGP],
                   extract, resolve, consent, revival, drafts, today, demo
/src/platform/     db, tenancy, audit, config, ai-gateway, ports, simulators, jobs, storage,
                   security, clock, keys, injection-check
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
- Requirement ids: `AC-R<n>.<m>`; property ids `AC-P<n>`; task ids `<n>.<m>`.

## Where tests go

| Kind | Location | Notes |
|---|---|---|
| Unit | `tests/unit/` | Vitest |
| Property | `tests/property/` | fast-check, at least 100 runs, seed from the environment, seed printed on failure; tag `Feature: action-potential, Property <n>: <text>` |
| End to end | `tests/e2e/` | Playwright with axe at 1440, 360 and 320 px, in every theme |
| Fixtures | `tests/fixtures/` | Synthetic only: reserved phone ranges and reserved email domains |
| Red-team | `prompts/<purpose>/redteam/` | Run with the Simulator by `npm run redteam` |

Every test cites the requirement ids it covers. A test that did not run is reported as not run, never skipped to get
green.

## Working rules for every task

Run the task from `tasks.md`; give every page loading, empty, error, offline and partial states; check 320 px and all
four themes; update the docs page; append a build-log entry in `docs/build-log.md`.
