# Task status

Status of every task in `.kiro/specs/action-potential/tasks.md`, updated 2026-12-01 on branch `feat/gp-complete` (PR #32).
It replaces the audit of 2026-12-20, which is kept in git history. A box is ticked only when its Done-when is met; every
open box has a `Remaining:` note or a dated note in `tasks.md`.

**Evidence base.** Local runs on 2026-12-01: Postgres 16.16, `next start` with the Worker, and Chromium.
- All CI check scripts pass: lint (with the two new ESLint rules), typecheck, check:contrast, check:licences (on the real `package-lock.json`), scan:secrets, check:copy, check:kiro, check:migrations, check:append-only, spec:sync and redteam.
- `next build` passes.
- `npm test` with `AP_TEST_DATABASE_URL`: 1029 tests, 1029 pass, 0 skipped. Migrations 0001 to 0020 apply, and a second run applies 0.
- Playwright on a fresh database: 189 tests, 189 pass across desktop-1440, mobile-360 and narrow-320. This includes axe in four themes on every key page, the demo path (AC-R46.1 to AC-R46.10) and the demo targets.
- Infra (CDK) tests: 18 of 18 pass.

**Not CI-verified.** CI is manual-only. The last full green CI run is PR #19. PRs #29 to #32 have not been run in CI.

**Not verified anywhere:**
- live Bedrock (text and vision);
- an AWS deploy of the changes since 2026-12-01 (the deployed site runs the code of PR #27);
- a printed Booth_QR scanned by a phone.

## Totals

| Status | Tasks |
|---|---|
| Done (Done-when met; verified locally) | 20 |
| Done in code; waiting on the owner, CI, Kiro or AWS | 9 |
| Blocked checkpoint (needs CI green and the deployed checks) | 6 |
| Not started (Post-GP backlog) | 23 |
| **All tasks** | **58** |

| Checkboxes in `tasks.md` | Ticked | Open | Total |
|---|---|---|---|
| Parent tasks (1 to 58) | 20 | 38 | 58 |
| Sub-tasks (n.m) | 85 | 32 | 117 |
| Numbered boxes | 105 | 70 | 175 |

`tasks.md` also holds one unnumbered ticked box (inside 23.1), so a plain count of every `- [x]` and `- [ ]` line gives 106 ticked and 70 open, 176 in all.

All golden-path (GP) tasks 1 to 32 that can be finished in code are done. What is left in 1 to 32 needs the owner, a CI run, Kiro or AWS (see "What needs the owner").

## Tasks

| Task | Title | Status | Reason |
|---|---|---|---|
| 1 | Bootstrap the public repository with `/.kiro` committed | Done | 1.1 to 1.3 ticked: lint, typecheck and tests pass; the two missing ESLint rules (`no-unexplained-any`, `no-external-non-null`) are written and enabled; the e2e smoke runs. Owner: make the repository public (AC-R49.1). |
| 2 | Write the steering files | Done | Checked by hand against the steering table (audit). |
| 3 | Build the CI checks that the hooks rely on | Waiting on CI | 3.1 to 3.8 done; 3.3 now passes on the real `package-lock.json`. 3.9: the workflow must run green once from the Actions tab (the e2e job now also starts the Worker and sets `DEMO_ENABLED`). |
| 4 | Create agent hooks H1 to H10 | Waiting on Kiro | H1 now runs the saved importer's `node:test` files, H6 runs check:contrast and `tests/e2e/a11y.spec.ts`, H9 also runs the seed and demo tests; `tests/unit/kiro-hooks.test.ts` checks every hook command. Open: fire the hooks inside Kiro and take the README screenshots (4.1 to 4.3). |
| 5 | Configure MCP servers and custom agents | Waiting on Kiro | `mcp.json` and the three agents exist. Open: connect each server in Kiro and open the GitHub issues (5.1, 5.2). |
| 6 | Checkpoint: Kiro showcase in place | Blocked | Needs 3, 4 and 5. |
| 7 | Build the platform core | Done | 7.1 to 7.5; green in CI on PR #19, changed since and verified locally. |
| 8 | Build the database with forced row-level security | Done | Proved by the CI Postgres job in PR #19; migrations 0017 to 0020 keep forced RLS (check:migrations, pg-schema-rls). |
| 9 | Build provider ports, Simulators and the AI gateway | Done | 9.1 to 9.6. Simulators now answer chat, email and card extraction, card reading and drafts by fixed rules, labelled *Simulated*. Bedrock not run live. |
| 10 | Build the design system and app shell | Done | 10.3: `tests/e2e/a11y.spec.ts` covers every key page in four themes and at 320 px. 10.4: public `/docs` pages render the build log and a page per feature. Signed-in navigation added. |
| 11 | Build sign-in, workspaces, roles and settings | Done | 11.3: `tests/e2e/settings.spec.ts`; the grievance contact is required before events and imports. |
| 12 | Deploy to AWS early | Waiting on AWS | 12.2 done. Deployed once on 2026-12-01. `deploy.yml` (manual, GitHub OIDC) and the OIDC deploy role in `infra/` are written (infra tests 18 of 18). Open: deploy the stack update, set the repository variables, run the workflow, confirm `/api/health` over HTTPS from outside (12.1, 12.3). |
| 13 | Checkpoint: platform and hosting | Blocked | Needs a green CI run and the deployed health check (12). |
| 14 | Build the consent core | Done | 14.1 to 14.6, property tests included. |
| 15 | Build events and the public consent pages | Done | Booth_QR drawn on the poster (`qrcode-generator`, MIT; a test decodes it back to the booth URL); Visitor_Form and Receipt_Page e2e pass (a proof-of-work bug that blocked every submit was fixed). |
| 16 | Build drafts, the Approval_Desk and hand-over | Done | 16.5: `tests/e2e/approvals.spec.ts` (approve, skip, edit, hand-over to `wa.me` or `mailto:`, blocked after withdrawal). The CSP no longer blocks hand-over links. |
| 17 | Build identity resolution and the Review_Queue | Done | 17.4: confirm, edit, reject, merge, keep apart and accept all (migration 0019), each audited; `tests/e2e/review.spec.ts`. Name-only matches across sources become possible-duplicate items. |
| 18 | Build uploads and the shared pipeline | Done | 18.3: upload, the question step and the Import result work end to end (`tests/e2e/imports.spec.ts`). The file is read in the Web process and never stored (`docs/decisions.md`). |
| 19 | Build the WhatsApp Chat-to-Pipeline import | Waiting on Kiro | 19.2 to 19.4 done: windows of 150 with 20 overlap, interactions with clear-no, `import_existing_conversation` basis, overdue promises; a 1,000-message chat is ready in about 0.3 s. 19.1: the parser and tests pass; open is "H1 runs on save" inside Kiro. |
| 20 | Build the Email Dump to Pipeline import | Waiting on Kiro | 20.2 and 20.3 done (filter report, You owe a reply, stored-import idempotency property on Postgres). 20.1: open is "H1 runs on save" inside Kiro. |
| 21 | Build Expo Mode and card extraction | Done | Two-tap capture, IndexedDB queue, service worker, exactly-once sync (Property 7, 100 iterations on Postgres), card reading through the Vision port (`card_read`), card review screen, Event summary and follow-up Drafts; offline e2e passes. |
| 22 | Checkpoint: capture, consent and imports | Blocked | Tasks 14 to 21 are done in code; needs a green CI run and the deployed checks. |
| 23 | Build the pipeline, next actions and Dead Deal Revival | Done | 23.1: next actions per person attached to the pipeline. 23.3: `tests/e2e/people-pipeline.spec.ts`. 23.5: Revive uses the real engine; the demo deal lists at score 82. |
| 24 | Build the `/consent` page | Done | Stored-ledger check, export download, uploaded-export check, public key; e2e and axe pass. Staff refusal is unit tested (no invites yet). |
| 25 | Build the demo: seed, personas and actions | Done | Postgres DemoStore, `/demo`, three personas, five Demo_Actions on Today; the seed links Priya Nair, Kabir Mehta and Meera Kapoor across sources. |
| 26 | Build the ActionPotential MCP server | Done | 26.2: `mcp/main.ts` (stdio, `npm run mcp`) and Postgres adapters, read and draft rights only; Postgres test passes. |
| 27 | Build the Kiro power | Done | `power/` with the manifest, `mcp.json` (key by environment reference) and the skills `event-follow-up` and `consent-audit`; tests pass. The demo prompt has not been run in Kiro. |
| 28 | Write the golden-path e2e tests and the daily demo check | Waiting on the owner | 28.1 and 28.2 done (`demo-path.spec.ts`, `demo-targets.spec.ts`: capture under 10 s, 0 duplicate people across 3 sources, 0 Drafts without a Basis). 28.3: `daily-demo.yml` written; needs one manual run on the Public_URL after the redeploy. |
| 29 | Checkpoint: golden path complete in code | Blocked | Tasks 23 to 27 are done in code; needs 28.3, a green CI run and the deployed checks. |
| 30 | Run the GP release gate | Waiting on the owner | 30.1 done (README first form, Docs_Pages, check:copy passes). 30.2: redeploy, run the demo path on the Public_URL, tag `gp-complete`. |
| 31 | Checkpoint: after the release gate | Blocked | Needs 30. |
| 32 | Complete the submission | Waiting on the owner | 32.2 done (`docs/gallery/`, 40 screenshots). 32.1: README items marked OWNER TODO (hook screenshots, video link, demo prompt answer, AI tools list). 32.3: record the video. 32.4: `judged-branch.yml` and `docs/permitted-fixes.md` written; show a non-permitted change failing on a test branch. 32.5: tag and submit. |
| 33 | Add ledger checkpoints | Not started | Table and triggers exist (migration 0003); no job, export entry or verifier check. |
| 34 | Revoke the MCP key | Not started | Key creation exists (26.1); no revoke action. |
| 35 | Add export and erasure | Not started | No `erase_person()`, export or property test. |
| 36 | Add retention | Not started | No retention job or overrides. Related open item: photos of captured cards that nobody confirms have no time limit yet (recommended: 7 days). |
| 37 | Add card batch upload | Not started | `extractCards` and the Card_Reader exist; no upload route, cost estimate or sample cards action. |
| 38 | Add member invites | Not started | No `invites` table or route. Staff exist only as demo personas. |
| 39 | Add the Today page | Done | `/` is Today, with the demo actions in a demo copy; covered by the a11y and demo e2e suites. |
| 40 | Add Approval_Desk keyboard shortcuts | Not started | 16.5 is done, so this is unblocked. |
| 41 | Add Event templates | Not started | No templates. |
| 42 | Add the college fair kind, minors and guardian flow | Not started | `college_fair` is rejected; no guardian migration or page. |
| 43 | Add "Move 30 days forward" | Not started | The Clock reads `clock_offset_days`; no Demo_Action sets it. |
| 44 | Add the public `/verify` page | Not started | The verifier and `/consent` upload check exist; no public route. |
| 45 | Add the receipt PDF | Not started | The receipt page is HTML only. |
| 46 | Add the three-level motion setting | Not started | Only the `prefers-reduced-motion` rule exists. |
| 47 | Add badge QR reading | Not started | A QR encoder exists for the poster; no QR or vCard reading. |
| 48 | Add voice notes | Not started | No speech-to-text port or purpose. |
| 49 | Add CSV import | Not started | No importer or property test. |
| 50 | Add group chats | Not started | Group chats are refused with the reason (AC-R5.4). |
| 51 | Add two-sided and Indian-language cards | Not started | Needs 37.1. |
| 52 | Tune Hinglish and Indian-language extraction | Not started | Needs a live adapter run and OWNER DECISION 4. |
| 53 | Add the search box | Done | `/people` search; covered by `tests/e2e/people-pipeline.spec.ts`. |
| 54 | Add the staff leaderboard | Not started | 21.5 is done, so this is unblocked. |
| 55 | Add the "why now" revival factor | Not started | Not in the Revival_Engine. |
| 56 | List voice-note placeholders in the import result | Not started | 19.3 is done; needs 48. |
| 57 | Add signing key rotation | Not started | `signing_key_id` stored; no rotation. |
| 58 | Checkpoint: Post-GP cut line | Blocked | Needs CI green on every branch proposed for merge. |

## What blocks the remaining GP tasks (1 to 32)

**Code:** nothing. Every GP task that can be finished in code is done.

**CI (one manual run):** run `.github/workflows/ci.yml` on PR #32 from the Actions tab. That unblocks 3.9, and with the
deploy it unblocks the checkpoints 13, 22, 29 and 31.

**Kiro:** fire the hooks (H1 on a parser save, H7 on a planted fake key, and the others) and take the README screenshots
(4.1 to 4.3, 19.1, 20.1). Connect the MCP servers and agents (5.1, 5.2). Run the power's demo prompt (27, README).

**AWS:**
1. Deploy the stack update with the OIDC deploy role.
2. Set the repository variables `AWS_DEPLOY_ROLE_ARN`, `AP_INSTANCE_ID`, `AWS_REGION` and `PUBLIC_URL`.
3. Run `deploy.yml`.
4. Confirm `/api/health` over HTTPS from outside (12.1, 12.3).
5. Run `daily-demo.yml` once (28.3).

Live Bedrock (`AI_MODE=live`, vision model enabled in the region) is optional for the GP but not verified.

## What needs the owner

- Make the repository public with the LICENSE shown in About (1, AC-R49.1).
- Run CI on PR #32, then merge.
- Do the Kiro and AWS steps above.
- Run the demo path on the Public_URL and tag `gp-complete` (30.2).
- Complete the README items marked OWNER TODO (32.1).
- Record the demo video, 3 minutes or less (32.3).
- Show a non-permitted change failing `judged-branch.yml` on a test branch (32.4). Check `docs/permitted-fixes.md` against the hackathon rules.
- Tag `submission` and submit on Devpost (32.5).
- OWNER DECISION 8 (domain): the site uses `13-234-126-183.sslip.io` for now.
- Review the provisional choices in `docs/decisions.md` (2026-12-01 entries).
- Decide whether the 2026-12-04 14:00 PT deadline in the task text still applies.
