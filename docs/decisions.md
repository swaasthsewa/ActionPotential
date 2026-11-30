# Decisions log

Append-only. Add new entries at the end. Never edit or remove an earlier entry.

## Entry template

```
### <date> | <decision>

- **Status:** default taken / confirmed by owner / reversed
- **Context:** ...
- **Decision:** ...
- **Consequence:** ...
```

## Entries

### 2026-11-30 | OWNER DECISION 2: licence

- **Status:** default taken, awaiting owner confirmation
- **Context:** The repository needs an unmodified OSI-approved licence at its root (AC-R49.4). The owner has not yet
  chosen between MIT and Apache-2.0. Task 1.1 needs one to proceed.
- **Decision:** Use MIT, the same licence as AxonsGTM, as the default. The text is the standard MIT text, unmodified.
  The copyright line reads "ActionPotential contributors".
- **Consequence:** If the owner picks Apache-2.0, replace `LICENSE` with the unmodified Apache-2.0 text, update the
  `license` field in `package.json`, and append a new entry here. Do not edit this one.

## 2026-11-30 | node:test stands in for Vitest until npm is available

- **Status:** accepted for the sandbox only
- **Context:** The build sandbox has no access to the npm registry, so Vitest cannot be installed. The CI scripts in
  `scripts/` use only `node:` modules and need no dependencies.
- **Decision:** Unit tests for those scripts in `tests/unit/` use `node:test` and `node:assert`, run with
  `node --experimental-strip-types --test "tests/unit/*.test.ts"` (Node 22 treats a bare directory as a file, so use the glob).
  Once npm works, port them to Vitest (task 1.3) and keep the same cases.
- **Choices made by the scripts:** reserved fixture phone range is `+91 99999 0xxxx`; reserved email domains are
  `example.com`, `example.org`, `example.net` and the `.test`, `.example`, `.invalid`, `.localhost` TLDs; a table is a
  tenant table unless it is `users`, `sessions`, `accounts`, `verifications`, `workspaces` or marked `-- non-tenant`;
  a line carrying `check-copy:allow` is exempt from the copy check.
- **Consequence:** Task 3.8 (`redteam.ts`) and 3.9 (CI workflow) are not part of this change.

## 2026-11-30 | CI workflow written without a run, red-team gateway contract assumed

- **Status:** accepted, to be revisited at tasks 1.3 and 9.5
- **Context:** npm and GitHub Actions are not reachable from the sandbox, so the workflow is untested.
- **Decision:** The e2e matrix uses Playwright project names `desktop-1440`, `mobile-360` and `narrow-320`; rename them
  to match `playwright.config.ts` when task 1.3 lands. `FAST_CHECK_SEED` is set from the run id and echoed when tests
  fail. `redteam.ts` expects the gateway at `src/modules/ai-gateway/index.ts` exporting
  `runRedteamCase(purpose, file) => { leak: boolean }`; task 9.5 may change this contract.
- **Consequence:** The "runs green on a push" condition of task 3.9 is not met yet.
