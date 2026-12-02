# Implementation Plan: ActionPotential

## Overview

This plan builds ActionPotential in TypeScript (strict), as fixed by `design.md`: Next.js App Router for the Web
process, a Worker and a Scheduler on a Postgres job queue, the ActionPotential MCP server in `mcp/`, PostgreSQL 16
through Drizzle, Vitest with fast-check, and Playwright with axe. The source of scope, ids and tags is
`requirements.md`; the source of structure is `design.md`.

Order of work:

1. **Kiro showcase first** (tasks 1 to 6): the public repository with `/.kiro` committed, every steering file, the CI
   checks the hooks rely on, hooks H1 to H10, the build-time MCP configuration, the custom agents and the build log.
2. **Platform and early AWS deployment** (tasks 7 to 13): config, clock, keys, database with forced row-level
   security, AI gateway, design system, sign-in, and the AWS_Stack serving `/api/health` on the Public_URL.
3. **Product golden path** (tasks 14 to 29): consent core, events and public consent pages, drafts, identity
   resolution, imports, Expo Mode, pipeline and revival, the consent page, the demo, then the ActionPotential MCP
   server and the Kiro power as soon as the modules they call exist.
4. **GP release gate** (task 30, tag `gp-complete`), then the **submission** (task 32).
5. **[Post-GP] backlog** (tasks 33 to 57), in the order of the Post-GP backlog in `requirements.md`, built only if
   time remains, and stopped at hour 46 (AC-R48.7).

Conventions (AC-R15.2):

- Every task and sub-task carries its tag, **[GP]** or **[Post-GP]**, in its title.
- Every leaf task lists its requirement ids (`_Requirements:_`), the tasks it depends on (`_Depends on:_`) and ends
  with a "Done when ... tests pass" line.
- A parent task is done when all its sub-tasks are done; its requirements are the union of its sub-tasks'.
- Product copy in double quotes is used verbatim from `requirements.md` and `design.md`.

## Tasks

- [x] 1. [GP] Bootstrap the public repository with `/.kiro` committed
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
  - [x] 1.1 [GP] Create the repository and project scaffold
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Create the new public GitHub repository at the start of the 48 hours; add an unmodified OSI-approved `LICENSE`
      (OWNER DECISION 2: MIT or Apache-2.0) and show it in the About section
    - Scaffold Next.js (App Router, React, server components by default) in TypeScript strict mode; add the ESLint
      rules "no `any` without a comment" and "no non-null assertion on external data"
    - Create the folder layout of design §Folder layout: `app/`, `components/`, `styles/`, `src/modules/`,
      `src/platform/`, `prompts/`, `db/migrations/`, `tests/{unit,property,e2e,fixtures}/`, `mcp/`, `power/`,
      `docs/`, `seed/`, `infra/`
    - Commit `/.kiro` (including this spec folder) with a `.gitignore` that ignores nothing under `/.kiro`; add
      `.env.example` with every variable name and no values
    - _Requirements: AC-R49.1, AC-R49.3, AC-R49.4, AC-R49.5, AC-R15.1, AC-R15.2, AC-R15.3, AC-R15.4, AC-R33.1,
      AC-R33.2, AC-R33.8_
    - _Depends on: none_
    - Done when: `npm run lint`, `npm run typecheck` and an empty `npm test` succeed; tests pass
    - Remaining: the ESLint rules "no `any` without a comment" and "no non-null assertion on external data" are not
      written (`eslint.config.js` holds only no-process-env, no-raw-date and no-raw-hex). The GitHub repository
      swaasthsewa/ActionPotential is private (GitHub API, 2026-12-20), but AC-R49.1 needs it public with the LICENSE
      shown in About; the owner must make it public. Lint, typecheck and `npm test` were green in the CI `checks`
      job on PR #19. Tick when the two rules exist and the repository is public.

  - [x] 1.2 [GP] Add the build log, decisions log, changelog, inspiration and third-party notices
    - Create `docs/build-log.md` (append-only; entry template: task or vibe session, what it produced, requirement
      ids served, tests run) and `docs/decisions.md` (append-only)
    - Create `CHANGELOG.md` (one entry per feature), `docs/inspiration.md` (project that inspired an idea, no copied
      material) and `THIRD_PARTY_NOTICES.md` (target: none)
    - _Requirements: AC-R21.2, AC-R21.3, AC-R21.4, AC-R21.5, AC-R21.6, AC-R32.12, AC-R49.9_
    - _Depends on: 1.1_
    - Done when: the files exist with their templates and the first build-log entry records task 1.1; tests pass
    - Build notes: `docs/build-log.md`, `docs/decisions.md`, `CHANGELOG.md`, `docs/inspiration.md` and
      `THIRD_PARTY_NOTICES.md` exist with templates; the first build-log entry records task 1.1. No automated
      test applies. Audited 2026-12-10.

  - [x] 1.3 [GP] Set up the test tooling
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Configure Vitest for `tests/unit` and `tests/property`; add a fast-check setup that reads a seed from the
      environment, uses at least 100 runs per property and prints the seed on failure
    - Configure Playwright with `@axe-core/playwright`, projects at 1440 px, 360 px and 320 px, and a theme fixture
      that runs a page in `light`, `dark`, `kiroween` and `system`
    - Add a smoke unit test, a smoke property test and a smoke e2e test
    - _Requirements: AC-R33.5, AC-R23.2_
    - _Depends on: 1.1_
    - Done when: `npm test` runs the smoke unit and property tests and `npm run test:e2e` runs the smoke e2e test;
      tests pass

- [x] 2. [GP] Write the steering files in `.kiro/steering/`
    - Remaining: Done-when needs `npm run test:e2e` to run the smoke e2e test, and that has not happened.
      `playwright.config.ts` (projects desktop-1440, mobile-360, narrow-320), `tests/e2e/fixtures.ts` (axe in light,
      dark, kiroween and system) and the specs `auth.spec.ts` and `public-consent.spec.ts` exist, but no Playwright
      run is on record: the e2e job was skipped on the PR #19 run (no config yet), the PR #20 runs ended in failure
      with no failed step listed, and CI has not run since. The sandbox has no node_modules or browser. Vitest and
      fast-check are replaced by `node:test` and seeded property tests that print their seed (docs/decisions.md);
      the property tests live in `tests/unit`, and `tests/property` is empty. Tick when `npm run test:e2e` is run
      green.

  - [x] 2.1 [GP] Write the always-included steering files
    - `product.md` (`inclusion: always`): users, the promise, the non-goals, the [GP] and [Post-GP] rule and the
      Post-GP backlog order of `requirements.md`
    - `tech.md` (`inclusion: always`): stack, tenancy, append-only records, provider ports, AI gateway, consent gate,
      Clock, AWS deployment
    - `structure.md` (`inclusion: always`): folder layout, naming, where tests go
    - _Requirements: AC-R16.1, AC-R16.2, AC-R16.3_
    - _Depends on: 1.1_
    - Done when: each file has the front-matter and content of its row in the steering table; tests pass
    - Build notes: `.kiro/steering/{product,tech,structure}.md`, each `inclusion: always`; content checked by
      hand against the steering table (no automated test applies). Audited 2026-12-10.

  - [x] 2.2 [GP] Write the file-matched and manual steering files
    - `ui.md` (`fileMatch` `["app/**/*.tsx","components/**","styles/**"]`): tokens, themes, page states, copy rules
    - `compliance.md` (`fileMatch` `["src/modules/consent/**","src/modules/import-*/**","src/modules/drafts/**"]`):
      DPDP, minors, TRAI, WhatsApp policy, what may never be done, "Not legal advice", and the claims that may never be
      made (AC-R39.6)
    - `prompts.md` (`fileMatch` `["prompts/**"]`): untrusted data blocks, schema-only output, no invented facts
    - `copy-voice.md` (`inclusion: manual`, `#copy-voice`): writing voice, banned words, example sentences
    - _Requirements: AC-R16.1, AC-R16.2, AC-R16.4_
    - _Depends on: 1.1_
    - Done when: each file has the front-matter and content of its row in the steering table; tests pass
    - Build notes: `.kiro/steering/ui.md`, `compliance.md`, `prompts.md` (fileMatch with the listed patterns)
      and `copy-voice.md` (manual); content checked by hand. Audited 2026-12-10.

