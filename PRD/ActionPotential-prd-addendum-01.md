# ActionPotential PRD Addendum 01: audit reconciliation and change requests

| | |
|---|---|
| Status | **Proposed.** Needs owner approval before the change-request spec is written (section 10). |
| Date | 2026-12-01 |
| Applies to | `PRD/ActionPotential-prd.md`, `.kiro/specs/action-potential/{requirements,design,tasks}.md`, `.kiro/steering/*.md` |
| Inputs | The independent audit "ActionPotential Improvement Checklist" (AP-IMP-01 to AP-IMP-54), and a re-verification of every claim against `main` at `de60b7a` (PR #32 merged) plus PR #33 |
| Method | Five read-only reviewers checked each sub-claim in code (file and line), reproduced where possible with node snippets, and judged each against the [GP] and [Post-GP] acceptance criteria and the recorded decisions in `docs/decisions.md`. They also listed issues the audit missed. Nothing in the product was changed while preparing this addendum. |

## 1. Summary

- **The audit is largely right.** Of the 54 items:

  | Verdict | Items |
  |---|---|
  | Confirmed or partly confirmed | 43 |
  | Already recorded as a decision or a known gap | 8 |
  | Not reproduced | 3 |

- **Wrong or overstated claims:**
  - the service worker does not cache the 303 redirect to `/signin`;
  - MCP `ping` works;
  - the S3 lifecycle does not hit other objects (none exist);
  - `cdk.context.json` was never committed;
  - `judged-branch.yml` has already run green;
  - the H4 hook falls back safely;
  - the "2N jobs per tick" figure is overstated.
- **The audit missed the most serious defect.** The Web process runs workspace-scoped queries on a plain connection pool. Under concurrent load a query can run with another workspace's `app.workspace_id`, which is a cross-tenant read (N-01). It also missed that "undo merge" has no UI although the page promises it (N-02), and that the fetch MCP package configured for Kiro does not exist on npm (part of AP-IMP-04).
- **Some ticked tasks do not fully meet their acceptance criteria.** These include the theme switcher, status badges, HEIC conversion, undo merge, the gallery themes, the Revive clear-no check, audit rows for drafts, and the `*Simulated*` labels. Their boxes in `tasks.md` were ticked against "tests pass" but miss criteria named in the task text. Section 9 lists the ticks to reopen.
- **Classification:**

  | Class | Change requests | Meaning |
  |---|---|---|
  | MUST | 23 | Blocks GP acceptance, breaks a GP feature, breaks a security or DPDP invariant, or breaks the owner's Windows workflow |
  | SHOULD | 24 | Fix before real customers or production use |
  | COULD | 19 | Accepted improvements, scheduled later |
  | DEFER | Post-GP backlog | Unchanged |
  | REJECT | 9 claims | Not reproduced, wrong, or covered by a sound recorded decision |

## 2. Corrections to the audit

| Audit item | Audit said | Verified fact |
|---|---|---|
| AP-IMP-01 | `mcp/main.ts` and `main-worker.ts` entry checks break on Windows | They work on Windows (`new URL("file://C:\\…")` yields `file:///C:/…`). They break only on `#`, `%`, `?` or symlinked paths. The real Windows break is `scripts/lib/files.ts` `isMain`. The RDS migration ran in a Linux container, so production was not affected. A local Windows `db:migrate` silently does nothing. |
| AP-IMP-02 | H4 breaks on backslashes; the H1 test map is missing two files | H4 falls back to running every purpose, which is safe. `extract-rules-mail.test.ts` tests a Simulator, not an importer. Kiro's path format for file hooks is not documented. |
| AP-IMP-06 | `ping` is rejected | `answerLine` answers `ping` before `rpc.ts` sees it. |
| AP-IMP-10 | A booth submission revives old consents | The Consent_Gate only honours a `granted` event newer than the last `withdrawn` event, so old consents stay withdrawn. The real risk is identity poisoning: an unverified phone gets attached to an existing person (section 3, CR-S05). |
| AP-IMP-17 | scrypt memory is unbounded | It is bounded by the libuv pool (4 threads, about 256 MiB). Pool saturation still stalls other work. |
| AP-IMP-22 | Chunked bodies bypass the size limit | The per-file size is still checked, and Next cuts bodies at 210 MB. The real issue is memory: a 200 MB mailbox is held 4 to 6 times on a 2 GiB host. |
| AP-IMP-26 | 2N jobs every tick | Idempotency keys make it N new jobs per hour and N per day. The ticks in between are no-op upserts. |
| AP-IMP-44 | The service worker caches the 303 redirect to `/signin` | Navigation fetches return an opaque redirect (`ok = false`), so nothing is cached. The `start_url` and icon gaps are real. |
| AP-IMP-48 | The S3 rule expires other objects; the account id is committed | Only uploads live in the bucket, so the rule hits nothing else. `cdk.context.json` is not in git, but it is not in `infra/.gitignore` either. |
| AP-IMP-49 | `judged-branch.yml` is untested | It ran green on PRs #32 and #33. Only the "a non-permitted change fails" demonstration (task 32.4) is missing. |

## 3. MUST change requests (Wave 0: security and correctness; Wave 1: GP conformance)

Each line gives the CR id, its source, the evidence, the requirements affected, the fix, and the acceptance check. All are small or medium unless marked otherwise.

### Wave 0: security, data integrity and broken GP behaviour

| CR | Source | Problem (verified) | Req | Fix | Acceptance |
|---|---|---|---|---|---|
| **CR-S01** | N-01 (new) | Web stores use `dataClient()`, a plain `pool.query`. `withWorkspace` then sends BEGIN, `set_config`, the query and COMMIT as separate pool calls, which can land on different connections. A simulation of a saturated pool ran 308 of 647 queries under another workspace's id. Affected: Today, People, Pipeline, Approvals, Settings, MCP key, Events and the consent ledger lock. | AC-R25.1, AC-P1 | Build every Web store on `createPgTx(dataPool).client`. Remove the unscoped client from `web-data.ts`, or make it throw on use. | Postgres test: 50 concurrent mixed-workspace reads through the Web stores return only the caller's rows. A lint or unit guard fails if `dataClient()` is passed to a store. |
| CR-S02 | AP-IMP-11, A2 | A direct `POST /api/revival/revive` drafts a revival for a clear-no deal, a "chose another option" deal or a deal that is not stalled. `reviveAction` passes `saidNo:false`. | AC-R10.5, AC-R10.1 | Derive `saidNo` from `lastMessageClearNo` or `chose_another_option`, refuse when the deal is not stalled, and read `isMinor` from `people.minor_flag`. | Unit and Postgres tests: each case is refused with its reason. |
| CR-S03 | AP-IMP-13, GP #3 | Draft create, edit, approve, skip, hand-over and block, withdrawals, the visitor-form person insert and status changes write no `audit_log` row. | AC-R26.5, tech.md rule 3 | Call `recordAudit` (masked) in the same transaction in the DraftStore, PersonWriter and `setStatus`. | Postgres test: each action writes exactly one masked row. |
| CR-S04 | AP-IMP-33 | `card_read` regions skip the Gateway's `findSecret` and `leaksPrompt` checks before they are stored. There is no red-team set. | AC-R31.4, AC-R28.4 | Run both scans in `createCardReader`, and add `prompts/card_read/redteam/` cases. | `npm run redteam` covers 9 of 9 purposes; a card printing a fake key is refused. |
| CR-D01 | AP-IMP-21 | Today's review count includes resolved items and grows as the queue is worked. It never counts open duplicate proposals. | AC-R9.4c, AC-R34.9 | Count open review items (`resolution IS NULL`) plus open duplicate proposals, with the same predicate as `/review`. | Postgres test: the count drops to 0 after "accept all". |
| CR-D02 | AP-IMP-27, A1 | A single `.eml` file is refused (`type_mismatch`), although the form offers it. Windows-1252 bytes are destroyed before the parser's own fallback. `heic_unsupported` has no message. | AC-R6.1, AC-R29.3 | Sniff RFC 822 headers as a mailbox, pass the raw bytes to `parseMailbox`, and add the missing error text. | Unit tests: an `.eml` imports one mail; a 1252 "é" survives; every refusal code has text. |
| CR-D03 | AP-IMP-28 | Today hardcodes `hotEventTimes: []` and `lastRevivedAt: null`, so the "hot tag within 3 days" rule never fires and revived people stay revive candidates. | AC-R9.2.5, AC-R10.5 | Batch-read hot captures and the last revival draft in `loadPersonFacts`. | Unit and Postgres tests for both rules. |
| CR-D04 | AP-IMP-24 (organisation), N-04 | No path outside the demo writes `organisations`. Imported, captured and visitor people show no organisation. | AC-R9.1 | Upsert the organisation and set `people.organisation_id` in identity save, the PersonWriter and the capture flow. | e2e: an imported or captured person shows their organisation on People and Person. |
| CR-D05 | N-02 (new) | "Undo merge" exists only in `identity/index.ts` and tests. `/review` tells the user a merge "can be undone", but there is no route or button. | AC-R8.3 | Add an undo action on the Person page and in the review history, with an audit row. | e2e: merge, then undo, restores both people. |
| CR-D06 | AP-IMP-22 (quick part) | A missing `Content-Length` is treated as 0, so one or two large chunked uploads can exhaust memory on the 2 GiB host. Open sign-up and `/demo` make this reachable. | AC-R29.2, AC-R47.x | Refuse a missing or invalid `Content-Length` on `/api/imports` and `/api/captures`, add Caddy `request_body max_size` per path, and set `mem_limit` per container in `docker-compose.yml`. | Unit test for the refusal; manual deploy check that a 300 MB chunked body is refused by Caddy. |
| CR-T01 | AP-IMP-01 | `isMain()` fails on Windows and on paths with spaces or symlinks. Every check script, the pre-commit secret scan, the Kiro hooks and local `db:migrate` silently exit 0. | AC-R17.2 to AC-R17.10, AC-R22.2 | Compare `resolve(fileURLToPath(url))` with `resolve(realpathSync(argv[1]))` in one shared helper, used by all entry points. | Unit test with a Windows-style path and a path with a space; `kiro-hooks.test.ts` passes on Windows. |
| CR-T02 | AP-IMP-02 (H7) | Under cmd or PowerShell, H7's inline regex becomes `/git\\s+commit/` and never matches, so the secret-scan hook never blocks on Windows. It also misses `git -C x commit`. | AC-R17.8 | Move every inline hook command into `scripts/hooks/*.ts` (no shell-escaped regexes), normalise `\` to `/`, and match `git … commit`. | `kiro-hooks.test.ts` runs every hook with Windows and POSIX payloads. |
| CR-T03 | AP-IMP-04 | `@modelcontextprotocol/server-fetch` does not exist on npm, so the Kiro fetch server cannot start. `importer-builder.md` tells agents to write tests in folders `npm test` never runs. | AC-R18.1, AC-R18.4, AC-R21.1 | Use `uvx mcp-server-fetch --allowed-hosts …`, or a small wrapper that enforces `AP_FETCH_ALLOWED_HOSTS`. Rewrite the agent's tooling and paths to `node:test`, `tests/unit/*.test.ts` and `schema-kit.ts`. | Each MCP server connects in Kiro (owner check); a test written by the agent runs under `npm test`. |
| CR-O01 | AP-IMP-47 | `infra/parameters.json` and `docs/aws-setup.md` set `DEMO_ENABLED=false`, so a deploy that follows the docs has no one-click demo. | AC-R49.6, AC-R13.2a, AC-R47.14 | Default to `true` for the public demo stack, and document it. | The deployed `/demo` signs in (owner check, part of OD-C). |

### Wave 1: GP conformance (criteria named in ticked tasks)

| CR | Source | Problem (verified) | Req | Fix | Acceptance |
|---|---|---|---|---|---|
| CR-U01 | AP-IMP-37 | No control lets a user choose light, dark, Kiroween or system. The `.seam` and `.spark-live` motifs are never applied. | AC-R34.2 (P0), AC-R34.3, AC-R34.4 | Add a theme control to the nav and `/demo` (localStorage `ap-theme`). Apply `.seam` on Timeline connectors and merge pairs, and `.spark-live` on live sync and new ledger events. | e2e: the choice persists across reloads and is applied before first paint; axe passes. |
| CR-U02 | AP-IMP-38 | `StatusBadge` is unused, the tone and icon CSS classes are missing, and statuses show as plain text with no icon. | AC-R34.12, ui.md rule 9 | Use `StatusBadge` for every status, with six original SVG icons and tone classes from tokens. | Unit test of the badge map; e2e asserts a badge with an icon on Approvals, Imports, Review, People, Pipeline and Revival. |
| CR-U03 | AP-IMP-39 | A staff member sent to `/?error=owner-only` sees nothing. There is no `error.tsx` or `not-found.tsx`. The root "Loading Today" shows on public routes. | AC-R35.2, AC-R34.11 | Show the owner-only refusal on the owner pages themselves. Add `app/error.tsx` (with retry) and `app/not-found.tsx`, a neutral root loading state, and route-level loading states for public pages. | e2e as a staff persona; unit tests of the error views. |
| CR-U04 | AP-IMP-40 | Simulator drafts, stall reasons, review facts and summaries carry no *Simulated* label. Drafts and facts have no `simulated` flag. | AC-R34.15, AC-R13.1 | Add a `simulated` flag to drafts and facts (migration), set from the port kind, and render `<Simulated />` wherever such values appear. | e2e in a demo copy: every AI-made value shows the label. |
| CR-U05 | AP-IMP-43, GP #8 | Expo Mode refuses every HEIC photo. The requirement says to convert it in the browser when possible. | AC-R29.6, task 21.2 | Try `createImageBitmap`, then export JPEG from a canvas. Fall back to the "use JPEG" message only if decoding fails. Add `msf1` to the HEIC check. | e2e with a HEIC fixture in Chromium (which decodes or refuses honestly); unit test of the fallback. |
| CR-U06 | AP-IMP-41 | The gallery has the light theme only, while task 32.2 is ticked. | AC-R48.3 | Loop `gallery.ts` over light, dark and Kiroween. | The gallery README lists three themes for each key page. |
| CR-C01 | AP-IMP-49, A4 | CI runs only by hand, so PRs #21 to #33 were merged without it. This conflicts with the P0 rule that checks run "when code is pushed". | AC-R23.1 to AC-R23.12, AC-R50.4 | Per OD-D: run the checks and build on `pull_request` to `main`; keep e2e manual or main-only. Switch to `npm ci` with the npm cache, fix the "0001 to 0015" step label, and add an infra test job. | A green run on the CR branch PR. |
| CR-C02 | AP-IMP-03 | The owner-only GP artefacts are missing: public repo, GitHub issues, hook screenshots, the demo prompt answer, the video and the AI tools list. | AC-R49.1, AC-R18.6, AC-R22.2 to AC-R22.4, AC-R20.5, AC-R49.7, AC-R49.10 | Owner checklist (the step-by-step guide already given); depends on CR-T01 to CR-T03. | Owner confirms each item. |
| CR-Q01 | AP-IMP-51 | The demo-path spec does not click Edit (AC-R46.4), does not check Evidence on Priya's three sources (AC-R46.5), and never clicks "Open in WhatsApp" (AC-R46.7). | AC-R46.4, AC-R46.5, AC-R46.7 | Add those three assertions. | The suite passes locally and on the Public_URL. |

## 4. SHOULD change requests (Wave 2: before real customers)

| CR | Source | What and why | Fix |
|---|---|---|---|
| CR-S05 | AP-IMP-10, N-10 | The public form and captures attach unverified phones or emails to an existing person, and re-activate a withdrawn person. A stranger's phone can become the WhatsApp target for a victim who had no phone. | Per OD-A: never add identities to an existing person from the public form or a capture; queue them as review items. Re-activate only through a fresh self-made consent. |
| CR-S06 | N-07 | Anyone who submits a person's email gets a receipt link that can "withdraw everything" for that person. | Per OD-B: limit a link's withdrawal to the receipts it was issued for. |
| CR-S07 | N-08 | The revival list shows deals of withdrawn or erased people, as "Someone in your people list". | Filter on `people.status='active'`. |
| CR-S08 | N-09 | A contact can pose as the user: a line or sender name "You" is read as the user's own line. | Use an unspoofable user marker in windows; escape `You:` at line starts. |
| CR-S09 | AP-IMP-17 | scrypt runs with no concurrency limit, and requests with no Origin header pass the same-site check. | A semaphore of 2 hashes with a queue cap (503 beyond it); check `Sec-Fetch-Site` when Origin is missing. |
| CR-S10 | AP-IMP-18 | `ap_app` can update `workspaces.sandbox`, `signing_key_id` and `clock_offset_days`. | Trigger making `sandbox` and `signing_key_id` immutable for `ap_app`; `clock_offset_days` only through the Post-GP demo action. Use `hashtextextended` for the ledger lock. |
| CR-S11 | AP-IMP-20 | The receipt promises 365-day and 30-day retention and erasure, with no job behind them (OI-1). | Per OD-F: keep sign-up demo-only, or ship Post-GP 33 to 36 first, and word the receipt accordingly. |
| CR-S12 | AP-IMP-08, N-06 | The copy check skips `src/views`, README, prompts and power, and its "Not legal advice" rule matches no route. The secret scan skips lines containing `process.env` and misses passwords in connection URLs. | Widen the scan roots; use an explicit list of compliance routes; skip only the matched span; add a `scheme://user:pass@` pattern. |
| CR-D07 | AP-IMP-24 (race), AP-IMP-26 | Identity resolution races reviewer merges, and both worker and scheduler containers run the job loop, so the race happens. | Take the review-identity advisory lock in `pipeline_resolve`; add a separate scheduler entry point; add a queue priority to `claim_job`. |
| CR-D08 | AP-IMP-25 | One transaction is held across up to three AI calls, so a retry rolls back the token spend record and calls the AI again. | Reserve budget on the autocommit pool; run AI calls outside the job transaction; persist intermediate card state. |
| CR-D09 | AP-IMP-29 | WhatsApp times are stored 5 h 30 min off. Multi-party mail goes to one person. The Timeline quotes a whole window. Dual-channel cards record email only. Nameless cards are not reviewed. | Use the workspace time zone; one owner per sender; store and quote the matched line; one receipt per channel; open a review item. |
| CR-D10 | AP-IMP-22 (rest) | 200 MB uploads pass through Web memory, and card photos are kept in Postgres. | Per OD-G: the presigned S3 path, plus a 7-day purge of unconfirmed photos (OD-H). |
| CR-A01 | AP-IMP-31 | AI logs mask `tokens`, and cost is always 0. | Add `tokens` to the safe log keys; set a per-model rate from config. |
| CR-A02 | AP-IMP-32 | No output allowance is reserved, midnight splits the day, and the revival budget is hardcoded. | Add `maxOutputTokens` to each `budget.json`; compute the day once; read the budget file. |
| CR-A03 | AP-IMP-34 | Claude 3 Haiku ended in `ap-south-1` on 2026-11-13 ([AWS model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-3-haiku.html)), so live mode would fail. Model ids cannot be set from config. | Per OD-E: config keys for the model ids, defaulting to the India geo inference profile; treat missing usage as the reserved amount; run a live smoke test before `AI_MODE=live`. |
| CR-A04 | AP-IMP-36, AP-IMP-35 (prompt) | The draft guard matches numbers by substring and does not normalise Devanagari digits. The chat prompt says "me" while the windows say "You". | Match whole numbers; normalise digits; fix the prompt wording. |
| CR-M01 | AP-IMP-05 | MCP `search_people` returns merged-away and mention-only people, and caps candidates before matching. | Reuse `LISTED_PERSON_SQL`; match in SQL. |
| CR-M02 | AP-IMP-07 | `consent-audit` cannot reach untagged people without an Event. | Add a read-only "people without a basis" tool, and give `today` the recent events with dates. |
| CR-U07 | AP-IMP-42 | Bare `summary` and `select` are under 44 px; the MCP key page is bare HTML; there is no icon metadata. | CSS rule for both; render the key in a page; add `icons`. |
| CR-U08 | N-11 | A note cannot be added to a capture after it syncs. | Note edit on the capture review page, with an audit row. |
| CR-O02 | N-12, AP-IMP-48 | The health check covers Web only. The compose binary is not checksummed. The Dockerfile uses `npm install`. The deploy poll can spin forever. `cdk.context.json` is not ignored. | Worker and scheduler heartbeats in health; `sha256sum -c`; `npm ci`; a poll deadline; add the file to `.gitignore`. |
| CR-O03 | AP-IMP-46 | The live stack runs Free-plan sizes on sslip.io. | Per the existing OWNER DECISIONS 8 and 9. |
| CR-Q02 | AP-IMP-09 | About 40 stale `Remaining:` notes under ticked boxes, and four public docs pages contradict the code. | Supersede them with one status line, and correct `review-queue.md`, `revival.md`, `imports.md` and `aws-setup.md`. |
| CR-Q03 | N-16 | `tech.md` still names Zod, Drizzle, better-auth, Vitest and fast-check. The decisions that replaced them were conditional on "until npm is available", which no longer holds. | Per OD-I: amend steering to the stack as built, or plan a migration. |

## 5. COULD (accepted improvements, scheduled after the SHOULD wave)

AP-IMP-06 (MCP framing, backpressure, argument strictness), AP-IMP-14 (legacy prefixes, 401 JSON for `/api/*`), AP-IMP-15 (rate-limiter key cap), AP-IMP-16 (key separation through HKDF, PoW replay cache), AP-IMP-19 (RLS `--fix` template, drafts status CHECK, shared health pool), AP-IMP-23 (set-based Today queries, the 500-person cap), AP-IMP-30 (seed captures' agreement), AP-IMP-35 (`[source` neutralising), AP-IMP-44 (`start_url`, PNG icons, colours), AP-IMP-45 (Evidence on hover), AP-IMP-48 (CORS origins), AP-IMP-50 (alarm dimension, periods), AP-IMP-02 H3 `/i`, AP-IMP-05 code duplication, N-13 (one request id per request), N-14 (revival list cap), N-15 (*Simulated* label by the port in use), AC-R32.11 (cost estimate before a live batch), and the physical print-and-scan of the Booth_QR.

## 6. DEFER (Post-GP, unchanged)

AP-IMP-12 (the Consent_Gate reading `minor_flag`, with college fair and guardians, task 42), AP-IMP-52 (tasks 33 to 36), AP-IMP-53 and AP-IMP-54 (tasks 37 to 57, and AxonsGTM CR-008 in PRD §14), and AP-IMP-05's UI search by Event and tag (AC-R9.6 is Post-GP).

**Recommendation:** tasks 33 to 36 (ledger checkpoints, MCP key revoke, export and erasure, retention) should move ahead of any non-demo customer. See OD-F.

## 7. REJECT

| Claim | Reason |
|---|---|
| AP-IMP-02: H4 backslash fallback; H1 test map missing `extract-rules-mail` | Fail-safe; that test is not an importer test |
| AP-IMP-06: `ping` rejected; `io.connect` outside try | Not reproduced; nothing to close |
| AP-IMP-16: demo-account timing oracle | It reveals only a random `@demo.test` address that cannot sign in by password |
| AP-IMP-17: `Secure` cookie on local HTTP | Browsers accept it on `http://localhost` |
| AP-IMP-44: redirect cached by the service worker | Not reproduced (opaque redirect is not `ok`) |
| AP-IMP-48: S3 rule on the whole bucket; account id committed | No other objects; not in git |
| AP-IMP-49: `judged-branch.yml` untested | It ran green on PRs #32 and #33 |
| AP-IMP-50: long-lived admin keys as a defect | Recorded decision (2026-12-17) with mitigations; revisit after OIDC deploy works |

## 8. Owner decisions needed

Each decision lists the options, then a recommendation. They are also recorded in `docs/decisions.md` (2026-12-01, "Pending owner decisions from Addendum 01").

**OD-A. Public form submissions that match an existing person (CR-S05)**
- **A.** Never change an existing person from the public form. Create a new receipt on a "pending match" record, and let a member confirm the match on `/review`.
  - Pros: no poisoning; withdrawal is never overridden by a stranger.
  - Cons: one extra review step per returning visitor.
  - Impact: medium (new review reason, one migration). Reversible.
- **B (current).** Match by email or phone, attach new identities, re-activate.
  - Pros: no friction.
  - Cons: a stranger can attach a phone, and the visitor's re-consent is unverified.
  - Impact: none now. Reversible.
- **C.** Verify ownership with a one-time code.
  - Pros: strongest.
  - Cons: needs SMS or email sending, which the product deliberately does not do.
  - Impact: high; conflicts with the "nothing is sent by the App" rule.
- **Recommendation: A.** It closes the identity-poisoning path without sending anything. Mitigation until then: block adding identities to people who already have a phone or email of that kind.

**OD-B. What a receipt link may withdraw (CR-S06)**
- **A.** Only the purposes on the receipts issued with that link.
  - Pros: a stranger cannot withdraw a victim's other consents.
  - Cons: the real person may need each of their links.
  - Impact: small. Reversible.
- **B (current).** Everything for that person.
  - Pros: privacy-first, one click.
  - Cons: anyone who knows the email can wipe someone's consents (integrity loss, not privacy loss).
- **Recommendation: A for "withdraw this", B for "withdraw everything" only when the link's receipt holds the person's verified identity.** If unsure, keep B: wrongly withdrawing harms the business, not the person.

**OD-C. Demo on the live stack (CR-O01)**
- **A.** `DEMO_ENABLED=true` on the public stack.
  - Pros: judges can use the demo; the daily check works.
  - Cons: demo copies use database space (purged after 24 hours).
- **B.** Keep false.
  - Pros: no demo data.
  - Cons: breaks AC-R49.6 and the daily check.
- **Recommendation: A.** Mitigation: CR-D06 limits and the existing per-address demo sign-in limit.

**OD-D. CI trigger (CR-C01)**
- **A.** Checks and build on every PR to `main`; e2e manual or on `main` only.
  - Pros: catches breakage before merge, as AC-R23 requires.
  - Cons: about 5 to 8 Actions minutes per PR.
- **B (current).** Manual only.
  - Pros: zero minutes.
  - Cons: 13 PRs merged unchecked.
- **C.** Full suite on every PR.
  - Pros: maximum safety.
  - Cons: about 25 minutes per PR.
- **Recommendation: A.**

**OD-E. Live AI (CR-A03)**
- **A.** Stay on the Simulators for the hackathon.
  - Pros: free and deterministic.
  - Cons: the "live AI" claim is not demonstrable.
- **B.** Switch to the India geo inference profile (Claude Haiku 4.5) after a smoke test.
  - Pros: real extraction; matches PRD §11.
  - Cons: cost, and model access must be enabled.
- **Recommendation: A until CR-A01 to CR-A03 land, then B.** Cap the spend with `AI_DAILY_TOKEN_BUDGET`.

**OD-F. Who may sign up before retention and erasure ship (CR-S11)**
- **A.** Demo-only: the public site offers `/demo`, and sign-up is by invitation or a feature flag.
  - Pros: no real personal data before the promised jobs exist.
  - Cons: no self-service trial.
- **B.** Keep open sign-up and change the receipt wording to "on request through the grievance contact".
  - Pros: open.
  - Cons: manual erasure.
- **C.** Ship Post-GP tasks 33 to 36 first.
  - Pros: promises become true.
  - Cons: about 2 to 3 days of work.
- **Recommendation: A now, C before the first real customer.**

**OD-G. Upload path (CR-D10)**
- **A.** Presigned S3 for imports and photos.
  - Pros: low Web memory; matches AC-R29.1.
  - Cons: CSP and CORS changes, client script, and a local stand-in.
- **B (current, with CR-D06 limits).** Web upload.
  - Pros: works now.
  - Cons: memory per upload.
- **Recommendation: B for the hackathon, A before customers.**

**OD-H. Unconfirmed card photos (CR-D10)**
- **A.** Delete after 7 days (matches the S3 raw-upload rule).
- **B.** Delete after 30 days.
- **C (current).** No limit.
- **Recommendation: A**, shown on the capture page.

**OD-I. Stack conformance (CR-Q03)**
- **A.** Amend `tech.md` and `structure.md` to the stack as built: `node:test` with the seeded property helper, `schema-kit.ts` validators, the own email and password auth, and plain SQL migrations.
  - Pros: the docs match reality; no risky late rewrite.
  - Cons: departs from the AxonsGTM standards.
- **B.** Migrate to Zod, Drizzle, better-auth, Vitest and fast-check.
  - Pros: matches the standard.
  - Cons: about a week, and a high regression risk.
- **Recommendation: A now. Record B as a post-hackathon AxonsGTM alignment item (PRD §14).**

## 9. Ticks in `tasks.md` to reopen when this addendum is approved

| Task | Criterion not met | Fixed by |
|---|---|---|
| 10.1 | AC-R34.2 theme choice in the UI | CR-U01 |
| 10.2 | AC-R34.12 badges with icon; AC-R34.15 *Simulated* labels | CR-U02, CR-U04 |
| 11.2 | AC-R35.2 owner-only refusal shown | CR-U03 |
| 8.4, 11.3 | AC-R26.5 audit rows for drafts and person changes | CR-S03 |
| 9.3 | AC-R31.4 scans on card reading | CR-S04 |
| 17.1 | AC-R8.3 undo merge | CR-D05 |
| 21.2 | AC-R29.6 HEIC conversion; AC-R3.7b note after save | CR-U05, CR-U08 |
| 23.1, 23.2, 23.3 | AC-R9.2.5, AC-R9.4c, AC-R9.1 | CR-D03, CR-D01, CR-D04 |
| 23.4 (Revive path) | AC-R10.5 | CR-S02 |
| 25.2 | AC-R49.6 demo on the deployed stack | CR-O01 |
| 32.2 | AC-R48.3 three themes | CR-U06 |

Task 20.1 stays open until CR-D02 and the H1 hook check are done.

## 10. Plan: Change Request Addendum Spec (CR-01)

**Where:** `.kiro/specs/action-potential-cr-01/`, with three files in the Kiro spec format:

1. `requirements.md`: one EARS requirement per MUST and approved SHOULD item, numbered `CR1-R<n>`. Each cites the original AC ids it restores or amends (for example "CR1-R1 restores AC-P1 for the Web process") and the AP-IMP id. New correctness properties:
   - **CR1-P1:** a Web store never reads another workspace's rows under concurrency;
   - **CR1-P2:** no draft exists for a clear-no or non-stalled deal;
   - **CR1-P3:** every state change of a draft or person has exactly one audit row.
2. `design.md`: the per-store transaction model for the Web process (CR-S01), the review-identity lock and scheduler split (CR-D07), the `simulated` flag on drafts and facts (CR-U04), the hook script layout (CR-T02), the theme control and badge icon set (CR-U01, CR-U02), and the OD-A pending-match flow if approved.
3. `tasks.md`: one task per CR, in the waves below. Each task has a Done-when that names its tests, and a "Verified" line that must cite CI, not only local runs.

**Waves and gates:**

| Wave | Content | Gate to leave the wave |
|---|---|---|
| 0 | CR-S01 to CR-S04, CR-D01 to CR-D06, CR-T01 to CR-T03, CR-O01 | CI green on the PR (checks, build, Postgres, e2e on three viewports); new Postgres property CR1-P1 at 100+ iterations; deployed to the stack; `demo-path` passes on the Public_URL |
| 1 | CR-U01 to CR-U06, CR-C01, CR-C02 (owner), CR-Q01 | CI green; a11y suite in four themes; gallery in three themes; the owner checklist done; tag `gp-complete` |
| 2 | Approved SHOULD items (section 4) after the OD answers | CI green; the docs pages updated; build-log entry per CR |
| 3 | COULD items, as time allows | CI green |
| Post-GP | Tasks 33 to 36 first (OD-F), then the backlog order in `requirements.md` | Unchanged rules: keep unfinished Post-GP work off the judged branch (AC-R48.7) |

**Rules for the CR work:**
- One PR per wave.
- `docs/task-status.md` is regenerated from `tasks.md` at the end of each wave.
- Every reopened tick (section 9) is re-ticked only when its CR's tests pass in CI.
- `docs/decisions.md` gets an entry for each answered OD.

**Rough effort (agent time, excluding owner steps):**

| Wave | Effort |
|---|---|
| 0 | about 1.5 days |
| 1 | about 1 day |
| 2 | about 2 to 3 days |
| Post-GP 33 to 36 | about 2 to 3 days |

**Traceability:** the CR spec's `requirements.md` carries a table mapping each `CR1-R<n>` to its AP-IMP id or N id, the AC ids, the tasks to reopen and the tests that prove it. `npm run spec:sync` is extended to report CR requirements with no task.

## Appendix A: findings the audit missed (N-ids)

| Id | Finding | Severity | Class | CR |
|---|---|---|---|---|
| N-01 | Web `withWorkspace` on a plain pool: cross-tenant reads under concurrency | Critical | MUST | CR-S01 |
| N-02 | Undo merge promised but not reachable | High | MUST | CR-D05 |
| N-04 | Organisations never written outside the demo | Medium | MUST | CR-D04 |
| N-06 | Secret scan misses passwords in connection URLs | Medium | SHOULD | CR-S12 |
| N-07 | A stranger's receipt can withdraw everything for a person | Medium | SHOULD (OD-B) | CR-S06 |
| N-08 | Revival lists withdrawn or erased people's deals | Low to Medium | SHOULD | CR-S07 |
| N-09 | Chat contact can spoof the user's "You" lines | Medium | SHOULD | CR-S08 |
| N-10 | A capture re-activates a withdrawn person | Medium | SHOULD (OD-A) | CR-S05 |
| N-11 | No note edit after a capture syncs | Medium | MUST (task 21.2 text) | CR-U08 |
| N-12 | Health check ignores the Worker and Scheduler | Medium | SHOULD | CR-O02 |
| N-13 | A new request id per log line | Low | COULD | section 5 |
| N-14 | Revival list capped at 500 by id | Low | COULD | section 5 |
| N-15 | *Simulated* label chosen by `AI_MODE`, not the port in use | Low | COULD | section 5 |
| N-16 | `tech.md` stack differs from the build | Medium | SHOULD (OD-I) | CR-Q03 |

CR-U08 is listed under SHOULD in section 4 for scheduling, but its criterion (AC-R3.7b) is in ticked task 21.2, so it is required before 21.2 is re-ticked.
