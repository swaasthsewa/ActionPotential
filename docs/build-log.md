# Build log

Append-only. Add new entries at the end. Never edit or remove an earlier entry (AC-R21.4).

## Entry template

```
### <date> | Task <n.m> or Vibe session: <topic>

- **What it produced:** ...
- **Requirement ids served:** AC-R..., AC-R...
- **Tests run:** command and result; list any test that did not run, with the reason
```

## Entries

### 2026-11-30 | Task 1.1: Repository and project scaffold

- **What it produced:** Folder layout of design "Folder layout" (with `.gitkeep` files), `LICENSE` (MIT, the default
  for OWNER DECISION 2, recorded in `docs/decisions.md`), `.env.example` with every variable name and no values,
  `.gitignore` that ignores nothing under `/.kiro`, and `package.json` with the npm scripts. The spec folder under
  `.kiro/specs/action-potential/` is committed.
- **Requirement ids served:** AC-R49.3, AC-R49.4, AC-R49.5, AC-R15.1, AC-R15.2, AC-R15.3, AC-R15.4, AC-R33.8
- **Tests run:** `git check-ignore -v` over every file under `.kiro`: nothing ignored. **Not run:** Next.js scaffold,
  ESLint rules ("no `any` without a comment", "no non-null assertion on external data"), `npm run lint`,
  `npm run typecheck` and `npm test`. The sandbox cannot reach the npm registry, so no dependencies are installed and
  `package.json` lists scripts only. Task 1.1 stays open until these run. Not done: creating the public GitHub
  repository and its About section.

### 2026-11-30 | Task 1.2: Build log, decisions log, changelog, inspiration and third-party notices

- **What it produced:** `docs/build-log.md`, `docs/decisions.md`, `CHANGELOG.md`, `docs/inspiration.md` and
  `THIRD_PARTY_NOTICES.md`, each with its template.
- **Requirement ids served:** AC-R21.2, AC-R21.3, AC-R21.4, AC-R21.5, AC-R21.6, AC-R32.12, AC-R49.9
- **Tests run:** files exist with their templates; the first entry records task 1.1. No automated test applies.

### 2026-11-30 | Task 2.1: Always-included steering files

- **What it produced:** `.kiro/steering/product.md`, `tech.md` and `structure.md`, each with `inclusion: always`.
- **Requirement ids served:** AC-R16.1, AC-R16.2, AC-R16.3
- **Tests run:** manual check of front-matter and content against the steering table. No automated test applies.

### 2026-11-30 | Task 2.2: File-matched and manual steering files

- **What it produced:** `.kiro/steering/ui.md`, `compliance.md`, `prompts.md` (all `fileMatch`) and `copy-voice.md`
  (`manual`, `#copy-voice`).
- **Requirement ids served:** AC-R16.1, AC-R16.2, AC-R16.4
- **Tests run:** manual check of front-matter and content against the steering table. No automated test applies.

### 2026-11-30 | Task 4: Hooks H1 to H10

- **What it produced:** `.kiro/hooks/h1-parser-guard.json` to `h10-docs-page.json`, each a v1 hook file with the
  trigger, matcher and command of its row. H7 reads the shell command from stdin JSON and exits 2 only when it runs
  `git commit` and `npm run scan:secrets -- --staged` fails.
- **Requirement ids served:** AC-R17.1, AC-R17.2, AC-R17.3, AC-R17.4, AC-R17.5, AC-R17.6, AC-R17.7, AC-R17.8,
  AC-R17.10, AC-R17.11, AC-R17.12
- **Tests run:** every hook file parses as JSON; the H7 command was run with a stand-in `npm` that fails: it exits 2
  for `git commit` input and 0 for other commands; H1 exits 0 for a non-matching path. **Not run:** firing the hooks
  in Kiro and the README screenshots. The scripts the hooks call (task 3) do not exist yet.

### 2026-11-30 | Task 5: MCP configuration and custom agents

- **What it produced:** `.kiro/settings/mcp.json` (Postgres read-only, browser automation, fetch with an allow-list
  from the environment, GitHub; every key an environment reference) and the agents `importer-builder`,
  `compliance-reviewer` (with `compliance.md` as a resource) and `copy-editor` in `.kiro/agents/`.
- **Requirement ids served:** AC-R18.1, AC-R18.2, AC-R18.3, AC-R18.4, AC-R21.1
- **Tests run:** `mcp.json` parses as JSON and holds no literal secret. **Not run:** the secret scan (task 3.2), loading
  agents and connecting servers in Kiro, and opening one GitHub issue per top-level task (AC-R18.6).

### 2026-11-30 | Task 6: Checkpoint, Kiro showcase (partial)

- **What it produced:** Records which parts of tasks 1 to 5 exist. Task 3 (CI check scripts) and the dependency-based
  parts of tasks 1.1 and 1.3 are not built, so the checkpoint is **not** passed.
- **Requirement ids served:** AC-R15.5, AC-R24.1, AC-R24.2
- **Tests run:** none. **Not run:** CI, and the H8 spec sync report (script is task 3.7).

### 2026-11-30 | Tasks 3.1 to 3.7: CI check scripts

- **What it produced:** `scripts/check-copy.ts`, `scan-secrets.ts`, `check-licences.ts`, `check-kiro-ignored.ts`,
  `check-contrast.ts`, `check-migration-rls.ts` (with `--fix`), `check-append-only.ts`, `spec-sync.ts`, a shared
  `scripts/lib/files.ts`, and `.githooks/pre-commit` running the staged secret scan. Unit tests with passing and
  failing fixtures for every rule are in `tests/unit/`.
- **Requirement ids served:** AC-R23.6, AC-R23.7, AC-R23.8, AC-R23.9, AC-R23.10, AC-R23.11, AC-R39.6, AC-R41.4,
  AC-R34.14, AC-R34.5, AC-R17.3, AC-R17.4, AC-R17.9, AC-R17.10, AC-R25.1, AC-R26.1a, AC-R27.4, AC-R49.3, AC-R49.13, AC-R50.3
- **Tests run:** 62 `node:test` cases pass; each script also exits 0 on the real tree. **Not run:** Vitest (npm blocked,
  see decisions.md), the hooks inside Kiro, `core.hooksPath` (set by `npm run prepare`).

### 2026-11-30 | Tasks 3.8 and 3.9: red-team runner shell and CI workflow

- **What it produced:** `scripts/redteam.ts` (`findRedteamSets`, `runRedteam`; exits 0 with "no purposes yet" while no
  `prompts/<purpose>/redteam/` case exists, exits 1 with "gateway not built" when cases exist and no AI gateway
  module is present), `tests/unit/redteam.test.ts`, and `.github/workflows/ci.yml`.
- **Requirement ids served:** AC-R23.1 to AC-R23.12, AC-R17.5, AC-R50.4
- **Tests run:** 65 `node:test` cases pass (3 new); `redteam.ts` prints "no purposes yet" and exits 0 on the real tree;
  every `npm run` script named in the workflow exists in `package.json`. **Not run:** the workflow on GitHub, `npm ci`,
  lint, typecheck, Vitest, Playwright. The YAML was reviewed by eye (no PyYAML here).
