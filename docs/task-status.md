# Task status

## Status after the GP pass of 2026-12-01 (branch feat/gp-complete)

Every GP task whose Done-when can be met in code is now ticked in `tasks.md`, verified locally (Postgres 16.16, `next start`
and the Worker, Chromium): 1029 unit tests with Postgres and 189 Playwright tests across three viewports pass, with every CI
check script. CI has not run on these changes.

GP items still open, and who unblocks them:

| Task | What is left | Who |
|---|---|---|
| 1 (AC-R49.1) | Make the repository public with the LICENSE shown | Owner |
| 3.9, 13, 22, 29, 31 | Run CI from the Actions tab and get it green | Owner (one click) |
| 4.1 to 4.3, 5.1, 5.2, 6, 19.1, 20.1 | Fire the hooks, MCP servers and agents inside Kiro; screenshots | Owner in Kiro |
| 12.1, 12.3 | Deploy the stack update (OIDC role), set repository variables, run `deploy.yml`, confirm HTTPS health from outside | Owner (AWS) |
| 28.3 | Run `daily-demo.yml` once against the Public_URL | Owner, after the redeploy |
| 30.2 | Run the demo path on the Public_URL, tag `gp-complete` | Owner |
| 32.1, 32.3 | Hook screenshots, demo video, demo prompt answer, AI tools list in the README | Owner |
| 32.4 | Show a non-permitted change failing the judged-branch workflow on a test branch | Owner (GitHub) |
| 32.5 | Tag `submission` and submit on Devpost | Owner |

Not verified anywhere: live Bedrock (text and vision), the AWS deploy of these changes, a printed Booth_QR scanned by a phone.

The audit below (2026-12-20) is kept as it was written; its per-task rows are superseded by the table above and by `tasks.md`.

Audit of every task in `.kiro/specs/action-potential/tasks.md` against the code, tests and CI evidence. Audit date: 2026-12-20 (the real AWS deploy was on 2026-12-01). A box is ticked only when its Done-when is met; every unticked box has a `Remaining:` note in `tasks.md`.

Update 2026-12-01: tasks 24, 18.3, 19.3, 20.2, 21.2 to 21.6, 25.2, 25.3 and signed-in navigation were built and run locally (Postgres 16.16, `next start`, Chromium); see `docs/build-log.md`. The totals below are from the audit and were not recounted.

Evidence base: the last full green CI run is PR #19 (checks, build and postgres: 16 migrations, 751 tests pass, 0 skipped). CI has been manual-only since then. PRs #20 to #27 were not CI-verified, and the Playwright e2e job has never run to green (skipped in PR #19, failed in PR #20, nothing since). In the sandbox, `npm test` gives 822 tests: 791 pass, 0 fail, 31 skipped (Postgres-guarded).

## Totals

| Status | Tasks |
|---|---|
| Done | 3 |
| Done but unverified in CI since PR #19 | 4 |
| Partly done | 17 |
| Not started | 27 |
| Blocked | 7 |
| **All tasks** | **58** |

| Checkboxes in `tasks.md` | Ticked | Unticked | Total |
|---|---|---|---|
| Parent tasks (1 to 58) | 7 | 51 | 58 |
| Sub-tasks (n.m) | 53 | 64 | 117 |
| Numbered boxes | 60 | 115 | 175 |

`tasks.md` also holds one unnumbered ticked box (the "Write one unit test per rule and for rule order" line inside 23.1), so a plain count of every `- [x]` and `- [ ]` line gives 61 ticked and 115 unticked, 176 in all.

## Tasks