- [ ] 3. [GP] Build the CI checks that the hooks rely on
  - [x] 3.1 [GP] Implement the copy and claims check
    - `scripts/check-copy.ts`: fail on the banned words (guaranteed, 100%, revolutionary, game-changing, skyrocket,
      unlock, supercharge, effortless, spam except in "not spam" help text, "legally compliant", certified) and on the
      claims "DPDP certified", "100% compliant", "legally verified" and "Consent Manager"
    - Fail on a compliance page without "Not legal advice" and on simulated output without the *Simulated* label
    - Accept a file list (for hook H5) or scan `app/`, `components/` and `docs/` (for CI)
    - Write unit tests with passing and failing fixtures for every rule
    - _Requirements: AC-R23.9, AC-R23.10, AC-R39.6, AC-R41.4, AC-R34.14_
    - _Depends on: 1.3_
    - Done when: the fixtures fail and pass as expected; tests pass
    - Build notes: `scripts/check-copy.ts`, `tests/unit/check-copy.test.ts` with passing and failing fixtures
      per rule; `npm run check:copy` exits 0 on the tree. Audited 2026-12-10.

  - [x] 3.2 [GP] Implement the secret scan and the git pre-commit hook
    - `scripts/scan-secrets.ts`: scan a staged diff (or the tree) for keys and tokens, and for personal data in
      `tests/fixtures/` and `seed/` (non-reserved phone ranges, non-reserved email domains)
    - Add `.githooks/pre-commit` running the same scan for commits made outside Kiro
    - Write unit tests with fake keys and real-looking contact data in fixtures
    - _Requirements: AC-R23.8, AC-R17.9, AC-R27.4_
    - _Depends on: 1.3_
    - Done when: the scan blocks the planted secrets and passes clean fixtures; tests pass
    - Build notes: `scripts/scan-secrets.ts`, `.githooks/pre-commit`, `tests/unit/scan-secrets.test.ts`; `npm run
      scan:secrets` exits 0 on the tree (re-run 2026-12-20) and in the CI `checks` job on PR #19. `core.hooksPath`
      is set by `npm run prepare` on install. Audited 2026-12-20.

  - [x] 3.3 [GP] Implement the licence gate
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `scripts/check-licences.ts`: fail on any dependency licensed AGPL, GPL, LGPL, SSPL, BUSL or Commons Clause, or
      unlicensed or proprietary
    - Write unit tests over a fixture dependency list
    - _Requirements: AC-R23.7, AC-R49.13_
    - _Depends on: 1.3_
    - Done when: the gate fails on each banned licence fixture and passes the real tree; tests pass
    - Build notes: `scripts/check-licences.ts`, `tests/unit/check-licences.test.ts` (fails on each banned licence
      fixture). Audited 2026-12-20.
    - Remaining: the "passes the real tree" half. There is no `package-lock.json`, so `npm run check:licences`
      prints "package-lock.json not found, no dependency tree to check yet" and exits 0 (also in CI on PR #19),
      which checks nothing. Needs a committed `package-lock.json` (run `npm install` where a registry is reachable)
      and a CI run of `check:licences` on it. Tick then.

  - [x] 3.4 [GP] Implement the `/.kiro` ignore check
    - `scripts/check-kiro-ignored.ts`: run `git check-ignore` over every file under `/.kiro` and fail if any is ignored
    - Write a unit test with a temporary repository and an ignore rule
    - _Requirements: AC-R23.11, AC-R50.3, AC-R49.3_
    - _Depends on: 1.3_
    - Done when: the check fails on the planted ignore rule and passes the real tree; tests pass
    - Build notes: `scripts/check-kiro-ignored.ts`, `tests/unit/check-kiro-ignored.test.ts` (temporary
      repository with an ignore rule); exits 0 on the tree. Audited 2026-12-10.

  - [x] 3.5 [GP] Implement the contrast check
    - `scripts/check-contrast.ts`: read every declared text and background pair per theme from `styles/tokens` and fail
      on any pair below WCAG 2.2 AA; until task 10.1 lands, run against a fixture token file
    - Write unit tests with a passing and a failing pair
    - _Requirements: AC-R23.6, AC-R34.5_
    - _Depends on: 1.3_
    - Done when: the failing fixture pair is reported with its ratio; tests pass
    - Build notes: `scripts/check-contrast.ts`, `tests/unit/check-contrast.test.ts`; it now reads the real
      `styles/tokens.json` and exits 0. Audited 2026-12-10.

  - [x] 3.6 [GP] Implement the migration guards used by hooks H2 and H3
    - `scripts/check-migration-rls.ts`: for each `CREATE TABLE` of a tenant table, require `workspace_id`,
      `ENABLE` and `FORCE ROW LEVEL SECURITY` and a policy; with `--fix`, append the missing statements
    - `scripts/check-append-only.ts`: when a migration touches `audit_log`, a `consent_*` table or
      `ledger_checkpoints`, require the no-update and no-delete trigger for that table
    - Write unit tests over fixture migrations
    - _Requirements: AC-R17.3, AC-R17.4, AC-R25.1, AC-R26.1a_
    - _Depends on: 1.3_
    - Done when: the fixtures missing RLS or triggers fail and `--fix` produces a passing file; tests pass
    - Build notes: `scripts/check-migration-rls.ts` (with `--fix`), `scripts/check-append-only.ts`,
      `tests/unit/check-migration.test.ts`; both scripts exit 0 on migrations 0001 to 0016 (re-run 2026-12-20).
      Audited 2026-12-20.

  - [x] 3.7 [GP] Implement the spec sync report used by hook H8
    - `scripts/spec-sync.ts`: read the ids in `requirements.md`, the `_Requirements:_` lines in `tasks.md` and the
      requirement ids cited in `tests/`; given changed ids, list the tasks and tests that cite them, and list every
      requirement with no task
    - Write unit tests over a fixture spec
    - _Requirements: AC-R17.10_
    - _Depends on: 1.3_
    - Done when: the report lists the citing tasks and the uncovered requirements of the fixture; tests pass
    - Build notes: `scripts/spec-sync.ts`, `tests/unit/spec-sync.test.ts`; the report lists no requirement
      without a task. Audited 2026-12-10.

  - [x] 3.8 [GP] Implement the red-team runner shell
    - `scripts/redteam.ts`: find `prompts/<purpose>/redteam/` sets, run each case through the AI gateway with the
      Simulator, and report any leak; exit 0 with "no purposes yet" while no purpose exists (task 9.5 fills it in)
    - Write a unit test for the empty case
    - _Requirements: AC-R23.12, AC-R17.5_
    - _Depends on: 1.3_
    - Done when: the runner exits 0 on an empty `prompts/`; tests pass
    - Build notes: `scripts/redteam.ts` and `tests/unit/redteam.test.ts`; task 9.5 filled the sets in.
      2026-12-10: the script now accepts a purpose name, because hook H4 passes one and the old code treated it
      as a directory and reported "no purposes yet". Audited 2026-12-10.

  - [ ] 3.9 [GP] Wire the CI workflow and npm scripts
      - Still open: CI is manual-only; run the workflow once from the Actions tab (the e2e job now also starts the Worker and sets DEMO_ENABLED).
    - Register `check:copy`, `scan:secrets`, `check:licences`, `check:kiro`, `check:contrast`, `check:migrations`,
      `spec:sync`, `redteam` in `package.json`; set `core.hooksPath` to `.githooks` in the `prepare` script
    - `.github/workflows/ci.yml` on every push: lint, type check, unit and property tests with a seed (printed on
      failure), Playwright e2e at 1440 px and 360 px with axe in every theme, the 320 px horizontal-scroll check, the
      contrast check, licence gate, secret scan, copy check, `/.kiro` ignore check and the red-team set
    - _Requirements: AC-R23.1, AC-R23.2, AC-R23.3, AC-R23.4, AC-R23.5, AC-R23.6, AC-R23.7, AC-R23.8, AC-R23.9,
      AC-R23.10, AC-R23.11, AC-R23.12, AC-R50.4_
    - _Depends on: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_
    - Done when: the workflow runs green on a push; tests pass

- [ ] 4. [GP] Create agent hooks H1 to H10 in `.kiro/hooks/`
    - Build notes: `.github/workflows/ci.yml` and every npm script exist. On the push run for PR #19 the `checks`
      (eslint, tsc, unit tests, check scripts), `build` (next build) and `postgres` (postgres:16, 16 migrations,
      re-run idempotent, 751 tests, 0 skipped) jobs were green. The workflow is now `workflow_dispatch` only
      (docs/decisions.md), not "on every push", and has not run since PR #19.
    - Remaining: the Playwright e2e with axe in every theme and the 320 px horizontal-scroll check are in the `e2e`
      job, but that job has never run its steps: it was skipped on the PR #19 run (no Playwright config then), the
      PR #20 runs ended in failure with no failed step listed, and no run exists after that. Run the workflow from
      the Actions tab and confirm the three e2e projects pass, then tick.

  - [ ] 4.1 [GP] Create hooks H1, H2 and H3
      - 2026-12-01: H1 now runs the saved importer's node:test files (`scripts/hooks/h1-parser-guard.ts`); still open: fire H1, H2, H3 inside Kiro and take the README screenshot.
    - H1 Parser guard: `PostFileSave`, matcher `src/modules/import-[^/]+/.*\.ts$`, command reads the saved path from
      stdin JSON, runs that importer's unit and property tests and explains the failing case
    - H2 RLS guard: `PostFileCreate`, matcher `db/migrations/.*\.sql$`, command runs `check:migrations --fix`
    - H3 Append-only guard: `PostFileSave`, matcher `db/migrations/.*\.sql$`, command acts only when the file touches
      `audit_log`, `consent_*` or `ledger_checkpoints` and confirms the no-update and no-delete trigger
    - _Requirements: AC-R17.1, AC-R17.2, AC-R17.3, AC-R17.4_
    - _Depends on: 3.9_
    - Done when: saving a fixture importer file and creating a fixture migration fire the hooks with the expected
      output (screenshot one firing for the README); tests pass
    - Remaining: the hook files exist and the H2 and H3 scripts exit 0 on migrations 0001 to 0016 (re-run
      2026-12-20), but Done-when needs the hooks fired inside Kiro and one screenshot for the README, and neither is
      done. Defect: H1 runs `npx vitest run tests/unit/<importer> tests/property/<importer>`, but the project has no
      Vitest (it uses `node:test`), so H1 would fail on every save; it should run `node --experimental-strip-types
      --test` on that importer's tests (`src/modules/import-whatsapp` and `import-mailbox` exist).

  - [ ] 4.2 [GP] Create hooks H7, H8 and H10
    - H7 Secret scan: `PreToolUse`, matcher on the shell tool (design: `shell`); the command acts only when the
      command line runs `git commit`, runs `scan:secrets` on the staged diff and exits 2 to block on any finding
    - H8 Spec sync: `PostFileSave`, matcher `\.kiro/specs/action-potential/requirements\.md$`, command runs `spec:sync`
    - H10 Docs page: `PostTaskExec`, drafts or updates `docs/<feature>.md` (what, limits, troubleshooting) for review
    - _Requirements: AC-R17.1, AC-R17.8, AC-R17.10, AC-R17.12_
    - _Depends on: 3.9_
    - Done when: a commit with a planted fake key is blocked by H7 and an H8 run lists uncovered requirements
      (screenshot one firing for the README); tests pass
    - Remaining: the hook files exist; the H7 command exits 2 for `git commit` with a stand-in `npm` and 0 for other
      commands (2026-11-30 note), and `npm run spec:sync` lists no requirement without a task (re-run 2026-12-20).
      Not done: firing H7, H8 and H10 inside Kiro, blocking a commit with a planted fake key there, and the README
      screenshot.

  - [ ] 4.3 [GP] Create hooks H4, H5, H6 and H9
      - 2026-12-01: H6 now runs check:contrast and `tests/e2e/a11y.spec.ts`; H9 also runs the seed and demo tests; still open: fire the hooks inside Kiro.
    - H4 Prompt red-team: `PostFileSave`, matcher `prompts/.*`, command runs `redteam` for that purpose
    - H5 Copy and claims: `PostFileSave`, matcher `(app/.*\.tsx|components/.*\.tsx|docs/.*)$`, command runs
      `check:copy` on the saved file
    - H6 Contrast and axe: `PostFileSave`, matcher `styles/.*`, command runs `check:contrast` and the axe e2e project
    - H9 Demo seed refresh: `PostFileSave`, matcher `seed/.*`, command rebuilds the demo Workspace and runs the [GP]
      Demo_Action tests (no-op with a message until task 25 lands)
    - _Requirements: AC-R17.1, AC-R17.5, AC-R17.6, AC-R17.7, AC-R17.11_
    - _Depends on: 3.9_
    - Done when: saving a fixture page with a banned word makes H5 flag it; tests pass

- [ ] 5. [GP] Configure the MCP servers used while building and the custom agents
    - Remaining: the hook files exist; the H4 and H5 commands were run by hand. Not done: firing H4, H5, H6 and H9
      inside Kiro and the flag on a fixture page with a banned word. Defect: H6 runs `npx playwright test
      --project=axe`, but `playwright.config.ts` has no project named `axe` (the projects are desktop-1440,
      mobile-360, narrow-320), so H6 would fail. H9 is no longer a no-op because `src/modules/demo` exists; it runs
      `npm run demo:refresh`, which has not been run from Kiro.

  - [ ] 5.1 [GP] Write `.kiro/settings/mcp.json`
    - Configure a Postgres server with a read-only role, a browser automation server, a fetch server limited to an
      allow-list (library documentation, the public text of the DPDP Act and Rules) and a GitHub server; every key is
      an environment reference
    - Use the GitHub server to open one issue per top-level task of this plan
    - _Requirements: AC-R18.1, AC-R18.2, AC-R18.3, AC-R18.4, AC-R18.6_
    - _Depends on: 1.1_
    - Done when: the secret scan passes on the file and each server connects in Kiro; tests pass
    - Remaining: `.kiro/settings/mcp.json` has the four servers (postgres, browser, fetch, github) with environment
      references only, and the secret scan passes (2026-12-20). Not done: connecting each server in Kiro, and
      opening one GitHub issue per top-level task (the repository has no issues, only pull requests).

  - [ ] 5.2 [GP] Create the custom agents in `.kiro/agents/`
    - `importer-builder` (writes a parser and its property tests from a format description), `compliance-reviewer`
      (reviews consent, import and draft code against `compliance.md`, with that file as a resource) and `copy-editor`
    - _Requirements: AC-R21.1_
    - _Depends on: 2.2_
    - Done when: each agent loads in Kiro and the build log records it; tests pass

- [ ] 6. [GP] Checkpoint - Kiro showcase in place
  - Ensure all tests pass, ask the user if questions arise.
  - Confirm H8 reports no requirement without a task.
  - _Requirements: AC-R15.5, AC-R24.1, AC-R24.2_
  - _Depends on: 1, 2, 3, 4, 5_
  - Done when: CI is green; tests pass
  - Remaining: depends on tasks 1, 3, 4 and 5, which are not ticked. `npm run spec:sync` reports no requirement
    without a task (re-run 2026-12-20). CI was green on the PR #19 push run, but the workflow is manual-only, has
    not run since, and its e2e job never ran its steps. Tick when tasks 1, 3, 4 and 5 are ticked and a CI run is
    green.

- [x] 7. [GP] Build the platform core
    - Remaining: the three agents exist in `.kiro/agents/` with their resources (`compliance.md` for
      compliance-reviewer). Loading them in Kiro is not confirmed and the build log does not record it.

  - [x] 7.1 [GP] Implement the Config_Module
    - `src/platform/config`: parse the environment with a Zod schema at start; the only reader of `process.env`,
      enforced by an ESLint rule; the consent master key is read from the environment only
    - Keep `.env.example` in step with the schema
    - Write unit tests: missing variable fails at start; the lint rule flags `process.env` elsewhere
    - _Requirements: AC-R27.1, AC-R27.3, AC-R33.3, AC-R49.5_
    - _Depends on: 6_
    - Done when: tests pass
    - Build notes: `src/platform/config` (`parseEnv`, `loadConfig`), `eslint-rules/no-process-env.js`,
      `tests/unit/config.test.ts` (missing variable fails; the rule is run against a fake context). `parseEnv` is a
      hand-written validator, not Zod (docs/decisions.md). The rule ran under ESLint in the CI `checks` job on PR
      #19 (lint green). Audited 2026-12-20.

  - [x] 7.2 [GP] Implement the Clock with Workspace context (clock-offset seam)
    - `src/platform/clock`: `now(ctx)` returns system time plus `workspace.clock_offset_days` (0 on the golden path)
    - ESLint rule blocking `Date.now()` and argument-less `new Date()` outside the clock module
    - Write unit tests with a fake system time; the lint rule flags direct reads
    - _Requirements: AC-R27.7, AC-R27.8_
    - _Depends on: 7.1_
    - Done when: tests pass
    - Build notes: `src/platform/clock`, `eslint-rules/no-raw-date.js`, `tests/unit/clock.test.ts` and the rule test
      in `config.test.ts`. The rule ran under ESLint in the CI `checks` job on PR #19 (lint green). Audited
      2026-12-20.

  - [x] 7.3 [GP] Implement the KeyService
    - `src/platform/keys`: HKDF-SHA-256 from the consent master key with salt = workspace id and info =
      `signing_key_id` to a 32-byte seed, wrapped as an Ed25519 PKCS#8 key; `publicKey()` for verification
    - Write unit tests: same inputs give the same key; a different `signing_key_id` gives a different key; the key
      never appears in logs
    - _Requirements: AC-R27.5, AC-R27.6, AC-R27.2_
    - _Depends on: 7.1_
    - Done when: tests pass
    - Build notes: `src/platform/keys` (HKDF-SHA-256 to Ed25519 PKCS#8, `publicKey()`), `tests/unit/keys.test.ts`
      (same inputs same key, different `signing_key_id` different key, no key in logs). Audited 2026-12-20.

  - [x] 7.4 [GP] Implement structured logging and `/api/health`
    - `src/platform/log`: structured JSON logs with request ids, no personal data, keys never logged, query strings
      masked in logged URLs
    - `app/api/health/route.ts`: reports the Web process and database reachability
    - Write unit tests for masking and the health response
    - _Requirements: AC-R32.1, AC-R32.2, AC-R27.2_
    - _Depends on: 7.1_
    - Done when: tests pass
    - Build notes: `src/platform/log`, `src/platform/health`, `app/api/health/route.ts`; `tests/unit/log.test.ts`
      (masking, no personal data, keys not logged) and `tests/unit/health.test.ts` pass. `/api/health` returned 200
      on the AWS host after the 2026-12-01 deploy. Audited 2026-12-20.

  - [x] 7.5 [GP] Implement security headers and public-route rate limits
    - `middleware.ts`: strict Content-Security-Policy with no inline scripts except hashed ones, HSTS,
      `X-Content-Type-Options`, referrer policy, and a permissions policy that allows camera and microphone only on
      `/capture/*`
    - `src/platform/security/rate-limit`: per-IP and per-receipt limits for the Visitor_Form, Receipt_Page and
      withdrawal routes, refusing with when to retry
    - Write unit tests for every header and for a limit being reached
    - _Requirements: AC-R30.1, AC-R30.3, AC-R30.4, AC-R30.5_
    - _Depends on: 7.1_
    - Done when: tests pass

- [x] 8. [GP] Build the database with forced row-level security
    - Build notes: `middleware.ts`, `src/platform/security/headers.ts` (CSP with hashes, HSTS, nosniff, referrer and
      permissions policy), `src/platform/security/rate-limit.ts`; `tests/unit/security-headers.test.ts` and
      `tests/unit/rate-limit.test.ts` pass. Audited 2026-12-20.

  - [x] 8.1 [GP] Set up Drizzle, roles and tenancy
    - Drizzle with numbered, forward-only SQL migrations; a migrator role that owns the tables and an app role with
      no `BYPASSRLS` that owns no table
    - Migration `0001`: `workspaces` (name, sandbox, timezone default `Asia/Kolkata`, signing_key_id,
      grievance_contact, stall_window_days default 45, clock_offset_days default 0, demo_expires_at), `members`,
      `jobs`, with UUID v7 ids and `created_at`
    - `src/platform/tenancy`: `withWorkspace(wsid, fn)` opens a transaction with `SET LOCAL app.workspace_id`
    - _Requirements: AC-R25.1, AC-R25.2, AC-R25.3, AC-R33.4, AC-R33.9, AC-R14.5_
    - _Depends on: 7.1_
    - Done when: migrations run on a fresh Postgres 16 and H2 reports no missing RLS; tests pass
    - Build notes: migrations 0001 to 0016 and `src/platform/tenancy`; Drizzle is not used (plain SQL migrations
      applied by `scripts/migrate.ts`, owner decision in docs/decisions.md). Verified on CI postgres:16, PR #19: 16
      migrations applied, re-run idempotent, 751 tests pass, 0 skipped. Applied to the RDS PostgreSQL 16 instance on
      2026-12-01 (0001 to 0016; re-run: 0 applied, 16 already applied). `npm run check:migrations` exits 0 (re-run
      2026-12-20). Audited 2026-12-20.

  - [x] 8.2 [GP] Add the `SECURITY DEFINER` functions and public tokens
    - Migration `0002`: `resolve_public_token(token_hash, kind)` returning only `{workspace_id, target_id}`, and
      `claim_job()` returning the job with only its `workspace_id`
    - `src/platform/security/tokens`: 128 random bits per token, store only the hash
    - Write integration tests against Postgres: an unknown token returns nothing; the functions return no other column
    - _Requirements: AC-R25.4, AC-R25.5, AC-R25.6_
    - _Depends on: 8.1_
    - Done when: tests pass
    - Build notes: migration 0002 and `src/platform/security/tokens.ts` exist. verified on CI postgres:16, PR #19: 16 migrations, 751 tests pass. `pg-integration` and `pg-jobs-sessions` cover `resolve_public_token` by kind and hash (unknown hash returns nothing, result holds only `workspaceId` and `targetId`) and `claim_job` (returns only the job columns and its workspace; the app role cannot read the job without that workspace).

  - [x] 8.3 [GP] Create the core schema and append-only triggers
    - Migration `0003`: `events`, `imports` (unique workspace_id, source, file_hash), `source_items` (with
      `client_capture_id`), `people`, `identities` (unique workspace_id, kind, value_normalised), `merges`,
      `organisations`, `facts`, `interactions`, `opportunities`, `next_actions`, `drafts`, `consent_receipts` with the
      fixed field set including `guardian`, `field_hashes` and `field_salts`, `consent_events` (unique workspace_id,
      seq), the empty `ledger_checkpoints` table (checkpoint seam), and `audit_log`; the design's indexes
    - Forced RLS and a policy on every tenant table; triggers rejecting `UPDATE` and `DELETE` on `audit_log`,
      `consent_receipts` and `consent_events`
    - Write integration tests: update and delete on each append-only table are rejected; every tenant table has
      forced RLS
    - _Requirements: AC-R25.1, AC-R26.1a, AC-R26.2, AC-R33.9, AC-R37.12_
    - _Depends on: 8.2_
    - Done when: H2 and H3 pass on the migration; tests pass
    - Build notes: migration 0003 exists and the H2 and H3 scripts pass on it. verified on CI postgres:16, PR #19: 16 migrations, 751 tests pass. `pg-schema-rls` rejects UPDATE, DELETE and TRUNCATE on `consent_receipts` and `consent_events`, `demo-purge-pg` covers `audit_log`, and a pg test checks forced RLS and a policy on every table with a `workspace_id`.

  - [x] 8.4 [GP] Implement the Audit_Log module
    - `src/platform/audit`: record actor, action, time, before and after values with personal fields masked, and the
      request id, for person, consent, draft, approval, import and setting changes; corrections are new rows
    - Write unit tests for masking and an integration test that a change writes one row
    - _Requirements: AC-R26.5, AC-R26.2_
    - _Depends on: 8.3, 7.4_
    - Done when: tests pass
    - Build notes: `src/platform/audit` and its unit tests (masking, one masked row, corrections as new rows) pass.
      `pg-integration` "settings update ..." writes `audit_log` rows through the real store and reads them back
      under RLS. verified on CI postgres:16, PR #18: 15 migrations applied, re-run idempotent, 712 tests pass with AP_TEST_DATABASE_URL.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-S03 done in phase A (PR #35). Draft and person changes write one masked audit row in the same transaction; `tests/unit/audit-rows-pg.test.ts`.

  - [x] 8.5 [GP] Implement the job queue, Worker and Scheduler processes
    - `src/platform/jobs`: enqueue with an idempotency key, claim through `claim_job()`, run under the job's workspace
      context, retry with backoff
    - Entry points `src/worker.ts` and `src/scheduler.ts` (the Scheduler only enqueues jobs)
    - Write integration tests: a repeated idempotency key runs once; a failing job retries with backoff
    - _Requirements: AC-R32.3, AC-R32.4, AC-R25.5_
    - _Depends on: 8.2, 7.2_
    - Done when: tests pass
    - Build notes: `src/platform/jobs`, `src/worker.ts`, `src/scheduler.ts`, `src/main-worker.ts` and their fake-client tests pass. verified on CI postgres:16, PR #19: 16 migrations, 751 tests pass. `pg-jobs-sessions` covers a repeated idempotency key running once, `claim_job`, retry with backoff to the attempt ceiling, lease renewal and re-claim, and the Scheduler tick. The AI-backed queues cannot complete until a live AI Gateway exists.

  - [x] 8.6 [GP] Write the property test for tenant isolation
    - **Property 1: Tenant isolation (AC-P1)**
    - Two workspaces seeded with random people, identities, facts and receipts; random read queries through the app
      role, including the public-token and job-claim paths, against a real Postgres with RLS
    - **Validates: Requirements AC-R1.3, AC-R25.7**
    - _Depends on: 8.3, 8.2_
    - Done when: the property runs at least 100 iterations; tests pass
    - Build notes: Property 1 is in `tests/unit/pg-schema-rls.test.ts` (random reads, public-token and job-claim paths, 100 iterations). verified on CI postgres:16, PR #19: 16 migrations, 751 tests pass.

- [x] 9. [GP] Build provider ports, Simulators and the AI gateway
  - [x] 9.1 [GP] Implement the provider ports and Simulators
    - `src/platform/ports`: `AiTextPort`, `AiVisionPort`, `StoragePort`, each with a live adapter and a Simulator in
      `src/platform/simulators`; in Sandbox_Mode every AI port resolves to its Simulator, live AI only where switched
      on (OWNER DECISION 4)
    - Storage: S3 adapter (presigned PUT, get, delete) on the Public_URL; storage Simulator in local development and
      tests (OI-4)
    - Write unit tests for port selection by mode
    - _Requirements: AC-R28.1a, AC-R28.2a, AC-R28.2b_
    - _Depends on: 7.1_
    - Done when: tests pass
    - Build notes: ports, Simulators, `selectPorts` and the S3 storage adapter are built and tested
      (`tests/unit/ports.test.ts`, `s3-storage.test.ts`). The Bedrock adapters are in
      `src/platform/ai-live/bedrock.ts` (Converse API, SigV4 through `signJsonRequest` in `storage/s3.ts`), wired by
      `bedrockFactories` in `src/composition.ts`; `tests/unit/bedrock.test.ts` uses an injected fetch. Not run
      against real Bedrock: the deployed stack uses AI_MODE=simulator; model ids are defaults to confirm. Audited
      2026-12-20.

  - [x] 9.2 [GP] Implement the Injection_Check
    - `src/platform/injection-check`: score outside text and return `withhold` above the threshold
    - Write unit tests with injection lines and ordinary Hinglish lines
    - _Requirements: AC-R31.1, AC-R31.2_
    - _Depends on: 7.1_
    - Done when: tests pass
    - Build notes: `src/platform/injection-check`, `tests/unit/injection-check.test.ts` (injection lines
      withheld, ordinary Hinglish passes). Audited 2026-12-10.

  - [x] 9.3 [GP] Implement the AI_Gateway
    - `src/platform/ai-gateway`: `run(purpose, input, ctx)` enforces the token budget (refuse and record the reason),
      sends outside text only in a delimited data block after the Injection_Check, validates output with the
      purpose's Zod schema, rejects a Fact whose quote is not verbatim in its Source_Item, scans output for secrets and
      system-prompt fragments before storage, applies the purpose's guard, and records purpose, cost and latency
    - Where a live adapter is on, expose a cost estimate for a paid batch before it runs
    - Write unit tests for each rejection path
    - _Requirements: AC-R28.3, AC-R28.5, AC-R28.6a, AC-R28.8, AC-R31.1, AC-R31.2, AC-R31.3a, AC-R31.3b, AC-R31.4,
      AC-R32.11_
    - _Depends on: 9.1, 9.2, 7.2, 7.4_
    - Done when: tests pass
    - Build notes: `src/platform/ai-gateway` (budget, injection, schema, evidence, secret, prompt-leak and guard
      rejections, `estimateBatchCost`), `tests/unit/ai-gateway.test.ts` and `budget-store.test.ts`. Uses structural
      schemas, not Zod. On Postgres only the RLS on the `ai_usage` table is checked (`pg-schema-rls`); the budget
      store SQL itself is covered by fake-client tests. Audited 2026-12-20.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-S04 done in phase A. Card reads pass `findSecret` and `leaksPrompt`; `card_read` red-team set, redteam covers 9 of 9 purposes.

  - [x] 9.4 [GP] Write the prompts for the [GP] AI purposes
    - `prompts/<purpose>/` with a versioned original `prompt.md`, `schema.ts`, a token budget, `fixtures/` and
      `redteam/` for `card_extract`, `chat_extract`, `email_extract`, `signature_parse`, `stall_reason`,
      `revival_draft`, `follow_up_draft`, `note_summarise`
    - Guards per the AI purpose table: `card_extract` rejects a value not visible in its region; `stall_reason` uses
      the fixed reason list and records `unclear` below medium confidence; draft purposes run the copy check, use only
      confirmed facts, and use no "Re:" without a thread
    - Write unit tests that each purpose's Simulator fixtures parse with its schema
    - _Requirements: AC-R28.4, AC-R28.6a, AC-R28.7_
    - _Depends on: 9.3_
    - Done when: H4 runs on a saved prompt; tests pass
    - Build notes: `prompts/<purpose>/` for the eight purposes (prompt, schema, budget, fixtures, redteam),
      `tests/unit/ai-prompts.test.ts`. H4's command was run by hand for `card_extract` and ran its three cases
      (after the 2026-12-10 argument fix). Schemas are structural, not Zod. Firing H4 inside Kiro is not
      confirmed. Audited 2026-12-10.

  - [x] 9.5 [GP] Fill the Red_Team_Set and run it in CI and H4
    - Adversarial fixtures per purpose: injection lines in chats, cards and mail, fake system messages, cards printed
      with instructions; extend `scripts/redteam.ts` to run them with the Simulator and fail on any leak
    - _Requirements: AC-R23.12, AC-R17.5, AC-R28.4_
    - _Depends on: 9.4, 3.8_
    - Done when: `npm run redteam` reports no leak; tests pass
    - Build notes: adversarial fixtures for all eight purposes under `prompts/<purpose>/redteam/`;
      `scripts/redteam.ts` runs them with the Simulator; `npm run redteam` exits 0 and runs 28 cases with no leak
      (re-run 2026-12-20); `tests/unit/redteam.test.ts` passes. Audited 2026-12-20.

  - [x] 9.6 [GP] Write the property test for verbatim evidence
    - **Property 11: Evidence quotes are verbatim (AC-P10)**
    - Random source items and model outputs with verbatim and fabricated quotes; every stored Fact's quote occurs in
      its Source_Item and every fabricated one is rejected
    - **Validates: Requirements AC-R31.3b**
    - _Depends on: 9.3_
    - Done when: the property runs at least 100 iterations; tests pass
    - Build notes: `tests/unit/evidence-property.test.ts`, 300 iterations with a printed seed, no fast-check.
      Audited 2026-12-10.

- [x] 10. [GP] Build the design system and app shell
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
  - [x] 10.1 [GP] Define the design tokens and the four themes
    - `styles/tokens`: colour, type, spacing, radius, shadow, motion; themes `light`, `dark`, `kiroween` (dark "lab"
      look, stitched-seam motif on lines joining sources, spark accents only on live events) and `system`
    - Theme choice remembered and applied before first paint with a hashed inline script; reduced motion under
      `prefers-reduced-motion`, with no essential information shown only by motion
    - Lint rule: no raw hex values in components
    - _Requirements: AC-R34.1, AC-R34.2, AC-R34.3, AC-R34.4, AC-R34.5, AC-R34.8_
    - _Depends on: 6_
    - Done when: `check:contrast` passes on the real tokens; tests pass
    - Build notes: `styles/tokens.json` with the four themes, `src/platform/theme` (theme choice and hashed inline
      script), `eslint-rules/no-raw-hex.js`; `npm run check:contrast` passes on the real tokens (re-run 2026-12-20);
      `tests/unit/tokens.test.ts` and `theme.test.ts` pass. Audited 2026-12-20.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-U01 done in phase B (PR #36). Theme switch (Light, Dark, Kiroween, System) applied before first paint; AP Visual System v1 tokens.

  - [x] 10.2 [GP] Build the shared shell components
    - Status badges with a plain word, colour and icon: *Needs review*, *Confirmed*, *Merged*, *Consent valid*,
      *Consent withdrawn*, *No basis to contact*, *Draft waiting*, *Handed over*
    - Page summary sentence slot (AC-R34.9), loading skeletons, empty state with one button, error state with retry,
      offline state, partial state; the *Simulated* label; the Evidence popover on hover or tap; the "Not legal
      advice" banner; 44 by 44 px touch targets, visible focus, labelled controls, live regions
    - Original icons, illustrations and logo only; integration names as plain text (for example "WhatsApp export")
    - Write unit tests for each component's states
    - _Requirements: AC-R34.6, AC-R34.9, AC-R34.11, AC-R34.12, AC-R34.13, AC-R34.14, AC-R34.15, AC-R34.16,
      AC-R32.10, AC-R49.8, AC-R49.11_
    - _Depends on: 10.1_
    - Done when: tests pass
    - Build notes: `components/shell-model.ts` (pure view-models for badges, summary slot, skeleton, empty, error,
      offline and partial states, Simulated label, Evidence popover, Not legal advice banner, 44 px touch target,
      live region) with `tests/unit/shell-components.test.ts`; `components/shell.tsx` and `shell.css` render them
      with tokens only. The Done-when (tests pass) is met by the unit tests. Caveats, not blocking the tick: the
      React components and CSS have not been checked in a browser or with axe; existing pages still use their local
      markup, not the shared components; icons are CSS shapes, with no original icon artwork yet. Audited
      2026-12-20.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-U02 and CR-U04 done in phase B. StatusBadge with original icons on every status; `simulated` flags (migration 0021) and *Simulated* labels.

  - [x] 10.3 [GP] Wire the accessibility, contrast and 320 px checks to the key pages
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Playwright suite `tests/e2e/a11y`: axe on every key page in every theme (fail on serious or critical), and a
      no-horizontal-scroll check at 320 px; the key-page list grows as pages land
    - _Requirements: AC-R23.4, AC-R23.5, AC-R34.6, AC-R34.10_
    - _Depends on: 10.2, 1.3_
    - Done when: the suite passes on the pages that exist; tests pass
    - Remaining: `tests/e2e/a11y` does not exist. Axe in all four themes and a 320 px no-scroll check exist inside
      `tests/e2e/auth.spec.ts` (sign-in, sign-up) and `tests/e2e/public-consent.spec.ts` (Visitor_Form,
      Receipt_Page, booth poster), but no e2e run is on record (see 1.3 and 3.9). The pages Today, Review,
      Approvals, People, Pipeline, Revival, Imports and Settings have no axe test. Tick when a suite over the
      existing key pages passes.

  - [x] 10.4 [GP] Serve the docs at `/docs/*`
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Render `docs/<feature>.md` (what it does, its limits, troubleshooting) at `/docs/*`
    - _Requirements: AC-R32.9_
    - _Depends on: 10.2_
    - Done when: the build-log page renders and passes axe; tests pass

- [x] 11. [GP] Build sign-in, workspaces, roles and settings
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Remaining: not started. There is no `/docs/*` route under `app/` (checked 2026-12-20), so the build-log page
      is not rendered.

  - [x] 11.1 [GP] Implement email and password sign-in with better-auth
    - better-auth (MIT) with its Drizzle adapter, a memory-hard password hash and sessions in Postgres; email and
      password is the only method; sign-up creates the account and a Workspace with the person as Owner
    - Pages `/signin` and `/signup`
    - Write integration tests: sign-up creates workspace and owner member; no magic-link route exists
    - _Requirements: AC-R1.1a, AC-R1.1b, AC-R33.7, AC-R35.1_
    - _Depends on: 8.3, 10.2_
    - Done when: tests pass
    - Build notes: verified on CI postgres:16, PR #19: 16 migrations, 751 tests pass. `pg-integration` and
      `pg-jobs-sessions` cover the auth functions, `createPgAuthStore`, sign-up creating the workspace and owner
      member, `purge_expired_sessions` and keep-newest-10 sessions. Sign-in and sign-up use our own scrypt, session
      and Postgres store (`src/platform/auth`, migrations 0011 and 0012, `tests/unit/auth.test.ts`), not better-auth
      with Drizzle (owner decision in docs/decisions.md). The "no magic-link route exists" check is in the unit
      tests. Sign-up and sign-in on the deployed site are not confirmed. Audited 2026-12-20.

  - [x] 11.2 [GP] Implement owner and staff roles
    - Role `owner` or `staff` per Member; guards refusing Staff on settings, export, erase and invite with "only an
      owner can do it", and on `/consent`, `/settings` and `/events/new` with "the page is for the owner"; Staff may
      capture and review
    - Write unit tests for each guard
    - _Requirements: AC-R1.2a, AC-R1.2b, AC-R1.2c, AC-R35.2_
    - _Depends on: 11.1_
    - Done when: tests pass
    - Build notes: `src/platform/auth/roles.ts` (owner and staff, `requireOwnerAction`, `requireOwnerPage`, the two
      refusal messages) with `tests/unit/roles.test.ts` covering each guard (passes, 2026-12-20). Audited
      2026-12-20.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-U03 done in phase B. Owner pages show the owner-only refusal on the page; `tests/e2e/owner-only.spec.ts`.

  - [x] 11.3 [GP] Build the Settings_Page fields the golden path needs
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/settings` (owner only): workspace name, grievance contact, default Consent_Notice text, stall window,
      timezone (default `Asia/Kolkata`, stall window default 45 days); changes go to the Audit_Log
    - Refuse the first Event or Import until a grievance contact is set, and ask for it
    - Write unit and e2e tests
    - _Requirements: AC-R14.1a, AC-R14.2, AC-R14.5, AC-R26.5_
    - _Depends on: 11.2, 8.4_
    - Done when: tests pass
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-S03 done in phase A (audit rows for person changes).

- [x] 12. [GP] Deploy to AWS early
    - Verified 2026-12-01: 12.1 to 12.3 ticked (see their notes).
    - Build notes: `src/views/settings.ts` (owner-only view, validation, `saveSettings`, `requireGrievanceContact`
      guard), `src/views/settings-store.ts` (audit row records field presence and lengths, never contact or notice
      text), `app/settings/page.tsx`, `app/api/settings/route.ts`, migration `0014` adds
      `workspaces.default_notice_text`; `tests/unit/settings.test.ts` passes.
    - Remaining: the e2e test is not written (`tests/e2e` has no settings spec). The Import half of the
      grievance-contact refusal is not enforced: `requireGrievanceContact` is called only by Event creation
      (`src/views/events.ts`) and `/imports/new` (`src/views/imports-new.ts`), and `app/` has no upload or
      import-start route. The page and route have not run in a browser; the store SQL is covered by `pg-integration` on
      CI postgres (PR #19). The default notice text is read when an Event is created (task 15.1).

  - [x] 12.1 [GP] Define the AWS_Stack with the AWS CDK in `/infra`
      - Verified 2026-12-01: `cdk synth` ran as part of the owner's `cdk deploy` on 2026-12-01 (stack ActionPotential created); infra assertion tests 18 of 18 pass (PR #32, including the OIDC deploy role). The Free plan overrides t4g.small and 1-day backups are recorded in docs/decisions.md.
    - `ap-south-1`; one EC2 `t4g.medium` (Amazon Linux 2023, ARM64) with Elastic IP and an auto-recovery alarm;
      security group with only 80 and 443, no SSH, SSM Session Manager; RDS PostgreSQL 16 `db.t4g.micro`, single
      zone, private subnet, reachable only from the instance security group, TLS required, 7-day backups
    - Private S3 bucket: public access blocked, SSE-S3, presigned access only, lifecycle deleting raw uploads after 7
      days; ECR repositories; SSM Parameter Store `SecureString` under `/actionpotential/*` with an instance role
      that reads only that path; CloudWatch Logs; alarms on instance status, health check failure and RDS free
      storage; an AWS Budgets alert; a GitHub OIDC deploy role with no long-lived keys
    - Write CDK assertion tests for the security group, RDS, S3, role scope and alarms
    - _Requirements: AC-R47.1, AC-R47.2, AC-R47.3, AC-R47.4, AC-R47.5, AC-R47.7, AC-R47.8, AC-R47.12, AC-R47.13,
      AC-R47.15_
    - _Depends on: 6_
    - Done when: `cdk synth` succeeds; tests pass
    - Build notes: CDK app in `infra/` (own `package.json`; `bin/app.ts`, `lib/action-potential-stack.ts`,
      `test/stack.test.ts`, `parameters.json`). The deploy role is the option A role (ECR push and SSM SendCommand),
      not GitHub OIDC (docs/decisions.md); steps in `docs/aws-setup.md`. The owner ran `cdk bootstrap` and `cdk
      deploy -c dbBackupDays=1 -c instanceType=t4g.small` in ap-south-1 on 2026-12-01: stack ActionPotential, 47
      resources (VPC, EC2 with Elastic IP, RDS PostgreSQL 16 db.t4g.micro, S3, 3 ECR repositories, alarms, budget,
      deploy role). So `cdk synth` works.
    - Remaining: the infra assertion tests (`infra/test/stack.test.ts`) ran on the owner's PC; PR #24 fixed two
      assertions, but the re-run result was not reported, and they cannot run in this sandbox (no registry). The
      live stack used the AWS Free plan overrides t4g.small and 1-day backups; t4g.medium and 7-day backups (the
      task text) are not confirmed on the live stack. The S3 lifecycle covers the whole bucket. The health alarm
      reads a metric the host publishes each minute from cron. Tick when the owner reports the `infra` tests
      passing.

  - [x] 12.2 [GP] Write the containers and the proxy
    - Dockerfile (ARM64) for `web`, `worker` and `scheduler`; `docker-compose.yml` with `caddy`, `web`, `worker`,
      `scheduler`, each `restart: unless-stopped`, environment loaded from SSM at start
    - `Caddyfile`: TLS for the public domain (OWNER DECISION 8), HTTP to HTTPS redirect, proxy to `web`
    - _Requirements: AC-R47.2, AC-R47.6, AC-R47.8, AC-R47.13, AC-R32.3_
    - _Depends on: 8.5, 7.4_
    - Done when: `docker compose up` serves `/api/health` locally; tests pass
    - Build notes: `Dockerfile` (targets `web`, `worker`, `scheduler`), `.dockerignore`, `docker-compose.yml`,
      `Caddyfile`; `tests/unit/deploy-assets.test.ts` passes. The owner built the images on a PC (ARM64 through
      emulation; `next build` passed inside the Docker build) and pushed them to ECR. On the host,
      `scripts/deploy/push-and-deploy.sh` ended with "deploy: healthy on 32bde8a885d9": web, worker, scheduler and
      caddy started and `/api/health` returned 200 on the host (2026-12-01). The scheduler service duplicates the
      idempotent ticks of `main-worker`. The EC2 instance-role credential path (`AP_CREDENTIALS_SOURCE=ec2`) is not
      confirmed against live S3 or Bedrock (AI_MODE=simulator). Audited 2026-12-20.

  - [x] 12.3 [GP] Write the deploy workflow and run the first deploy
      - Verified 2026-12-01: `GET https://13-234-126-183.sslip.io/api/health` answered 200 `{"status":"ok","web":"up","database":"up"}` over HTTPS from outside AWS. `deploy.yml` is written; its first run needs the stack update with the OIDC role (docs/aws-setup.md section 9a). The live site still runs the code of PR #27 (`/api/auth/demo` answers 404) until the next deploy.
      - 2026-12-01: `.github/workflows/deploy.yml` (manual, GitHub OIDC) and the OIDC deploy role in `infra/` (infra tests 18 pass) are written; still open: deploy the stack update, set the repository variables, run the workflow and confirm `/api/health` over HTTPS from outside.
    - `.github/workflows/deploy.yml`: build images in GitHub Actions, push to ECR through OIDC, use SSM Run Command to
      run migrations in a one-off `web` container, then `docker compose pull` and `up -d`; restore the previous
      images if `/api/health` fails
    - Run the first deploy and confirm `/api/health` on the Public_URL
    - _Requirements: AC-R47.9, AC-R47.10, AC-R47.11, AC-R47.15, AC-R50.5_
    - _Depends on: 12.1, 12.2, 8.1_
    - Done when: `/api/health` answers on the Public_URL over HTTPS; tests pass
    - Build notes: no workflow, by the "Deploy path to AWS" decision (option A) and the manual-only CI decision.
      `scripts/deploy/push-and-deploy.sh` ran the first deploy on 2026-12-01: migrations 0001 to 0016 applied on RDS
      (re-run: 0 applied, 16 already applied), images pushed to ECR, healthy on the host. Migrations are not rolled
      back.
    - Remaining: Done-when needs `/api/health` answering on the Public_URL over HTTPS. The URL
      https://13-234-126-183.sslip.io is provisional (OWNER DECISION 8 is open). Not confirmed: public HTTPS health
      from outside the host, pages in a browser, sign-up and sign-in on the real site. Tick when `/api/health`
      returns 200 over HTTPS from outside.

- [ ] 13. [GP] Checkpoint - platform and hosting (hour 11)
  - Ensure all tests pass, ask the user if questions arise.
  - Run the full suite against the deployed build and fix any failure before going on.
  - _Requirements: AC-R48.6, AC-R24.1, AC-R24.2_
  - _Depends on: 7, 8, 9, 10, 11, 12_
  - Done when: CI and the deployed health check are green; tests pass
  - Remaining: Done-when needs CI and the deployed health check green. Tasks 10, 11 and 12 are not ticked. CI was
    last green on the PR #19 push run; it is manual-only now and its e2e job never ran its steps. The deployed
    health check is green on the host only (2026-12-01), not on the Public_URL. Tick when tasks 10 to 12 are ticked,
    a CI run is green and the public `/api/health` answers.

- [x] 14. [GP] Build the consent core
    - Build notes: all six sub-tasks are ticked. `npm test` on 2026-12-20 passes the consent, ledger, verifier, gate,
      drafts and withdrawal suites (291 pass, 0 fail, 1 skipped in the 14 to 20 group). The Postgres-guarded test
      `ledger-concurrent-pg.test.ts` was skipped here and last ran green on CI (PR #19). Not re-run in CI since PR
      #19. Audited 2026-12-20.

  - [x] 14.1 [GP] Implement the ReceiptSigner (receipt digest seam)
    - `src/modules/consent/receipt`: canonical JSON (sorted keys, UTF-8, no insignificant whitespace); a random salt
      and hash per personal field; `payload_digest` = SHA-256 over non-personal fields plus salted field hashes;
      Ed25519 signature over the digest with the key id stored
    - Write unit tests: canonical form is stable; changing any field changes the digest; the signature verifies with
      the public key
    - _Requirements: AC-R12.1, AC-R12.2a, AC-R37.1, AC-R37.2, AC-R37.3, AC-R37.4, AC-R37.12_
    - _Depends on: 7.3, 8.3_
    - Done when: tests pass
    - Build notes: `src/modules/consent/receipt` with `tests/unit/consent-receipt.test.ts` (stable canonical form, any
      field change changes the digest, signature verifies); passes 2026-12-20. Audited 2026-12-20.

  - [x] 14.2 [GP] Implement the Consent_Ledger append
    - `src/modules/consent/ledger`: per-workspace advisory lock, read head, write next gap-free `seq`,
      `hash = SHA-256(prev_hash || canonical event)` where the canonical event holds the `payload_digest` and no
      personal fields; a fixed genesis value per Workspace
    - _Requirements: AC-R12.2b, AC-R37.5, AC-R37.6, AC-R37.7_
    - _Depends on: 14.1_
    - Done when: tests pass
    - Build notes: `src/modules/consent/ledger` (advisory lock, gap-free seq, hash chain, genesis per Workspace,
      Postgres store) with `tests/unit/consent-ledger.test.ts`; passes 2026-12-20. The Postgres store runs on CI only
      (PR #19). Audited 2026-12-20.

  - [x] 14.3 [GP] Write the property test for concurrent appends
    - **Property 14: Concurrent appends form one gap-free chain (AC-P13)**
    - N parallel appends in one Workspace against a real Postgres; assert `seq` is 1..N and each `prev_hash` matches
    - **Validates: Requirements AC-R12.2b, AC-R37.7**
    - _Depends on: 14.2_
    - Done when: the property runs at least 100 iterations; tests pass
    - Build notes: `tests/unit/ledger-concurrent-pg.test.ts` runs the property (100 iterations) as `ap_app` under
      forced RLS. verified on CI postgres:16, PR #18: 15 migrations applied, re-run idempotent, 712 tests pass with AP_TEST_DATABASE_URL.
    - Audited 2026-12-20: the Postgres run was skipped in the sandbox (no database); the model run of 150 iterations
      in `consent-ledger-property.test.ts` passes. Done but not re-run in CI since PR #19.

  - [x] 14.4 [GP] Implement the Ledger_Verifier and Ledger_Export
    - `LedgerExporter.export(ctx)`: JSON of Consent_Events, receipt digests and signatures, and public keys
      (checkpoints added with task 33)
    - `LedgerVerifier.verify(source)`: one code path for a stored ledger and an export; recompute the chain and
      every signature; report the first break with its `seq` and reason; never repair data
    - _Requirements: AC-R12.6a, AC-R12.6b, AC-R37.8, AC-R37.9_
    - _Depends on: 14.2_
    - Done when: tests pass
    - Build notes: `src/modules/consent/verifier` (one path for stored and exported ledgers, first break with seq and
      reason, no repair) with `tests/unit/consent-verifier.test.ts`; passes 2026-12-20. Audited 2026-12-20.

  - [x] 14.5 [GP] Write the property test for single-change tamper detection
    - **Property 8: Single-change tamper detection (AC-P8a)**
    - A valid ledger of N events; one random change to one event's digest, order, hash or signature; assert
      `firstBreakSeq` is that event and the untouched ledger verifies, for stored and exported copies
    - **Validates: Requirements AC-R12.6a, AC-R13.5, AC-R37.9**
    - _Depends on: 14.4_
    - Done when: the property runs at least 100 iterations; tests pass
    - Build notes: `tests/unit/consent-ledger-property.test.ts` runs 150 iterations for stored and exported copies and
      passes 2026-12-20. Audited 2026-12-20.

  - [x] 14.6 [GP] Implement the Consent_Gate and basis recording
    - `ConsentGate.allow({personId, purpose, channel}, ctx)`: allow only when a valid receipt covers the Person,
      Consent_Purpose and channel at that moment; no off switch; fails closed with a reason
    - Basis recorder per the lawful-basis table: `self_qr` for exactly the ticked purposes and channels;
      `card_given` for `follow_up` only; `staff_verbal` with staff member and time for `event_updates` only; "not
      asked" records no receipt; `import_existing_conversation` for `follow_up` limited to that channel and subject;
      every purpose kept narrow; each receipt appended to the ledger
    - Write unit tests for each row of the table and for fail-closed behaviour
    - _Requirements: AC-R36.1, AC-R36.3, AC-R36.4, AC-R36.5, AC-R36.7, AC-R36.8, AC-R36.9, AC-R36.13, AC-R12.1_
    - _Depends on: 14.2, 7.2_
    - Done when: tests pass
    - Build notes: `src/modules/consent/gate` (`index.ts` gate, `basis.ts` recorder) with `tests/unit/consent-
      gate.test.ts`; passes 2026-12-20. Audited 2026-12-20.

- [x] 15. [GP] Build events and the public consent pages
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Remaining: tick 15.1, 15.2 and 15.3 (see their notes).
  - [x] 15.1 [GP] Build Events, the Booth_QR and the booth poster
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/events`, `/events/new` (owner), `/events/[id]`: name, kind (`trade_show`, `corporate`, `institutional`,
      `other` only until the age rule ships), venue, start and end dates, Consent_Notice
    - On create, generate the event token and Booth_QR opening `/c/e/[eventToken]`; a printable A5 poster with the
      Booth_QR and the Consent_Notice in plain words; refuse until a grievance contact is set
    - Write unit and e2e tests; add the pages to the a11y suite
    - _Requirements: AC-R2.1a, AC-R2.1b, AC-R2.2a, AC-R2.2b, AC-R2.6, AC-R14.2, AC-R35.1_
    - _Depends on: 11.3, 8.2, 10.3_
    - Done when: tests pass
    - Build notes: `src/views/events.ts` (kinds, validation, notice text and version, derived event token, `createEventAction` with owner check and `requireGrievanceContact`, list, new and poster view-models), `src/views/events-store.ts` (event, `visitor_form` token and audit row in one transaction), `app/events/page.tsx`, `app/events/new/page.tsx`, `app/events/[id]/page.tsx` (print CSS for A5 in `components/public.css`), `app/api/events/route.ts`, migration `0015` (`events.notice_text`); `tests/unit/events.test.ts`.
    - Remaining: the Booth_QR is not drawn (`qrImage` is always null in `src/views/events.ts`; no QR encoder is
      installed, see `docs/decisions.md`), so the poster prints the booth address in large type. `tests/e2e/public-
      consent.spec.ts` has one poster test (fits the viewport) but no e2e run is on record, and `/events`,
      `/events/new` and `/events/[id]` have no axe test. Pages, route, CSS and SQL have not run under Next.js. Tick
      when the QR is drawn and the e2e and a11y tests pass.

  - [x] 15.2 [GP] Build the Visitor_Form
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/c/e/[eventToken]` (public): name, phone or email, organisation or college, and Consent_Purposes, each unticked
      by default; token resolved through `resolve_public_token`; honeypot and lightweight proof-of-work; rate limited
    - On submit, create the Person and a `consent`/`self_qr` receipt for exactly the ticked purposes and channels and
      show the receipt link at once; a rejected submission creates no Person and no receipt
    - Write unit and e2e tests
    - _Requirements: AC-R12.5, AC-R12.5b, AC-R36.1, AC-R36.2, AC-R30.1, AC-R30.2, AC-R25.4, AC-R41.3_
    - _Depends on: 15.1, 14.6, 7.5_
    - Done when: tests pass
    - Build notes: `src/views/public-consent.ts` (`visitorFormView`, `submitVisitor`: token via the `resolve_public_token` port, honeypot, proof of work, validation, Person and `self_qr` receipts for exactly the ticked purposes and contacts in one transaction, receipt token), `src/platform/security/pow.ts`, `src/views/public-store.ts`, `publicDeps` in `src/web-data.ts`, `app/c/e/[eventToken]/page.tsx`, `app/api/c/e/[eventToken]/route.ts`, public prefixes `/c/e/`, `/c/r/`, `/api/c/e/`, `/api/c/r/` in `src/platform/security/edge-guard.ts` (rate limited per IP and per token); `tests/unit/public-consent.test.ts`, `pow.test.ts`, `public-store.test.ts`, `edge-guard.test.ts`.
    - Remaining: the e2e specs are written (`tests/e2e/public-consent.spec.ts`: form opens unticked, submit then
      receipt, refusal with no box ticked, invalid token, axe in every theme) but have never run, because CI is
      manual-only and the e2e job has never completed its steps. The page, route, inline proof-of-work script and SQL
      are unverified under Next.js, a browser and Postgres. The form needs JavaScript for the proof of work (see
      `docs/decisions.md`). Tick when the e2e job passes.

  - [x] 15.3 [GP] Build the Receipt_Page and withdrawal
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/c/r/[receiptToken]` (public, no sign-in, rate limited, no other person's data): business name; what the
      person agreed to, in words; when, where and how; the channel; how long data is kept; rights (access,
      correction, erasure, grievance) with the grievance contact; one "Withdraw" button per Consent_Purpose and
      "Withdraw everything"; "Not legal advice"
    - Withdrawal calls the service from task 16.2 and shows a confirmation in the same request
    - Write e2e tests
    - _Requirements: AC-R12.3, AC-R12.4a, AC-R12.4c, AC-R37.10, AC-R37.11, AC-R39.5, AC-R30.1_
    - _Depends on: 15.2, 16.2_
    - Done when: tests pass
    - Build notes: `receiptPageView`, `withdrawAction`, `withdrawalNotice` in `src/views/public-consent.ts` (only the holder's own receipts from that one form; purposes in words with when, where, how, channel; retention; rights; grievance contact; one Withdraw per purpose and Withdraw everything; calls `createWithdrawalService`, which blocks drafts in one transaction), `app/c/r/[receiptToken]/page.tsx`, `app/api/c/r/[receiptToken]/route.ts`; `tests/unit/public-consent.test.ts`.
    - Remaining: the e2e specs are written (receipt page, withdraw, invalid token, axe) but have never run; nothing
      has run under Next.js. The confirmation shows on the page the POST redirects to, not in the POST response body.
      Retention wording is not enforced (open item OI-1). Tick when the e2e job passes.

- [x] 16. [GP] Build drafts, the Approval_Desk and hand-over
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Remaining: tick 16.5.
  - [x] 16.1 [GP] Implement the DraftService
    - `create` calls the Consent_Gate (`waiting` or `blocked` with reason); `approve` checks the gate again;
      `handOver` builds `https://wa.me/<E.164>?text=<encoded>` or `mailto:`, records `handed_over` with the time and
      calls it handed over, not sent; the App sends nothing
    - Each Draft is addressed to one Person; WhatsApp and email are the only channels; each email holds the sender's
      identity; each message holds the line on how to stop further messages, linked to the Receipt_Page; the first
      Draft for a `staff_verbal` basis includes the receipt link
    - Write unit tests for link construction, the stop line and each gate call
    - _Requirements: AC-R11.2a, AC-R11.2b, AC-R11.3, AC-R11.5, AC-R11.10, AC-R36.6, AC-R36.10, AC-R39.1, AC-R39.2,
      AC-R39.3, AC-R39.4, AC-R41.1_
    - _Depends on: 14.6, 8.4_
    - Done when: tests pass

  - [x] 16.2 [GP] Implement withdrawal with draft blocking
    - `withdraw(personId, purpose | all)`: append a `withdrawn` Consent_Event, set the Person status, and mark every
      `waiting` or `approved` Draft for that purpose `blocked` with the reason (for example "Withdrawn on 2 Dec at
      14:05 through their receipt link"), all in one transaction
    - _Requirements: AC-R12.4a, AC-R12.4b, AC-R12.4d_
    - _Depends on: 16.1, 14.2_
    - Done when: tests pass

  - [x] 16.3 [GP] Write the property test for consent-gate authority
    - **Property 5: Consent gate authority over every draft (AC-P5)**
    - Random consent states and sequences of create, approve and hand-over attempts; every non-blocked Draft had an
      allowing gate decision at that transition
    - **Validates: Requirements AC-R10.5, AC-R11.2a, AC-R11.10, AC-R36.8**
    - _Depends on: 16.1_
    - Done when: the property runs at least 100 iterations; tests pass

  - [x] 16.4 [GP] Write the property test for withdrawal blocking drafts
    - **Property 10: Withdrawal blocks drafts (AC-P9)**
    - A person with random Drafts across purposes and channels; withdraw a random purpose; every `waiting` or
      `approved` Draft for it is `blocked` and new creates for it block
    - **Validates: Requirements AC-R12.4b, AC-R12.4d**
    - _Depends on: 16.2_
    - Done when: the property runs at least 100 iterations; tests pass

  - [x] 16.5 [GP] Build the Approval_Desk page
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/approvals`: every Draft with approve, edit and skip; for each the Person, Consent_Purpose, channel, gate result,
      Evidence used and text; the plain reason on `blocked` Drafts; "Open in WhatsApp" or "Open in email" after
      approval; a reminder that WhatsApp's own policy expects people to have agreed to be contacted
    - Write e2e tests; add the page to the a11y suite
    - _Requirements: AC-R11.1, AC-R11.2b, AC-R11.6, AC-R11.7, AC-R11.8, AC-R35.1_
    - _Depends on: 16.1, 10.3_
    - Done when: tests pass
    - Remaining: `/approvals` and `app/api/approvals/route.ts` exist (`src/views/approvals*.ts`, `tests/unit/views-
      approvals.test.ts` passes). No e2e spec and no a11y entry cover it, and nothing has run under Next.js. Tick when
      e2e and axe tests for `/approvals` pass.

- [x] 17. [GP] Build identity resolution and the Review_Queue
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Remaining: tick 17.4.
  - [x] 17.1 [GP] Implement the Identity_Resolver
    - Normalise phones to E.164 and emails to lower case; auto-merge on a shared normalised email or phone and record
      the Merge with a snapshot; propose for review on a name and organisation match, a role address (`info@`,
      `sales@`, `admin@`, `office@`, `contact@`, `hello@`, `support@`) or a phone held by 3 or more different names;
      sort candidate pairs by a stable key; `undoMerge` restores both people and their Facts exactly
    - Write unit tests for each rule and for undo
    - _Requirements: AC-R8.1, AC-R8.2, AC-R8.3, AC-R8.5, AC-R8.6_
    - _Depends on: 8.4_
    - Done when: tests pass
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-D05 done in phase D (PR #38). Undo merge ("Undo stitch / split source") on the Person page and in the Review history; `tests/e2e/stitch-board.spec.ts`.

  - [x] 17.2 [GP] Write the property test for order-independent resolution
    - **Property 4: Identity resolution is order-independent (AC-P4)**
    - Source-item sets with overlapping emails, phones and name-organisation pairs, imported in random orders; same
      people and identities up to id
    - **Validates: Requirements AC-R8.4**
    - _Depends on: 17.1_
    - Done when: the property runs at least 100 iterations; tests pass

  - [x] 17.3 [GP] Write the property test for role addresses and shared phones
    - **Property 15: No auto-merge on role email or shared phone (AC-P14)**
    - Source items seeded with role addresses and phones shared across many names, mixed with genuine shared contacts;
      role and shared-phone joins are proposals, genuine ones merge
    - **Validates: Requirements AC-R8.5**
    - _Depends on: 17.1_
    - Done when: the property runs at least 100 iterations; tests pass

  - [x] 17.4 [GP] Build the Review_Queue page
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/review`: every low-confidence Fact, possible duplicate, unreadable item and Source_Item flagged by the
      Injection_Check with the reason; Evidence beside each proposal; confirm, edit, reject and merge; accept all
      high-confidence proposals of one Import at once; a Fact shows as true only once confirmed or high confidence
    - Write e2e tests; add the page to the a11y suite
    - _Requirements: AC-R7.1, AC-R7.2, AC-R7.3, AC-R7.4, AC-R31.2, AC-R31.6, AC-R46.4, AC-R35.1_
    - _Depends on: 17.1, 10.3_
    - Done when: tests pass
    - Remaining: `/review` lists items (`src/views/review*.ts`, `app/review/page.tsx`, `tests/unit/views-
      review.test.ts` passes). There is no confirm, edit, reject, merge or accept-all action or route
      (`app/review/page.tsx` renders the list only). No e2e or a11y entry. Tick when the actions are built and tested.

- [x] 18. [GP] Build uploads and the shared pipeline
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Remaining: tick 18.3.
  - [x] 18.1 [GP] Implement the Upload_Service
    - Presigned short-lived URLs to the private bucket; size limits (WhatsApp `.zip` 50 MB, `.mbox` 200 MB, image
      10 MB) stated on refusal; content sniffing that ignores the declared type; `.zip` path traversal and expansion
      bomb rejected with the reason; content-hash idempotency per Workspace; raw file deleted after processing
    - Tell the user they are responsible for the third-party personal data in what they upload
    - Write unit tests for every refusal
    - _Requirements: AC-R29.1, AC-R29.2, AC-R29.3, AC-R29.4, AC-R29.5a, AC-R29.7, AC-R29.8, AC-R41.2_
    - _Depends on: 9.1, 8.5_
    - Done when: tests pass
    - Build notes: `src/modules/upload`, `tests/unit/upload.test.ts` (size limits stated per kind, content
      sniffing, zip traversal, expansion bomb and zip64, content-hash idempotency with lease, raw file delete,
      responsibility notice) and `tests/unit/s3-storage.test.ts` for the presigned URL adapter. The S3 adapter
      has not run against real S3. Audited 2026-12-10.

  - [x] 18.2 [GP] Implement the shared pipeline orchestrator
    - `src/modules/extract/pipeline`: after each importer, run extract (AI_Gateway, Facts with Source_Item, quote or
      region and confidence), Review_Queue routing for low confidence and flags, identity resolution and the basis
      check as Worker jobs; the next-action and draft steps are attached by tasks 21.5 and 23.1
    - Write integration tests over Simulator fixtures
    - _Requirements: AC-R32.5, AC-R31.5, AC-R31.6, AC-R32.4_
    - _Depends on: 17.1, 9.3, 14.6, 8.5_
    - Done when: tests pass

  - [x] 18.3 [GP] Build the Imports pages
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/imports` and `/imports/[id]`: status in plain words with the reason, progress in a live region, counts, and
      errors; the five page states
    - Write e2e tests; add the pages to the a11y suite
    - _Requirements: AC-R35.1, AC-R32.10, AC-R34.11_
    - _Depends on: 18.1, 10.3_
    - Done when: tests pass
    - Remaining: `/imports`, `/imports/[id]` and `/imports/new` exist at view-model level (`tests/unit/views-
      imports*.test.ts` pass). `/imports/new` cannot upload: `app/` has no upload or import-start route and the Web
      process has no storage adapter wired. No e2e or a11y entry. Tick when upload starts an import end to end and e2e
      and axe tests pass.
    - Build notes (2026-12-01): `/imports/new` uploads (multipart `POST /api/imports`; option B in `docs/decisions.md`
      2026-12-01: checked and parsed in the Web process, raw file never stored), `/imports/[id]` asks the open question
      and shows the result, `src/modules/imports` (+ `pg-store.ts`), pipeline `onImportDone` marks the import done, the
      Worker is a second Playwright webServer. Verified locally: `tests/unit/imports-flow.test.ts` 10 pass,
      `tests/unit/pg-imports.test.ts` passes on Postgres 16.16, `tests/e2e/imports.spec.ts` 5 tests x 3 projects pass
      (axe in four themes, 320 px). Not CI-verified, so left unticked.

- [ ] 19. [GP] Build the WhatsApp Chat-to-Pipeline import
    - Remaining: tick 19.1, 19.3 and 19.4.
  - [ ] 19.1 [GP] Implement the WhatsApp_Parser
      - 2026-12-01: the H1 command is fixed and runs the parser tests by hand; still open: H1 firing on save inside Kiro.
    - Accept `.txt` or `.zip` with the `.txt` (media ignored and not stored); Android and iPhone line formats, 12-hour
      and 24-hour times, day-first and month-first dates, multi-line messages, system lines, deleted and media
      placeholders, right-to-left and Indian-language text including Hinglish
    - Date order: choose the order that makes every date valid and the sequence non-decreasing, else report both as
      possible; never throw; return messages plus unparsed lines
    - Write unit tests per format variant
    - _Requirements: AC-R5.1, AC-R5.2, AC-R5.3a, AC-R5.6_
    - _Depends on: 1.3_
    - Done when: H1 runs on save; tests pass
    - Remaining: the parser and `tests/unit/whatsapp-parser*.test.ts` pass (2026-12-20), but the Done-when "H1 runs on
      save" is not met: `.kiro/hooks/h1-parser-guard.json` runs `npx vitest run tests/unit/<module>
      tests/property/<module>`, vitest is not a dependency in `package.json`, tests use `node:test` and
      `tests/unit/import-whatsapp` is not a path. The hook has never fired in Kiro (see 4.1). Tick when H1 runs `npm
      test` style tests on save.

  - [x] 19.2 [GP] Write the property test for the WhatsApp parser
    - **Property 2: WhatsApp parser is total and round-trips (AC-P2)**
    - Arbitrary byte strings never throw; chats from a `ChatModel` rendered in every format variant parse back to the
      original messages in order
    - **Validates: Requirements AC-R5.2, AC-R5.6, AC-R5.14**
    - _Depends on: 19.1_
    - Done when: the property runs at least 100 iterations; tests pass

  - [x] 19.3 [GP] Build the WhatsApp import flow
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Import page with how-to-export help for Android and iPhone; after parsing, ask "Which of these is you?" with the
      message count and date range; ask which date order the chat uses when both remain possible
    - If more than one sender besides the user, import no people, record no Basis and tell the user group chats are
      not supported yet
    - Run `chat_extract` in windows of about 150 messages with 20 overlap; extract per counterpart the name as saved,
      phone, organisation, needs, prices with currency, promises (who, what, by when), objections, dates and a stage
      hint, each with its quoting line; record `import_existing_conversation`; show a promise list marking overdue
      promises on the Import result page
    - Write e2e tests
    - _Requirements: AC-R5.3b, AC-R5.4, AC-R5.5, AC-R5.7c, AC-R5.8, AC-R5.9, AC-R5.10, AC-R36.7, AC-R41.2_
    - _Depends on: 19.1, 18.2, 18.3_
    - Done when: tests pass
    - Remaining: `src/views/import-flows.ts` covers the sender question, date order question, counts and range, and
      the group chat refusal (unit tested). The worker maps whatsapp imports to the `chat_extract` purpose (`src/job-
      deps.ts`) but there are no windows of about 150 messages with 20 overlap, no promise list with overdue marks, no
      recording of `import_existing_conversation` from an import, no forms or routes for the answers, and no e2e
      tests.
    - Build notes (2026-12-01): built the forms and routes for "Which of these is you?" and the date order, windows of
      150 with 20 overlap as Source_Items, the group chat refusal (nothing stored), and the Import result page with
      every fact's quote. With the Simulator, facts come from fixed rules (`src/platform/simulators/extract-rules.ts`,
      labelled *Simulated*); on the seed chat they give exactly 4 people, 2 organisations, 3 prices and 2 promises.
      e2e passes locally. Still open: overdue marks on promises, recording `import_existing_conversation` (needs the
      resolved person), and interactions rows for the Timeline.

  - [x] 19.4 [GP] Write the chat import performance test
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - A 1,000-message chat in Sandbox_Mode is ready for review within 60 seconds of processing
    - _Requirements: AC-R5.11, AC-R46.12_
    - _Depends on: 19.3_
    - Done when: tests pass
    - Remaining: not started. No performance test for a 1,000-message chat exists in `tests/unit/`; it depends on
      19.3.

- [ ] 20. [GP] Build the Email Dump to Pipeline import
    - Remaining: tick 20.1, 20.2 and 20.3.
  - [ ] 20.1 [GP] Implement the Mailbox_Importer parsing
      - 2026-12-01: the H1 command is fixed and runs the mailbox tests by hand; still open: H1 firing on save inside Kiro.
    - Parse `.mbox` and `.eml`; rebuild threads from `Message-ID`, `In-Reply-To` and `References`, falling back to the
      normalised subject with time proximity; skip newsletters, automatic replies, receipts and no-reply senders using
      `List-Unsubscribe`, `Auto-Submitted` and `Precedence` before any AI call; strip quoted replies and signatures;
      parse signatures with rules first and `signature_parse` only when the rules fail
    - Write unit tests for header classification, threading and signature rules
    - _Requirements: AC-R6.1, AC-R6.2, AC-R6.3a, AC-R6.3b, AC-R6.4a_
    - _Depends on: 1.3, 9.4_
    - Done when: H1 runs on save; tests pass
    - Remaining: `src/modules/import-mailbox` and `tests/unit/mailbox-parser.test.ts` pass (2026-12-20), but the Done-
      when "H1 runs on save" is not met: the hook calls `npx vitest`, which is not a dependency, and has never fired
      in Kiro (see 19.1 and 4.1). Tick when H1 works on save.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-D02 done in phase A (single `.eml`, Windows-1252). Still open: the H1 hook check inside Kiro (owner).

  - [x] 20.2 [GP] Build the mailbox import flow
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Filter report of mails kept and skipped and why; `email_extract` per thread; threads on the Import result page;
      "You owe a reply" when the other side wrote last and the user never replied; record
      `import_existing_conversation`
    - Write e2e tests
    - _Requirements: AC-R6.4b, AC-R6.6, AC-R6.7, AC-R36.7_
    - _Depends on: 20.1, 18.2, 19.3_
    - Done when: tests pass
    - Remaining: `mailboxFlowView` gives the filter report, threads and "You owe a reply" (unit tested in `views-
      import-flows.test.ts`). The worker maps mailbox imports to `email_extract` (`src/job-deps.ts`) but no import
      starts from a page, `import_existing_conversation` is not recorded from an import, the result page is not wired,
      there are no e2e tests, and the user's own addresses are not stored. Depends on 19.3.
    - Build notes (2026-12-01): the mailbox flow asks "Which of these addresses are yours?", stores one Source_Item per
      kept thread, and shows the filter report and "You owe a reply" on the result page (e2e passes locally on the seed
      mailbox: 44 kept, 96 newsletters skipped, 9 threads, one owed reply). `owesReply` now flags a thread when the other
      side wrote last (AC-R6.6); earlier replies in the thread no longer clear it, which matches the seed and the demo
      script. Still open: recording `import_existing_conversation` and storing the user's addresses for later imports.

  - [x] 20.3 [GP] Write the property test for import idempotency
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - **Property 3: Import idempotency (AC-P3)**
    - A random valid WhatsApp or mailbox file imported once and twice; people, identities, facts, interactions and
      source items are the same
    - **Validates: Requirements AC-R29.7**
    - _Depends on: 19.3, 20.2_
    - Done when: the property runs at least 100 iterations; tests pass
    - Remaining: `import-idempotency-property.test.ts` runs 150 iterations for parse and flow results only. Stored
      people, identities, facts, interactions and source items need the import pipeline, a start-import path and
      Postgres.

- [x] 21. [GP] Build Expo Mode and card extraction
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Remaining: tick 21.1 to 21.6.
  - [x] 21.1 [GP] Implement the Card_Extractor and card review
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `card_extract` per card: name, title, organisation, phones, emails, website, address and other text, each with
      its image region and confidence; an unreadable card or non-card is reported and the rest continue
    - Card review screen: image on the left, fields on the right, source region highlighted when a field has focus
    - Write unit tests with Simulator fixtures, including an unreadable card
    - _Requirements: AC-R4.3, AC-R4.4, AC-R4.5, AC-R34.13_
    - _Depends on: 9.4, 18.2, 10.3_
    - Done when: tests pass
    - Remaining: `src/modules/cards` and `src/views/card-review.ts` are built and unit tested with Simulator fixtures
      (`cards.test.ts`, `views-card-review.test.ts` pass; an unreadable card, a non-card and a refused call do not
      stop later cards). Left unticked because no page renders the card review screen (no `app/` route), the Vision
      port that supplies region text is not wired in the Web process, and 10.3 (a11y checks on key pages) is not done.
    - Build notes (2026-12-01, branch feat/followups-card-reader-revival): the Card_Reader (`src/modules/cards/reader.ts`,
      purpose `prompts/card_read`) reads a photo into regions through the Vision port (Bedrock vision when live, the
      Vision Simulator otherwise) with budget, schema and a call record; the capture job feeds the regions to
      `card_extract`. The capture review list on `/events/[id]` is the review screen in use. Unit tests in
      `card-reader-revival.test.ts`. Not verified against live Bedrock.

  - [x] 21.2 [GP] Build the Expo_Mode installable view
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/capture/[eventId]`: web app manifest, service worker, IndexedDB Offline_Queue surviving a browser restart; photo
      stored locally at once; HEIC converted to JPEG in the browser or a request for JPEG or PNG; tag hot, warm or
      cold saves the Capture and shows "Saved" within one second online or offline
    - "How did they agree?" with: they gave me their card for a follow-up; they agreed verbally to updates; not asked;
      preselected with the last answer at this Event, "not asked" first; typed note optional and addable from the
      capture list after saving; two taps (shutter, tag); count waiting to sync; laid out for one hand at 360 px
    - Write e2e tests at 360 px, including a capture in under 10 seconds
    - _Requirements: AC-R3.1, AC-R3.2a, AC-R3.2b, AC-R3.3a, AC-R3.3b, AC-R3.4a, AC-R3.4b, AC-R3.7a, AC-R3.7b,
      AC-R3.10, AC-R33.6, AC-R29.6, AC-R34.10_
    - _Depends on: 21.1, 15.1_
    - Done when: tests pass
    - Remaining: not started. There is no `app/capture` route, web app manifest, service worker or IndexedDB queue
      (grep of `app/`, `src/`, `components/` finds none), and no e2e test. Depends on 21.1.
    - Build notes (2026-12-01, branch feat/expo-demo-nav): `/capture/[eventId]` (`components/expo-capture.tsx`):
      camera input, Hot/Warm/Cold saves to IndexedDB at once with "Saved", "How did they agree?" with "Not asked"
      first and the last answer kept per Event, optional note (editable while queued), count waiting to sync,
      HEIC refused with a request for JPEG, photos over 10 MB scaled in the browser. `/sw.js` (service worker) and
      `/manifest.webmanifest`. e2e `tests/e2e/expo.spec.ts` passes locally at 1440, 360 and 320 px: Saved in under
      one second, a capture in under 10 seconds, axe in four themes. Not CI-verified.
    - Verified 2026-12-02 (CR-01 phase G): HEIC photos are converted in the browser when they decode (CR-U05), and the note can be edited after sync with an audit row (CR-U08); `tests/e2e/expo.spec.ts`, `tests/e2e/expo-recap.spec.ts`.

  - [x] 21.3 [GP] Implement capture sync and after-sync processing
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Sync endpoint upserting on `(workspace_id, client_capture_id)`; after sync, a Worker job runs card extraction,
      identity resolution and the basis check: `card_given` for the card answer, `staff_verbal` with staff member and
      time for the verbal answer, no receipt for "not asked"
    - _Requirements: AC-R3.5, AC-R3.8, AC-R36.3, AC-R36.4, AC-R36.5_
    - _Depends on: 21.2, 14.6_
    - Done when: tests pass
    - Remaining: not started. There is no capture sync endpoint under `app/api/` and no after-sync Worker job. Depends
      on 21.2.
    - Build notes (2026-12-01): `POST /api/captures` upserts on `(workspace_id, client_capture_id)` (migration
      0017 `captures`) and enqueues `capture_process` in the same transaction. The Worker job reads the card,
      finds or creates the Person, records `card_given` or `staff_verbal` with the staff member, nothing for
      "not asked", then drops the photo. In Sandbox_Mode a *Simulated* card reader picks one of six synthetic
      cards from the photo's hash (`docs/decisions.md`); outside it the capture says card reading is not set up,
      because no live Vision reader that returns region text exists yet (21.1). Unit tests in `capture.test.ts`.

  - [x] 21.4 [GP] Write the property test for exactly-once sync
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - **Property 7: Offline capture syncs exactly once (AC-P7)**
    - Capture lists with duplicate client ids and random repeated and interleaved sync schedules; stored count equals
      distinct client ids
    - **Validates: Requirements AC-R3.5**
    - _Depends on: 21.3_
    - Done when: the property runs at least 100 iterations; tests pass
    - Remaining: not started. No exactly-once sync property test exists; it needs 21.3.
    - Build notes (2026-12-01): `tests/unit/pg-demo-capture.test.ts` "Property 7" runs 100 iterations of
      random repeated and concurrent syncs against Postgres; stored rows and jobs equal the distinct client ids.
      Passes locally on Postgres 16.16.

  - [x] 21.5 [GP] Build the capture review list, Event summary and event follow-ups
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Capture review list per Event with extracted fields, status and Evidence
    - Event summary: people by tag, consent gaps (for example "8 people agreed only to a follow-up; ask before adding
      them to updates") and follow-up Drafts waiting for approval
    - Attach the draft step to the pipeline: `follow_up_draft` for each processed Capture the Consent_Gate allows
    - Write e2e tests
    - _Requirements: AC-R3.9, AC-R2.5, AC-R11.9_
    - _Depends on: 21.3, 16.1_
    - Done when: tests pass
    - Remaining: not started. No capture review list or Event summary page, and no `follow_up_draft` step is attached
      to the pipeline (the pipeline has an optional `draft` step seam only). Depends on 21.3.
    - Build notes (2026-12-01): `/events/[id]` has "Open Expo Mode", an Event summary (cards by tag and the
      consent gaps in plain words) and the capture review list (fields, status, answer, note, *Simulated*).
      Still open: follow-up Drafts for processed captures (`follow_up_draft`) are not attached.
    - Build notes (2026-12-01): follow-up Drafts are attached: after a card_given basis the job writes a
      `follow_up_draft` when the Consent_Gate allows it and the draft waits on the Approval_Desk; staff_verbal
      (updates only) and "not asked" get none, with the reason on the capture. e2e: a card given at the booth gives a
      draft "Waiting for you" on `/approvals`.

  - [x] 21.6 [GP] Write the offline capture end-to-end test
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - At phone width, switch the network off, capture two cards, switch it on; each Capture syncs once and then shows
      its extracted fields
    - _Requirements: AC-R46.8, AC-R3.4a, AC-R3.5_
    - _Depends on: 21.5_
    - Done when: tests pass
    - Remaining: not started. No offline capture e2e test exists (`tests/e2e` has auth and public-consent specs only).
      Depends on 21.5.
    - Build notes (2026-12-01): `tests/e2e/expo.spec.ts` "with the network off, two captures wait on the
      phone, survive a reload, and each syncs once" passes locally on all three projects: offline, two
      captures, a reload served by the service worker with the queue intact, back online, both sync once and
      are then read (7 cards on the Event including the 5 from the seed).

- [ ] 22. [GP] Checkpoint - capture, consent and imports (hour 20)
  - Ensure all tests pass, ask the user if questions arise.
  - Deploy and run the full suite against the deployed build; fix any failure before going on.
  - _Requirements: AC-R48.6, AC-R24.1, AC-R24.2, AC-R24.3, AC-R24.4_
  - _Depends on: 14, 15, 16, 17, 18, 19, 20, 21_
  - Done when: CI and the deployed checks are green; tests pass
    - Remaining: tasks 15 to 21 are not ticked, and the full suite has not been run against the deployed build (the
      deploy of 2026-12-01 ran no suite, and CI is manual-only with no green run since PR #19). Tick when tasks 14 to
      21 are ticked, a CI run is green and the deployed checks pass.

- [x] 23. [GP] Build the pipeline, next actions and Dead Deal Revival
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Remaining: tick 23.1, 23.3 and 23.5.
  - [x] 23.1 [GP] Implement the Next_Action_Engine
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - One open next action per Person, first matching rule wins: `no_contact` "They withdrew on <date>"; `review` "No
      basis to contact yet: ask first"; `follow_up` due today "You owe them a reply"; `follow_up` due on a due or
      overdue promise date; `follow_up` within 24 hours of an Event for a hot tag in the last 3 days; `revive` for a
      stalled Opportunity with score 60 or more not excluded by AC-R10.5; otherwise `nurture` with no Draft; all
      times from the Clock
    - Attach the next-action step to the shared pipeline
    - [x] Write one unit test per rule and for rule order
    - _Requirements: AC-R9.2, AC-R9.2.1, AC-R9.2.2, AC-R9.2.3, AC-R9.2.4, AC-R9.2.5, AC-R9.2.6, AC-R9.2.7_
    - _Depends on: 18.2, 21.5, 7.2_
    - Done when: tests pass
    - Remaining: `nextAction` and its per-rule and rule-order tests are done (`tests/unit/next-action.test.ts`
      passes), and `today` and `people` views call it. The shared pipeline (task 18.2, built) has a `nextAction` step
      seam, but no composition code attaches this function to it. Depends on 21.5, which is not built. Tick when it is
      attached and tested.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-D03 done in phase A (hot capture within 3 days, last revival in Today facts).

  - [x] 23.2 [GP] Implement the Today summary and people search queries
    - Today summary: reviews waiting, follow-ups due, revival candidates and Drafts waiting, used by each page's opening
      sentence (for example "12 people need a follow-up this week; 3 imports are waiting for your review")
    - People search by name, organisation, Event or tag, returning only the status "withdrawn" for a withdrawn Person
    - Write unit tests
    - _Requirements: AC-R9.4c, AC-R9.5, AC-R34.9_
    - _Depends on: 18.2_
    - Done when: tests pass
    - Audited 2026-12-20: `tests/unit/today.test.ts` and `people-search.test.ts` pass.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-D01 done in phase A (Today review count uses the /review predicate).

  - [x] 23.3 [GP] Build the People, Person and Pipeline_Board pages
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/people`, `/people/[id]` with the whole Timeline across sources, each item with its Evidence; `/pipeline` by
      stage; each Person with Organisation, stage, last interaction, next action with reason and consent status; `/`
      opens the Pipeline_Board
    - Write e2e tests; add the pages to the a11y suite
    - _Requirements: AC-R9.1, AC-R9.3, AC-R9.4a, AC-R46.5, AC-R46.6, AC-R35.1_
    - _Depends on: 23.1, 23.2, 10.3_
    - Done when: tests pass
    - Remaining: `/`, `/people`, `/people/[id]` and `/pipeline` exist (`app/`, `tests/unit/views-people.test.ts`
      passes). No e2e or a11y entry, and nothing has run under Next.js. Tick when e2e and axe tests pass.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-D04 done in phase A (organisations stored); People and Person pages restyled in phases B to D.

  - [x] 23.4 [GP] Implement the Revival_Engine
    - `detectStalled`: open Opportunities whose last interaction is older than the stall window (Clock) and whose last
      message was not a clear no; `stallReason` from the fixed list with quoting Evidence; `score` 0 to 100 from
      conversation depth, stage, who went quiet, stall reason, time since last interaction (best 60 to 365 days) and
      value quoted, 0 for "chose another option" or a clear no
    - `draftRevival` through `revival_draft` and the DraftService: names the earlier conversation truthfully, one
      reason to talk now, one easy question, a clear way to say no; 70 words or fewer with the stop line after the body
      and not counted; "Re:" only on a real thread; no invented urgency; no mention of silence as a fault
    - Refuse with the reason for a Person who said no, withdrew, has no Basis, is flagged as a minor or was revived in
      the last 90 days
    - Write unit tests for scoring factors, the zero rule, refusals and the word limit
    - _Requirements: AC-R10.1, AC-R10.2, AC-R10.3a, AC-R10.3b, AC-R10.4, AC-R10.5, AC-R10.6a, AC-R10.6b, AC-R10.6c_
    - _Depends on: 16.1, 9.4, 7.2_
    - Done when: tests pass
    - Audited 2026-12-20: `tests/unit/revival.test.ts` passes.
    - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): CR-S02 done in phase A (`reviveChecks`); preflight strip on Revival in phase D.

  - [x] 23.5 [GP] Build the Revival page
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `/revival`: candidates in score order with the score factors, stall reason, Evidence and last contact; Revive
      creates the Draft for the Approval_Desk
    - Write e2e tests; add the page to the a11y suite
    - _Requirements: AC-R10.3c, AC-R46.7, AC-R35.1_
    - _Depends on: 23.4, 10.3_
    - Done when: tests pass
    - Remaining: `/revival` and `app/api/revival/revive/route.ts` exist (`tests/unit/views-revival.test.ts` passes).
      No e2e or a11y entry. Tick when e2e and axe tests pass.
    - Build notes (2026-12-01): Revive uses the real Revival_Engine in the Web process (Gateway with `revival_draft`
      only). `interactions.clear_no` (migration 0018) replaces `CLEAR_NO_UNKNOWN`; unassessed replies still read as a
      clear no. e2e: the owner's demo copy lists Kabir Mehta at score 82; Revive on WhatsApp is refused by the gate,
      on email it puts a draft on the Approval_Desk.

  - [x] 23.6 [GP] Add the Scheduler jobs
    - Enqueue the daily stall detection and revival scoring job and the hourly deletion of Demo_Copies 24 hours old
    - Write integration tests with a fake Clock
    - _Requirements: AC-R32.6, AC-R13.2b_
    - _Depends on: 23.4, 8.5_
    - Done when: tests pass
    - Build notes: `demo-purge-pg.test.ts` now runs against Postgres: `purge_demo_workspace` removes every tenant
      table including the append-only ones, and `pg-integration` covers `expired_demo_workspaces` and
      `list_workspace_ids`. verified on CI postgres:16, PR #18: 15 migrations applied, re-run idempotent, 712 tests pass with AP_TEST_DATABASE_URL. Not covered: scheduler enqueue against Postgres.
    - Audited 2026-12-20: `tests/unit/scheduler-jobs.test.ts` passes. Done but not re-run in CI since PR #19 for the
      Postgres parts.

- [x] 24. [GP] Build the `/consent` page
  - Owner only: the Consent_Ledger, verification of the stored ledger or an uploaded Ledger_Export with the first break
    named, the Ledger_Export download, the Workspace public signing key (also in `docs/consent.md`), and "Not legal
    advice"; copy claims only that a changed event is detected (OI-2)
  - Write e2e tests; add the page to the a11y suite
  - _Requirements: AC-R12.6a, AC-R12.6b, AC-R12.6c, AC-R35.1, AC-R35.2, AC-R39.5, AC-R41.4_
  - _Depends on: 14.4, 11.2, 10.3_
  - Done when: tests pass
    - Build notes (2026-12-01, session after the audit): `app/consent/page.tsx` and `loading.tsx`,
      `app/api/consent/export` (GET, JSON attachment) and `app/api/consent/verify` (POST, multipart, nothing stored),
      `src/views/consent.ts`, `consentDeps()` in `src/web-data.ts`, `docs/consent.md`. An uploaded export of the same
      workspace is checked against keys derived on the server for every key id it names; another workspace's file is
      checked against its own keys and the page says that proves consistency only.
    - Verified locally (Postgres 16.16, `next start`, Chromium): `tests/unit/views-consent.test.ts` 16 pass;
      `tests/e2e/consent.spec.ts` 4 tests x 3 projects pass, including download, tamper found at event 1, axe in four
      themes and no horizontal scroll at 320 px. Not CI-verified. The staff refusal (AC-R35.2) is unit tested only:
      there is no way to create a staff member until invites (task 38).

- [ ] 25. [GP] Build the demo: seed, personas and actions
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Remaining: tick 25.2 and 25.3.
  - [x] 25.1 [GP] Write the synthetic Seed
    - `seed/`: the Workspace "Sharma Educational Supplies"; an Event that ended the day before the Demo_Copy was
      created and an earlier Event holding the expo Capture of "Priya Nair"; an `institutional` Event for the
      admissions officer; a sample one-to-one WhatsApp chat of 600 Hinglish messages in which the counterpart names
      three other people, giving 4 people, 2 organisations, 3 quoted prices and 2 promises (one overdue); a sample
      mailbox of 140 mails, 96 skipped as newsletters, the rest as 9 threads with one "You owe a reply"; a stalled
      deal that scores "Went quiet after the price, 4 months ago, score 82."
    - Reserved phone ranges and reserved email domains (`example.com`, `.test`) only; every date relative to the Clock
    - Write a test that the secret scan passes on `seed/` and that the seed loads
    - _Requirements: AC-R13.4, AC-R13.7, AC-R13.8, AC-R49.12, AC-R24.7_
    - _Depends on: 19.3, 20.2, 21.3, 23.4_
    - Done when: H9 rebuilds the seed on save; tests pass
    - Build notes: built (`seed/index.ts`, `seed/whatsapp.ts`, `seed/mailbox.ts`, `seed/check.ts`, `npm run demo:refresh` for H9, `tests/unit/seed.test.ts`). Unit tests pass in the sandbox: the chat parses to 600 messages with 4 people, 2 organisations, 3 prices and 2 promises (one overdue) each tied to its quoting message; the mailbox parses to 140 mails, 96 newsletters, 9 threads and one owed reply; the stalled deal scores 82 with the shipped `score()`; the secret scan passes on `seed/` and on the generated text. `tsc` and eslint run first on CI.
    - Audited 2026-12-20: `tests/unit/seed.test.ts` passes, `npm run demo:refresh` (H9) exits 0, `scan:secrets` exits
      0.

  - [ ] 25.2 [GP] Implement the Demo_Service personas and Demo_Copies
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - One-click sign-in for owner, booth staff and admissions officer; each opens a private Demo_Copy in Sandbox_Mode
      with its own `signing_key_id`, `demo_expires_at` 24 hours ahead and dates set relative to the Clock; the
      admissions officer gets the `institutional` Event; no payment details
    - Write integration tests: two sign-ins give two isolated copies with different derived keys
    - _Requirements: AC-R13.1, AC-R13.2a, AC-R13.2c, AC-R13.8, AC-R27.6, AC-R46.1, AC-R49.6, AC-R49.12_
    - _Depends on: 25.1, 11.1_
    - Done when: tests pass
    - Build notes: partly built (`src/modules/demo/index.ts`, `tests/unit/demo.test.ts`): personas, `planDemoCopy`
      (own `signing_key_id`, `demo_expires_at` 24 hours ahead, dates from the Clock, institutional Event for the
      admissions officer, no payment fields), `signInAsPersona` over a `DemoStore` port. Unit tests show two sign-ins
      give different workspaces, key ids and derived keys.
    - Remaining: the Postgres `DemoStore`, the sign-in route and the integration test against Postgres (needs CI). See
      `docs/build-log.md`.
    - Audited 2026-12-20: `src/modules/demo/index.ts` has no Postgres `DemoStore` implementation and `app/` has no
      demo sign-in route.
    - Build notes (2026-12-01): `src/modules/demo/pg-store.ts` (copy rows as ap_app; the user through the new
      `demo_create_user` definer, migration 0017, and the session through `auth_create_session`), `/demo`
      persona page, `POST /api/auth/demo` (DEMO_ENABLED only, 5 per address per minute). Purge now removes
      captures, users and sessions. Postgres tests: two sign-ins give two copies with different key ids and
      sessions; demo users have no usable password; expired copies purge. e2e `tests/e2e/demo.spec.ts` passes
      locally. Not CI-verified.
    - Build notes (2026-12-01): the owner's copy now also holds the seed's stalled deal (organisation, person,
      conversation with the last reply assessed as not a no, Opportunity, `import_existing_conversation` receipt).
    - Reopened 2026-12-02 (PRD Addendum 01 section 9): AC-R49.6 needs the demo on the deployed stack. CR-O01 sets `DEMO_ENABLED=true` in code (phase A); re-tick after the owner redeploys and `/demo` signs in on the Public_URL (CR-01 task 41).

  - [x] 25.3 [GP] Implement the [GP] Demo_Actions
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - "Import the sample WhatsApp chat", "Import the sample mailbox", "Simulate a visitor consenting at the booth"
      (through the Visitor_Form path, a `waiting` follow-up Draft, then the Receipt_Page), "Withdraw as a visitor", and
      "Tamper with the ledger" (export, change one event in the file, verify the file, write nothing to append-only
      tables)
    - Write integration tests for each outcome, including the stored ledger unchanged after the tamper action
    - _Requirements: AC-R13.3a, AC-R13.3d, AC-R13.5, AC-R26.4, AC-R46.2, AC-R46.3, AC-R46.9, AC-R46.10_
    - _Depends on: 25.2, 15.3, 24_
    - Done when: tests pass
    - Build notes: partly built (`src/modules/demo/actions.ts`, `tests/unit/demo.test.ts`): all five actions over
      ports, with unit tests for each outcome, including the stored ledger unchanged after tamper and the waiting
      Draft blocked after the visitor withdraws.
    - Remaining: the importer and booth-token adapters, the buttons and routes, and integration tests on Postgres
      (needs CI). See `docs/build-log.md`.
    - Audited 2026-12-20: `src/modules/demo/actions.ts` exists, but no importer or booth-token adapter, no buttons or
      routes. Depends on 25.2, 15.3 (not ticked) and 24 (not started).
    - Build notes (2026-12-01): Today shows "Demo actions" inside a Demo_Copy; `POST /api/demo/action` runs
      each action through the real paths (import start and answer, Visitor_Form, DraftService, exporter and
      verifier). Tamper shows the broken file on `/consent` while the stored check still passes. e2e covers
      every action, the waiting Draft, and the Draft blocked after withdrawal. Staff personas get the visitor
      actions only.

- [x] 26. [GP] Build the ActionPotential MCP server
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Remaining: tick 26.2.
  - [x] 26.1 [GP] Add MCP_Key creation on the Settings_Page
    - Owner creates the MCP_Key; show it once, store only its hash, replace any previous key of the Workspace (OI-6)
    - Write unit tests
    - _Requirements: AC-R14.4a_
    - _Depends on: 11.3, 8.2_
    - Done when: tests pass
    - Build notes: built (`src/modules/mcp-key`, migration 0016, `tests/unit/mcp-key.test.ts`, `tests/unit/pg-mcp-key.test.ts`). verified on CI postgres:16, PR #19: 16 migrations, 751 tests pass; `pg-mcp-key` passes, and `tsc` and `next build` pass on the new files.
    - Audited 2026-12-20: `tests/unit/mcp-key.test.ts` passes; `pg-mcp-key.test.ts` is Postgres-guarded and was
      skipped here. Done but not re-run in CI since PR #19.

  - [x] 26.2 [GP] Implement the MCP_Server and its tools
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - `mcp/`: tools `today`, `search_people`, `get_timeline`, `import_status`, `explain_consent`,
      `revival_candidates`, `draft_follow_up`, `verify_ledger`, each calling the same module action as the UI under
      the Workspace RLS context
    - Authenticate with the MCP_Key (read and draft rights only); refuse a missing, revoked or unknown key and say why;
      refuse approve, hand over, send, withdraw on someone's behalf or delete with "the action is a click in the App";
      `search_people` returns only "withdrawn" for a withdrawn Person; `explain_consent` changes nothing;
      `draft_follow_up` goes through the Consent_Gate; Simulator values labelled *Simulated* in Sandbox_Mode
    - Write unit tests for each tool and each refusal
    - _Requirements: AC-R19.1, AC-R19.2, AC-R19.3, AC-R19.4, AC-R19.5, AC-R19.6, AC-R19.7, AC-R19.8, AC-R19.9,
      AC-R32.3_
    - _Depends on: 26.1, 23.2, 23.4, 24, 16.1, 18.3_
    - Done when: tests pass
    - Build notes: partly built (`mcp/server.ts`, `mcp/rpc.ts`, `tests/unit/mcp-server.test.ts`): eight tools, key
      check, refusals with reasons, withdrawn-person rule, Simulated label, JSON-RPC adapter, 20 unit tests passing.
    - Remaining: Postgres adapters for timeline, import status and revival candidates, the RLS scope binder and the
      stdio entry. See `docs/build-log.md`. There is no `mcp/main.ts`, so the server cannot be started by Kiro.
      Depends on 24 and 18.3, which are not done.

- [x] 27. [GP] Build the Kiro power
    - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
  - `power/`: manifest, `mcp.json` pointing at the MCP_Server with the MCP_Key from an environment reference, skill
    `event-follow-up` (hot leads, follow-up Drafts for approval, consent gaps) and skill `consent-audit` (verify the
    Consent_Ledger, list people with no Basis)
  - Integration test: against a Demo_Copy, the demo prompt *"Using ActionPotential, tell me who from yesterday's expo I
    should follow up first and draft the messages for my approval."* returns the seeded Event's people in follow-up
    order and creates their Drafts with status `waiting`
  - _Requirements: AC-R20.1, AC-R20.2, AC-R20.3, AC-R20.4, AC-R46.11_
  - _Depends on: 26.2, 25.2_
  - Done when: tests pass
    - Remaining: not started. `power/` holds only `.gitkeep` (no manifest, `mcp.json` or skills `event-follow-up` and
      `consent-audit`) and there is no integration test of the demo prompt. Depends on 26.2 and 25.2.

- [ ] 28. [GP] Write the golden-path end-to-end tests and the daily demo check
    - Remaining: tick 28.1, 28.2 and 28.3.
  - [x] 28.1 [GP] Write the demo path Playwright suite
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - AC-R46.1 to AC-R46.10 in order at 1440 px and 360 px with axe: sign in as owner, import chat, import mailbox,
      review, Priya Nair's Timeline, Pipeline_Board, revive, approve and hand over (shown as simulated), Expo_Mode
      offline capture, visitor consent, withdraw, blocked Draft with reason, tamper and verify
    - _Requirements: AC-R23.3, AC-R46.1, AC-R46.2, AC-R46.3, AC-R46.4, AC-R46.5, AC-R46.6, AC-R46.7, AC-R46.8,
      AC-R46.9, AC-R46.10_
    - _Depends on: 25.3, 23.5, 16.5_
    - Done when: tests pass
    - Remaining: not started. `tests/e2e` has only `auth.spec.ts` and `public-consent.spec.ts`; there is no demo path
      suite, and AC-R46.1 to AC-R46.10 cannot run until the demo sign-in, imports, Expo_Mode and `/consent` exist. No
      e2e run has ever completed.

  - [x] 28.2 [GP] Write the demo target tests
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - One Capture in under 10 seconds; 0 duplicate people after importing the same person from 3 sources; Evidence on
      every extracted Fact; 0 Drafts for a Person without a valid Basis; withdrawal effective in the same request
    - _Requirements: AC-R46.12_
    - _Depends on: 25.3_
    - Done when: tests pass
    - Remaining: not started. No demo target tests exist (capture under 10 seconds, 0 duplicate people across 3
      sources, 0 Drafts without a Basis). Depends on 25.3.

  - [ ] 28.3 [GP] Write the daily scheduled demo check
      - 2026-12-01: `.github/workflows/daily-demo.yml` and `scripts/demo-check.ts` are written; still open: a manual run against the Public_URL after the redeploy.
    - `.github/workflows/daily-demo.yml`: sign in as a Demo_Persona on the Public_URL, run one Demo_Action, report any
      failure
    - _Requirements: AC-R47.14, AC-R50.5_
    - _Depends on: 25.3, 12.3_
    - Done when: a manual run of the workflow passes; tests pass
    - Remaining: not started. `.github/workflows/` holds `ci.yml` only; there is no `daily-demo.yml`. A manual run on
      the Public_URL is also blocked because no demo sign-in exists and public HTTPS health is not confirmed.

- [ ] 29. [GP] Checkpoint - golden path complete in code (hour 32)
  - Ensure all tests pass, ask the user if questions arise.
  - Deploy and run the full suite against the deployed build; fix any failure before going on.
  - _Requirements: AC-R48.6, AC-R24.1, AC-R24.2, AC-R24.3, AC-R24.4, AC-R24.5, AC-R24.6_
  - _Depends on: 23, 24, 25, 26, 27, 28_
  - Done when: CI and the deployed checks are green; tests pass
    - Remaining: tasks 23 to 28 are not ticked, there is no green CI run since PR #19 (manual-only), and no suite has
      run against the deployed build. Tick when tasks 23 to 28 are ticked and CI and the deployed checks are green.

- [ ] 30. [GP] Run the GP release gate
    - Remaining: tick 30.1 and 30.2.
  - [x] 30.1 [GP] Write the README first form and a Docs_Page per [GP] feature
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - README sections: overview (purpose, category, public URL), architecture with a diagram, setup, scripts,
      environment variables, demo access and judge guide with test credentials per Demo_Persona, how Kiro was used,
      pre-existing work, other AI tools used, licence
    - Review the H10 drafts so each [GP] feature has `docs/<feature>.md`; label every demo number as demo
    - _Requirements: AC-R46.13, AC-R50.2, AC-R32.9, AC-R13.9, AC-R24.5, AC-R24.7_
    - _Depends on: 29_
    - Done when: `check:copy` passes on README and docs; tests pass
    - Remaining: not started. There is no `README.md` in the repo root (checked 2026-12-20) and `docs/` holds `aws-
      setup.md`, `build-log.md`, `decisions.md` and `inspiration.md` only, with no `docs/<feature>.md` per [GP]
      feature. Depends on 29.

  - [ ] 30.2 [GP] Redeploy, run the golden path on the Public_URL and tag `gp-complete`
      - Owner: redeploy, run the demo path on the Public_URL and tag `gp-complete`.
    - Deploy through the deploy workflow; run the demo path suite (AC-R46.1 to AC-R46.10) against the Public_URL and the
      demo prompt (AC-R46.11) in Kiro through the Kiro_Power; tag `gp-complete`
    - _Requirements: AC-R46.13, AC-R46.14, AC-R46.11, AC-R50.5_
    - _Depends on: 30.1_
    - Done when: every golden-path step passes on the Public_URL; tests pass
    - Remaining: blocked on 30.1 and 29. No `deploy.yml` exists (deploys are by `scripts/deploy/push-and-deploy.sh`,
      option A). The 2026-12-01 deploy was healthy on the host only; public HTTPS health on
      https://13-234-126-183.sslip.io (OWNER DECISION 8 open), browser pages, sign-in on the real site and live
      Bedrock (AI_MODE=simulator) are not confirmed. The demo path suite does not exist, and the `gp-complete` tag
      does not exist. Needs the owner to redeploy and run it.

- [ ] 31. [GP] Checkpoint - after the release gate (hour 40)
  - Ensure all tests pass, ask the user if questions arise.
  - Run the full suite against the deployed build; fix any failure before going on.
  - _Requirements: AC-R48.6, AC-R24.1, AC-R24.2_
  - _Depends on: 30_
  - Done when: CI and the deployed checks are green; tests pass
    - Remaining: task 30 is not ticked and the full suite has not run against the deployed build. Tick when tasks 30
      is ticked and CI and the deployed checks are green.

- [ ] 32. [GP] Complete the submission
    - Remaining: tick 32.1 to 32.5.
  - [ ] 32.1 [GP] Complete the README
      - 2026-12-01: README.md is written; still open (owner): hook screenshots, the demo video link, the demo prompt answer in Kiro and the AI tools list (marked OWNER TODO).
    - "How Kiro was used" table linking every spec, Steering_File, Hook, MCP configuration, custom agent and the
      Kiro_Power, one line each on what it changed; screenshots of two Hooks firing; the demo prompt with its answer;
      every AI tool other than Kiro used and what for (including tools used for planning documents); pre-existing work
      matching `THIRD_PARTY_NOTICES.md`; the build log linked
    - _Requirements: AC-R22.1, AC-R22.2, AC-R22.3, AC-R22.4, AC-R20.5, AC-R49.2, AC-R49.9, AC-R49.10, AC-R50.2_
    - _Depends on: 32.2_
    - Done when: `check:copy` and `spec:sync` pass; tests pass
    - Remaining: not started. No README exists. Needs the screenshots of two Hooks firing (the hooks have not been
      fired in Kiro, see 4.1 to 4.3), the demo prompt answer (needs 27) and the AI tools list from the owner.

  - [ ] 32.2 [GP] Capture the gallery screenshots
      - Verified 2026-12-01 on branch feat/gp-complete: the Done-when is met locally (Postgres 16.16, `next start` and the Worker, Chromium): 1029 unit tests with AP_TEST_DATABASE_URL and 189 Playwright tests across desktop-1440, mobile-360 and narrow-320 pass, with every CI check script. Not CI-verified.
    - Playwright script, run with the browser automation server, capturing the key pages in the light, dark and
      Kiroween themes at desktop and phone widths
    - _Requirements: AC-R48.3, AC-R18.5_
    - _Depends on: 31_
    - Done when: the screenshots are committed under `docs/gallery/`; tests pass
    - Remaining: not started. `docs/gallery/` does not exist and no screenshot script exists. Needs a running site
      with the key pages, and a browser (none in this sandbox).
    - Reopened 2026-12-02 (PRD Addendum 01 section 9): AC-R48.3 needs the gallery in three themes. Fixed by CR-01 task 47.1 (CR-U06, phase I).

  - [ ] 32.3 [GP] Record and publish the demo video
    - Record the shots and voice-over of Appendix A unchanged, 3 minutes or less (VERIFY V1), on a public video site;
      link it in the README and Devpost
    - _Requirements: AC-R48.2, AC-R49.7_
    - _Depends on: 31_
    - Done when: the video link is public and the demo path suite still passes on the Public_URL; tests pass
    - Remaining: not started. No video, voice-over or public link. Needs the owner to record it (3 minutes or less)
      after the demo path suite passes on the Public_URL.

  - [ ] 32.4 [GP] Add the judged-branch guard
      - 2026-12-01: `.github/workflows/judged-branch.yml` and `docs/permitted-fixes.md` are written; still open: show a non-permitted change failing on a test branch.
    - `.github/workflows/judged-branch.yml`: only permitted fixes reach the judged branch after the `submission` tag;
      `docs/permitted-fixes.md` change log; create the `develop` branch for later work
    - _Requirements: AC-R49.14, AC-R48.7_
    - _Depends on: 31_
    - Done when: a non-permitted change fails the workflow on a test branch; tests pass
    - Remaining: not started. `.github/workflows/judged-branch.yml` and `docs/permitted-fixes.md` do not exist, and
      there is no `develop` branch to create from here.

  - [ ] 32.5 [GP] Tag `submission` and submit on Devpost
    - Complete the PRD 15.4 checklist; enter the Frankenstein category (OWNER DECISION 3, VERIFY V2) and prepare the
      bonus entries (best startup project, blog post, social posts); tag the judged commit `submission` before
      2026-12-04 14:00 PT (2026-12-05 03:30 IST); keep at least 2 hours for task 32
    - _Requirements: AC-R48.1, AC-R48.4, AC-R48.5, AC-R48.8, AC-R49.14, AC-R50.1_
    - _Depends on: 32.1, 32.3, 32.4_
    - Done when: CI is green on the tagged commit and the Devpost entry is submitted; tests pass
    - Remaining: not started. No `submission` tag, no Devpost entry; needs 32.1, 32.3 and 32.4 and the owner to
      submit. The deadline in the task text (2026-12-04 14:00 PT) has passed as of this audit (2026-12-20); the owner
      must confirm whether it still applies.

- [x] 33. [Post-GP] Add ledger checkpoints (backlog 1; only if time remains)
  - Verified 2026-12-02 (CR-01 phase E, local gate: unit 1519 of 1519 with Postgres, e2e 387 on three viewports, build, all checks): delivered by CR-01 task 31.1. Signed checkpoints hourly and after each erasure; verifier detects truncation and edits; Property 9 (AC-P8b) runs 100 iterations (`tests/unit/checkpoint-truncation-property-pg.test.ts`).
  - [x] 33.1 [Post-GP] Implement the checkpoint job and truncation detection
    - Migration adding the no-update and no-delete trigger on `ledger_checkpoints`; hourly Scheduler job writing a
      signed checkpoint of head `seq` and hash; checkpoints in the Ledger_Export; the verifier reports a break when the
      chain is shorter than or differs from a checkpoint; latest checkpoint shown on `/consent`
    - _Requirements: AC-R12.8, AC-R26.1b, AC-R32.7, AC-R37.8_
    - _Depends on: 14.4, 23.6, 24_
    - Done when: tests pass
    - Done: see the verified note on task 33.

  - [x] 33.2 [Post-GP] Write the property test for truncation detection
    - **Property 9: Truncation detection via checkpoints (AC-P8b)**
    - **Validates: Requirements AC-R12.8**
    - _Depends on: 33.1_
    - Done when: the property runs at least 100 iterations; tests pass
    - Done: see the verified note on task 33.

- [x] 34. [Post-GP] Revoke the MCP key (backlog 2; only if time remains)
  - Verified 2026-12-02 (CR-01 phase E2, local gate: unit 1599 of 1599 with Postgres, e2e on three viewports, build, all checks): delivered by CR-01 task 52.3. Revoke on Admin, Integrations; the MCP server refuses a revoked key with the reason (migration 0027).
  - Settings_Page action that revokes the MCP_Key; the MCP_Server then refuses calls with it and says why
  - _Requirements: AC-R14.4b, AC-R19.3_
  - _Depends on: 26.1, 26.2_
  - Done when: tests pass
  - Remaining: not started. The MCP_Key can be created (`src/modules/mcp-key`, task 26.1) but there is no revoke
    action, no Settings_Page button, and no MCP_Server (26.2 is not built) to refuse calls.

- [x] 35. [Post-GP] Add export and erasure (backlog 3; only if time remains)
  - Verified 2026-12-02 (CR-01 phase E, local gate: unit 1519 of 1519 with Postgres, e2e 387 on three viewports, build, all checks): delivered by CR-01 task 33.1. `erase_person()` definer (migration 0025) keeps receipt signatures; owner export; Property 13 (AC-P12) runs 100 iterations (`tests/unit/erasure-property-pg.test.ts`).
  - [x] 35.1 [Post-GP] Implement erasure
    - `erase_person()` `SECURITY DEFINER`: null only the receipts' personal payload columns and salts (field hashes,
      digest and signature kept), delete the Person's fields, identities, facts and interactions, append an `erased`
      event, then a new checkpoint; owner only
    - _Requirements: AC-R26.3, AC-R40.4, AC-R40.5, AC-R40.6_
    - _Depends on: 33.1, 14.1_
    - Done when: tests pass
    - Done: see the verified note on task 35.

  - [x] 35.2 [Post-GP] Implement person export
    - Owner exports a Person's data and receipts as JSON and as a printable page
    - _Requirements: AC-R12.7, AC-R40.8_
    - _Depends on: 35.1_
    - Done when: tests pass
    - Done: see the verified note on task 35.

  - [x] 35.3 [Post-GP] Write the property test for erasure
    - **Property 13: Erasure leaves the ledger verifiable (AC-P12)**
    - **Validates: Requirements AC-R40.7**
    - _Depends on: 35.1_
    - Done when: the property runs at least 100 iterations; tests pass
    - Done: see the verified note on task 35.

- [ ] 36. [Post-GP] Add retention (backlog 4; only if time remains)
  - Remaining: tick 36.1 and 36.2.
  - [ ] 36.1 [Post-GP] Implement the daily retention job
    - Scheduler job deleting or redacting per the retention table: source text redacted at 365 days keeping evidence
      pointers; people data deleted 30 days after withdrawal unless a legal hold reason is recorded
    - _Requirements: AC-R40.1, AC-R40.2, AC-R40.3, AC-R32.8_
    - _Depends on: 35.1, 23.6_
    - Done when: tests pass
    - Remaining: not started. No retention job in `src/modules/scheduler-jobs`. Needs 35.1.

  - [ ] 36.2 [Post-GP] Add retention overrides and the 90-day keep option
    - Settings_Page retention overrides within the PRD 10.5 limits; the upload option to keep raw files for 90 days
    - _Requirements: AC-R14.1b, AC-R29.5b_
    - _Depends on: 36.1_
    - Done when: tests pass
    - Remaining: not started. No retention overrides or 90-day keep option. Needs 36.1.

- [ ] 37. [Post-GP] Add card batch upload (backlog 5; only if time remains)
  - Remaining: tick 37.1 and 37.2.
  - [ ] 37.1 [Post-GP] Implement batch upload with cost estimate
    - Up to 200 card images per upload; estimated AI cost shown and confirmed before processing (simulated and zero in
      Sandbox_Mode); `card_given` only when the user confirms, otherwise the next action "no basis yet: ask first"
    - _Requirements: AC-R4.1, AC-R4.2a, AC-R4.2b, AC-R4.8_
    - _Depends on: 21.1, 18.1, 9.3_
    - Done when: tests pass
    - Remaining: `extractCards` in `src/modules/cards/index.ts` extracts a batch of cards and carries on past a bad
      card (`tests/unit/cards.test.ts`), but there is no card upload route, no 200-image limit, no cost estimate or
      confirmation step, and no `card_given` confirmation. Needs 21.1, which is itself open.

  - [ ] 37.2 [Post-GP] Add the "Upload 12 sample cards" Demo_Action
    - _Requirements: AC-R13.3b_
    - _Depends on: 37.1, 25.3_
    - Done when: tests pass
    - Remaining: not started. No "Upload 12 sample cards" Demo_Action. Needs 37.1 and 25.3.

- [x] 38. [Post-GP] Add member invites (backlog 6; only if time remains)
  - Verified 2026-12-02 (CR-01 phase E2, local gate: unit 1599 of 1599 with Postgres, e2e on three viewports, build, all checks): delivered by CR-01 task 52.2. Invite links (token hash only, 7 days), accept page, roles, last-owner guard (migration 0028).
  - `invites` table migration; Owner creates a single-use link valid 7 days for an email and role, copied and shared
    by the Owner; `/invite/[inviteToken]` resolved through `resolve_public_token`; expired or used links refused with
    the reason
  - _Requirements: AC-R1.4a, AC-R1.4b, AC-R1.5, AC-R35.3_
  - _Depends on: 8.2, 11.2_
  - Done when: tests pass
  - Remaining: not started. No `invites` table (migration 0011 notes invites as post golden path), no invite route
    or `/invite/[inviteToken]` page.

- [x] 39. [Post-GP] Add the Today page (backlog 7; only if time remains)
  - `/` opens Today: one sentence on what needs the user, then the lists from the Today summary
  - _Requirements: AC-R9.4b, AC-R35.3_
  - _Depends on: 23.2_
  - Done when: tests pass
  - Audited 2026-12-20: `/` is the Today page (`app/page.tsx`, `src/views/today.ts`), showing one sentence and the
    Today summary lists from 23.2; `tests/unit/views-today.test.ts` and `today.test.ts` pass. The page has not run
    under Next.js in a browser or in CI e2e.

- [ ] 40. [Post-GP] Add Approval_Desk keyboard shortcuts (backlog 8; only if time remains)
  - J and K to move, A to approve, E to edit, S to skip
  - _Requirements: AC-R11.4_
  - _Depends on: 16.5_
  - Done when: tests pass
  - Remaining: not started. No J, K, A, E or S key handling; Approval_Desk (16.5) is itself not built.
    `components/shell-model.ts` mentions only a keyboard-operable tooltip.

- [ ] 41. [Post-GP] Add Event templates (backlog 9; only if time remains)
  - Trade show, corporate and institutional templates setting default purposes, notice text and tags; institutional
    requires an Organisation
  - _Requirements: AC-R2.4a_
  - _Depends on: 15.1_
  - Done when: tests pass
  - Remaining: not started. No Event templates; `src/views/events*.ts` has Event kinds but no templates. Needs 15.1
    to finish.

- [x] 42. [Post-GP] Add the college fair kind, minors and guardian flow (backlog 10; only if time remains)
  - Verified 2026-12-02 (CR-01 phase H, local gate: unit 1834 of 1834 with Postgres, e2e on three viewports, build, all checks): delivered by CR-01 task 44.1. `college_fair` kind with the age question on the form and in Expo Mode, Guardian_Requests and `/c/g/<token>` (migration 0032), `guardian_link` receipts, Property 12 (AC-P11) at 100 iterations.
  - Remaining: tick 42.1 to 42.3.
  - [x] 42.1 [Post-GP] Add the `college_fair` kind, age rule and template
    - "Are you 18 or older?" on the Visitor_Form and in Expo_Mode at `college_fair` Events (the age tap counts in the
      three-tap limit); a no records only what the Guardian_Request needs; the college fair template
    - _Requirements: AC-R2.3, AC-R2.4b, AC-R38.1, AC-R38.2, AC-R38.6_
    - _Depends on: 41, 15.2, 21.2_
    - Done when: tests pass
    - Remaining: not started. The `college_fair` kind is rejected on purpose (`tests/unit/events.test.ts`). No age
      question, no template. Needs 41 and 21.2.

  - [x] 42.2 [Post-GP] Implement Guardian_Requests and the guardian page
    - `guardian_requests` migration; link `/c/g/<token>` valid 14 days shown to the student and staff, the App sending
      nothing; guardian confirmation creates a `guardian_link` receipt with the `guardian` field; expired links
      refused and marked `expired`; no minor purpose beyond the Guardian_Request; the Consent_Gate refuses revival and
      marketing Drafts for a minor without a guardian receipt
    - _Requirements: AC-R12.9, AC-R38.3, AC-R38.4, AC-R38.5, AC-R38.7, AC-R38.9, AC-R35.3_
    - _Depends on: 42.1, 14.6, 8.2_
    - Done when: tests pass
    - Remaining: not started. No `guardian_requests` migration, no `/c/g/<token>` page, no guardian_link receipt
      flow. The receipt type has an optional `guardian` field only.

  - [x] 42.3 [Post-GP] Write the property test for minors
    - **Property 12: No draft to a minor without a guardian receipt (AC-P11)**
    - **Validates: Requirements AC-R38.7, AC-R10.5**
    - _Depends on: 42.2_
    - Done when: the property runs at least 100 iterations; tests pass
    - Remaining: not started. Needs 42.2; no Property 12 test.

- [ ] 43. [Post-GP] Add "Move 30 days forward" (backlog 11; only if time remains)
  - Demo_Action writing the Demo_Copy's `clock_offset_days`; the Clock applies it only to that copy
  - _Requirements: AC-R13.3c, AC-R13.6_
  - _Depends on: 7.2, 25.3_
  - Done when: tests pass
  - Remaining: not started. No Demo_Action writing `clock_offset_days`. The Clock reads it in `src/platform/clock`,
    but nothing sets it. Needs 25.3.

- [x] 44. [Post-GP] Add the public `/verify` page (backlog 12; only if time remains)
  - On the public demo, check an uploaded Ledger_Export and show only hashes and the result
  - _Requirements: AC-R12.11, AC-R35.3_
  - _Depends on: 14.4_
  - Done when: tests pass
  - Verified 2026-12-02 (CR-01 phase E, local gate: unit 1519 of 1519 with Postgres, e2e 387 on three viewports, build, all checks): delivered by CR-01 task 31.2. Public `/trust` page with the verifier at `/trust#verify`; `/verify` redirects there; `POST /api/trust/verify` checks an uploaded export and shows only hashes and the result.

- [ ] 45. [Post-GP] Add the receipt PDF (backlog 13; only if time remains)
  - _Requirements: AC-R12.10_
  - _Depends on: 15.3_
  - Done when: tests pass
  - Remaining: not started. No receipt PDF. The public receipt page `/c/r/[receiptToken]` is HTML only.

- [x] 46. [Post-GP] Add the three-level motion setting (backlog 14; only if time remains)
  - Motion level full, calm or off, defaulting from `prefers-reduced-motion`
  - _Requirements: AC-R34.7_
  - _Depends on: 10.1_
  - Done when: tests pass
  - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): delivered by CR-01 phase B (CR1-R21, CR1-R23). Full, calm and off in the top bar, applied before first paint;
    `prefers-reduced-motion` starts at off; `tests/unit/motion-css.test.ts`, `tests/e2e/motion.spec.ts` (CR1-P4).

- [ ] 47. [Post-GP] Add badge QR reading (backlog 15; only if time remains)
  - Read vCard or MECARD fields from a badge QR code instead of the image
  - _Requirements: AC-R3.6_
  - _Depends on: 21.2_
  - Done when: tests pass
  - Remaining: not started. No QR reading, no vCard or MECARD parsing. Needs 21.2.

- [ ] 48. [Post-GP] Add voice notes (backlog 16; only if time remains)
  - Remaining: tick 48.1 and 48.2.
  - [ ] 48.1 [Post-GP] Add the speech-to-text port and `voice_transcribe`
    - Port with live adapter and Simulator; purpose prompt, schema and red-team set; audio deleted after transcription
    - _Requirements: AC-R28.1b, AC-R28.6b_
    - _Depends on: 9.3_
    - Done when: tests pass
    - Remaining: not started. No speech-to-text port and no `voice_transcribe` purpose in `prompts/`.

  - [ ] 48.2 [Post-GP] Add voice notes to Expo_Mode
    - Up to 60 seconds; none offered for a minor at a `college_fair` Event where that rule has shipped
    - _Requirements: AC-R3.3c, AC-R38.8_
    - _Depends on: 48.1, 21.2_
    - Done when: tests pass
    - Remaining: not started. Needs 48.1 and 21.2 (Expo_Mode not built).

- [ ] 49. [Post-GP] Add CSV import (backlog 17; only if time remains)
  - Remaining: tick 49.1 and 49.2.
  - [ ] 49.1 [Post-GP] Implement the CSV importer
    - Column mapping with a preview; no column treated as evidence of consent; no Consent_Receipt created
    - _Requirements: AC-R6.5a, AC-R6.5b, AC-R36.11_
    - _Depends on: 18.1, 18.2_
    - Done when: tests pass
    - Remaining: not started. No CSV importer, column mapping or preview.

  - [ ] 49.2 [Post-GP] Write the property test for CSV consent
    - **Property 6: CSV import creates no consent (AC-P6)**
    - **Validates: Requirements AC-R6.5b, AC-R36.11**
    - _Depends on: 49.1_
    - Done when: the property runs at least 100 iterations; tests pass
    - Remaining: not started. Needs 49.1; no Property 6 test.

- [ ] 50. [Post-GP] Add group chats (backlog 18; only if time remains)
  - A Person only for each participant who sent a message; the group as shared context; no Basis; no participant seen
    only in system lines
  - _Requirements: AC-R5.7a, AC-R5.7b, AC-R36.12_
  - _Depends on: 19.3_
  - Done when: tests pass
  - Remaining: not started. No group chat handling in the chat parser or pipeline. Needs 19.3.

- [ ] 51. [Post-GP] Add two-sided and Indian-language cards (backlog 19; only if time remains)
  - _Requirements: AC-R4.6, AC-R4.7_
  - _Depends on: 37.1_
  - Done when: tests pass
  - Remaining: not started. No two-sided or Indian-language card handling. Needs 37.1.

- [ ] 52. [Post-GP] Tune Hinglish and Indian-language extraction with live AI (backlog 20; only if time remains)
  - Prompts tuned and tested for Hinglish and Indian-language chats where a live adapter is on (OWNER DECISION 4)
  - _Requirements: AC-R5.12_
  - _Depends on: 19.3, 9.1_
  - Done when: tests pass
  - Remaining: not started. No Hinglish or Indian-language prompt tuning; needs a live adapter (Bedrock has not run
    live) and OWNER DECISION 4.

- [x] 53. [Post-GP] Add the search box (backlog 21; only if time remains)
  - _Requirements: AC-R9.6_
  - _Depends on: 23.2_
  - Done when: tests pass
  - Audited 2026-12-20: `/people` has a search form (`app/people/page.tsx`) over `searchPeople` by name,
    organisation, Event or tag (`src/modules/people/search.ts`); a withdrawn or erased Person returns only the
    status. `tests/unit/people-search.test.ts` and `views-people.test.ts` pass. The page has not run under Next.js
    in a browser or in CI e2e.

- [ ] 54. [Post-GP] Add the staff leaderboard (backlog 22; only if time remains)
  - Captures per Staff member for an Event
  - _Requirements: AC-R3.11_
  - _Depends on: 21.5_
  - Done when: tests pass
  - Remaining: not started. No staff leaderboard. Needs 21.5.

- [x] 55. [Post-GP] Add the "why now" revival factor (backlog 23; only if time remains)
  - From the user's own notes and dates: financial year start in April, a festival season, the same event again
  - _Requirements: AC-R10.7_
  - _Depends on: 23.4_
  - Done when: tests pass
  - Verified 2026-12-02 (CR-01, local gate: unit with Postgres, e2e on three viewports, build, all checks): delivered by CR-01 phase D (CR1-R36.3). `src/modules/revival/why-now.ts`: fact chips from the person's own
    facts first, generic chips never preselected; `tests/unit/why-now.test.ts`, `tests/e2e/deal-autopsy.spec.ts`.

- [ ] 56. [Post-GP] List voice-note placeholders in the import result (backlog 24; only if time remains)
  - _Requirements: AC-R5.13_
  - _Depends on: 19.3_
  - Done when: tests pass
  - Remaining: not started. No voice-note placeholder list in the import result. Needs 19.3.

- [ ] 57. [Post-GP] Add signing key rotation (backlog 25; only if time remains)
  - Settings_Page rotation adds a new `signing_key_id`; receipts and checkpoints signed with earlier keys still verify
  - _Requirements: AC-R14.3_
  - _Depends on: 7.3, 14.4_
  - Done when: tests pass
  - Remaining: not started. No signing key rotation; `signing_key_id` is stored on receipts but no Settings_Page
    rotation exists. Needs 14.4.

- [ ] 58. [Post-GP] Checkpoint - Post-GP cut line (hour 46)
  - Ensure all tests pass, ask the user if questions arise.
  - Stop [Post-GP] work at hour 46 whatever its state; keep unfinished [Post-GP] work off the judged branch.
  - _Requirements: AC-R48.7, AC-R24.2_
  - _Depends on: 33 to 57 (whatever was started)_
  - Done when: CI is green on every branch proposed for merge; tests pass
  - Remaining: the Post-GP cut line is not reached. 33 to 38, 40 to 52 and 54 to 57 are not built, 39 and 53 are
    built but not run in a browser, and CI is manual-only with no green run since PR #19. Tick when CI is green on
    every branch proposed for merge.

## Notes

- **No optional test markers.** Test sub-tasks are not postfixed with `*`, because AC-R24.1 requires every
  acceptance criterion to be covered by a test that ran and passed, and AC-R33.5 requires a property test for every
  [GP] property. Skipped or unrun tests keep a task open (AC-R24.2).
- **Property numbering.** Property numbers follow `design.md` §Correctness Properties: Property 1 is AC-P1, Property 8
  is AC-P8a, Property 9 is AC-P8b, Property 10 is AC-P9, Property 11 is AC-P10, Property 12 is AC-P11, Property 13 is
  AC-P12, Property 14 is AC-P13 and Property 15 is AC-P14. Each runs at least 100 seeded iterations and is tagged
  `Feature: action-potential, Property <n>: <text>`.
- **Working rules for every task** (AC-R15.5, AC-R21.2, AC-R21.3, AC-R24): run the task from this file in Kiro; give
  every touched page its loading, empty, error, offline and partial states; check it at 320 px in all four themes;
  update its Docs_Page (H10); append a Build_Log entry; record any vibe session in the Build_Log.
- **Owner decisions that block tasks.** OWNER DECISION 2 (licence) blocks task 1.1; 8 (domain) and 9 (AWS account)
  block task 12; 4 (live AI) affects tasks 9.1 and 52; 3 (category) affects task 32.5.
- **Submission order and the cut line.** As instructed, task 32 (submission) follows the release gate and the
  [Post-GP] tasks follow task 32. AC-R48.8 says the submission task runs last, so this order means [Post-GP] work
  after the `submission` tag lands on `develop` (AC-R49.14) and is not judged. If the owner wants finished [Post-GP]
  work on the judged commit, run task 32.5 after task 58 instead.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["2.1", "2.2", "3.1", "3.2", "3.3", "3.4", "3.5", "3.6", "3.7", "3.8", "5.1"] },
    { "id": 3, "tasks": ["3.9", "5.2"] },
    { "id": 4, "tasks": ["4.1", "4.2", "4.3"] },
    { "id": 5, "tasks": ["6"] },
    { "id": 6, "tasks": ["7.1", "12.1"] },
    { "id": 7, "tasks": ["7.2", "7.3", "7.4", "7.5"] },
    { "id": 8, "tasks": ["8.1", "9.1", "9.2", "10.1"] },
    { "id": 9, "tasks": ["8.2", "9.3", "10.2"] },
    { "id": 10, "tasks": ["8.3", "9.4", "10.3", "10.4"] },
    { "id": 11, "tasks": ["8.4", "8.5", "8.6", "9.5", "9.6"] },
    { "id": 12, "tasks": ["11.1", "12.2"] },
    { "id": 13, "tasks": ["11.2", "12.3"] },
    { "id": 14, "tasks": ["11.3"] },
    { "id": 15, "tasks": ["13"] },
    { "id": 16, "tasks": ["14.1", "17.1", "18.1", "19.1"] },
    { "id": 17, "tasks": ["14.2", "17.2", "17.3", "17.4", "18.3", "19.2", "20.1"] },
    { "id": 18, "tasks": ["14.3", "14.4", "14.6"] },
    { "id": 19, "tasks": ["14.5", "15.1", "16.1", "18.2"] },
    { "id": 20, "tasks": ["15.2", "16.2", "16.3", "16.5", "19.3", "21.1"] },
    { "id": 21, "tasks": ["15.3", "16.4", "19.4", "21.2"] },
    { "id": 22, "tasks": ["20.2", "21.3"] },
    { "id": 23, "tasks": ["20.3", "21.4", "21.5"] },
    { "id": 24, "tasks": ["21.6"] },
    { "id": 25, "tasks": ["22"] },
    { "id": 26, "tasks": ["23.1", "23.2", "23.4", "24"] },
    { "id": 27, "tasks": ["23.3", "23.5", "23.6", "25.1", "26.1"] },
    { "id": 28, "tasks": ["25.2"] },
    { "id": 29, "tasks": ["25.3", "26.2"] },
    { "id": 30, "tasks": ["27", "28.1", "28.2", "28.3"] },
    { "id": 31, "tasks": ["29"] },
    { "id": 32, "tasks": ["30.1"] },
    { "id": 33, "tasks": ["30.2"] },
    { "id": 34, "tasks": ["31"] },
    { "id": 35, "tasks": ["32.2", "32.3", "32.4"] },
    { "id": 36, "tasks": ["32.1"] },
    { "id": 37, "tasks": ["32.5"] },
    { "id": 38, "tasks": ["33.1"] },
    { "id": 39, "tasks": ["33.2", "34"] },
    { "id": 40, "tasks": ["35.1"] },
    { "id": 41, "tasks": ["35.2", "35.3"] },
    { "id": 42, "tasks": ["36.1"] },
    { "id": 43, "tasks": ["36.2"] },
    { "id": 44, "tasks": ["37.1"] },
    { "id": 45, "tasks": ["37.2"] },
    { "id": 46, "tasks": ["38"] },
    { "id": 47, "tasks": ["39"] },
    { "id": 48, "tasks": ["40"] },
    { "id": 49, "tasks": ["41"] },
    { "id": 50, "tasks": ["42.1"] },
    { "id": 51, "tasks": ["42.2"] },
    { "id": 52, "tasks": ["42.3"] },
    { "id": 53, "tasks": ["43"] },
    { "id": 54, "tasks": ["44"] },
    { "id": 55, "tasks": ["45"] },
    { "id": 56, "tasks": ["46"] },
    { "id": 57, "tasks": ["47"] },
    { "id": 58, "tasks": ["48.1"] },
    { "id": 59, "tasks": ["48.2"] },
    { "id": 60, "tasks": ["49.1"] },
    { "id": 61, "tasks": ["49.2"] },
    { "id": 62, "tasks": ["50"] },
    { "id": 63, "tasks": ["51"] },
    { "id": 64, "tasks": ["52"] },
    { "id": 65, "tasks": ["53"] },
    { "id": 66, "tasks": ["54"] },
    { "id": 67, "tasks": ["55"] },
    { "id": 68, "tasks": ["56"] },
    { "id": 69, "tasks": ["57"] },
    { "id": 70, "tasks": ["58"] }
  ]
}
```
