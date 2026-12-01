# ActionPotential PRD Addendum 01: audit reconciliation and change requests

| | |
|---|---|
| Status | **Approved for build by the owner on 2026-12-01 (section 15).** Section 16 (admin, operator console, marketing and pricing) approved the same day. OD-J, OD-L, OD-N, OD-O, OD-W, OD-X, OD-Y and OD-Z are decided. The spec proceeds with the recommended option for every other decision. |
| Date | 2026-12-01 |
| Applies to | `PRD/ActionPotential-prd.md`, `.kiro/specs/action-potential/{requirements,design,tasks}.md`, `.kiro/steering/*.md` |
| Inputs | (1) The independent audit "ActionPotential Improvement Checklist" (AP-IMP-01 to AP-IMP-54), and a re-verification of every claim against `main` at `de60b7a` (PR #32 merged) plus PR #33. (2) The "Kiroween Feature and Motion Plan" with its three workflow diagrams, reviewed in sections 12 to 14. (3) The owner's approved visual design (AP Visual System v1, six pages), specified in section 15. |
| Method | Five read-only reviewers checked each sub-claim in code (file and line), reproduced where possible with node snippets, and judged each against the [GP] and [Post-GP] acceptance criteria and the recorded decisions in `docs/decisions.md`. They also listed issues the audit missed. Nothing in the product was changed while preparing this addendum. |

## 1. Summary

> **Read section 11 first:** the submission deadline (2026-12-04 14:00 PT) is about 72 hours away, not past. **Section 15 is the approved build plan** and replaces the judging cut in section 13.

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

---

## 11. Time check: the submission deadline has not passed

- **The deadline is close, not past.** PRD §3 (line 165) sets the submission period end at **2026-12-04 14:00 PT** (2026-12-04 22:00 UTC, 2026-12-05 03:30 IST). At the time of writing (2026-12-01 21:34 UTC) that is about **72 hours away**. PRD line 167 asks to finish the build by the morning of 2026-12-03 IST and keep the rest for the video, README and submission. That leaves about **30 hours of build time**.
- **The repo's dates are inconsistent with this.** About 95 dated notes in `tasks.md`, `build-log.md`, `decisions.md` and `task-status.md` carry audit dates from 2026-12-10 to 2026-12-20, which is in the future. `tasks.md` (task 32.5) and `task-status.md` say the deadline "has passed as of this audit". That statement is wrong and must be corrected (CR-Q02). The OWNER item "decide whether the deadline still applies" becomes: **the deadline applies; plan for it.**
- **Judged-branch rule.** AC-R48.7 and task 32.4 mean that after the `submission` tag only permitted fixes may land on the judged branch. Everything not in the judging cut (section 13) goes to a `develop` branch.

## 12. Critical review of the "Kiroween Feature and Motion Plan"

The plan (author: another agent, 2026-12-01) proposes 13 features, 6 motion infographics, 6 presentation patterns and a standalone HTML prototype. It also attaches three target workflows (Expo booth loop; messy history import loop; principal trust, withdrawal and tamper loop). Each claim below was checked against the code and spec.

### 12.1 What the plan gets right, and what it gets wrong about the current product

| Plan claim | Verified |
|---|---|
| Every page is a 48 rem single column; Pipeline stacks stages vertically | **True.** `app/auth.css:78`; `app/pipeline/page.tsx:39` is a `ul.app-list`. |
| No way to record what happened after hand-over | **True, and more important than the plan says.** There is no outcome step and no requirement for one. This is also why revival has no "clear no" data outside imports: nothing records a refusal received by WhatsApp. |
| Outcome taps shift `people.stage` | **Wrong model.** There is no `people.stage`; stage lives on `opportunities` and allows only `new`, `contacted`, `quoted`, `negotiating` (`src/modules/revival/index.ts:26`). "Won" and "Lost" need a migration and a closed state. |
| Consent proof dumped as plain hex | **Partly.** `/consent` shows the PEM key, a fingerprint and short hashes. It is accurate but not visual. |
| No theme switcher; `.seam` and `.spark-live` unused; `/demo` is three buttons | **True** (already CR-U01). |
| Revive hardcodes `saidNo`, `isMinor`, `facts` | **True** (already CR-S02, MUST). |
| `.eml`, windows-1252, batch cards, invites, badge QR, voice, CSV, `/verify`, PDF, export and erasure missing | **True, but these are not new.** They are CR-D02 (MUST) and Post-GP tasks 33, 35, 37, 38, 44, 45, 47, 48 and 49, already specified with acceptance criteria. The plan re-describes them; they should not be re-planned. |
| The MCP returns only `{ status: "withdrawn" }` for a withdrawn person | **True** (`mcp/server.ts` tool contract, AC-R19). A demo panel can show the real call. |

### 12.2 Verdict per feature

Classes as in section 1. A **J** means "in the judging cut" (section 13).

| Id | Feature | Verdict | Class | Why, and conditions |
|---|---|---|---|---|
| F-LOOP-01 | Workspace shell: theme and motion switchers, wide layout, Sandbox pill, Cmd K, pipeline ₹ strip | **Split** | Theme: MUST, J (CR-U01). Motion control: SHOULD, J (task 46 brought forward; a prerequisite for any motion below). Wide layout for board pages: SHOULD, J. Sandbox pill: SHOULD, J. Cmd K: COULD. ₹ strip: COULD | **The ₹ strip.** It sums AI-extracted quotes, so it must show only quoted values that have Evidence, carry *Simulated* in a demo, and be called "Quoted value" rather than "pipeline value". **The MCP key page** restyle is CR-U07. |
| F-LOOP-02 | Outcome loop after hand-over | **Accept, modified** | SHOULD, J | The single most useful addition: it closes the loop and feeds "clear no" to revival from real replies (AC-R10.1, AC-R10.5). The user records what happened, because the App cannot know: "I sent it", "They replied" (pasted text is stored as an interaction with a quote), "Clear no" (sets `clear_no = true` and blocks revival), "Won" (with the value they say, not an inferred one) and "Lost" (reason). This needs a migration (`opportunities.status` or closed stages, `outcome` on drafts), an audit row per tap (CR-S03), and a new requirement (spec addition). Remind-in-N-days creates a next action, not a message. |
| F-LOOP-03 | Horizontal Kanban, filters, search by Event and tag | **Accept, modified** | Kanban view: SHOULD, J (design criterion). Drag to change stage: COULD. Filters: COULD. Event and tag search: COULD (AC-R9.6 Post-GP) | **Drag.** WCAG 2.2 SC 2.5.7 requires a non-drag alternative, so each card gets a "Move to" control, and every stage change writes an audit row. **The "Minor protected" filter** depends on Post-GP task 42. |
| F-LOOP-04 | One-tap "why now" chips | **Accept, modified** | Fact chips: SHOULD. Calendar chips: COULD | **Grounding.** AC-R10.6b requires one *truthful* reason; prompts.md rule 3 says no invented facts; AC-R10.7 [Post-GP] takes "why now" from the user's own notes and dates. So: chips from the person's own facts (an overdue promise, the last quote, a booth visit) are allowed. Generic chips such as "festive stock-up" and "FY close" are shown only as user-chosen reasons with plain wording, never pre-selected, and never invent urgency. **Hinglish previews** need live AI; the Simulator writes English. Depends on CR-S02. |
| F-LOOP-05 | Full channel ingestion and invites | **Already specified** | `.eml` and 1252: MUST (CR-D02). The rest: DEFER (tasks 37, 38, 47, 48, 49) | No new planning. Batch cards and invites are the two most valuable of these after the hackathon. |
| F-LOOP-06 | Self-serve export, **erase** and `/verify` on the receipt page | **Modify** | Export: DEFER (task 35). Self-serve instant erase: **REJECT as proposed.** "Request erasure": DEFER, with OD-K. `/verify`: DEFER (task 44) | **Erasure.** The spec gives erasure to the Owner (AC-R12.7), and receipt links are bearer tokens that can be forwarded. An instant erase from a link would let anyone holding a forwarded link destroy a person's records. N-07 shows a stranger can already obtain a link for someone else's email. Safer: "Request erasure" creates a request the owner must complete within a stated time through the grievance contact, plus an audit row. |
| F-WIN-01 | **Stitch Board** on the Person page: sources joined by `.seam` threads, hover or tap evidence, "Unstitch" | **Accept** | MUST/SHOULD, J | It fits the primary category (Frankenstein, PRD §3.3) and demo step 4, and delivers three open items at once: Evidence on hover or tap (AP-IMP-45, AC-R34.13), `.seam` (CR-U01) and undo merge as "Unstitch" (CR-D05, MUST). **Photos:** card crops can be shown only while the photo is kept (until the card is confirmed, OD-H); after that, show the region text with its box outline. The view must render without motion (ui.md rule 5) and with keyboard focus. |
| F-WIN-02 | **Deal Autopsy and guardrail preflight** on Revival | **Accept, modified** | SHOULD, J | It fits Resurrection and shows the safety checks that actually run. The strip must show only real checks, at the time they apply. Before drafting: basis (Consent Gate), clear no, cooldown, minor flag. After drafting: the injection check and "every number is in a source" (draft guard). **Drop** "Recoverable value"; show "Quoted value" (no inferred money). **The "Protected" section** shows a count only ("3 people are not listed because they withdrew or have no basis"), never their names or deals (N-08, CR-S07). The silence meter uses real interaction dates. |
| F-WIN-03 | Zero-signup "trade-talk playground" with presets and a **paste box** on public `/demo` | **Modify** | Presets: COULD. Public paste box: **REJECT** | **Why no paste box.** A public box that processes pasted chats means handling third-party personal data with no basis (DPDP), invites abuse, and would spend AI budget in live mode. **Presets** are fine: pre-rendered from the synthetic seed and labelled "sample data". Pasting your own text is already possible one click later, inside a private demo copy. **Drop the "student minor" preset** (minors are Post-GP task 42). |
| F-WIN-04 | Visual hash chain and tamper sandbox | **Accept, modified** | SHOULD, J (it improves demo step 8) | Show the chain visually on `/consent` from the real export, and let the user change one field of the exported copy in the page, then run the existing server check (`/api/consent/verify`) on it. The stored ledger is never touched (AC-R13.5). Browser-side Ed25519 is not needed. Public `/verify` stays task 44 (DEFER). |
| F-WIN-05 | Booth recap card and phone standee QR | **Split** | Standee QR: SHOULD, J (small; black on white). Recap card: COULD. "Copy visitor receipt link after capture": **REJECT** | **Recap figures** only show what is measured. Time per capture is not stored today, so no "<10 s" figure unless it is measured. **The receipt link** must not be shown on a staff phone after a staff capture: a capture has no visitor-held token, and showing tokens on staff devices widens who holds them. |
| F-WIN-06 | **Judge tour** HUD (the 9 demo steps), MCP privacy preview, token meter | **Split** | Tour: SHOULD, J (presentation criterion; demo copies only). MCP preview: COULD (a real call through the MCP adapters, never a mock). Token meter: COULD (needs CR-A01) | **"Proof badges"** must link to the named test, and the copy must say "tested by", never "certified" or "proof" (copy-voice banned words). | <!-- check-copy:allow (quotes the banned words to forbid them) -->
| F-WIN-07 | Sales and Audit dual view | **Accept later** | COULD | A good idea, but it doubles the layout states on two pages for little judging gain. |

### 12.3 Motion and infographics

| Item | Verdict | Conditions |
|---|---|---|
| Prerequisite: motion level full, calm or off | **MUST before any motion below** (ui.md rule 5; task 46 brought forward; SHOULD, J) | **Default.** Use calm, and off when `prefers-reduced-motion` is set. No information may be carried by motion alone. Any animation longer than 5 seconds needs a pause (WCAG 2.2.2). |
| Axon and vein network with spike pulse (Stitch Board) | **Accept** with F-WIN-01, J | SVG paths and `stroke-dashoffset` in CSS. In calm mode, a static highlight; in off mode, solid and dashed lines with arrow markers. The "synapse lock" (gate closed) must also be stated in words. |
| Parallax Venn "Memory, Evidence, Consent" (`/demo`, `/consent`) | **COULD** | Marketing value only. Numbers must be real counts from the demo copy, or labelled sample data on the public page. Parallax off below 640 px and in calm and off modes (vestibular risk). |
| Silence seismograph (Revival) | **Accept** inside F-WIN-02 | From real interaction dates; static in calm and off modes. |
| Card viewfinder reticle | **Exists** (card review). Reuse on the Stitch Board. | |
| Ledger verification sweep | **Accept** inside F-WIN-04 | Instant result in calm and off modes. |
| Pipeline flow ribbon (Sankey) | **COULD** | Depends on F-LOOP-02 (won and lost do not exist yet). |
| Technical constraint for all of these | | **No inline styles.** The CSP (`style-src 'self'`) blocks `style` attributes in server-rendered HTML. Use classes, SVG attributes, or CSS custom properties set through the CSSOM after hydration (allowed). No third-party animation libraries that inject styles. |

### 12.4 Presentation patterns

| Pattern | Verdict |
|---|---|
| Scrollytelling "One person, four sources" on `/demo` | COULD, after the judging cut |
| Draggable X-ray curtain (raw mess to pipeline) | COULD (presets only, as in F-WIN-03) |
| Judge mode 9-step tour | SHOULD, J (= F-WIN-06) |
| Sales and Audit lens switch | COULD (= F-WIN-07) |
| **Receipt page as a "passport" card** | SHOULD, J. A design upgrade of a public, judged page. It must keep every plain-words element of AC-R12.3 and AC-R37.10, and "Not legal advice". |
| Standee mode and recap card | Standee SHOULD, J; recap COULD (= F-WIN-05) |

### 12.5 The three target workflows (attached images), with gaps

**Workflow 1: booth floor**
- *Steps:* poster QR or Expo capture, offline queue, sync, card read, draft through the Consent Gate, hand-over, outcome.
- *Gaps:* HEIC conversion (CR-U05); a note after sync (CR-U08); the outcome step (F-LOOP-02); the standee QR (F-WIN-05).
- *Already working:* everything else (e2e passes locally).

**Workflow 2: messy history**
- *Steps:* upload, safe decode, AI checks, review and stitch, unified person, board and revival, approvals and outcome.
- *Gaps:*
  - `.eml` and windows-1252 (CR-D02);
  - batch cards and CSV (DEFER: tasks 37, 49);
  - organisations not stored (CR-D04);
  - undo merge (CR-D05);
  - the Stitch Board (F-WIN-01);
  - the horizontal board (F-LOOP-03);
  - the Revive checks (CR-S02);
  - the outcome step (F-LOOP-02).

**Workflow 3: the person's trust**
- *Steps:* receipt link, withdraw, export or erase, tamper check.
- *Gaps:*
  - withdrawal scope (OD-B, CR-S06);
  - export (task 35);
  - erasure only as an owner-completed request (OD-K);
  - `/verify` (task 44);
  - the visual chain (F-WIN-04).
- *Already working:* withdraw blocks drafts at once (AC-P9, tested).

### 12.6 The proposed standalone HTML prototype

**Recommendation: do not build it before submission.** With about 30 build hours left, a separate prototype duplicates work that would have to be rebuilt in the app under the CSP and accessibility rules. If a visual check is wanted, prototype only the Stitch Board, inside the app, behind the demo copy (OD-N).

## 13. Proposed judging cut (to the `submission` tag) and what moves to `develop`

The cut is ordered by judging impact per hour. It assumes OD-J = A and about 30 build hours.

| Block | Items | Hours (agent) |
|---|---|---|
| 1. Must not ship broken | CR-S01 (cross-tenant), CR-S02 (Revive checks), CR-S03 (audit rows), CR-S04 (card scans), CR-D01 (review count), CR-D02 (`.eml`), CR-T01 to CR-T03 (Windows hooks, MCP fetch), CR-O01 (demo on), CR-D06 (upload limits); redeploy | about 8 |
| 2. GP criteria that judges see | CR-U01 (theme switcher) with the motion setting, CR-U02 (badges), CR-U03 (owner-only, error pages), CR-U04 (*Simulated*), CR-D05 (undo merge, delivered as "Unstitch") | about 7 |
| 3. Category story (Frankenstein, Resurrection) | F-WIN-01 Stitch Board (static first, then pulse), F-WIN-02 preflight strip and silence meter, F-LOOP-02 outcome loop (minimal five outcomes), F-WIN-06 judge tour | about 10 |
| 4. Finish | CR-U06 gallery in three themes, receipt passport card, standee QR, Kanban view, CR-Q01 demo-path assertions, CR-Q02 docs and dates, CR-C01 CI on PRs, redeploy, `demo-path` on the Public_URL | about 5 |
| Owner, in parallel | Public repo, Kiro hook screenshots, MCP and agents, the power's demo prompt, video (3 minutes), README items, Devpost, the `submission` tag | — |

Everything else goes to `develop` after the tag, in this order:
1. the remaining Wave 2 SHOULD items;
2. Post-GP tasks 33 to 36;
3. F-LOOP-03 drag and filters, F-WIN-04 polish, F-WIN-05 recap, F-WIN-07, the Venn and scrollytelling, F-LOOP-04 calendar chips;
4. the rest of the Post-GP backlog.

## 14. Additional owner decisions from section 12

**OD-J. Scope before the deadline**
- **A.** The judging cut of section 13.
  - Pros: fits about 30 build hours with margin; fixes the security MUSTs first; adds the category story.
  - Cons: leaves most new ideas for after submission.
- **B.** Only the MUST items (blocks 1 and 2).
  - Pros: lowest risk.
  - Cons: weaker design and presentation scores.
- **C.** The full plan.
  - Pros: the richest product.
  - Cons: about 10 to 15 days of work; cannot fit; high risk of a broken submission.
- **Recommendation: A.**

**OD-K. Erasure from the receipt page**
- **A.** "Request erasure": records a request, notifies nobody automatically (the App sends nothing), and shows on the owner's Today with a due date; the owner completes it (task 35).
  - Pros: respects the principal's right; a forwarded link cannot destroy records.
  - Cons: not instant.
- **B.** Instant self-serve erasure.
  - Pros: instant.
  - Cons: bearer-token risk, made worse by N-07; departs from AC-R12.7.
- **C.** None until task 35.
- **Recommendation: A, after the submission.**

**OD-L. Public `/demo` playground**
- **A.** Presets only (synthetic, pre-rendered).
  - Pros: no personal-data processing before sign-in; no abuse or AI cost.
- **B.** A public paste box.
  - Cons: third-party data with no basis; abuse; cost in live mode.
- **Recommendation: A, and only after the judging cut** (the one-click demo copy already lets users paste).

**OD-M. Outcome model**
- **A.** Store outcomes on the draft (`sent`, `replied`, `no`, `won`, `lost`), add closed stages `won` and `lost` to opportunities, and write interactions and an audit row for each.
  - Pros: feeds revival and Today directly.
  - Cons: one migration.
- **B.** Interactions only.
  - Pros: no schema change.
  - Cons: pipeline stages never close.
- **Recommendation: A.**

**OD-N. HTML prototype**
- **A.** No separate prototype; build in the app.
- **B.** A Stitch Board spike inside the app behind demo copies.
- **C.** A full standalone prototype (about 1 to 2 days).
- **Recommendation: A, or B if a visual check is wanted.** Not C before the deadline.

**OD-O. Default motion level**
- **A.** Calm by default, off when `prefers-reduced-motion` is set, full by choice.
- **B.** Full by default.
- **Recommendation: A** (accessibility; judges on laptops see calm motion, and can switch to full in one click).

## 15. Approved visual design and showcase build (owner direction, 2026-12-01)

**Owner direction (2026-12-01), which supersedes sections 12.6, 13 and parts of 12.2 to 12.4 and 14:**
- Build the approved visual design (the AP Visual System below) and every feature it shows, as part of this addendum. Motion is wanted. Where time runs short, cut from the bottom of the build order in 15.12, not up front.
- Write the addendum spec from this section in `.kiro/specs/action-potential-cr-01/`. Do not edit the original spec files; the addendum spec names the original tasks it depends on or reopens.
- Any feature in the approved design that the product lacks is planned here.

**Where each rule used below comes from.** Earlier sections of this addendum mixed three kinds of statement. They are kept apart from here on:

| Kind | Examples | Status |
|---|---|---|
| Owner's PRD 1.1 and the spec derived from it | Themes light, dark, kiroween and system, applied before first paint (PRD 4.3 rules 2 and 4, AC-R34.2, AC-R34.4); a motion level full, calm or off that honours `prefers-reduced-motion` (PRD 4.3 rule 5, AC-R34.7, AC-R34.8); WCAG 2.2 AA contrast and 44 px targets (AC-R34.5, AC-R34.6); 320 px with no horizontal scroll (AC-R34.10); *Simulated* labels (AC-R34.15); only an owner may export or erase (PRD 7, `members`; AC-R12.7) | Binding unless the owner changes the PRD |
| How the code is built today | The CSP sends `style-src 'self'` (`src/platform/security/headers.ts`), so a `style="…"` attribute in HTML is blocked; the theme is set before first paint by a nonced script (`src/platform/theme/init-script.ts`) | A technical fact. Work around it; it does not forbid any feature |
| Agent recommendations in this addendum | "calm by default", "presets only", "no standalone prototype", "Request erasure only", "Quoted value", the 30-hour judging cut | Proposals only. None of them is a rule. The owner's direction above replaces the ones about scope, motion default and the prototype |

### 15.1 Changes to earlier sections

| Earlier item | Was | Now |
|---|---|---|
| OD-J (scope) | A, judging cut only | **Decided by owner: full design build**, ordered as in 15.12 so the tail can be cut if time runs out |
| OD-N (prototype) | A, none | **Superseded.** The owner has an approved visual design. Build it in the app |
| OD-O (motion default) | A, calm by default | **Decided by owner: B, full by default**, as in the approved design. `prefers-reduced-motion` starts at off. Calm and off stay one click away |
| 12.2 F-WIN-03 public paste box | REJECT | **In scope** (15.8 S-02). The approved design runs the playground in the browser with no network call, so OD-L follows the design (option B in 15.13) |
| 12.2 F-LOOP-06 erase | REJECT as proposed | **In scope** (15.8 S-14). Open: who completes an erasure outside a demo copy (OD-K, restated in 15.13) |
| 12.2 F-WIN-05 "Copy visitor receipt link" on the staff phone | REJECT | **In scope** as in the design; how the link is made is OD-Q (15.13) |
| 12.2 F-WIN-02 "Drop Recoverable value"; "Protected" shows a count only | Recommendation | Design wording and names kept by default; OD-P and OD-U (15.13) |
| Post-GP tasks 33, 35, 42, 44, 46, 47, 48, 55 | Post-GP backlog | **Pulled into this addendum**, because the approved design shows them (15.11) |
| 12.2, 12.3, 12.4 COULD items (Venn, X-ray curtain, Sales and Audit lens, Sankey ribbon, recap card, MCP preview, Cmd K, filters, drag, calendar chips) | COULD, after submission | **In scope**, in the order of 15.12 |
| 12.3 "Default: calm" | Recommendation | Replaced by OD-O = B |
| 13 Judging cut | 4 blocks, about 30 hours | Replaced by 15.12. Block 1 security work stays first because N-01 is a live cross-tenant defect |

### 15.2 Design tokens (AP Visual System v1)

All values become tokens in `styles/tokens.json` and `styles/tokens.css` (AC-R34.1). Components use tokens only. The current token names (`--color-bg`, `--color-text` and others) stay as aliases of the new ones until every component has moved.

**Type, shape and easing (all themes)**

| Token | Value |
|---|---|
| `--font-display` | `ui-rounded, 'Baloo 2', 'Nunito', 'Segoe UI', system-ui, sans-serif`; weight 800, line height 1.12, letter spacing -0.01em |
| `--font-body` | `'Nunito', 'Segoe UI', system-ui, -apple-system, sans-serif`; body 15.5 px, line height 1.6, antialiased |
| `--font-mono` | `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` |
| Headings | h1 `clamp(26px, 3.6vw, 42px)`; h2 `clamp(20px, 2.4vw, 28px)`; h3 `clamp(16px, 1.8vw, 20px)` |
| Radius | `--r-sm` 12 px; `--r` 16 px; `--r-lg` 24 px; `--r-xl` 32 px; pills 99 px |
| Easing | `--ease` `cubic-bezier(.22, 1, .36, 1)`; `--bounce` `cubic-bezier(.34, 1.56, .64, 1)` |
| Parallax inputs | `--px`, `--py` (default 0 px); `--scroll-p` (default 0) |
| Focus ring | 3 px solid `--accent-deep`, offset 2 px, radius 8 px, on `:focus-visible` |

Fonts: Baloo 2 and Nunito are under the SIL Open Font License. They are self-hosted as WOFF2 files (no third-party font requests), listed in `THIRD_PARTY_NOTICES.md`, with the system fallbacks above.

**Colour tokens per theme**

| Token | Light (warm cream, plum ink) | Dark (warm plum obsidian) | Kiroween (lab dark, electric lime spark) |
|---|---|---|---|
| `--bg` | `#FFF8EC` | `#14101B` | `#0B0713` |
| `--bg-2` | `#FBF1DE` | `#1D1727` | `#120B20` |
| `--surface` | `#FFFFFF` | `#241D31` | `#150E22` |
| `--surface-tint` | `rgba(255,255,255,.88)` | `rgba(36,29,49,.92)` | `rgba(21,14,34,.92)` |
| `--nav-bg` | `rgba(255,248,236,.88)` | `rgba(20,16,27,.88)` | `rgba(11,7,19,.9)` |
| `--line` | `#F0E6D4` | `#372D4A` | `#34284E` |
| `--line-2` | `#E3D6BE` | `#4A3E61` | `#62508D` |
| `--ink` | `#3B2E4A` | `#F7F2FA` | `#EFE9FF` |
| `--ink-2` | `#6E617F` | `#C9BEDB` | `#C5BAE6` |
| `--ink-3` | `#736988` | `#A99CBE` | `#A597D0` |
| `--accent` | `#FF7A59` (coral) | `#FF8C6E` | `#FF7A1A` (pumpkin) |
| `--accent-ink` | `#3B2E4A` | `#14101B` | `#0B0713` |
| `--accent-deep` | `#C0391A` | `#FFA38C` | `#FF9C54` |
| `--accent-bg` | `#FFEDE5` | `rgba(255,122,89,.18)` | `rgba(255,122,26,.18)` |
| `--glass` | `#DCEFF5` | `#254352` | `#1F352E` |
| `--glass-deep` | `#9CCBDE` | `#629DB6` | `#B6FF3B` |
| `--glass-ink` | `#356B82` | `#9DD8EF` | `#C8FF66` |
| `--glass-bg` | `#EEF7FA` | `rgba(102,167,194,.16)` | `rgba(182,255,59,.12)` |
| `--leaf` | `#67A286` | `#67A286` | `#5FD38D` |
| `--leaf-deep` | `#3A7159` | `#8AD7B0` | `#98F5BA` |
| `--leaf-bg` | `#E7F2EC` | `rgba(103,162,134,.18)` | `rgba(95,211,141,.16)` |
| `--sun` | `#FFC93C` | `#FFC93C` | `#FFB84D` |
| `--sun-deep` | `#8A6400` | `#FFE07D` | `#FFD584` |
| `--sun-bg` | `#FFF4D4` | `rgba(255,201,60,.16)` | `rgba(255,184,77,.16)` |
| `--plum-bg` | `#EFEAF6` | `#2E2540` | `#211638` |
| `--plum-bar` | `#3B2E4A` | `#1D1727` | `#150E22` |
| `--on-plum` (new; replaces the raw `#FFFFFF` on plum bars) | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` |
| `--spark` | `#C0391A` | `#FF8C6E` | `#B6FF3B` |
| `--seam` | `#9CCBDE` | `#629DB6` | `#8F7FC0` |
| `--shadow-sm` | `0 1px 2px rgba(59,46,74,.05), 0 4px 14px rgba(59,46,74,.06)` | `0 2px 6px rgba(0,0,0,.28)` | `0 2px 10px rgba(0,0,0,.4)` |
| `--shadow` | `0 1px 2px rgba(59,46,74,.05), 0 10px 28px rgba(59,46,74,.09)` | `0 8px 28px rgba(0,0,0,.38)` | `0 10px 30px rgba(0,0,0,.52)` |
| `--shadow-lg` | `0 2px 4px rgba(59,46,74,.06), 0 22px 56px rgba(59,46,74,.14)` | `0 18px 48px rgba(0,0,0,.52)` | `0 22px 56px rgba(0,0,0,.68)` |
| `--glow-spark` | `0 0 0 5px rgba(255,122,89,.22)` | `0 0 0 5px rgba(255,140,110,.2)` | `0 0 0 4px rgba(182,255,59,.24), 0 0 20px rgba(182,255,59,.32)` |
| `color-scheme` | light | dark | dark |

**System theme.** PRD 4.3 rule 2 also requires `system`. It uses the light values, or the dark values under `prefers-color-scheme: dark`.

**Contrast, measured 2026-12-01** (WCAG ratio, opaque pairs; AA needs 4.5):

| Theme | Lowest pairs |
|---|---|
| Light | `--ink-3` on `--bg-2` 4.56; `--accent-deep` on `--accent-bg` 4.82; `--ink-2` on `--plum-bg` 4.83; `--ink-3` on `--bg` 4.85; `--accent-ink` on `--accent` 4.88; `--sun-deep` on `--sun-bg` 4.90 |
| Dark | `--ink-3` on `--surface` 6.32; all others 6.8 or more |
| Kiroween | `--ink-3` on `--surface` 7.10; all others 7.2 or more |

Every opaque pair passes. The light theme has little margin: `--ink-3` on `--bg-2` must not be used for text under 18 px bold if any tint is added. The pairs on translucent backgrounds (`--accent-bg` and the other `rgba` values in dark and Kiroween) are composited over `--surface` and `--bg` and added to `check:contrast`.

### 15.3 Components

| Component | Look and behaviour |
|---|---|
| Page wrap | `width: min(1240px, 94vw)`, centred; top padding 96 px (130 px below 980 px, where the bar wraps), bottom 88 px. Replaces the 48 rem single column for every page except forms and the receipt |
| Top bar | Fixed to the top, `--nav-bg` with a 14 px backdrop blur and a `--line` bottom border; inner row at least 68 px high |
| Brand | A bolt mark (original SVG, 18 px, stroke 2.4, in a 34 px rounded square with `--accent-bg` fill and a 1.5 px `--accent` border, colour `--accent-deep`), then "ActionPotential" in the display font at 18 px, then the *Simulated demo* tag when Sandbox_Mode is on (AC-R34.15) |
| Primary nav | Horizontal pills, 13.5 px, weight 800, `--ink-2`, at least 44 px high, scrolls sideways with a hidden scrollbar. Hover: `--plum-bg`. Current page (`aria-current="page"`): `--accent-bg` with `--accent-deep` text. Below 980 px it moves to its own row under the brand |
| Theme switch | A segmented control (role group, "Theme"): Light, Dark, Kiroween and **System** (added for PRD 4.3). Pressed state uses `aria-pressed`, `--surface` fill and `--shadow-sm` |
| Motion switch | A segmented control (role group, "Motion level"): Full, Calm, Off |
| Card | `--surface`, 1.5 px `--line` border, `--r-lg`, `--shadow-sm`; padding 20 x 22 px or 26 x 28 px. Tints: bg-2, glass, leaf, sun, coral and plum, each with its own border colour |
| Seam card and seam line | In Kiroween, dashed `--seam` borders, the stitched motif (AC-R34.3); a 2 px dashed divider in other themes |
| Kicker | 11.5 px, weight 900, letter spacing .16em, upper case, `--accent-deep` |
| Pill | Coral, leaf, sun, glass, plum and solid variants; 12 px, weight 800 |
| Button | 44 px high, rounded, weight 800. Primary (coral with a coloured shadow), plum, leaf, line (outline) and small. Hover lifts 2 px with `--bounce`; press scales to .97; disabled at .45 opacity |
| Chip | 44 px toggle with `aria-pressed`; pressed uses the coral tint |
| Field and input | 44 px, 2 px `--line-2` border, `--r`; focus shows a 4 px accent ring |
| Grids | 2, 3 and 4 columns; 4 becomes 2 below 960 px; all become 1 below 720 px |
| Legal strip | At the foot of every page: "**Not legal advice.** Keeps signed records of what each person agreed to and lets them withdraw at any time." In a demo copy and on public showcase pages it adds "All contact names, quotes and phones here are sample data." It also carries a plum pill "Click-to-send hand-over. Nothing is sent automatically." |
| Toast | Bottom centre, plum bar, rounded, 2.6 s, `role="status"` and `aria-live="polite"`. Slides in with `--bounce`; appears without sliding in off mode |
| Modal | A blurred veil, a 560 px rounded panel at most 85% of the viewport high, focus trapped, Esc closes |
| Judge Mode panel | 15.6 |
| StatusBadge | CR-U02, restyled with the pill tints: one plain word, a tone and an original icon |

### 15.4 Motion system

The motion level is stored per browser and set on `<html data-motion>`. Full is the default (OD-O = B). The init script sets off when `prefers-reduced-motion: reduce` is reported and the user has not chosen.

| Effect | Full | Calm | Off |
|---|---|---|---|
| Parallax layers `plx-back`, `plx-mid`, `plx-front` (0.35, 0.65 and 1 times the pointer offset; up to ±10 px across and ±7 px down; 0.15 s linear) | On, at 640 px and wider, updated once per animation frame from passive `pointermove` | None | None |
| Axon pulse (`vein-pulse`: a 22-unit dash on a 282-unit path, `stroke-dashoffset` 282 to 0, 1.25 s, repeating) | On along live paths | 2.8 s, opacity .55 | No pulse. The path is solid when active and dashed when idle, with an arrow marker |
| Vein path (`vein-path`: `--seam`, 2.5 px, dash 7 5; active: `--spark`, 3.5 px, solid) | Colour and width transition 0.22 s | Same | No transition |
| Spark dot (10 px, `--glow-spark`, pulse 2 s) | Pulses | Pulses | Static |
| Ledger chain block (scanning lifts 4 px and scales 1.02 with the glow; broken shows the coral tint) | Animated sweep block by block | Shorter sweep | Result at once, with the same colours and words |
| Button and card lift, toast slide, smooth scrolling | On | On | Off |
| Silence seismograph, ribbon and Venn drawing (15.8) | Drawn in | Drawn without delay | Static |

**Rules for every effect (from AC-R34.8 and WCAG 2.2):**
- A state shown by motion is also shown by text or a static mark. Example: "Gate closed: no basis for follow-up".
- An animation that runs longer than 5 seconds has a pause control (WCAG 2.2.2).
- No parallax below 640 px.
- Effects use CSS and SVG only. No animation library that injects `style` attributes.

**Two gaps in the approved design, fixed in the build:**
- **Off and reduced motion.** The reduced-motion stylesheet rule is written as a selector list followed by `@media`, so browsers drop the whole rule, and neither "Off" nor `prefers-reduced-motion` stops anything. The build writes two valid rules: `:root[data-motion="off"]` and `@media (prefers-reduced-motion: reduce)`.
- **Ungated motion.** Smooth scrolling, the toast slide and the body colour transitions run in every mode. The build turns them off in off mode.

### 15.5 Shell behaviour

- The chrome (top bar, legal strip, Judge Mode panel, toast) is server-rendered React. Small client islands handle the switches, the panel and the toast. No chrome is built with `innerHTML`.
- **Theme.** The theme is stored under the existing key `ap-theme` and applied before first paint by the existing nonced init script, which avoids a flash of the wrong theme. The motion level uses `ap-motion` in the same script. An `aptheme` event tells charts to redraw.
- **Parallax.** `--px` and `--py` are set through `document.documentElement.style.setProperty`. The CSP allows this; only `style` attributes in the HTML are blocked.
- **Links.** No inline `style` attributes; every link in the panel uses a class.
- **Accessibility.**
  - The panel's open and close arrow is `aria-hidden`.
  - Each tour step is one label row at least 44 px high that contains the checkbox, so the target is large enough (AC-R34.6, WCAG 2.5.8).
  - Every page has a skip link to `#main`.
- **Navigation.** Signed-in pages use the member nav (`components/nav-model.ts`) in the new style. Public showcase pages use the showcase nav in 15.7.
- **Browser support.** `color-mix()` is used for button shadows and focus rings, with a plain-colour fallback for older browsers.

### 15.6 Judge Mode tour

A floating panel at the bottom right, `min(330px, 92vw)` wide, 2 px `--line-2` border, `--r-lg`, `--shadow-lg`. Its header is a plum button: "Judge Mode (3-minute tour · n/9)", with `aria-expanded`. The body scrolls inside a 300 px maximum height. The step on the current page is highlighted in coral. Progress is stored per browser (`ap-judge-tour`).

| Step | Text | Where (app route) |
|---|---|---|
| 1 | Try the Hinglish playground and the X-ray curtain | `/` showcase (15.8 S-02, S-03) |
| 2 | Inspect the parallax Venn (Memory, Evidence, Consent) | `/#venn-stage` (S-04) |
| 3 | Cross-filter the pipeline funnel into the Kanban board | `/pipeline` (S-06, S-07) |
| 4 | Hover the facts on the axon and vein Stitch Board | `/people/[id]` (S-08) |
| 5 | Test the bounding-box reticle and the Sales and Audit lens | `/people/[id]#card-xray` (S-09, S-10) |
| 6 | Deal autopsy, then Revive, then record what happened | `/revival` and `/approvals` (S-11, S-12) |
| 7 | Break the ledger chain in the simulated tamper lab | `/consent` (S-13) |
| 8 | Withdraw and erase details; the chain still verifies (AC-P12) | `/consent#passport-wallet` and the receipt page (S-14) |
| 9 | Three-tap offline Expo capture and the MCP privacy redaction | `/capture/[eventId]` and `/lab` (S-15, S-16) |

The panel appears on public showcase pages and in demo copies only, never in a real workspace. Each step links to its page in the visitor's own demo copy. If there is no demo copy yet, the link starts one first (one click, AC-R13.2a).

### 15.7 Page map: public marketing pages and signed-in dashboards

| Approved design page | Public marketing page (sample data, no sign-in) | Signed-in dashboard (own or demo workspace) |
|---|---|---|
| Showcase and demo | `/` for signed-out visitors: hero, playground, X-ray curtain, Venn, the 9 steps, "Start the demo" | `/demo` keeps the persona buttons, restyled |
| Today and Kanban | Section on `/` (sample board) | `/` Today when signed in; `/pipeline` with funnel and Kanban |
| Stitch Board | Section on `/` (sample person) | `/people/[id]` |
| Revival and Approvals | none | `/revival`, `/approvals` |
| Consent and Verify | `/trust`: the ledger chain and tamper lab on the sample ledger, the passport receipt sample, "Not legal advice" | `/consent` (owner); the receipt page `/c/r/[token]` as the passport card |
| Expo and Kiro Lab | `/lab`: how Kiro built it (specs, steering, hooks, MCP, power, agents) and the MCP redaction demo on sample data | `/capture/[eventId]` Expo Mode, restyled |

**Showcase nav** (public pages): Showcase, Today and Kanban, Stitch Board, Revival and Approvals, Consent and Verify, Expo and Kiro Lab. The links open the matching section on `/`, then `/trust` and `/lab`. Signed-in links go to the dashboard routes.

**Routing changes.**
- `/`, `/trust` and `/lab` become public routes in `edge-guard.ts`.
- `/` checks the session. Signed-in users see Today; everyone else sees the showcase.
- Public pages read only the synthetic seed, pre-rendered at build time. They make no database calls with personal data and no AI calls.

### 15.8 Feature inventory (every feature in the approved design)

Each row gives the feature, what it does, the data it uses, the requirements it serves, what is new, and the dependencies.

| Id | Feature | Behaviour | Data | Serves | New work | Depends on |
|---|---|---|---|---|---|---|
| S-01 | Visual system and shell | 15.2 to 15.5 | — | AC-R34.1 to AC-R34.8, AC-R34.10 | Tokens, shell, switches, fonts, motion gaps fixed | CR-U01 |
| S-02 | Hinglish playground | Three presets (Hinglish WhatsApp with a ₹ price; an industrial machinery mail thread; a college fair minor) fill an editable box. "Extract facts and check consent" shows the person, the amount, the promise or next step, and the Consent Gate outcome (valid, withdrawn or clear no, or minor needing a guardian). Labelled *Simulated*, with no network call | Presets from the synthetic seed; the rules run in the browser (OD-L = B) | AC-R13.1, AC-R34.13, AC-R34.15 | Preset fixtures; a browser build of the rule subset; playground component | S-01; `extract-rules.ts` |
| S-03 | X-ray curtain | A draggable divider over one sample: messy source on the left, structured pipeline card on the right. Keyboard: arrow keys move it in 5% steps (role slider). Off mode shows both sides one above the other | Same preset | AC-R34.6 | Slider component | S-02 |
| S-04 | Parallax Venn: Memory, Evidence, Consent | Three overlapping circles in layers. The centre holds the people you may contact, with evidence. Each region shows a count and opens a list | Public: seed counts, labelled sample. Signed in: real counts | AC-R34.9 | SVG Venn; counts query | S-01 |
| S-05 | Today, restyled | One sentence on top (AC-R34.9), cards for follow-ups due, review count, stalled deals and approvals, with StatusBadges | Existing Today store | AC-R9.4 | Restyle; CR-D01, CR-D03 fixes | S-01, CR-S01 |
| S-06 | Pipeline funnel with cross-filter | A horizontal funnel of stages (new, contacted, quoted, negotiating, won, lost) with counts and "Quoted value". Clicking a stage filters the board below. Filters for Event, tag, source and owner are combinable chips, and the URL keeps them | `opportunities` plus S-12 closed stages | AC-R9.x, AC-R9.6 | Funnel; filter model; Sankey ribbon (stage flow over time) | S-12 (won and lost), CR-S01 |
| S-07 | Kanban board | Columns per stage, cards with person, organisation, quoted value with Evidence, last touch, next action. Each card has a "Move to" menu, and drag and drop moves it too. Every move writes an audit row | `opportunities` | WCAG 2.5.7, AC-R26.5 | Board; move action; migration for stage history | S-06, CR-S03 |
| S-08 | Stitch Board | The Person page shows each source (chat, mail, card, booth) as a node. Seam threads (vein paths) join them to the person. Hovering or tapping a fact lights its path (axon pulse) and shows the exact source line. "Unstitch" undoes a merge. When the Consent Gate is closed, a "synapse lock" mark and the words "Gate closed: no basis" appear | Facts, evidence, identities, merges | AC-R34.13, AC-R8.3, AC-R34.3 | SVG board; Unstitch route and button with audit row (CR-D05) | S-01, CR-D04, CR-D05 |
| S-09 | Card X-ray with bounding-box reticle | On a card source: the photo, when still kept, or the region outline. A reticle moves over each read region and shows its text and confidence. Keyboard steps through the regions | `card_read` regions | AC-R31, AC-R34.13 | Reticle overlay on the Person page and the card review | S-08, CR-S04 |
| S-10 | Sales and Audit lens | A switch on the Person and Revival pages. **Sales** shows the deal, value, next step and draft. **Audit** shows the basis, receipts, evidence lines, gate checks, audit rows and the AI purpose and model behind each value | Existing records | AC-R26, AC-R12 | Lens state in the URL; audit panel | S-08, CR-S03 |
| S-11 | Deal Autopsy and preflight | For each stalled deal: a silence seismograph built from real interaction dates, the stall reason (*Simulated* when the Simulator made it), the quoted value with Evidence, and "why now" chips from the person's own facts (overdue promise, last quote, booth visit). User-chosen generic chips (festival stock-up, financial year close) are never pre-selected. A preflight strip shows each real check in order: basis, clear no, cooldown 90 days, minor flag, then after drafting the injection check and "every number is in a source". Each check shows pass or the reason it failed. A count of protected people with no names | Opportunities, interactions, facts, gate | AC-R10.1 to AC-R10.7 | Autopsy view; check list from the engine; CR-S02 | CR-S02, CR-S07 |
| S-12 | Outcome loop after hand-over | After "Open in WhatsApp" or mail, the draft asks "What happened?": I sent it, They replied (paste the reply, stored as an interaction with a quote), Clear no (sets `clear_no`, blocks revival), Won (the value they state), Lost (a reason), or Remind me in N days (creates a next action). Each tap writes an audit row. Approvals shows the outcome | Drafts, interactions, opportunities | AC-R10.1, AC-R10.5, AC-R26.5 | Migration (OD-M = A); outcome actions; Today and revival read them | CR-S03 |
| S-13 | Ledger chain and tamper lab | `/consent` and `/trust` draw the hash chain as linked blocks (receipt, event, hash, previous hash). "Verify" sweeps the chain. The tamper lab lets you change one field of an exported copy in the page. The server check (`/api/consent/verify`) then shows exactly which block broke and why. The stored ledger is never changed | Ledger export; sample ledger on `/trust` | AC-R12.5, AC-R13.5, AC-P8 | Chain view; tamper editor; verify call on a posted copy | S-01 |
| S-14 | Passport wallet receipt | The receipt page as a passport card: who, what was agreed (purpose, channel, basis, method, date, place), the signature fingerprint, the receipt hash and "Verify this receipt". It also offers Withdraw (one click, per OD-B), Export my data and Erase my details. After an erasure the chain still verifies with personal fields redacted (AC-P12) | Receipts, ledger | AC-R12.3, AC-R12.4, AC-R12.7, AC-R37.10, AC-R40, AC-P12 | Passport design; export (task 35); erasure (task 35, AC-R40.4 to AC-R40.8); OD-K flow | S-13, original tasks 33 and 35 |
| S-15 | Three-tap offline Expo | Expo Mode at 360 px: 1 tap the photo or badge, 2 tap the hot, warm or cold tag, 3 tap save. Works offline with a queue counter and a sync spark. Standee mode shows the booth QR full screen (black on white). A booth recap card shows the counts measured today | Existing Expo store | AC-R3, AC-R29 | Restyle; standee; recap; CR-U05 HEIC; CR-U08 note | S-01 |
| S-16 | Kiro Lab and MCP privacy redaction | `/lab` explains how Kiro built the product (spec, steering, hooks, MCP servers, power, agents), with links to the files. The MCP demo runs real tool calls through the MCP adapters against the sample workspace. It shows the request and the answer, and that a withdrawn person returns only `{ status: "withdrawn" }`. A token meter shows the AI tokens and cost per purpose | MCP adapters, sample workspace, AI log (CR-A01) | AC-R19, AC-R22 | Lab page; a server route that calls the MCP tool handlers in a sandbox workspace | CR-A01, CR-T03 |
| S-17 | Command palette (Cmd K or Ctrl K) | Jump to a page, a person or an action | People list | AC-R34.6 | Palette with full keyboard use | S-01 |
| S-18 | Quoted value strip | A strip on Pipeline and Today: the sum of quoted values that have Evidence, per stage, *Simulated* in a demo | Opportunities with evidence | AC-R9 | Strip | S-06 |
| S-20 | Weekly team brief | "Copy weekly team brief" on Today copies one plain paragraph: quoted value, follow-ups waiting, stalled deals ready, and drafts without a basis (always 0) | Today store | AC-R9.4 | Brief builder; clipboard button | S-05 |
| S-19 | Gallery in three themes | Screenshots of every key page in light, dark and Kiroween | — | AC-R48.3 | CR-U06 | S-01 to S-16 |

### 15.9 What the approved design shows that the product does not have yet

| Gap | Planned in |
|---|---|
| Theme and motion switches, the new tokens and fonts | S-01 |
| Public landing, `/trust` and `/lab` | 15.7, S-02 to S-04, S-13, S-16 |
| Playground, X-ray curtain and Venn | S-02 to S-04 |
| Horizontal funnel, cross-filters, Kanban, won and lost stages, stage audit | S-06, S-07, S-12 |
| Stitch Board, Unstitch, card X-ray, Sales and Audit lens | S-08 to S-10, CR-D05 |
| Deal Autopsy, preflight, seismograph, why-now chips | S-11, CR-S02 |
| Outcome loop | S-12 |
| Visual chain, tamper lab | S-13 |
| Passport receipt, export, erasure with a valid chain | S-14; original tasks 33 (checkpoints) and 35 (export and erasure) are pulled forward |
| Standee QR, booth recap | S-15 |
| Kiro Lab, real MCP redaction demo, token meter | S-16, CR-A01 |
| Judge Mode tour | 15.6 |
| Command palette | S-17 |

### 15.10 Copy for the new pages

- **Copy rules.** All new copy follows `copy-voice.md`. The banned words list applies. The words "proof" and "certified" are not used on badges; a link to a test says "tested by".
- **Money.** Money shown is only a value someone quoted in a source, always with Evidence (prompts.md rule 3 forbids invented numbers). The approved design labels it "Recoverable quote" and "Consented value quoted"; the label is OD-U.
- **Technical references.** The approved design shows AC ids, column names and file names in the UI (for example `resolution IS NULL`, `draft-guard.ts`, `AC-P9`). Where they appear is OD-U.
- **Sample data.** Every number on a public page is labelled "Sample data". Every value made by a Simulator carries *Simulated*.

### 15.11 Dependencies on the original spec (unchanged files)

| Addendum item | Original task or criterion it needs | Effect |
|---|---|---|
| S-01 | 10.1, 10.2 (tokens, theme script); AC-R34.7 (Post-GP task 46, motion) | Reopens 10.1 and 10.2 (section 9); task 46 is delivered by S-01 |
| S-06, S-07, S-12 | 23.x (pipeline, revival), 8.x (drafts) | New migrations after 0020 |
| S-08, S-09 | 17.1 (identity, undo merge), 9.3 (card read) | Reopens 17.1 and 9.3 (section 9) |
| S-13 | 14.x (ledger), AC-R13.5 | None |
| S-14 | Post-GP tasks 33 (checkpoints) and 35 (export and erasure), AC-R40 | Tasks 33 and 35 are built inside the addendum spec as CR tasks; the original boxes are ticked when those pass |
| S-15 | 21.x (Expo) | Reopens 21.2 |
| S-16 | 26.x (MCP server) | None |
| S-19 | 32.2 (gallery) | Reopens 32.2 |
| S-13 (checkpoint block), S-14 | Post-GP task 33 (ledger checkpoints) | Pulled in |
| S-14 | Post-GP task 35 (export and erasure); task 36 (retention) is not needed for the design but the receipt promises it (CR-S11) | 35 pulled in; 36 stays Post-GP |
| S-02 minor preset, S-06 "Minor protected", S-11 protected list, persona "Admissions and minors" | Post-GP task 42 (college fair kind, minors, guardian flow) | Pulled in |
| S-13 "/verify" | Post-GP task 44 (public `/verify`) | Pulled in; `/trust` hosts it |
| S-01 motion | Post-GP task 46 (motion level) | Pulled in (= S-01) |
| S-15 "Badge QR" mode | Post-GP task 47 (badge QR reading) | Pulled in |
| S-15 "Voice note" mode; S-06 "Voice note synced" | Post-GP task 48 (voice notes) | Pulled in, last in the order |
| S-11 why-now chips | Post-GP task 55 ("why now" factor) | Pulled in |
| S-05 search by event and tag | Post-GP AC-R9.6 (task 53 search box exists) | Extended |

### 15.12 Build order

Each phase ends with the full test suite passing (unit with Postgres, e2e on three viewports, build, checks). If time runs out, cut from the end.

| Phase | Items | Agent hours (estimate) |
|---|---|---|
| A. Security first | CR-S01, CR-S02, CR-S03, CR-S04, CR-D01 to CR-D06, CR-T01 to CR-T03, CR-O01 | 8 |
| B. Visual system | S-01 (tokens, fonts, shell, switches, motion, legal strip, toast, modal), CR-U01 to CR-U04 | 6 |
| C. Dashboards | S-05 Today, S-12 outcome loop (migration), S-06 funnel and filters, S-07 Kanban, S-18 strip | 7 |
| D. Category story | S-08 Stitch Board with Unstitch, S-09 card X-ray, S-11 Deal Autopsy and preflight, S-10 lens | 8 |
| E. Trust | S-13 chain and tamper lab with checkpoints (task 33) and `/verify` (task 44), S-14 passport receipt (withdraw first, then export and erasure with task 35) | 8 |
| F. Marketing and judging | 15.7 public `/`, `/trust` and `/lab`; S-02 playground; S-03 curtain; S-04 Venn; 15.6 Judge Mode; the weekly brief | 6 |
| G. Expo and Kiro | S-15 three-tap restyle, standee, recap with capture timing, CR-U05, CR-U08; S-16 Kiro Lab, MCP demo, token meter (CR-A01) | 5 |
| H. Minors | Task 42 (college fair kind, minor flag in the gate, guardian request link), the minor preset, filter and persona | 4 |
| I. Finish | S-17 palette, S-19 gallery, CR-Q01, CR-Q02 dates, CR-C01 CI, redeploy, `demo-path` on the Public_URL | 4 |
| J. Extra capture modes | Task 47 badge QR, task 48 voice notes | 5 |

The total is about 61 agent hours, against about 30 to 40 hours left before 2026-12-04 14:00 PT once time for the video and Devpost is kept back. So phases G to J are at risk. The order keeps the product shippable after each phase; phase I (finish) moves ahead of whatever is not done when 8 hours remain.

### 15.13 Open owner decisions for this section

**OD-K (restated). Who completes an erasure**
- **A. Demo copy: instant. Real workspace: request, then the owner completes it.** In a demo copy the judge is the owner, so "Erase my details" on the passport runs the owner erasure at once and shows the chain still verifying. In a real workspace the receipt page records a request, and the owner completes it in one click on Today.
  - Pros: judges see the full feature; matches AC-R12.7; a forwarded link cannot destroy records.
  - Cons: two paths to test.
  - Impact: small extra work on top of task 35. Reversible.
- **B. Instant from any receipt link.**
  - Pros: one path.
  - Cons: anyone holding a forwarded link can erase a person (N-07); changes AC-R12.7.
  - Impact: PRD change.
- **Recommendation: A.**

**OD-L (restated). Where the playground's paste box runs**
- **A. Presets on the public page; "Paste your own" starts a demo copy and opens the playground there.**
  - Pros: the whole feature is built; nothing pasted is processed before a private copy exists; no AI cost in live mode on the public page.
  - Cons: one extra click.
  - Impact: none on requirements. Reversible.
- **B. Paste on the public page, processed by the Simulator rules in the browser only, and never sent or stored.**
  - Pros: no click.
  - Cons: the rules have to ship as client code, and it cannot use live AI.
  - Impact: medium.
- **C. Paste on the public page, processed on the server.**
  - Cons: third-party personal data with no basis; abuse; cost.
- **Decided by the approved design: B.** The design's playground says "No network call" and runs its rules in the page. Mitigations: the text is shown as plain text, never as HTML; nothing is stored or sent; the result carries *Simulated*.

**OD-P. Names of protected people (withdrawn, minor) on Revival and the Kanban board**

The design names them ("Ananya Rao · Lotus Public Trust, withdrew 14 days ago"; "Aarav Patel, marked minor") and shows a withdrawn person's ₹65,000 deal card on the board.
- **A. As in the design, in demo copies and public pages; in a real workspace show the count, and names only on the Audit lens for the owner.**
  - Pros: judges see the full story; a real workspace does not keep surfacing people who asked to be left alone (N-08).
  - Cons: two display rules.
  - Impact: small. Reversible.
- **B. Names everywhere, as in the design.**
  - Pros: one rule; the owner sees why each deal is held.
  - Cons: a withdrawn person stays visible to every staff member on every board.
  - Impact: none now; may need change before real customers.
- **C. Count only everywhere.**
  - Pros: most private.
  - Cons: departs from the design.
- **Recommendation: A.**

**OD-Q. "Copy visitor receipt link" on the staff phone (Expo recap)**
- **A. Copy the booth's public form link (`/c/e/…`) and show the visitor's receipt link only on the visitor's own screen.**
  - Pros: no receipt token passes through staff devices; the button still exists.
  - Cons: different from the design's wording ("Copied visitor Consent Passport link").
- **B. As in the design: copy the visitor's receipt link after a capture.**
  - Pros: as designed.
  - Cons: a capture made by staff has no visitor-held token today, so a new token would be issued on a staff device; anyone it is forwarded to can withdraw (N-07, OD-B).
  - Impact: a new token-issue path.
- **Recommendation: A.** If B is chosen, limit that link to "withdraw this" (OD-B = A).

**OD-R. Pipeline stages**

The design's board has five columns: New or Expo capture, Talked, Quoted, Quiet or Revival, Handed over or Won. The database has `new`, `contacted`, `quoted`, `negotiating`.
- **A. Stored stages `new`, `contacted` (shown as "Talked"), `quoted`, `negotiating` (shown inside the Quoted column), `won`, `lost`. "Quiet or Revival" is a derived column: any open deal the revival engine marks stalled.** "Move" advances the stored stage; a deal leaves Quiet when a new interaction arrives. Lost deals are hidden behind a "Show lost" chip.
  - Pros: the board matches the design; revival stays computed from real dates; one migration (OD-M = A).
  - Cons: Quiet cannot be set by hand.
- **B. Store `quiet` as a stage.**
  - Pros: simple board code.
  - Cons: duplicates the revival engine and goes stale.
- **Recommendation: A.**

**OD-S. Recap numbers on the Expo page ("8.4 s average capture", "68% visitor QR self-consent")**
- **A. Measure them: store capture start and save times in Expo Mode, and compute the self-consent share from receipts by method. Show "Not measured yet" until there is data.**
  - Pros: true numbers.
  - Cons: one migration and a small Expo change.
- **B. Show sample numbers labelled "Sample data" on public pages only.**
- **Recommendation: A, with B on public pages.**

**OD-T. Capture modes Badge QR and Voice note (tasks 47, 48)**
- **A. Build both, last in the order (phase J), and show the chips as "Coming soon" until they work.**
  - Pros: the design is complete on screen; no false claims.
  - Cons: two disabled chips if time runs out.
- **B. Hide the chips until built.**
- **Recommendation: A.**

**OD-U. Wording and technical references in the UI**
- **Money label.** The design says "Recoverable quote" and "recoverable quotes worth ₹2,33,000". **A:** keep the design wording, and always show the Evidence quote beside the number. **B:** say "Quoted value". **Recommendation: B on real workspaces, A allowed on public pages**, because "recoverable" predicts an outcome the App cannot know.
- **AC ids, column and file names** (`AC-P9`, `resolution IS NULL`, `hotEventTimes`, `draft-guard.ts`). **A:** show them only in the Audit lens, Judge Mode and on `/lab` and `/trust`. **B:** everywhere, as in the design. **C:** nowhere. **Recommendation: A.** Judges see how each claim is tested; a business user sees plain words.
- **Persona label "Admissions and minors rule".** Kept; it needs task 42 (phase H).

**OD-V. Sample data on the new pages**

The approved design uses its own sample set: the workspace "Sharma Educational Supplies" (also "Sharma Books"); Priya Nair of Bright Horizon Academy with a ₹1,45,000 quote for 200 lab kits, stalled 124 days at score 82; and Suresh Kulkarni, Kavita Joshi, Rohan Mehta, Aarav Patel (17, minor), Ananya Rao (withdrawn) and Vikram Desai (won). It also has the Mumbai Stationery Expo (booth 4), the Pune Book Fair and the BrightFuture College Fair. The current seed (`seed/index.ts`) has different people: Priya Nair of Nair Books, the stalled deal Kabir Mehta at ₹2,00,000 and score 82, and the Delhi Stationery Expo. The demo-path e2e suite and the docs assert the current seed.
- **A. Rewrite the seed to the design's sample set.**
  - Pros: every page looks exactly as designed.
  - Cons: about 3 to 4 hours; every demo e2e assertion, fixture and doc changes; risk to the tested demo path near the deadline.
  - Impact: high churn. Reversible through git.
- **B. Keep the current seed. Build the design's layouts with the seed's people, and extend the seed only where the design needs a case it lacks:** a withdrawn person, a minor with a guardian request, a won deal, a mail-thread person, a hot capture under 72 hours, a "you owe a reply" person, and a card with stored regions.
  - Pros: the same layouts and behaviour; the tested demo path stays; public pages and demo copies show the same people.
  - Cons: names and amounts differ from the design.
  - Impact: about 1 hour of seed additions. Reversible.
- **C. Design sample set on public pages, current seed in demo copies.**
  - Cons: a judge sees two different Priyas.
- **Recommendation: B.** Time is the constraint, and the judged demo path is already tested against the current seed.

### 15.14 Page specifications

Each page below lists its route, layout, content in order, interactions and states, and how it behaves in each motion level. Copy in quotes is the design's text, adapted only where noted. Names and numbers come from the seed (OD-V); the design's sample values are shown so the layout can be checked. Every page carries the shell (15.3, 15.5) and the legal strip.

#### D1. Showcase (`/` signed out) and the demo launcher

**Layout.** A two-column hero (1.05 fr and 0.95 fr, one column below 920 px), then three full-width sections 42 px apart: the X-ray curtain, the playground and the product cycle.

**Hero, left column**
- Pills: "Frankenstein · Stitch four sources" (coral); "DPDP receipts built in" (leaf); "All facts link to evidence" (glass, with a spark dot).
- h1: "Every conversation you already had becomes one consented pipeline."
- Lead paragraph (16.5 px, weight 600): turn visiting cards, Hinglish WhatsApp exports and quiet email threads into structured follow-ups and respectful deal revivals, where each price and promise points to the line it came from, and nobody is drafted without a valid basis.
- Launch card (bg-2 tint): "Try in 3 minutes with sample data:" and the *Simulated sandbox* tag. Three buttons, each starting a demo copy (AC-R13.2a) as a persona:
  - "Enter as founder" (primary), which opens Today;
  - "Expo booth staff (one-hand app)", which opens Expo Mode;
  - "Admissions and minors rule", which opens the passport for a minor (needs task 42).

**Hero, right column: Venn (`#venn-stage`)**
- A bg-2 box, `--r-xl`, at least 360 px high. The header reads "Interactive Venn · Move pointer or click regions", with a plum pill naming the active region.
- The SVG (420 x 290, `role="img"`) has three layers:
  - back: "Conversation memory", a coral circle at (155, 118), r 88;
  - middle: "Grounded evidence", a glass circle at (265, 118);
  - front: "Signed consent passport", a leaf circle at (210, 195).
- Two nodes sit on the front layer: "Gate", a sun circle r 16 at (210, 96), for memory and evidence without consent; and the core, r 26 at (210, 148), "6 ready / Act now".
- Every circle and node is a button (`tabindex="0"`, Enter or Space). Choosing one fills the inspector card below with a title and description:
  - core: memory, evidence and consent, "n ready";
  - memory: people found across chats, mail and cards; role emails and shared phones are never merged automatically;
  - evidence: every fact points to a quote or card region; uncertain ones go to Review;
  - consent: active receipts, withdrawn and minors protected;
  - gate: people held back by the Consent Gate.
- Counts come from the seed (public) or the workspace (demo copy).
- Motion: parallax at full, at 640 px and wider; static otherwise. The inspector text is the same in every mode.

**X-ray curtain**
- Kicker "Before and after X-ray slider". h2: "Drag the curtain: noisy Hinglish exports to a verified pipeline card." A range input (10 to 92%, labelled "X-ray split position") sits beside it.
- **Under the curtain (after):** a two-column card.
  - Left: pills "Merged across 3 sources", "Score 82 revival" and *Simulated*; the person and organisation; "Stalled: price quoted, no reply (n days quiet)"; a bg-2 card with the quoted price and the tracked promise, highlighted, and the verbatim quote in italics.
  - Right: a leaf card "Signed consent passport · Ed25519 verified" with the basis line and the buttons "Open Stitch Board" and "Draft revival"; a card "Rules in force" saying that digits in a draft must match a source quote, and that a withdrawal blocks waiting drafts.
- **Over the curtain (before, plum background):** a solid pill "Raw input: WhatsApp .txt + scanned card + .eml" and "Noise filtered: n newsletters skipped" (from the import's skipped counts). Two columns of chat bubbles hold the raw Hinglish WhatsApp lines with timestamps, the raw card text, and the skipped noise senders (a newsletter, mailer-daemon).
- **Control:** a spark divider (3 px, glow) and a 46 px round coral handle labelled "Drag to compare raw input and stitched output". The handle is a `role="slider"` with arrow keys (5% steps) and Home or End. Pointer drag uses pointer capture. The split is set through the CSSOM (`--xray`), not a `style` attribute.
- Off mode, or below 640 px: the before and after panels stack, and the handle is replaced by the range input.

**Playground (`seam-card`)**
- Kicker "Zero-signup live playground". h2: "Test Indian trade-talk patterns and the Consent Gate rules". Tag "*Simulated* extractor · no network call".
- Three preset chips:
  1. "Hinglish WhatsApp + ₹ price";
  2. "Industrial machinery .eml thread";
  3. "College fair minor (under 18, guardian gate)".
- An editable textarea (7 rows, label "Editable source snippet") and the button "Extract facts and check consent". The output card (bg-2, `aria-live="polite"`) shows:
  - the person name, with one gate badge: "Blocked: withdrawn or clear no" (coral), "Held: under 18, needs a guardian receipt" (sun) or "Consent valid · draft ready for approval" (leaf);
  - the extracted amount (highlighted) or "None quoted";
  - the tracked next step or promise, or "Review the thread";
  - the gate outcome in one sentence.
- The rules are a browser build of `extract-rules.ts` for amounts (₹, Rs, L, lakh), promises ("by Friday", "share …"), names, withdrawal and clear-no words, and minor cues (age under 18, "Class 10 to 12", "guardian").
- The output is rendered as text nodes only. The first preset is loaded on page load.

**Product cycle**
- Kicker "Complete product cycle". h2: "Explore every closed loop".
- Four numbered cards in a grid4:
  1. Today and Kanban;
  2. The Stitch Board;
  3. Autopsy and outcome desk;
  4. Consent chain and Expo.
- Each card has a one-line description and links to the demo-copy page, or to `/trust` and `/lab` when signed out. They lift 3 px on hover (full and calm).

#### D2. Today and the Kanban board (`/` signed in, `/pipeline`)

**Header**
- Kicker "Today · {workspace name}". h1: the one-sentence status (AC-R34.9), for example "6 follow-ups need your reply, and 2 quiet deals have a valid basis."
- Buttons: "Copy weekly team brief" (line), which copies a one-paragraph plain summary to the clipboard and confirms with a toast; and "Review revival queue (n)" (primary).

**KPI row (grid4)**

| Card | Value | Note line |
|---|---|---|
| Consented value quoted (OD-U label) | Sum of quoted values with Evidence, for people with a valid basis | "Sum across confirmed quotes" |
| Open review items | Same predicate as `/review` (CR-D01) | Technical note only in the Audit lens (OD-U) |
| Hot Expo captures (under 72 h) | Hot captures in the last 72 hours (CR-D03) | — |
| Blocked or withdrawn (sun tint) | People whose drafts are blocked | "Drafting halted automatically" |

**Value flow funnel**
- A card with the title "Value flow funnel. Click a stage to filter the board" and the button "Show all stages".
- Six buttons in a ribbon (3 columns below 860 px, 2 below 480 px): All people, Captured, Talked, Quoted, Quiet or Revival, Handed over or Won.
- Each button shows its count and a 6 px bar filled in proportion (at least 12%). The active one is coral-tinted, with `aria-pressed`.

**Search and filter chips**
- A search box: "Search by name, organisation, event, tag or price".
- Chips (single choice, `aria-pressed`): All contacts, Consent valid, Hot at Expo, You owe a reply, Minor protected (task 42), plus "Show lost" (OD-R).
- The funnel stage, chip and search combine. All three are kept in the URL query.

**Kanban board**
- Columns per OD-R: New or Expo capture, Talked, Quoted, Quiet or Revival, Handed over or Won. Each is at least 220 px wide and at least 360 px high, with horizontal scroll; at 320 px the columns stack.
- Each column header shows the column name with its count, and the sum of quoted values for valid-basis deals.
- Each deal card shows:
  - the name (link to the Stitch Board) and the tag pill (HOT, WARM, COLD);
  - the organisation and event;
  - the consent badge ("Consent valid", "Voluntary basis", "Booth QR agreed", "Blocked · withdrawn", "Minor · guardian request"), via StatusBadge, and the amount in mono;
  - an evidence peek: the quote on bg-2 with a glass left border;
  - the next action;
  - two buttons: "Stitch X-ray", and "Move to …", shown only when the basis is valid, or "Inspect rule" (link to the consent view) when it is not.
- "Move to" is a menu of the allowed stages. Drag and drop also works. A move writes an audit row and shows the toast "Moved {name} to {stage}".
- An empty column reads "No matching contacts in this column."
- Withdrawn and minor people appear according to OD-P.

#### D3. Stitch Board and card X-ray (`/people/[id]`, and `/captures/[id]` for the card part)

**Header**
- A link "Back to pipeline"; the basis pill (leaf, for example "Basis: voluntary provision + booth QR"); *Simulated* when it applies.
- h1: name and organisation. A line under it: "n sources stitched into 1 timeline · Stalled n days · Quoted ₹… (OD-U)".
- The lens switch, a segmented control with "Sales action lens" and "DPDP audit lens" (S-10).
- "Test consent gate block": in a demo copy, this runs a real withdrawal through the person's receipt and shows the result. Restoring needs a fresh consent, so the button then reads "Record new consent (demo)". In a real workspace the button is not shown, and the gate state comes from the ledger.

**Stitch network (`seam-card`, `pad-lg`)**
- Kicker "Axon and vein evidence view". h2: "Click or hover any fact to trace it back to its source". A status pill names the trace in plain words, for example "Tracing WhatsApp export line 412 to the person".
- The grid has three columns (280 px, 1 fr, 270 px), one below 980 px.
- **Left: source nodes** (`seam-card`, 2 px border; active state spark border, glow and a 3 px shift right). One node per source of the person:
  1. card read (file label, raw line);
  2. WhatsApp export (line number, quote);
  3. mailbox thread (thread number, subject);
  4. booth self-QR (signed receipt number; "Agreed on {date} at {event} (follow-ups)").
  Clicking a node traces it.
- **Centre: the SVG** (460 x 150, `aria-hidden`, with the same state in text in the status pill):
  - four vein paths from the sources to a centre hub at (230, 75), r 24, labelled with the person's initials instead of "SOMA" (plain words);
  - a pulse path on each vein;
  - an output axon from the hub to the Consent Gate synapse at (350, 75), r 14, leaf when open with the label "Gate open", coral when blocked with "Gate blocked".
- **Fact pills** under the SVG, in a bg-2 card titled "Confirmed facts and their sources". Each fact is a 44 px button showing the label, the value and a source pill, for example "Quoted price: ₹… (n kits)" with "WhatsApp L412", "Role and phone" with "Card region", "Promise tracked" with "Overdue" (sun), "Email signature" with "Mailbox #9", and "Lawful basis" with "Receipt #4". Hover, focus or click activates the fact:
  - the matching source node lights;
  - its vein turns active and its pulse fires;
  - the status pill updates;
  - the card reticle moves to the fact's region;
  - the exact source line shows (AC-R34.13).
- **Right: lens panel**
  - **Sales lens:** the gate pill ("Gate open · draft permitted" or "Gate blocked · draft blocked"); "Recommended action" with one sentence naming the quote and the overdue promise; buttons "Prepare revival draft" (disabled with the reason when the gate is blocked) and "View public receipt".
  - **Audit lens:** the lawful basis with method codes; the ledger sequence range and "SHA-256 intact" from a live verify; the key id (short); the retention window from the retention table; the grounding check ("every number exists in a source"); the AI purpose and model of each value.
  - **Merge audit card:** "Matched on {identity} and the normalised name. Role emails and shared booth phones are never merged automatically." The button "Undo stitch / split source" (Unstitch, CR-D05) writes an audit row and confirms with a toast.
- **Gate blocked state:** the output card gets a coral tint; the axon pulse stops; the synapse turns coral; the basis pill says "Consent withdrawn"; the toast says "Gate blocked: drafting stopped for this person".

**Card X-ray (`#card-xray`)**
- Kicker "Card review X-ray". h2: "Focus any field to lock the reticle onto the card region". Tag "*Simulated* card regions" when the Simulator read the card.
- **Left:** the card. If the photo is still kept, the photo; otherwise a drawn card (400 x 230) from the stored regions: a logo square with initials, the name, role, organisation, phone and email.
- **The reticle:** a rounded rectangle with a dashed spark stroke and a sun fill at 32% opacity. It moves to the region of the focused field, with a 0.28 s ease at full and calm, and at once in off mode.
- **Right:** the review form: full name with its confidence, role, organisation, phone (E.164) and email. Each field carries its region; focus moves the reticle.
- Buttons: "Confirm card and delete raw photo" (primary), with the note "The raw card photo is deleted on confirm".

#### D4. Revival, Deal Autopsy and the Approval Desk (`/revival`, `/approvals`)

**Header**
- Kicker "Resurrection · Deal autopsy". h1, for example "2 quiet deals have a valid basis and quoted value of ₹2,33,000" (OD-U).
- The *Simulated drafts* tag.

**Autopsy card per stalled deal (`seam-card`)**
- Pills: "Score n · n days quiet" (coral), "Basis: valid" (leaf), "Quoted: ₹…" (glass). h2: name and organisation.
- "Autopsy finding": the stall reason in plain words (*Simulated* if the Simulator made it).
- The button "Inspect the n-source stitch" opens the Stitch Board.
- **Silence seismograph** (bg-2 box, SVG 680 x 96, `role="img"` with a text label):
  - a dashed baseline;
  - the activity line drawn from real interaction dates: spikes for messages and meetings, a flat line through the quiet days;
  - a sun dot with the label at the quote;
  - "n days quiet" in coral at the middle of the flat line;
  - a resurrection arc (vein and pulse) to a spark dot labelled "A respectful way back in".
- **Why-now chips** ("Why get in touch now", task 55): chips from the person's own facts come first and one is preselected (an overdue promise, an updated quote or spec). The generic chips (financial-year budget close, festive dispatch slot) follow and are never preselected. Choosing a chip fills "Selected reason (editable)".
- **Channel** select: WhatsApp, or email (re the existing thread). The button "Update draft on the Approval Desk" generates the revival draft through the engine and scrolls to the desk (smooth only at full and calm).
- **Preflight strip** (3 columns, 2 below 720 px). Each real check is a pill with a tick or a cross and its reason:
  - valid basis (with its methods);
  - minor flag off;
  - clear no: false;
  - 90-day cooldown clear;
  - prompt-injection scan clean;
  - digits found in sources.
  A failed check is coral and blocks the draft with its reason (CR-S02).

**Protected people** (`details`, sun tint)
- Summary: "n stalled contacts stopped by the Consent Gate", with a solid "Protected" pill. Opening it shows one card per person with the reason (withdrew on the receipt link n days ago; marked minor without a verified guardian receipt).
- Names follow OD-P.

**Approval Desk (`#approvals-desk`)**
- Kicker "Approval desk". h2: "Approve, check the numbers, hand over to WhatsApp, and record what happened". The status pill moves through: Draft waiting approval (coral), Approved · ready for hand-over (glass), Handed over (leaf), Skipped · recorded (plum), then the outcome state.
- **Draft textarea** (5 rows), with the receipt link footer. Under it is the live number check. Typing an amount not found in any source shows "Blocked: these numbers are not in any source: …. Remove them or confirm them from a source." and disables Approve. Otherwise it shows "Every number matches a source quote (…)". This runs the real draft guard (`draft-guard.ts`) on the server, debounced, and is not a client-only list.
- **Buttons:**
  1. "Approve draft" (primary);
  2. "Open in WhatsApp" (plum; enabled after approval; a real `wa.me` hand-over link, with *Simulated* only in a demo copy);
  3. "Skip" (writes an audit row).
  The tag reads "Nothing is ever sent by ActionPotential".
- **Outcome strip** (leaf tint, shown after hand-over). Title: "Close the loop: what happened after you handed it over?" Buttons:
  - "Sent · remind me in 3 days" (creates a next action);
  - "They replied · add a note" (pasted reply stored as an interaction with a quote);
  - "Won deal (₹…)" (leaf; the user confirms the value);
  - "Said a clear no" (sets `clear_no`, blocks revival);
  - "Lost" (reason), added by OD-M and OD-R.
  Each writes an audit row. The outcome log card states what changed in plain words, for example "Moved to Talked. Left the revival queue."

#### D5. Consent ledger, tamper lab and passport (`/consent` owner, `/trust` public, `/c/r/[token]` receipt)

**Ledger and tamper lab (`pad-lg` card)**
- Kicker "Append-only consent ledger and public verifier". h1: "Hash-chain tamper lab". The intro says that you can verify the chain, or change an exported copy to see exactly where verification fails.
- Buttons: "Verify exported copy" (primary) and "Reset clean copy" (line).
- **Status banner** (`role="status"`):
  - ready or passed (leaf): "Passed: every signature and hash link verified", or "n chained events and checkpoint verified";
  - failed (coral): "Verification failed at seq #n", with the reason ("The payload digest changed on seq #2", or "Checkpoint #4 expected the previous hash … after seq #2, so seq #3 was removed").
  The note says that the stored ledger is append-only and protected by a trigger, and that changes here touch only the exported copy.
- **Chain track:** 4 columns (2 below 920 px, 1 below 520 px). Each `chain-block` card shows "Seq #n", a pill (signature ok in leaf, or "Hash mismatch" in coral), the action, the purpose, and the short previous hash and hash in mono.
- "Verify" sweeps block by block: 140 ms per block at full, 220 ms at calm, and the result at once in off mode. Blocks at and after the break turn coral.
- **Tamper controls** (bg-2 card, with the tag "The stored ledger is never edited"):
  - a select that changes the purpose of seq #2 on the exported copy (the signed value, or a tampered value);
  - the button "Delete seq #3 from the copy (checkpoint check)".
  Every change posts the edited copy to `/api/consent/verify`, and the banner shows the server's answer.
- On `/trust` the chain is the sample ledger. On `/consent` it is the workspace's own export, and the checkpoint block needs task 33.

**Passport wallet (`#passport-wallet`)**
- A two-column grid.
- **Left: the wallet card** (`--r-xl`, 2 px border, `--shadow`).
  - **Plum head:** a solid pill "Consent passport", the short key id in mono, h2 the business name, and "Holder: {name} · {email} · {phone}".
  - **Body:** one bg-2 card per purpose. Each shows the purpose in plain words, a status pill (leaf "Agreed ({date} · {place})", or coral "Withdrawn just now"), the method and channels, and the retention line ("kept while valid plus 365 days; deleted 30 days after withdrawal").
  - "Withdraw this purpose" sits on each purpose (OD-B).
  - At the foot: "Withdraw everything" (primary), "Download my data (JSON)" (task 35) and "Erase my personal details" (OD-K). Then the grievance contact.
- **Right: the "Live record and erasure check" card** (`seam-card`). It has a pill showing the state of the personal fields, and h3 "How erasure keeps the ledger signatures valid". The text explains that erasure removes the stored name, phone, email and salts and keeps the salted hashes, the chain and the signatures. A `pre` block shows the current state as JSON: the receipt, the person (or "[erased, salted hash kept]"), the contact, the status, whether waiting drafts are allowed or blocked, the chain verification result and the latest seq.
- **After a withdrawal:** a withdraw event is added to the chain view, waiting drafts are blocked at once (AC-P9), and a toast confirms.
- **After an erasure:** the holder and contact show "[erased]"; the pill reads "Personal fields erased (chain valid)"; the verify banner passes (AC-P12).
- The receipt page keeps every plain-words element of AC-R12.3 and AC-R37.10, and "Not legal advice".

#### D6. Expo Mode, recap and Kiro Lab (`/capture/[eventId]`, `/events/[id]`, `/lab`)

**Header**
- Kicker "One-hand 360 px app, event studio and Kiro MCP". h1: "{event} · live booth capture and Kiro privacy check".
- Tag *Simulated offline queue and MCP*, in demo copies and on `/lab`.

**Expo Mode (on the phone itself, and inside a phone frame on `/lab`)**
- The frame is `min(370px, 100%)` wide with a 36 px radius, a 6 px plum border, a 16 px padding and a notch. The real Expo Mode at 360 px has no frame.
- Top row: "Expo Mode · {booth}" and the network pill: leaf "Online", or coral "Offline: saving on this phone". In a demo copy, tapping the pill simulates offline. In real use it follows `navigator.onLine`.
- **Step 1, capture mode chips:** Card photo, Badge QR (task 47) and Voice note (task 48). Chips that are not built yet show "Coming soon" (OD-T).
- **Step 2, priority tag:** Hot, Warm and Cold, in a 3-column row of 48 px buttons. The chosen one is coral-tinted.
- **Step 3:** an optional quick note.
- The button "Capture in under 10 seconds" (primary). The "10 seconds" wording is shown only once timing is measured (OD-S); before that it reads "Capture".
- **Queue card** (bg-2): "Offline queue (each capture syncs once)" and the button "Sync now". The list is newest first. Each item shows the mode, the tag, the note, and a pill: "Synced once" (leaf) or "Queued offline" (sun).
- Toasts: "Saved offline on this phone"; "Back online. Queued captures synced once"; "Switch to online first to sync queued captures".

**Recap card (`/events/[id]`)**
- Kicker "Post-event recap". h2: "Booth numbers and the printable or lock-screen QR". The button "Copy visitor link" follows OD-Q.
- Three metrics (grid3):
  - average booth capture time (leaf; OD-S);
  - cards captured;
  - visitor QR self-consent share (coral; OD-S).
- **Standee QR:** always black on white for scanners, with "Booth self-consent standee QR ({workspace})" and "Show on a tablet or print A5 when the venue Wi-Fi drops". The QR is the real `/c/e/{token}` code (`qrcode-generator`), with the path printed under it.

**Kiro privacy check (`seam-card`, on `/lab`)**
- Kicker "Kiro integration and privacy check". h2: "What the Kiro power receives through MCP, with personal data removed". The button "Run the Kiro power prompt".
- The prompt is shown: "Using ActionPotential, tell me who from yesterday's expo I should follow up with first."
- The `pre` output is the real JSON answer from the MCP tool handlers (`today` and `search_people`) on the sample workspace. It shows the tool names, the token counts (CR-A01), the injection findings, and the results. A withdrawn person appears only as `{ "status": "withdrawn" }`, with a note that the name, phone and email were removed before the answer.
- `/lab` also lists how Kiro was used, with links: the spec, steering, hooks H1 to H10, MCP servers, the power, agents and the build log.

**Accessibility fixes over the design, on every page:**
- every interactive SVG region is a focusable button with a label;
- hover effects also run on focus;
- a status shown by colour also has words;
- no `style` attributes;
- every dynamic text area is a live region;
- pages pass at 320 px.

**OD-W. An admin and operations page in the dashboard design**

**Today:**
- There are two roles, `owner` and `staff` (`src/platform/auth/roles.ts`; migration 0001).
- `/settings` (owner only) holds the workspace name, grievance contact, default notice, stall window and time zone, and the MCP key has its own bare page.
- There is no members page, audit-log viewer, AI usage view or operator console. Servers are administered through SSM Session Manager (PRD 6).
- **A. Workspace admin page `/admin` (owner only), in the dashboard design.** It replaces `/settings` and has these tabs:
  1. **Members and roles:** invite (original task 38), change role, remove, and a read-only matrix of what owner and staff may do.
  2. **Workspace:** today's settings fields.
  3. **Integrations:** create and revoke MCP keys (task 34).
  4. **AI usage and budget:** tokens per day against `AI_DAILY_TOKEN_BUDGET`, per purpose (CR-A01).
  5. **Data and privacy:** erasure requests, export, the retention table, checkpoints, the signing key id (rotation is task 57).
  6. **Audit log:** masked rows, filtered by action, person and date.
  - Pros: uses the PRD's roles and needs no new trust boundary; judges see the governance story; it collects scattered owner tasks in one place.
  - Cons: about 7 to 9 agent hours, on top of a plan that already runs over the time left.
  - Impact: pulls original tasks 34 and 38 forward. One migration (invites). No change to RLS. Reversible.
- **B. A plus a platform operations console `/ops` for the operator, across all workspaces.**
  - It shows:
    - Web, Worker and Scheduler health (CR-O02 heartbeats);
    - job queue depth and failures;
    - total AI spend;
    - demo copies and their purge;
    - flags (`DEMO_ENABLED`, `AI_MODE`, sign-up mode), read-only.
  - Pros: one place to run the service.
  - Cons:
    - It needs a new operator identity outside every workspace, aggregate-only `SECURITY DEFINER` functions, a separate sign-in with an allow-list and MFA, and audit rows.
    - It adds the most sensitive surface of the product (cross-tenant) on the public site. N-01 shows that tenancy here is easy to get wrong.
    - About 8 to 10 more hours.
  - Impact: PRD change (a new role); new security tests.
- **C. Neither; restyle `/settings` and the MCP key page only (CR-U07).**
  - Pros: about 1 hour.
  - Cons: no members, audit or usage views.
- **Recommendation: A**, built as phase E2 right after the trust phase, because it reuses the export, erasure and checkpoint work. **B after submission, read-only and aggregate-only**, with no flag changes from the browser; until then, operations stay on SSM and CloudWatch.
- **Decided by the owner (2026-12-01): B**, extended by section 16 (pricing, limits, costing and service charges managed in `/ops`). The security conditions of B are requirements, not options: separate operator sign-in with an allow-list and TOTP, aggregate-only cross-workspace reads, no personal data of any workspace's people, and an append-only operator audit log.

## 16. Admin, operations console, marketing pages and pricing (owner direction, 2026-12-01)

**Owner direction (2026-12-01):**
- Build OD-W option B: the workspace admin page `/admin` and the operator console `/ops`.
- Add marketing pages: landing, how it works, product features and pricing.
- Manage pricing in the backend (`/ops`), with API limits and costing.
- Plan flat charges for operations and services, and keep them in `/ops` too.
- Everything uses the dashboard design of section 15.

**Assumption.** "Owners" who manage pricing means the **platform operator**, the people who run ActionPotential. A workspace owner is a customer and does not set prices. Workspace owners see their own plan, limits, usage and charges read-only on `/admin`. Confirm or correct this; it changes who may write prices.

### 16.1 Roles

| Role | Where | May | May not |
|---|---|---|---|
| Operator (new) | `/ops` only, with its own sign-in | Read service health, jobs, AI spend, demo copies and flags. Manage plans, limits, unit costs and service charges. Assign a plan or a charge to a workspace. Start the demo purge job | Read or change any workspace's people, facts, sources, drafts, receipts or members' emails. Change flags from the browser. Sign in to a workspace as a member |
| Workspace owner | `/admin` and the app | As today, plus members and roles, MCP keys, AI usage, data and privacy, audit log, plan and usage (read-only), plan change requests | Set prices or limits |
| Staff | The app | As today | `/admin` |

### 16.2 Workspace admin `/admin` (owner only)

The six tabs of OD-W option A, plus a seventh, **Plan and usage**:
- the current plan, with its version and start date;
- each limit with this month's usage as a bar (sun at 80%, coral at 100%) and what happens at the limit;
- the service charges added this month;
- a monthly statement estimate (plan plus charges, "excluding GST");
- "Request a plan change", which records a request for the operator (see OD-X on payment).

### 16.3 Operator console `/ops`

**Access**
- The console is not linked from any page. It sets `noindex`.
- Sign-in is by an operator email on the allow-list `OPS_ALLOWED_EMAILS`, a password and a TOTP code (RFC 6238, built on Node crypto; no SMS, nothing sent). An optional `OPS_ALLOWED_CIDRS` limits source addresses.
- The cookie `ap_ops` is scoped to `/ops` and `/api/ops`, `SameSite=Strict`, with a 30-minute idle timeout and an 8-hour hard limit.
- Operators are added only by a server script run through SSM (`npm run ops:add-operator`), which prints the TOTP set-up URI once.
- Every operator action writes an append-only `ops_audit` row.

**Data path**
- A database role `ap_ops` without `BYPASSRLS`. Cross-workspace reads go only through `SECURITY DEFINER` functions that return aggregates and workspace-level fields: workspace id, workspace name, plan, member count, usage counters, cost estimates.
- No function returns a row about a person.

**Pages**

| Tab | Content |
|---|---|
| Health | Web, Worker and Scheduler heartbeats (CR-O02), database status, last deploy commit, uptime of the last 24 hours |
| Jobs | Counts by kind and state, the age of the oldest pending job, failures in the last 24 hours with the error code only (no payload) |
| AI spend | Tokens and estimated cost by day, purpose and model, for all workspaces together and per workspace; the daily budget ceiling |
| Demo copies | Count, oldest age, database size used; "Run demo purge now" queues the existing purge job |
| Flags | `DEMO_ENABLED`, `AI_MODE`, sign-up mode, model ids, budgets: read-only, with where each is set (SSM parameter) |
| Workspaces | One row per workspace: name, plan, members, this month's usage per limit, estimated cost, plan price, margin. Actions: assign plan, add a service charge |
| Plans and pricing | Plans with draft, published and retired states and versions; prices; the feature list shown on `/pricing`; display order |
| Limits | Per plan, the value and enforcement of each limit key (16.5) |
| Unit costs | Cost inputs (16.6), each with an effective date |
| Service charges | The flat-charge catalogue (16.7) |
| Plan requests | Requests from workspace owners, to mark done or declined with a note |
| Operator audit | `ops_audit` rows, filtered by operator, action and date |

### 16.4 Plans

- **Fields:** code, name, one-line description, monthly and yearly price in ₹ (whole rupees), "excluding GST", the features list (plain lines), limits (16.5), display order and state.
- A published plan is immutable. A change creates a new version. Workspaces keep their version until the operator moves them.
- **Proposed structure.** The operator sets the prices; no price is invented here.

| Plan | For | Proposed limits (operator may change) |
|---|---|---|
| Demo (judges and reviewers) | Every demo copy, assigned automatically | Set so a judging session never hits a limit (16.12): every limit soft, except AI tokens, which stay capped by the global `AI_DAILY_TOKEN_BUDGET`; 24-hour copies |
| Starter | One person at a few events | 2 members, 3 active events, 500 captures a month, 5 imports a month, 20 MB per import, a low AI token budget, 1 MCP key |
| Growth | A small team | 10 members, 20 events, 5,000 captures, 50 imports, 200 MB per import, a higher AI budget, 3 MCP keys |
| Custom | Larger teams | Set per workspace by the operator |

- **Until a plan is published,** `/pricing` shows the plan names and limits with "Pricing is being finalised. Contact us." (the grievance or sales contact from config).

### 16.5 Limits and enforcement

**Limit keys:**
- `members`, `events_active`, `captures_month`, `imports_month`, `import_max_mb`;
- `ai_tokens_day`, `ai_tokens_month`;
- `mcp_keys`, `mcp_calls_minute`, `api_calls_minute`;
- `storage_mb`.

Each key has a value and an enforcement mode, `hard` or `soft`.

**Metering.** Table `usage_counters` (workspace, month, key, value), with row-level security. Each counter is incremented in the same transaction as the action it counts.

**Enforcement points:**
- the AI Gateway budget: the plan value, capped by the global `AI_DAILY_TOKEN_BUDGET`;
- the upload routes;
- the capture sync;
- member invites;
- event creation;
- MCP key creation and the per-key MCP limiter;
- a per-workspace API limiter in the route helpers.

**At a limit:**
- At 80%: a sun notice on Today and `/admin`.
- At a `hard` limit: the action is refused with the reason and what to do, for example "This workspace has used its 5 imports for December. The count resets on 1 January, or ask for a plan change on Admin."
- At a `soft` limit: the action goes ahead, and the overage is recorded for the statement.

**Never limited.** No limit ever blocks:
- the receipt page, withdrawal, export or erasure;
- the visitor consent form;
- `/api/consent/verify`;
- the Consent_Gate blocking a draft.

A person's rights and the safety checks do not depend on a business's plan. A visitor form over the capture limit is stored and counted.

### 16.6 Costing

**Unit cost inputs** (₹, each with an effective date, entered by the operator):
- AI cost per 1,000 input tokens and per 1,000 output tokens, per model id;
- storage per GB-month;
- fixed monthly cost of the stack (compute, database, other), and how it is shared: evenly per active workspace, or by usage share.

**Metering for cost.** `ai_usage` gains input and output tokens per purpose and model (CR-A01). Storage is measured as the bytes of a workspace's source items, card photos and uploads.

**Views in `/ops`:**
- estimated cost per workspace and per plan per month;
- revenue per plan (plan price times workspaces, plus service charges);
- margin.

Every figure is labelled "Estimate", because AWS billing is not read.

### 16.7 Flat service charges

A catalogue of fixed-price items managed in `/ops`. Each has a code, name, description, kind (one-time, monthly, or per event), price in ₹ excluding GST, and state.

**Proposed items** (the operator sets the prices):
- workspace onboarding and set-up;
- history import service (we import your WhatsApp and mail exports with you);
- booth kit (printed QR standee and poster per event);
- team training session;
- priority support (monthly);
- custom import format.

**Use.** The operator adds charges to a workspace with a quantity and an optional note. The price is copied at the time it is added. The workspace owner sees them on `/admin` and in the statement estimate.

### 16.8 Marketing pages (public, dashboard design)

| Route | Content |
|---|---|
| `/` | The showcase landing (D1), with a pricing teaser and a "How it works" teaser added |
| `/how-it-works` | The three workflows of section 12.5 (booth floor, messy history, the person's trust) as step lists with small diagrams in the design's style. Each step links to the matching demo page. Ends with "Nothing is sent by ActionPotential" and "Not legal advice" |
| `/features` | One card per area: Expo capture, imports, Stitch Board, pipeline and Kanban, revival and approvals, Consent passport and ledger, MCP and the Kiro power, admin. Each card says what it does and what it does not do (for example, it never sends a message), with a link to the demo |
| `/pricing` | Published plans (monthly or yearly switch), a limits comparison table, the service charges list, and a FAQ: what happens at a limit, what is never limited (16.5), "Prices exclude GST", payment (per OD-X), how to cancel and export data. "Request this plan" leads to sign-up or contact per OD-F and OD-X |
| `/trust`, `/lab` | As in section 15 |

**Showcase nav:** Product (`/features`), How it works, Pricing, Trust, Kiro Lab, then "Try the demo" as the primary button. The Judge Mode tour stays.

**Data sources.** `/pricing` reads published plans and service charges through a public read-only view. Every other public page reads only Sample_Data.

**Copy.** All copy follows `copy-voice.md`. No claim of compliance ("DPDP certified" and similar are banned); use "Keeps signed records of what each person agreed to".

### 16.9 Data model additions

| Table | Scope | Notes |
|---|---|---|
| `operators`, `ops_sessions` | Platform | Email, password hash (existing scrypt helper), encrypted TOTP secret, disabled flag |
| `ops_audit` | Platform, append-only | Operator, action, target, before and after (no personal data), time |
| `plans`, `plan_limits` | Platform | Writable only by `ap_ops`; the view `published_plans` is readable by the Web role |
| `unit_costs`, `service_charges` | Platform | Writable only by `ap_ops`; published service charges are in a public view |
| `workspace_plans` | Workspace, RLS | Readable by the workspace; written only through an `ap_ops` definer function |
| `workspace_charges` | Workspace, RLS | As above |
| `usage_counters` | Workspace, RLS | Written by the app in the action's transaction |
| `plan_requests` | Workspace, RLS | Written by the workspace owner; read and closed by the operator through a definer function |
| `process_heartbeats` | Platform | Written by each process every 30 seconds (CR-O02) |
| `ai_usage` (changed) | Workspace, RLS | Adds purpose, model, input and output tokens |

### 16.10 Build order update

| Phase | Items | Agent hours (estimate) |
|---|---|---|
| E2. Workspace admin | `/admin` seven tabs; original tasks 34 (MCP key revoke) and 38 (invites) pulled in | 8 |
| F (extended) | `/how-it-works`, `/features`, `/pricing` (reads published plans; shows "being finalised" until published), showcase nav | +5 |
| L. Operator console | Operator sign-in with TOTP and allow-list, `ap_ops` role and definer functions, Health, Jobs, AI spend, Demo copies, Flags, Workspaces, Operator audit | 9 |
| M. Pricing, limits and costing | Plans and versions, limits and enforcement points, usage counters, unit costs and cost views, service charges, plan requests, Plan and usage tab on `/admin` | 13 |

The plan now totals about **96 agent hours**, against about 30 to 40 hours left before 2026-12-04 14:00 PT. Recommended cut at the deadline:
- **before submission:** phases A to F, including the marketing pages, then I;
- **after submission, on `develop`:** E2, G, H, J, L, M and K, in that order.

Phases L and M are needed before the first paying customer (OD-F).

### 16.11 Decisions for this section

**Decided by the owner (2026-12-01):**
- **OD-X = A:** no payment collection yet; Razorpay before the first paying customer.
- **OD-Y = A:** operators set prices in `/ops`; workspace owners see their plan read-only.
- **OD-Z = A:** hard limits on the costly actions, soft limits on captures and storage, warn at 80%.
- **Demo and judging limits** follow 16.12.

The options below are kept for the record.

**OD-X. Payment collection**
- **A. No payment collection yet.** Prices are shown; the operator assigns plans and charges; the owner sees a statement estimate; invoicing and payment happen outside the App.
  - Pros: no payment provider, KYC or webhooks; fits the time left.
  - Cons: manual billing.
  - Impact: none on other code. Reversible.
- **B. Razorpay subscriptions and GST invoices.**
  - Pros: self-serve upgrades for Indian businesses.
  - Cons: about 3 to 5 days; merchant KYC; webhooks to verify; GST invoice rules (get tax advice); a new PCI-adjacent surface.
  - Impact: a new integration, a new CSP origin, and a new secrets path.
- **C. Stripe.**
  - Cons: the same work as B, with fewer Indian payment methods and extra onboarding steps for Indian businesses.
- **Recommendation: A now, B before charging the first customer.** Mitigation: the statement shows "Estimate. You will receive an invoice separately."

**OD-Y. Who sets prices** (the assumption at the top of this section)
- **A. Operators only, in `/ops`.** Workspace owners see their plan read-only.
- **B. Operators set prices; workspace owners may pick a published plan themselves.**
  - Pros: self-serve.
  - Cons: needs payment (OD-X = B) to make sense.
- **Recommendation: A**, until OD-X = B.

**OD-Z. Behaviour at a limit**
- **A.** Hard for `ai_tokens_day`, `imports_month`, `import_max_mb`, `members` and `mcp_calls_minute`; soft for `captures_month` and `storage_mb`; warn at 80%; the never-limited list of 16.5 always applies.
  - Pros: protects cost on the expensive actions; never loses a booth capture.
  - Cons: soft overages need a manual charge.
- **B.** Soft for everything, with charged overage.
  - Cons: unbounded AI cost.
- **C.** Hard for everything.
  - Cons: a booth capture could be refused at an event.
- **Recommendation: A.**

### 16.12 Demo and judging limits

The aim is that a judge or reviewer never sees a limit refusal while using the demo.

- **Plan assignment.** Every demo copy gets the Demo plan when it is created.
- **Demo plan limits.** Every key is `soft`, so the action always goes ahead and the use is only counted. The exception is `ai_tokens_day`: it stays capped by the global `AI_DAILY_TOKEN_BUDGET`, which costs nothing in Simulator mode.

  | Key | Value |
  |---|---|
  | `members` | 10 |
  | `events_active` | 50 |
  | `captures_month` | 5,000 |
  | `imports_month` | 200 |
  | `import_max_mb` | The server upload limit (CR-D06) |
  | `mcp_keys` | 5 |
  | `mcp_calls_minute` | 300 |
  | `api_calls_minute` | 1,200 |
  | `storage_mb` | 1,000 |
- **No 80% notices.** Demo copies do not show the 80% notices, so the judged screens stay clean.
- **Demo sign-in limit.** The per-address limit rises from 5 to 30 per minute, set by `DEMO_SIGNIN_PER_MINUTE`, so a judging team on one network is not blocked. The Judge Mode tour reuses the visitor's demo copy instead of creating a new one for each step.
- **Lab limit.** The `/lab` MCP run limit is 30 per minute per address.
- **Check.** An e2e runs the full Judge Mode tour twice in one demo copy, and then once from five demo copies on one address, with no refusal.