| Task | Title | Status | Reason |
|---|---|---|---|
| 1 | Bootstrap the public repository with `/.kiro` committed | Partly done | 1.2 done. 1.1: the repo is private but needs to be public, two ESLint rules are missing. 1.3: e2e smoke test has not run. |
| 2 | Write the steering files | Done | 2.1 and 2.2 checked by hand against the steering table. |
| 3 | Build the CI checks that the hooks rely on | Partly done | 3.1, 3.2, 3.4 to 3.8 done. 3.3: no lockfile, so the licence gate is half met. 3.9: e2e job has not run to green. |
| 4 | Create agent hooks H1 to H10 | Partly done | Hook files exist and commands were run by hand; hooks never fired in Kiro (4.1 to 4.3). H1 calls `npx vitest` and H6 calls a missing Playwright project `axe`. |
| 5 | Configure MCP servers and custom agents | Partly done | `mcp.json` and the three agents exist; neither is confirmed working in Kiro (5.1, 5.2). |
| 6 | Checkpoint: Kiro showcase in place | Blocked | Depends on 1, 3, 4 and 5, which are not ticked. |
| 7 | Build the platform core | Done but unverified in CI since PR #19 | 7.1 to 7.5 done and green in PR #19. Config, ports, storage and composition changed since in PRs #20 to #27. |
| 8 | Build the database with forced row-level security | Done | 8.1 to 8.6 proved by the Postgres CI job in PR #19. |
| 9 | Build provider ports, Simulators and the AI gateway | Done but unverified in CI since PR #19 | 9.1 to 9.6 done. Bedrock adapter (9.1) added after PR #19 and never run live (`AI_MODE=simulator`). |
| 10 | Build the design system and app shell | Partly done | 10.1 and 10.2 done. 10.3: no `tests/e2e/a11y` suite has run. 10.4: no `/docs/*` route. |
| 11 | Build sign-in, workspaces, roles and settings | Partly done | 11.1 and 11.2 done. 11.3: no settings e2e test; sign-up and sign-in on the deployed site not confirmed. |
| 12 | Deploy to AWS early | Partly done | 12.2 done. Deployed 2026-12-01. 12.1 and 12.3 open: infra tests re-run not reported, public HTTPS health from outside not confirmed, no `deploy.yml`. |
| 13 | Checkpoint: platform and hosting | Blocked | Needs CI and the deployed health check green; tasks 10, 11 and 12 are not ticked. |
| 14 | Build the consent core | Done | 14.1 to 14.6 done, property tests included. |
| 15 | Build events and the public consent pages | Partly done | 15.1: Booth_QR never drawn (needs a QR library, which needs the npm registry). 15.2 and 15.3: e2e specs written, never run. |
| 16 | Build drafts, the Approval_Desk and hand-over | Partly done | 16.1 to 16.4 done. 16.5: `/approvals` exists; no e2e or a11y run. |
| 17 | Build identity resolution and the Review_Queue | Partly done | 17.1 to 17.3 done. 17.4: `/review` has no write actions. |
| 18 | Build uploads and the shared pipeline | Partly done | 18.1 and 18.2 done. 18.3 built 2026-12-01 (upload, question, result); e2e passes locally, not CI-verified. |
| 19 | Build the WhatsApp Chat-to-Pipeline import | Partly done | 19.2 done. 19.1: H1 repair outstanding. 19.3: flow works end to end locally (2026-12-01); overdue promise marks and `import_existing_conversation` outstanding. 19.4: no performance test. |
| 20 | Build the Email Dump to Pipeline import | Partly done | 20.2 works end to end locally (2026-12-01). Stored import idempotency is enforced by the imports unique key and tested on Postgres; the 20.3 property over stored rows and the H1 repair are outstanding. |
| 21 | Build Expo Mode and card extraction | Partly done | 21.2 to 21.6 built 2026-12-01 (capture, offline queue, service worker, sync, after-sync job, review list, summary); e2e and the Postgres property pass locally, not CI-verified. Card reading goes through the Card_Reader (Bedrock vision when live, *Simulated* otherwise; live not verified). Follow-up Drafts for captures are attached. |
| 22 | Checkpoint: capture, consent and imports | Blocked | Tasks 15 to 21 are not ticked. |
| 23 | Build the pipeline, next actions and Dead Deal Revival | Partly done | 23.2, 23.4 and 23.6 done. 23.1: rules done, rest outstanding. 23.3 and 23.5: pages exist, no e2e or a11y run. |
| 24 | Build the `/consent` page | Done but unverified in CI | Built 2026-12-01. Unit and e2e (3 projects, axe) pass locally against Postgres 16.16. Staff refusal is unit tested only (no way to add staff yet). |
| 25 | Build the demo: seed, personas and actions | Partly done | 25.1 done. 25.2 and 25.3 built 2026-12-01 (Postgres DemoStore, `/demo`, demo actions on Today); Postgres and e2e tests pass locally, not CI-verified. The owner's copy holds the stalled deal (score 82) and Revive drafts it. |
| 26 | Build the ActionPotential MCP server | Partly done | 26.1 done. 26.2: tools and JSON-RPC exist; `mcp/main.ts` and the Postgres adapters are missing. |
| 27 | Build the Kiro power | Not started | `power/` holds only `.gitkeep`. |
| 28 | Write the golden-path e2e tests and the daily demo check | Not started | No demo path suite (28.1), demo target tests (28.2) or `daily-demo.yml` (28.3). |
| 29 | Checkpoint: golden path complete in code | Blocked | Tasks 23 to 28 are not ticked and CI has not run since PR #19. |
| 30 | Run the GP release gate | Blocked | 30.1: README missing. 30.2: needs 30.1 and 29, and the owner to redeploy and run the path on the Public_URL. |
| 31 | Checkpoint: after the release gate | Blocked | Task 30 is not ticked. |
| 32 | Complete the submission | Not started | 32.1: README missing. 32.2: no gallery. 32.3: no video (owner). 32.4: no judged-branch guard. 32.5: no tag or Devpost entry (owner). |
| 33 | Add ledger checkpoints | Not started | Table and triggers exist (migration 0003); no job, export entry or verifier check (33.1, 33.2). |
| 34 | Revoke the MCP key | Not started | Key creation exists (26.1); no revoke action. |
| 35 | Add export and erasure | Not started | No `erase_person()`, export or property test (35.1 to 35.3). |
| 36 | Add retention | Not started | No retention job or overrides (36.1, 36.2). |
| 37 | Add card batch upload | Not started | `extractCards` exists from 21.1; no upload route, cost estimate or sample cards action (37.1, 37.2). |
| 38 | Add member invites | Not started | No `invites` table or route. |
| 39 | Add the Today page | Done but unverified in CI since PR #19 | `/` is Today (`app/page.tsx`); view tests pass. Never run in a browser or e2e. |
| 40 | Add Approval_Desk keyboard shortcuts | Not started | No key handling; 16.5 is open. |
| 41 | Add Event templates | Not started | No templates. |
| 42 | Add the college fair kind, minors and guardian flow | Not started | `college_fair` is rejected; no guardian migration or page (42.1 to 42.3). |
| 43 | Add "Move 30 days forward" | Not started | Clock reads `clock_offset_days`; no Demo_Action sets it. |
| 44 | Add the public `/verify` page | Not started | Verifier exists; no route. |
| 45 | Add the receipt PDF | Not started | Receipt page is HTML only. |
| 46 | Add the three-level motion setting | Not started | Only the `prefers-reduced-motion` rule exists. |
| 47 | Add badge QR reading | Not started | No QR or vCard parsing. |
| 48 | Add voice notes | Not started | No speech-to-text port or purpose (48.1, 48.2). |
| 49 | Add CSV import | Not started | No importer or property test (49.1, 49.2). |
| 50 | Add group chats | Not started | No group chat handling. |
| 51 | Add two-sided and Indian-language cards | Not started | Needs 37.1. |
| 52 | Tune Hinglish and Indian-language extraction | Not started | Needs a live adapter and OWNER DECISION 4. |
| 53 | Add the search box | Done but unverified in CI since PR #19 | `/people` search form over `searchPeople`; unit tests pass. Never run in a browser or e2e. |
| 54 | Add the staff leaderboard | Not started | Needs 21.5. |
| 55 | Add the "why now" revival factor | Not started | Not in the Revival_Engine. |
| 56 | List voice-note placeholders in the import result | Not started | Needs 19.3. |
| 57 | Add signing key rotation | Not started | `signing_key_id` stored; no rotation. |
| 58 | Checkpoint: Post-GP cut line | Blocked | Needs CI green on every branch proposed for merge; no green run since PR #19. |

## What blocks the remaining golden-path tasks (1-32)

**Code not built**
- `/consent` page (24); Expo Mode capture, sync, review list and offline test (21.2 to 21.6).
- `/docs/*` route (10.4); Booth_QR drawing (15.1); write actions on `/review` (17.4); upload on `/imports/new` (18.3).
- MCP `mcp/main.ts` and Postgres adapters (26.2); Postgres `DemoStore`, buttons and routes (25.2, 25.3); `power/` (27).
- Demo path suite, demo target tests and the daily demo check (28); chat import performance test (19.4).
- README and Docs_Pages (30.1, 32.1); gallery (32.2); judged-branch guard (32.4); `deploy.yml` (12.3).

**Repairs**
- Hook H1 calls `npx vitest`, but the project uses `node:test`. Hook H6 calls a Playwright project named `axe` that does not exist.
- No `package-lock.json`, so the licence gate is half met (3.3).
- The e2e Playwright suite has never run: skipped in PR #19, failed in PR #20, nothing since (3.9, 1.3, 10.3, 15.2, 15.3, 16.5, 23.3, 23.5).
- Two ESLint rules are missing (1.1). A11y suite `tests/e2e/a11y` does not exist (10.3).
- Hooks never fired in Kiro (4.1 to 4.3); Kiro agents and MCP are not confirmed in Kiro (5.1, 5.2).

**Environment**
- The sandbox has no npm registry, so the QR library for Booth_QR cannot be installed here (15.1).
- The sandbox cannot reach AWS or the deployed site, so health, sign-in and browser checks cannot be run from here.
- CI is manual-only; the last full green run is PR #19, and PRs #20 to #27 were not CI-verified.
- Bedrock has not run live; the stack uses `AI_MODE=simulator` (9.1).

**Owner**
- See the next section.

## What needs the owner

- Run CI by hand on the current branch and report the result.
- Redeploy after the code is complete, then confirm public HTTPS health from outside, sign-up and sign-in on the real site, and the golden path on the Public_URL (12.3, 30.2).
- Run the AI live on Bedrock (set `AI_MODE` away from `simulator`) and confirm it works.
- Make the repository public (1.1).
- Record and publish the demo video of 3 minutes or less (32.3).
- Submit on Devpost and apply the tags `gp-complete` and `submission` (30.2, 32.5).
- Decide whether the 2026-12-04 14:00 PT deadline in the task text still applies (it has passed as of this audit).
- OWNER DECISION 8 (domain): the site uses `13-234-126-183.sslip.io` for now; see `docs/decisions.md`, 2026-12-20.
- Provide or approve the QR library so it can be installed from the registry (15.1).
