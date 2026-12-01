# Requirements Document: Change Request 01 (audit fixes and AP Visual System v1)

## Introduction

This spec adds to `.kiro/specs/action-potential/` and does not change it. Its only source is
`PRD/ActionPotential-prd-addendum-01.md`:

- sections 3 and 4 give the audit change requests (CR ids);
- section 15 gives the owner-approved visual design and showcase features (S ids, pages D1 to D6);
- section 16 gives the workspace admin page, the operator console, the marketing pages, and pricing, limits, costing
  and service charges.

Where this spec restores or extends an original criterion, it cites the original id (for example AC-R34.2). The
original spec's ticks are reopened and re-ticked as Addendum section 9 and section 15.11 say. Nothing in the original
files is edited, except ticking a box when the CR task that delivers it passes.

### Ids and conventions

- Requirements are numbered `CR1-R<n>`. Acceptance criteria are `CR1-R<n>.<m>`. Correctness properties are `CR1-P<n>`.
- Each requirement names its **Source** (CR id, S id or page D id from the Addendum) and the original ids it touches.
- **Phase** gives the build order from Addendum 15.12 (A to K). If time runs out, cut from the latest phase, but phase
  I (finish) moves ahead of anything unfinished when 8 hours remain.
- **Decision** names the owner decision a requirement depends on. Until the owner answers, the recommended option in the
  Addendum is used, and the criterion says which option it assumes.
- Product copy in double quotes is used as written, following `copy-voice.md`.

### Decisions assumed

| Decision | Assumed | Status |
|---|---|---|
| OD-A pending match | A | Recommended, open |
| OD-B receipt-link withdrawal scope | A for "withdraw this purpose"; "withdraw everything" stays per person | Recommended, open |
| OD-C demo on the live stack | A | Recommended, open |
| OD-D CI trigger | A | Recommended, open |
| OD-E live AI | A (Simulators) | Recommended, open |
| OD-F sign-up | A | Recommended, open |
| OD-G upload path | B | Recommended, open |
| OD-H unconfirmed card photos | A (7 days) | Recommended, open |
| OD-I stack conformance | A | Recommended, open |
| OD-J scope | Full design build, ordered | **Decided by owner** |
| OD-K erasure | A (instant in a demo copy; request then owner in a real workspace) | Recommended, open |
| OD-L playground | B (in the browser, no network call) | **Decided by the approved design** |
| OD-M outcome model | A | Recommended, open |
| OD-N prototype | Build the approved design in the app | **Decided by owner** |
| OD-O default motion | B (full; off under `prefers-reduced-motion`) | **Decided by owner** |
| OD-P protected names | A | Recommended, open |
| OD-Q copy visitor link | A | Recommended, open |
| OD-R stages | A | Recommended, open |
| OD-S recap numbers | A, with sample data on public pages | Recommended, open |
| OD-T badge QR and voice chips | A | Recommended, open |
| OD-U wording and technical references | "Quoted value" in real workspaces; technical references in the Audit lens, Judge Mode, `/lab` and `/trust` | Recommended, open |
| OD-V sample data | B (keep the seed, add missing cases) | Recommended, open |
| OD-W admin and operations | B (`/admin` and `/ops`), extended by Addendum section 16 | **Decided by owner** |
| OD-X payment collection | A (none; statement estimate only; Razorpay before the first paying customer) | **Decided by owner** |
| OD-Y who sets prices | A (operators, in `/ops`) | **Decided by owner** |
| OD-Z behaviour at a limit | A (hard on costly actions, soft on captures and storage, warn at 80%); demo copies per Addendum 16.12 | **Decided by owner** |

## Glossary

- **Visual_System:** the tokens, components and motion rules of Addendum 15.2 to 15.4.
- **Shell:** the top bar, nav, theme and motion switches, legal strip, toast, modal and Judge_Tour.
- **Motion_Level:** `full`, `calm` or `off`, on `<html data-motion>`.
- **Judge_Tour:** the 9-step panel of Addendum 15.6.
- **Showcase_Pages:** the public `/` (signed out), `/trust` and `/lab`.
- **Sample_Data:** the synthetic seed (`seed/index.ts`), pre-rendered for Showcase_Pages.
- **Stitch_Board:** the Person page view of D3.
- **Deal_Autopsy:** the Revival view of D4.
- **Outcome:** what the user records after a hand-over: sent, replied, clear no, won, lost.
- **Tamper_Lab:** the exported-copy editor and verifier of D5.
- **Passport:** the receipt page design of D5.
- **Operator:** a person who runs the ActionPotential service, signed in to `/ops`. Not a member of any workspace.
- **Ops_Console:** the operator pages under `/ops` (Addendum 16.3).
- **Plan:** a versioned price and limit set (Addendum 16.4). **Limit:** a plan's value and enforcement mode for one
  limit key (16.5).
- **Service_Charge:** a flat-price item from the catalogue of Addendum 16.7.
- Every other term is as defined in the original `requirements.md` glossary.

## Correctness properties

| Id | Property | Checked by |
|---|---|---|
| CR1-P1 | Under concurrency, a Web store returns only rows of the caller's workspace | Postgres property test, at least 100 runs (CR1-R1) |
| CR1-P2 | No revival draft exists for a deal with a clear no, a "chose another option" reason, a non-stalled state, a minor without a guardian receipt, or within the 90-day cooldown | Unit and Postgres tests (CR1-R2) |
| CR1-P3 | Each state change of a draft, person, stage or Outcome writes exactly one masked audit row in the same transaction | Postgres test per action (CR1-R3, CR1-R31, CR1-R32) |
| CR1-P4 | At Motion_Level `off`, and under `prefers-reduced-motion` with no user choice, no CSS animation or transition runs on any page | e2e: `document.getAnimations().length === 0` after interaction, on each key page (CR1-R23) |
| CR1-P5 | Showcase_Pages read only Sample_Data, plus published plans and service charges on `/pricing`. They make no query on a workspace's data and no AI call | Unit test on the route loaders; e2e with the database stopped, where `/pricing` shows "Pricing is being finalised" (CR1-R25, CR1-R52) |
| CR1-P6 | Text typed into the playground or the Tamper_Lab is never parsed as HTML | Unit and e2e test with `<img onerror>` input (CR1-R28, CR1-R39) |
| CR1-P7 | After an erasure, the ledger and every receipt still verify, and no personal field of the person remains (restates AC-P12) | Postgres property test (CR1-R42) |
| CR1-P8 | The Tamper_Lab never changes the stored ledger | Postgres test: the row count and head hash are unchanged after every lab action (CR1-R39) |
| CR1-P9 | No `/ops` route or `ap_ops` function returns a row or field about a person (people, identities, facts, source items, interactions, drafts, receipts, member emails) | Postgres test: every definer function's result columns are checked against an allow-list; the `ap_ops` role has no grant on those tables (CR1-R53, CR1-R54) |
| CR1-P10 | No plan limit blocks the receipt page, withdrawal, export, erasure, the visitor consent form, `/api/consent/verify` or the Consent_Gate | Postgres and e2e tests with every limit at 0 (CR1-R56) |
| CR1-P11 | Each usage counter is incremented in the same transaction as the action it counts, so a rolled-back action leaves no count | Postgres test (CR1-R56) |
| CR1-P12 | Every operator write writes exactly one `ops_audit` row, and `ops_audit` is append-only | Postgres test (CR1-R53) |

## Requirements

### Part 1. Security and correctness (phase A)

### Requirement CR1-R1: Web stores run in the caller's workspace transaction

**Source:** CR-S01, N-01. **Restores:** AC-R25.1, AC-P1. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R1.1** THE Web process SHALL build every workspace-scoped store on `createPgTx(dataPool).client`, so that `BEGIN`, `set_config('app.workspace_id', …)`, the queries and `COMMIT` run on one connection.
2. **CR1-R1.2** THE `web-data.ts` module SHALL NOT export an unscoped client that a store can use. A call to the old `dataClient()` SHALL throw.
3. **CR1-R1.3** WHEN 50 concurrent reads for mixed workspaces run through the Web stores on a pool of 5 connections, THE App SHALL return only the caller's rows (CR1-P1).
4. **CR1-R1.4** THE lint or unit guard SHALL fail when a store is constructed with a client that is not transaction-bound.

### Requirement CR1-R2: Revive runs every real check

**Source:** CR-S02. **Restores:** AC-R10.1, AC-R10.5. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R2.1** WHEN a revive is requested, THE App SHALL derive `saidNo` from `interactions.clear_no` and the stall reason `chose_another_option`, and SHALL refuse with that reason.
2. **CR1-R2.2** WHEN the deal is not stalled by the revival engine, THE App SHALL refuse with "This deal is not stalled".
3. **CR1-R2.3** THE App SHALL read `isMinor` from `people.minor_flag` and SHALL refuse a minor without a guardian receipt (with CR1-R46).
4. **CR1-R2.4** THE refusal reasons SHALL be the same ones shown on the preflight strip (CR1-R36).

### Requirement CR1-R3: Audit rows for every state change

**Source:** CR-S03. **Restores:** AC-R26.5. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R3.1** WHEN a draft is created, edited, approved, skipped, handed over or blocked, THE App SHALL write one masked `audit_log` row in the same transaction.
2. **CR1-R3.2** WHEN a person is inserted by the visitor form, withdrawn, merged, unstitched or erased, or changes status, THE App SHALL write one masked audit row.
3. **CR1-R3.3** THE audit rows SHALL hold no personal field in clear (CR1-P3).

### Requirement CR1-R4: Card reads pass the Gateway scans

**Source:** CR-S04. **Restores:** AC-R31.4, AC-R28.4. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R4.1** THE card reader SHALL run `findSecret` and `leaksPrompt` on every region before it is stored, and SHALL refuse a card that fails.
2. **CR1-R4.2** THE repository SHALL hold `prompts/card_read/redteam/` cases, and `npm run redteam` SHALL cover 9 of 9 purposes.

### Requirement CR1-R5: Today counts and facts are correct

**Source:** CR-D01, CR-D03. **Restores:** AC-R9.4c, AC-R34.9, AC-R9.2.5, AC-R10.5. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R5.1** THE Today review count SHALL count open review items (`resolution IS NULL`) plus open duplicate proposals, with the same predicate as `/review`.
2. **CR1-R5.2** THE Today facts SHALL include hot captures within 3 days and the last revival time per person, so that both rules fire.

### Requirement CR1-R6: Single mail files and Windows-1252

**Source:** CR-D02. **Restores:** AC-R6.1, AC-R29.3. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R6.1** WHEN a single `.eml` file is uploaded, THE App SHALL detect RFC 822 headers and import it as a mailbox of one message.
2. **CR1-R6.2** THE importer SHALL pass the raw bytes to `parseMailbox`, so that Windows-1252 characters survive.
3. **CR1-R6.3** EVERY refusal code, including `heic_unsupported`, SHALL have plain-words text.

### Requirement CR1-R7: Organisations are stored

**Source:** CR-D04. **Restores:** AC-R9.1. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R7.1** WHEN identity save, the PersonWriter or a capture creates or updates a person with an organisation, THE App SHALL upsert `organisations` and set `people.organisation_id`.

### Requirement CR1-R8: Upload limits

**Source:** CR-D06. **Restores:** AC-R29.2. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R8.1** THE routes `/api/imports` and `/api/captures` SHALL refuse a missing or invalid `Content-Length` with a plain reason.
2. **CR1-R8.2** THE Caddyfile SHALL set `request_body max_size` per path, and `docker-compose.yml` SHALL set `mem_limit` per container.

### Requirement CR1-R9: Windows-safe scripts and hooks

**Source:** CR-T01, CR-T02. **Restores:** AC-R17.2 to AC-R17.10, AC-R22.2. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R9.1** EVERY entry point SHALL use one shared `isMain` helper that compares `resolve(fileURLToPath(import.meta.url))` with `resolve(realpathSync(process.argv[1]))`.
2. **CR1-R9.2** EVERY inline hook command SHALL move to `scripts/hooks/*.ts`, SHALL normalise `\` to `/`, and SHALL match `git … commit` including `git -C dir commit`.
3. **CR1-R9.3** `kiro-hooks.test.ts` SHALL run every hook with Windows and POSIX payloads.

### Requirement CR1-R10: Kiro MCP fetch server and agent tooling

**Source:** CR-T03. **Restores:** AC-R18.1, AC-R18.4, AC-R21.1. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R10.1** THE Kiro MCP configuration SHALL start a fetch server that exists (`uvx mcp-server-fetch` with allowed hosts, or a wrapper enforcing `AP_FETCH_ALLOWED_HOSTS`).
2. **CR1-R10.2** THE importer-builder agent SHALL write tests as `tests/unit/*.test.ts` with `node:test` and `schema-kit.ts`.

### Requirement CR1-R11: Demo on the public stack

**Source:** CR-O01. **Restores:** AC-R49.6, AC-R13.2a. **Decision:** OD-C = A. **Phase:** A.

#### Acceptance Criteria

1. **CR1-R11.1** THE file `infra/parameters.json` and `docs/aws-setup.md` SHALL set `DEMO_ENABLED=true` for the public stack.
2. **CR1-R11.2** WHEN the stack is redeployed, `/demo` on the Public_URL SHALL sign in to a demo copy (owner check).

### Part 2. GP conformance (phases B and I)

### Requirement CR1-R12: Status badges

**Source:** CR-U02. **Restores:** AC-R34.12. **Phase:** B.

#### Acceptance Criteria

1. **CR1-R12.1** THE App SHALL render every status through `StatusBadge`, with a plain word, a tone from the pill tints (Addendum 15.3) and one of six original SVG icons.
2. **CR1-R12.2** Approvals, Imports, Review, People, Pipeline, Revival and the Kanban board SHALL show badges.

### Requirement CR1-R13: Owner-only, error and loading states

**Source:** CR-U03. **Restores:** AC-R35.2, AC-R34.11. **Phase:** B.

#### Acceptance Criteria

1. **CR1-R13.1** WHEN a staff member opens an owner page, THE page SHALL show "Only the owner can open this page. Ask the owner if you need it."
2. **CR1-R13.2** THE App SHALL have `app/error.tsx` with a retry button, `app/not-found.tsx`, a neutral root loading state, and loading states for public routes.

### Requirement CR1-R14: *Simulated* labels

**Source:** CR-U04. **Restores:** AC-R34.15, AC-R13.1. **Phase:** B.

#### Acceptance Criteria

1. **CR1-R14.1** Drafts and facts SHALL carry a `simulated` flag set from the port that produced them.
2. **CR1-R14.2** EVERY value with that flag SHALL show `<Simulated />`, as the pill-styled *Simulated* tag of Addendum 15.3.

### Requirement CR1-R15: HEIC photos and notes after sync

**Source:** CR-U05, CR-U08. **Restores:** AC-R29.6, AC-R3.7b. **Phase:** G.

#### Acceptance Criteria

1. **CR1-R15.1** WHEN a HEIC photo is chosen, Expo Mode SHALL try `createImageBitmap` and export a JPEG from a canvas, and SHALL show "Use a JPEG photo" only if decoding fails. The HEIC check SHALL include `msf1`.
2. **CR1-R15.2** THE capture review page SHALL let a member edit the note after sync, with an audit row.

### Requirement CR1-R16: CI, demo-path assertions, docs and dates

**Source:** CR-C01, CR-Q01, CR-Q02. **Restores:** AC-R23.1 to AC-R23.12, AC-R46.4, AC-R46.5, AC-R46.7. **Decision:** OD-D = A. **Phase:** I.

#### Acceptance Criteria

1. **CR1-R16.1** THE CI workflow SHALL run the checks, unit tests with Postgres, and the build on every pull request to `main`, using `npm ci` with the npm cache and an infra test job.
2. **CR1-R16.2** THE demo-path e2e SHALL click Edit, check Evidence on the three-source person, and click "Open in WhatsApp".
3. **CR1-R16.3** THE docs SHALL drop the stale `Remaining:` notes, the dates later than the work, and the statement that the deadline has passed. `review-queue.md`, `revival.md`, `imports.md` and `aws-setup.md` SHALL match the code.

### Part 3. Visual system and shell (phase B)

### Requirement CR1-R17: Design tokens of AP Visual System v1

**Source:** S-01, Addendum 15.2. **Restores:** AC-R34.1, AC-R34.3, AC-R34.5. **Phase:** B.

#### Acceptance Criteria

1. **CR1-R17.1** `styles/tokens.json` and `styles/tokens.css` SHALL define every token of Addendum 15.2 (type, radius, easing, parallax inputs, focus ring, and every colour, shadow and glow token) with the stated value for `light`, `dark` and `kiroween`. `system` SHALL use light, or dark under `prefers-color-scheme: dark`.
2. **CR1-R17.2** THE tokens SHALL include `--on-plum`. No component SHALL use a raw colour value, except the black-on-white QR code.
3. **CR1-R17.3** THE old token names SHALL stay as aliases until no component uses them.
4. **CR1-R17.4** `check:contrast` SHALL check every opaque text pair of 15.2, and the translucent pairs composited over `--surface` and `--bg`, and SHALL pass at 4.5:1 for text.
5. **CR1-R17.5** THE fonts Baloo 2 and Nunito SHALL be self-hosted WOFF2 files under the SIL Open Font License, listed in `THIRD_PARTY_NOTICES.md`, with the fallbacks of 15.2. The App SHALL make no third-party font request.

### Requirement CR1-R18: Components

**Source:** Addendum 15.3. **Phase:** B.

#### Acceptance Criteria

1. **CR1-R18.1** THE App SHALL provide these components, each styled as in 15.3:
   - page wrap, card with its tints, seam card and seam line, kicker, pill (six variants);
   - button (primary, plum, leaf, line, small), chip, field and input, grid2, grid3 and grid4;
   - legal strip, *Simulated* tag, toast, modal.
2. **CR1-R18.2** EVERY button, chip, input and toggle SHALL be at least 44 by 44 px.
3. **CR1-R18.3** THE modal SHALL trap focus, close on Esc, and return focus to its opener.
4. **CR1-R18.4** THE toast SHALL use `role="status"` and `aria-live="polite"`, and SHALL hide after 2.6 seconds.
5. **CR1-R18.5** THE styles SHALL set no `style` attribute in HTML. Dynamic values SHALL be classes, SVG attributes, or custom properties set through the CSSOM.

### Requirement CR1-R19: Top bar and navigation

**Source:** Addendum 15.3, 15.5, 15.7. **Phase:** B.

#### Acceptance Criteria

1. **CR1-R19.1** THE top bar SHALL be fixed, with `--nav-bg`, a 14 px blur and a `--line` border. It SHALL hold:
   - the original bolt brand mark and "ActionPotential";
   - the *Simulated demo* tag while Sandbox_Mode is on;
   - the nav;
   - the theme switch and the motion switch.
2. **CR1-R19.2** Signed-in pages SHALL show the member nav from `components/nav-model.ts`. Showcase_Pages SHALL show the showcase nav: Showcase, Today and Kanban, Stitch Board, Revival and Approvals, Consent and Verify, Expo and Kiro Lab.
3. **CR1-R19.3** THE current link SHALL carry `aria-current="page"`. Below 980 px the nav SHALL move to its own row and scroll sideways.
4. **CR1-R19.4** EVERY page SHALL have a skip link to `#main`.

### Requirement CR1-R20: Theme switch

**Source:** CR-U01. **Restores:** AC-R34.2, AC-R34.3, AC-R34.4. **Phase:** B.

#### Acceptance Criteria

1. **CR1-R20.1** THE theme switch SHALL offer Light, Dark, Kiroween and System as a labelled group of `aria-pressed` buttons.
2. **CR1-R20.2** WHEN a theme is chosen, THE App SHALL store it under `ap-theme`, SHALL apply it at once, and SHALL apply it before first paint on later loads through the nonced init script.
3. **CR1-R20.3** WHERE the theme is `kiroween`, seam cards and seam lines SHALL use dashed `--seam` borders, and spark accents SHALL appear only on live events (`.spark-live`).
4. **CR1-R20.4** WHEN the theme changes, THE App SHALL dispatch an `aptheme` event so that SVG views can redraw.

### Requirement CR1-R21: Motion switch

**Source:** S-01; original task 46. **Restores:** AC-R34.7, AC-R34.8. **Decision:** OD-O = B. **Phase:** B.

#### Acceptance Criteria

1. **CR1-R21.1** THE motion switch SHALL offer Full, Calm and Off as a labelled group of `aria-pressed` buttons, stored under `ap-motion` and applied before first paint.
2. **CR1-R21.2** WHEN no choice is stored, THE Motion_Level SHALL be `full`, or `off` WHERE the browser reports `prefers-reduced-motion: reduce`.

### Requirement CR1-R22: Legal strip

**Source:** Addendum 15.3. **Restores:** AC-R34.14, copy-voice "Not legal advice". **Phase:** B.

#### Acceptance Criteria

1. **CR1-R22.1** EVERY page SHALL end with the legal strip: "Not legal advice. Keeps signed records of what each person agreed to and lets them withdraw at any time." It SHALL carry the pill "Click-to-send hand-over. Nothing is sent automatically."
2. **CR1-R22.2** WHERE the page is a Showcase_Page or a demo copy, THE strip SHALL add "All contact names, quotes and phones here are sample data."

### Requirement CR1-R23: Motion behaviour

**Source:** Addendum 15.4. **Restores:** AC-R34.8. **Phase:** B.

#### Acceptance Criteria

1. **CR1-R23.1** AT `full`, THE App SHALL run:
   - parallax at 0.35, 0.65 and 1 times the pointer offset (up to ±10 px across and ±7 px down), at 640 px and wider, once per animation frame from passive `pointermove`;
   - the axon pulse (22-unit dash, offset 282 to 0, 1.25 s);
   - the spark dot pulse (2 s);
   - the button and card lift, the toast slide and smooth scrolling.
2. **CR1-R23.2** AT `calm`, THE App SHALL show no parallax, SHALL run the axon pulse at 2.8 s and opacity 0.55, and SHALL shorten the ledger sweep.
3. **CR1-R23.3** AT `off`, and under `prefers-reduced-motion` with no stored choice, THE App SHALL run no animation or transition, and SHALL show active paths as solid lines with an arrow marker and idle paths dashed (CR1-P4).
4. **CR1-R23.4** THE reduced-motion styles SHALL be two valid rules, `:root[data-motion="off"]` and `@media (prefers-reduced-motion: reduce)`.
5. **CR1-R23.5** EVERY state shown by motion SHALL also be shown in words or a static mark.
6. **CR1-R23.6** ANY animation longer than 5 seconds SHALL have a pause control.

### Requirement CR1-R24: Judge Mode tour

**Source:** Addendum 15.6, F-WIN-06. **Phase:** F.

#### Acceptance Criteria

1. **CR1-R24.1** WHERE the page is a Showcase_Page or a demo copy, THE App SHALL show the Judge_Tour panel: bottom right, `min(330px, 92vw)` wide, with the plum header button "Judge Mode (3-minute tour · n/9)" and `aria-expanded`.
2. **CR1-R24.2** THE panel SHALL list the 9 steps of Addendum 15.6, each a 44 px label row with a checkbox and a link. The step for the current page SHALL be highlighted, and progress SHALL be stored under `ap-judge-tour`.
3. **CR1-R24.3** WHEN a step link is followed without a demo copy, THE App SHALL start a demo copy first and then open the step's page in it.
4. **CR1-R24.4** THE panel SHALL NOT appear in a real workspace.

### Part 4. Public showcase (phases F)

### Requirement CR1-R25: Showcase_Pages

**Source:** Addendum 15.7, D1. **Phase:** F.

#### Acceptance Criteria

1. **CR1-R25.1** THE routes `/` (when signed out), `/trust` and `/lab` SHALL be public in `edge-guard.ts`. `/` SHALL show Today to a signed-in member and the showcase otherwise.
2. **CR1-R25.2** Showcase_Pages SHALL read only Sample_Data pre-rendered at build time from `seed/index.ts`. They SHALL label every number "Sample data" (CR1-P5).
3. **CR1-R25.3** THE showcase hero SHALL show the three pills, the h1 "Every conversation you already had becomes one consented pipeline.", the lead paragraph and the launch card of D1.
4. **CR1-R25.4** WHEN a launch button is chosen, THE App SHALL start a demo copy as that persona and open its page: founder to Today, Expo staff to Expo Mode, admissions to the minor's Passport (CR1-R46).
5. **CR1-R25.5** THE product cycle section SHALL show the four numbered cards of D1, linking to the demo-copy pages, or to `/trust` and `/lab` when signed out.

### Requirement CR1-R26: Parallax Venn

**Source:** S-04, D1. **Phase:** F.

#### Acceptance Criteria

1. **CR1-R26.1** THE Venn SHALL draw Conversation memory, Grounded evidence and Signed consent passport on the back, middle and front parallax layers, plus the Gate node and the core node, at the positions of D1.
2. **CR1-R26.2** EVERY circle and node SHALL be a focusable button with a label. Enter, Space or a click SHALL fill the inspector with that region's title and description.
3. **CR1-R26.3** THE counts SHALL come from Sample_Data on Showcase_Pages and from the workspace in a demo copy.

### Requirement CR1-R27: X-ray curtain

**Source:** S-03, D1. **Phase:** F.

#### Acceptance Criteria

1. **CR1-R27.1** THE curtain SHALL show the raw-input panel over the structured panel, with the content of D1, split by a spark divider and a 46 px handle.
2. **CR1-R27.2** THE handle SHALL be a `role="slider"` with arrow keys (5% steps), Home and End, and pointer drag with pointer capture. A range input from 10 to 92% SHALL move it too. The split SHALL be set through the CSSOM.
3. **CR1-R27.3** AT `off`, or below 640 px, THE two panels SHALL stack and the range input SHALL replace the handle.
4. **CR1-R27.4** "Noise filtered: n newsletters skipped" SHALL use the import's skipped counts.

### Requirement CR1-R28: Playground

**Source:** S-02, D1. **Decision:** OD-L = B. **Phase:** F.

#### Acceptance Criteria

1. **CR1-R28.1** THE playground SHALL offer three preset chips that fill an editable textarea:
   - Hinglish WhatsApp with a ₹ price;
   - an industrial machinery mail thread;
   - a college fair minor.
2. **CR1-R28.2** WHEN "Extract facts and check consent" is chosen, THE playground SHALL run the browser build of the extract rules and show:
   - the person and one gate badge;
   - the amount or "None quoted";
   - the next step or promise;
   - the gate outcome, in an `aria-live` region.
3. **CR1-R28.3** THE playground SHALL make no network call, SHALL store nothing, and SHALL carry the tag "*Simulated* extractor · no network call".
4. **CR1-R28.4** THE output SHALL be rendered as text nodes only (CR1-P6).

### Part 5. Dashboards (phase C)

### Requirement CR1-R29: Today and the weekly brief

**Source:** S-05, S-20, D2. **Restores:** AC-R9.4, AC-R34.9. **Decision:** OD-U. **Phase:** C.

#### Acceptance Criteria

1. **CR1-R29.1** Today SHALL show the kicker with the workspace name, the one-sentence status as h1, and the buttons "Copy weekly team brief" and "Review revival queue (n)".
2. **CR1-R29.2** Today SHALL show four KPI cards, each with the value and note of D2:
   - "Quoted value" (consented, with Evidence);
   - "Open review items";
   - "Hot Expo captures (under 72 h)";
   - "Blocked or withdrawn".
3. **CR1-R29.3** WHEN "Copy weekly team brief" is chosen, THE App SHALL copy one plain paragraph (quoted value, follow-ups waiting, stalled deals ready, drafts without a basis) to the clipboard and confirm with a toast.

### Requirement CR1-R30: Funnel, filters and search

**Source:** S-06, S-18, D2. **Extends:** AC-R9.6. **Phase:** C.

#### Acceptance Criteria

1. **CR1-R30.1** THE Pipeline page SHALL show the value flow funnel of D2: six `aria-pressed` buttons with counts and proportional bars (at least 12%), and "Show all stages".
2. **CR1-R30.2** THE page SHALL offer a search over name, organisation, event, tag and price, and the chips All contacts, Consent valid, Hot at Expo, You owe a reply, Minor protected and Show lost.
3. **CR1-R30.3** THE funnel stage, chip and search SHALL combine to filter the board, and SHALL be kept in the URL query.
4. **CR1-R30.4** EACH column and the page SHALL show the quoted-value sum for deals with a valid basis and Evidence.

### Requirement CR1-R31: Kanban board and stages

**Source:** S-07, D2, F-LOOP-03. **Decision:** OD-R = A, OD-M = A. **Phase:** C.

#### Acceptance Criteria

1. **CR1-R31.1** A migration SHALL add the stages `won` and `lost` to opportunities, and an `opportunity_stage_history` table (from, to, by, at).
2. **CR1-R31.2** THE board SHALL show the columns New or Expo capture, Talked (`contacted`), Quoted (`quoted` and `negotiating`), Quiet or Revival (derived: open deals the revival engine marks stalled), and Handed over or Won. Lost deals SHALL show only with "Show lost".
3. **CR1-R31.3** EACH deal card SHALL show the contents of D2: name link, tag, organisation and event, consent badge, amount, evidence peek, next action, "Stitch X-ray", and "Move to" or "Inspect rule".
4. **CR1-R31.4** WHEN a deal is moved through the "Move to" menu or by drag and drop, THE App SHALL check that the basis is valid, SHALL write the stage, the history row and one audit row in one transaction, and SHALL confirm with "Moved {name} to {stage}".
5. **CR1-R31.5** THE board SHALL scroll sideways at 220 px per column and SHALL stack the columns at 320 px.

### Requirement CR1-R32: Outcome loop

**Source:** S-12, D4, F-LOOP-02. **Restores:** AC-R10.1, AC-R10.5. **Decision:** OD-M = A. **Phase:** C.

#### Acceptance Criteria

1. **CR1-R32.1** A migration SHALL add `drafts.outcome` (`sent`, `replied`, `clear_no`, `won`, `lost`), `outcome_at` and `outcome_note`.
2. **CR1-R32.2** WHEN a draft is handed over, THE Approval Desk SHALL show the outcome strip of D4: "Sent · remind me in 3 days", "They replied · add a note", "Won deal (₹…)", "Said a clear no" and "Lost".
3. **CR1-R32.3** WHEN an Outcome is recorded, THE App SHALL write it in one transaction with one audit row:
   - sent creates a next action due in 3 days;
   - replied stores the pasted reply as an inbound interaction with a quote;
   - clear no sets `clear_no = true` on a new interaction;
   - won sets stage `won` with the value the user confirms;
   - lost sets stage `lost` with a reason.
4. **CR1-R32.4** THE outcome log card SHALL state what changed in plain words.
5. **CR1-R32.5** Today and the revival engine SHALL read Outcomes. A clear no SHALL block revival (CR1-P2).

### Part 6. Category story (phase D)

### Requirement CR1-R33: Stitch Board

**Source:** S-08, D3, F-WIN-01. **Restores:** AC-R34.13, AC-R34.3. **Phase:** D.

#### Acceptance Criteria

1. **CR1-R33.1** THE Person page SHALL show the header of D3: back link, basis pill, *Simulated* tag, name and organisation, the summary line, and the lens switch.
2. **CR1-R33.2** THE Stitch_Board SHALL show:
   - one source node per source (card, WhatsApp, mailbox, booth receipt), each with its label and raw line;
   - the SVG with one vein and pulse per source, a centre hub with the person's initials, and an output axon to the Consent Gate synapse;
   - the fact buttons, each with its source pill.
3. **CR1-R33.3** WHEN a fact is hovered, focused or clicked, THE Stitch_Board SHALL:
   - light the matching source node;
   - make its vein active and fire its pulse;
   - set the status pill to a plain trace sentence;
   - show the exact source line;
   - move the card reticle to the fact's region.
4. **CR1-R33.4** WHEN the person's gate is blocked, THE synapse SHALL be coral with "Gate blocked", the output pulse SHALL stop, the output card SHALL be coral-tinted, and "Prepare revival draft" SHALL be disabled with the reason.
5. **CR1-R33.5** WHERE the workspace is a demo copy, "Test consent gate block" SHALL withdraw through the person's receipt, and the button SHALL then read "Record new consent (demo)". The button SHALL NOT appear in a real workspace.
6. **CR1-R33.6** THE merge audit card SHALL state the match rule. "Undo stitch / split source" SHALL undo the merge (CR1-R34a).

### Requirement CR1-R34a: Unstitch (undo merge)

**Source:** CR-D05, N-02. **Restores:** AC-R8.3. **Phase:** D.

#### Acceptance Criteria

1. **CR1-R34a.1** WHEN "Undo stitch / split source" is chosen, THE App SHALL restore both people as they were before the merge, SHALL store "keep apart" for them, and SHALL write one audit row.
2. **CR1-R34a.2** THE review history SHALL offer the same undo.

### Requirement CR1-R34: Card X-ray

**Source:** S-09, D3. **Restores:** AC-R31, AC-R34.13. **Decision:** OD-H. **Phase:** D.

#### Acceptance Criteria

1. **CR1-R34.1** THE card X-ray (`#card-xray`) SHALL show the photo while it is kept, or else a card drawn from the stored regions, as in D3.
2. **CR1-R34.2** THE reticle SHALL move to the region of the focused review field or the active fact: with a 0.28 s ease at `full` and `calm`, and at once at `off`.
3. **CR1-R34.3** THE review form SHALL show name with its confidence, role, organisation, phone (E.164) and email, and "Confirm card and delete raw photo". Confirm SHALL delete the photo.
4. **CR1-R34.4** Unconfirmed photos SHALL be deleted after 7 days (OD-H = A), and the capture page SHALL say so.

### Requirement CR1-R35: Sales and Audit lens

**Source:** S-10, D3. **Decision:** OD-U = A. **Phase:** D.

#### Acceptance Criteria

1. **CR1-R35.1** THE Person and Revival pages SHALL offer the segmented switch "Sales action lens" or "DPDP audit lens", kept in the URL.
2. **CR1-R35.2** THE Sales lens SHALL show the gate pill, "Recommended action" and its buttons.
3. **CR1-R35.3** THE Audit lens SHALL show:
   - the lawful basis and its methods;
   - the ledger sequence range with a live verify result;
   - the short key id;
   - the retention window;
   - the grounding check;
   - the AI purpose and model behind each value;
   - the audit rows;
   - the technical references (AC ids) for the claims shown.

### Requirement CR1-R36: Deal Autopsy and preflight

**Source:** S-11, D4, F-WIN-02; original task 55. **Restores:** AC-R10.1 to AC-R10.7. **Phase:** D.

#### Acceptance Criteria

1. **CR1-R36.1** EACH stalled deal SHALL show the pills (score and days quiet, basis, quoted value), the name and organisation, the autopsy finding (with *Simulated* when the Simulator made it), and a link to the Stitch_Board.
2. **CR1-R36.2** THE silence seismograph SHALL be drawn from the deal's real interaction dates, with a text label. It SHALL show the quote marker, "n days quiet" and the resurrection arc to "A respectful way back in".
3. **CR1-R36.3** THE why-now chips SHALL list chips from the person's own facts first, one of them preselected. User-chosen generic chips SHALL never be preselected. A chip SHALL fill the editable reason.
4. **CR1-R36.4** WHEN "Update draft on the Approval Desk" is chosen, THE App SHALL draft through the revival engine with the reason and the channel (WhatsApp, or email on the existing thread).
5. **CR1-R36.5** THE preflight strip SHALL show each real check with a tick or a cross and its reason, in this order:
   - basis;
   - minor flag;
   - clear no;
   - 90-day cooldown;
   - prompt-injection scan;
   - digits found in sources.
   A failed check SHALL block the draft.

### Requirement CR1-R37: Protected people

**Source:** D2, D4, N-08. **Decision:** OD-P = A. **Phase:** D.

#### Acceptance Criteria

1. **CR1-R37.1** THE Revival page SHALL show "n stalled contacts stopped by the Consent Gate" in a `details` element with the "Protected" pill.
2. **CR1-R37.2** WHERE the workspace is a demo copy or a Showcase_Page, THE list SHALL name each person with the reason. In a real workspace it SHALL show the count, and SHALL show names only in the Audit lens for the owner.
3. **CR1-R37.3** THE revival list SHALL include only people with `status = 'active'` (CR-S07).

### Requirement CR1-R38: Approval Desk

**Source:** D4. **Restores:** AC-R10, AC-R11. **Phase:** D.

#### Acceptance Criteria

1. **CR1-R38.1** THE Approval Desk SHALL show the status pill states of D4, the draft textarea with the receipt link footer, and the buttons "Approve draft", "Open in WhatsApp" and "Skip", with the tag "Nothing is ever sent by ActionPotential".
2. **CR1-R38.2** WHILE the draft is edited, THE App SHALL run the server draft guard, debounced. When it finds a number not present in any source, it SHALL show "Blocked: these numbers are not in any source: …" and disable Approve.
3. **CR1-R38.3** "Open in WhatsApp" SHALL be enabled only after approval and SHALL open the real hand-over link.

### Part 7. Trust (phase E)

### Requirement CR1-R39: Ledger chain and Tamper_Lab

**Source:** S-13, D5, F-WIN-04. **Restores:** AC-R12.5, AC-R13.5, AC-P8. **Phase:** E.

#### Acceptance Criteria

1. **CR1-R39.1** `/consent` and `/trust` SHALL show the chain track of D5. Each block SHALL show the seq, a signature pill, the action, the purpose, and the short previous hash and hash.
2. **CR1-R39.2** WHEN "Verify exported copy" is chosen, THE App SHALL post the copy to `/api/consent/verify` and SHALL show the server's result in the status banner. The sweep SHALL take 140 ms per block at `full` and 220 ms at `calm`, and SHALL show the result at once at `off`.
3. **CR1-R39.3** THE Tamper_Lab SHALL let the user change the purpose of one event and delete one event from the exported copy, then verify. The banner SHALL name the first broken seq and the reason. "Reset clean copy" SHALL restore the copy.
4. **CR1-R39.4** THE Tamper_Lab SHALL never write to the stored ledger (CR1-P8). Its inputs SHALL never be parsed as HTML (CR1-P6).
5. **CR1-R39.5** `/trust` SHALL use the sample ledger. `/consent` SHALL use the workspace's own export.

### Requirement CR1-R40: Ledger checkpoints and `/verify`

**Source:** D5; original tasks 33 and 44. **Restores:** AC-R12.8, AC-P8b. **Phase:** E.

#### Acceptance Criteria

1. **CR1-R40.1** THE App SHALL deliver original task 33 as written: a signed checkpoint every hour and after each erasure, shown on `/consent` and as a checkpoint block in the chain track.
2. **CR1-R40.2** THE App SHALL deliver original task 44 as written, with the verifier hosted on `/trust` (and `/verify` redirecting there).

### Requirement CR1-R41: Passport receipt

**Source:** S-14, D5. **Restores:** AC-R12.3, AC-R12.4, AC-R37.10. **Decision:** OD-B = A. **Phase:** E.

#### Acceptance Criteria

1. **CR1-R41.1** THE receipt page SHALL show the wallet card of D5:
   - a plum head with "Consent passport", the short key id, the business name, and the holder with email and phone;
   - one card per purpose, with its status, method and channels, and retention line;
   - the grievance contact.
2. **CR1-R41.2** EACH purpose SHALL have "Withdraw this purpose" (that receipt only). The foot SHALL have "Withdraw everything", "Download my data (JSON)" and "Erase my personal details".
3. **CR1-R41.3** THE page SHALL show the "Live record and erasure check" card with the state in JSON, as in D5.
4. **CR1-R41.4** WHEN a withdrawal is made, THE page SHALL show the new withdraw event, mark the purpose "Withdrawn just now", and block waiting drafts at once (AC-P9).
5. **CR1-R41.5** THE page SHALL keep every plain-words element of AC-R12.3 and AC-R37.10, and "Not legal advice".

### Requirement CR1-R42: Export and erasure

**Source:** S-14, D5; original task 35. **Restores:** AC-R12.7, AC-R40.4 to AC-R40.8, AC-P12. **Decision:** OD-K = A. **Phase:** E.

#### Acceptance Criteria

1. **CR1-R42.1** THE App SHALL deliver original task 35 as written (owner export as JSON and a printable page, and owner erasure through the `SECURITY DEFINER` function).
2. **CR1-R42.2** WHEN "Download my data (JSON)" is chosen on a receipt page, THE App SHALL return the person's data and receipts as JSON.
3. **CR1-R42.3** WHERE the workspace is a demo copy, "Erase my personal details" SHALL run the owner erasure at once. The page SHALL then show "[erased]", the pill "Personal fields erased (chain valid)" and a passing verify (CR1-P7).
4. **CR1-R42.4** WHERE the workspace is not a demo copy, "Erase my personal details" SHALL record an erasure request with an audit row, and SHALL show the due date stated on the receipt. Today SHALL show the request to the owner with "Complete erasure", which runs the owner erasure.

### Part 8. Expo and Kiro (phase G)

### Requirement CR1-R43: Expo Mode, recap and standee

**Source:** S-15, D6, F-WIN-05. **Decisions:** OD-Q = A, OD-S = A, OD-T = A. **Phase:** G.

#### Acceptance Criteria

1. **CR1-R43.1** Expo Mode SHALL show the D6 layout at 360 px:
   - the network pill (following `navigator.onLine`; in a demo copy a tap simulates offline);
   - Step 1, the mode chips;
   - Step 2, the Hot, Warm and Cold 48 px buttons;
   - Step 3, the note;
   - the capture button;
   - the queue card with "Sync now" and per-item pills.
2. **CR1-R43.2** Expo Mode SHALL store the capture start and save times. The capture button SHALL read "Capture in under 10 seconds" only when the measured median over the last 20 captures is under 10 seconds, and "Capture" otherwise.
3. **CR1-R43.3** THE recap card on `/events/[id]` SHALL show:
   - average capture time;
   - cards captured;
   - the visitor QR self-consent share, from receipts by method.
   Each shows "Not measured yet" when there is no data, and Showcase_Pages show labelled sample values.
4. **CR1-R43.4** THE standee QR SHALL be the real `/c/e/{token}` code, black on white, with the path printed under it, and "Show on a tablet or print A5 when the venue Wi-Fi drops".
5. **CR1-R43.5** "Copy visitor link" SHALL copy the booth's public form link and SHALL NOT issue or copy a receipt token on a staff device.

### Requirement CR1-R44: Badge QR and voice notes

**Source:** D6; original tasks 47 and 48. **Decision:** OD-T = A. **Phase:** J.

#### Acceptance Criteria

1. **CR1-R44.1** UNTIL original tasks 47 and 48 pass, THE chips "Badge QR" and "Voice note" SHALL show "Coming soon" and SHALL be disabled with that reason.
2. **CR1-R44.2** THE App SHALL deliver original tasks 47 and 48 as written, and SHALL then enable the chips.

### Requirement CR1-R45: Kiro Lab and the MCP privacy check

**Source:** S-16, D6; CR-A01. **Restores:** AC-R19, AC-R22. **Phase:** G.

#### Acceptance Criteria

1. **CR1-R45.1** `/lab` SHALL explain how Kiro built the product, with links to the spec, steering, hooks H1 to H10, the MCP servers, the power, the agents and the build log.
2. **CR1-R45.2** WHEN "Run the Kiro power prompt" is chosen, THE App SHALL call the real MCP tool handlers `today` and `search_people` on a sandbox workspace built from Sample_Data, and SHALL show the JSON answer.
3. **CR1-R45.3** THE answer SHALL show the tool names, the token counts (logged with `tokens` as a safe key, CR-A01) and the injection findings. A withdrawn person SHALL appear only as `{ "status": "withdrawn" }`.
4. **CR1-R45.4** `/lab` SHALL also show Expo Mode inside the phone frame of D6, on Sample_Data.

### Part 9. Minors (phase H)

### Requirement CR1-R46: College fair, minors and guardian requests

**Source:** D1, D2, D4; original task 42. **Restores:** AC-R12.9, AC-R38. **Phase:** H.

#### Acceptance Criteria

1. **CR1-R46.1** THE App SHALL deliver original task 42 as written: the college fair event kind, the minor flag read by the Consent_Gate, and the Guardian_Request link.
2. **CR1-R46.2** THE "Minor protected" chip, the "Minor · guardian request" badge, the minor playground preset and the "Admissions and minors rule" persona SHALL use it.

### Part 10. Finish (phase I)

### Requirement CR1-R47: Command palette

**Source:** S-17. **Phase:** I.

#### Acceptance Criteria

1. **CR1-R47.1** WHEN Ctrl K or Cmd K is pressed on a signed-in page, THE App SHALL open a palette to jump to a page, a person or an action, with full keyboard use and a visible label.

### Requirement CR1-R48: Gallery in three themes

**Source:** CR-U06, S-19. **Restores:** AC-R48.3. **Phase:** I.

#### Acceptance Criteria

1. **CR1-R48.1** `scripts/gallery.ts` SHALL capture every key page, including D1 to D6, in light, dark and Kiroween. The gallery README SHALL list them.

### Requirement CR1-R49: Sample data additions

**Source:** OD-V. **Decision:** OD-V = B. **Phase:** C (first task).

#### Acceptance Criteria

1. **CR1-R49.1** `seed/index.ts` SHALL add, without changing existing people or the stalled deal:
   - a withdrawn person with a quoted deal;
   - a minor at a college fair with a pending guardian request;
   - a won deal;
   - a "you owe a reply" person;
   - a hot capture under 72 hours;
   - a card capture with stored regions;
   - a mail-thread source for the three-source person.
2. **CR1-R49.2** THE demo-path e2e SHALL still pass unchanged.

### Part 11. Workspace admin (phase E2)

### Requirement CR1-R51: Workspace admin page

**Source:** Addendum OD-W, 16.2; original tasks 34 and 38. **Restores:** AC-R35.2. **Phase:** E2 (the Plan and usage
tab in phase M).

#### Acceptance Criteria

1. **CR1-R51.1** THE App SHALL offer `/admin` to owners only, in the dashboard design. Staff SHALL get the owner-only
   refusal of CR1-R13.1. `/settings` SHALL redirect to `/admin#workspace`.
2. **CR1-R51.2** THE page SHALL have these tabs:
   - Members and roles: invite (original task 38), change role, remove, and a read-only matrix of what owner and
     staff may do;
   - Workspace: today's settings fields;
   - Integrations: create and revoke MCP keys (original task 34);
   - AI usage and budget: tokens per day against the budget, per purpose;
   - Data and privacy: erasure requests, export, the retention table, checkpoints and the signing key id;
   - Audit log: masked rows, filtered by action, person and date;
   - Plan and usage (CR1-R59).
3. **CR1-R51.3** EVERY change made on `/admin` SHALL write one audit row. The last owner SHALL NOT be removable or
   demotable.

### Part 12. Marketing pages (phase F)

### Requirement CR1-R52: How it works, features and pricing pages

**Source:** Addendum 16.8. **Decisions:** OD-X = A, OD-F. **Phase:** F.

#### Acceptance Criteria

1. **CR1-R52.1** `/how-it-works`, `/features` and `/pricing` SHALL be public Showcase_Pages in the dashboard design.
   The showcase nav SHALL read Product, How it works, Pricing, Trust, Kiro Lab, with "Try the demo" as the primary
   button.
2. **CR1-R52.2** `/how-it-works` SHALL show the three workflows of Addendum 12.5 as step lists with diagrams. Each step
   SHALL link to its demo page. The page SHALL end with "Nothing is sent by ActionPotential" and "Not legal advice".
3. **CR1-R52.3** `/features` SHALL show one card per area of Addendum 16.8, each stating what it does and what it does
   not do, with a demo link.
4. **CR1-R52.4** `/pricing` SHALL read published plans and published service charges through a public read-only view.
   It SHALL offer a monthly or yearly switch, a limits comparison table, the service charges list, and the FAQ of
   Addendum 16.8. Prices SHALL be marked "excluding GST".
5. **CR1-R52.5** WHILE no plan is published, `/pricing` SHALL show the plan names and limits with "Pricing is being
   finalised. Contact us." and the contact from config.
6. **CR1-R52.6** `/` SHALL add a pricing teaser and a "How it works" teaser to the D1 layout.
7. **CR1-R52.7** NO marketing page SHALL claim compliance. The copy check SHALL cover these routes.

### Part 13. Operator console (phase L)

### Requirement CR1-R53: Operator access

**Source:** Addendum 16.1, 16.3. **Decision:** OD-W = B. **Phase:** L.

#### Acceptance Criteria

1. **CR1-R53.1** THE Ops_Console SHALL require an operator email on `OPS_ALLOWED_EMAILS`, a password (the existing
   scrypt helper) and a TOTP code (RFC 6238, 30-second steps, one step of drift). WHERE `OPS_ALLOWED_CIDRS` is set,
   THE console SHALL refuse other source addresses.
2. **CR1-R53.2** THE operator session cookie `ap_ops` SHALL be scoped to `/ops` and `/api/ops`, `HttpOnly`, `Secure`,
   `SameSite=Strict`, with a 30-minute idle timeout and an 8-hour hard limit. Sign-in SHALL be rate limited per
   address and per email.
3. **CR1-R53.3** Operators SHALL be created only by `npm run ops:add-operator` on the server. That script SHALL show
   the TOTP set-up URI once and store the secret encrypted.
4. **CR1-R53.4** THE console SHALL set `noindex` and SHALL NOT be linked from any page.
5. **CR1-R53.5** EVERY operator write SHALL write one append-only `ops_audit` row with operator, action, target and
   before and after values (CR1-P12).
6. **CR1-R53.6** THE `ap_ops` database role SHALL have no `BYPASSRLS` and no grant on workspace tables. Cross-workspace
   reads SHALL go only through `SECURITY DEFINER` functions that return aggregates and workspace-level fields
   (CR1-P9).
7. **CR1-R53.7** A workspace session SHALL NOT open `/ops`, and an operator session SHALL NOT open workspace pages.

### Requirement CR1-R54: Operator views

**Source:** Addendum 16.3. **Phase:** L.

#### Acceptance Criteria

1. **CR1-R54.1** **Health** SHALL show the Web, Worker and Scheduler heartbeats (written every 30 seconds to
   `process_heartbeats`), the database status, the last deploy commit and the last 24 hours of uptime. `/api/health`
   SHALL include the Worker and Scheduler (CR-O02).
2. **CR1-R54.2** **Jobs** SHALL show counts by kind and state, the age of the oldest pending job, and the failures of
   the last 24 hours with the error code only.
3. **CR1-R54.3** **AI spend** SHALL show tokens and estimated cost by day, purpose and model, in total and per
   workspace, with the daily ceiling.
4. **CR1-R54.4** **Demo copies** SHALL show the count, the oldest age and the size used. "Run demo purge now" SHALL
   queue the existing purge job.
5. **CR1-R54.5** **Flags** SHALL show `DEMO_ENABLED`, `AI_MODE`, the sign-up mode, the model ids and the budgets
   read-only, with the SSM parameter that sets each. THE console SHALL offer no control that changes a flag.
6. **CR1-R54.6** **Workspaces** SHALL show one row per workspace: name, plan, member count, usage per limit this month,
   estimated cost, plan price and margin. It SHALL offer "Assign plan" and "Add service charge".
7. **CR1-R54.7** **Operator audit** SHALL list `ops_audit` rows with filters by operator, action and date.

### Part 14. Pricing, limits and costing (phase M)

### Requirement CR1-R55: Plans

**Source:** Addendum 16.4. **Decision:** OD-Y = A. **Phase:** M.

#### Acceptance Criteria

1. **CR1-R55.1** THE Ops_Console SHALL let an Operator create, edit, publish and retire plans. Each plan SHALL have a
   code, name, description, monthly and yearly price in whole rupees excluding GST, a features list, limits and a
   display order.
2. **CR1-R55.2** A published plan SHALL be immutable. Editing it SHALL create a new draft version. A workspace SHALL keep
   its version until an Operator assigns another.
3. **CR1-R55.3** THE migration SHALL seed the Demo, Starter, Growth and Custom plans of Addendum 16.4 as drafts with
   the proposed limits and no prices.
4. **CR1-R55.4** WHEN an Operator assigns a plan to a workspace, THE App SHALL write `workspace_plans` through a
   definer function, with an `ops_audit` row.

### Requirement CR1-R56: Limits, metering and enforcement

**Source:** Addendum 16.5. **Decision:** OD-Z = A. **Phase:** M.

#### Acceptance Criteria

1. **CR1-R56.1** EACH plan SHALL hold a value and a `hard` or `soft` mode for each limit key:
   - `members`, `events_active`, `captures_month`, `imports_month`, `import_max_mb`;
   - `ai_tokens_day`, `ai_tokens_month`;
   - `mcp_keys`, `mcp_calls_minute`, `api_calls_minute`;
   - `storage_mb`.
2. **CR1-R56.2** THE App SHALL increment `usage_counters` (workspace, month, key) in the same transaction as the counted
   action (CR1-P11).
3. **CR1-R56.3** THE App SHALL check limits at these points:
   - the AI Gateway budget: the plan value, capped by `AI_DAILY_TOKEN_BUDGET`;
   - the upload routes;
   - the capture sync;
   - member invites;
   - event creation;
   - MCP key creation and the per-key MCP limiter;
   - a per-workspace API limiter in the route helpers.
4. **CR1-R56.4** WHEN usage reaches 80% of a limit, Today and `/admin` SHALL show a sun notice.
5. **CR1-R56.5** WHEN a `hard` limit is reached, THE App SHALL refuse the action and say why, when the count resets, and
   what to do. WHEN a `soft` limit is reached, THE App SHALL allow the action and record the overage.
6. **CR1-R56.6** NO limit SHALL block the receipt page, withdrawal, export, erasure, the visitor consent form,
   `/api/consent/verify` or the Consent_Gate (CR1-P10). A visitor form over the capture limit SHALL be stored and
   counted.
7. **CR1-R56.7** WITH OD-Z = A, the hard keys SHALL be `ai_tokens_day`, `imports_month`, `import_max_mb`, `members` and
   `mcp_calls_minute`. The soft keys SHALL be `captures_month` and `storage_mb`.
8. **CR1-R56.8** WHEN a demo copy is created, THE App SHALL assign the Demo plan of Addendum 16.12. Every Demo plan
   key SHALL be `soft`, except `ai_tokens_day`, which stays capped by `AI_DAILY_TOKEN_BUDGET`. Demo copies SHALL NOT
   show the 80% notices.
9. **CR1-R56.9** THE demo sign-in limit SHALL be `DEMO_SIGNIN_PER_MINUTE` per address (default 30), and the `/lab` MCP
   run limit SHALL be 30 per minute per address. THE Judge_Tour SHALL reuse the visitor's demo copy.
10. **CR1-R56.10** A judging session SHALL never see a limit refusal. An e2e SHALL run the full Judge_Tour twice in one
    demo copy, and once from five demo copies on one address, with no refusal.

### Requirement CR1-R57: Costing

**Source:** Addendum 16.6; CR-A01. **Phase:** M.

#### Acceptance Criteria

1. **CR1-R57.1** THE Ops_Console SHALL let an Operator enter unit costs in ₹, each with an effective date:
   - AI cost per 1,000 input tokens and per 1,000 output tokens, per model id;
   - storage per GB-month;
   - the fixed monthly cost of the stack, and its sharing rule (even, or by usage share).
2. **CR1-R57.2** `ai_usage` SHALL record purpose, model, input tokens and output tokens. Storage SHALL be measured as
   the bytes of a workspace's source items, card photos and uploads.
3. **CR1-R57.3** THE Ops_Console SHALL show estimated cost per workspace and per plan per month, revenue per plan
   (prices times workspaces, plus service charges) and margin. Each figure SHALL be labelled "Estimate".

### Requirement CR1-R58: Flat service charges

**Source:** Addendum 16.7. **Phase:** M.

#### Acceptance Criteria

1. **CR1-R58.1** THE Ops_Console SHALL keep a catalogue of service charges. Each has a code, name, description, kind
   (one-time, monthly or per event), price in ₹ excluding GST, and a draft, published or retired state.
2. **CR1-R58.2** THE migration SHALL seed, as drafts with no price: onboarding and set-up, history import service,
   booth kit, team training session, priority support, and custom import format.
3. **CR1-R58.3** WHEN an Operator adds a charge to a workspace, THE App SHALL copy the price at that time, store the
   quantity and note in `workspace_charges`, and write an `ops_audit` row.

### Requirement CR1-R59: Plan and usage for the workspace owner

**Source:** Addendum 16.2. **Decision:** OD-X = A. **Phase:** M.

#### Acceptance Criteria

1. **CR1-R59.1** THE "Plan and usage" tab of `/admin` SHALL show:
   - the plan, its version and its start date;
   - each limit with this month's usage as a bar (sun at 80%, coral at 100%) and what happens at the limit;
   - this month's service charges;
   - a statement estimate (plan plus charges, excluding GST) with "Estimate. You will receive an invoice separately."
2. **CR1-R59.2** WHEN the owner chooses "Request a plan change", THE App SHALL record a `plan_requests` row with an
   audit row. The Ops_Console SHALL list the request, and an Operator SHALL be able to mark it done or declined with a
   note.

### Part 15. Before real customers (phase K)

### Requirement CR1-R50: Remaining SHOULD change requests

**Source:** Addendum section 4. **Phase:** K. Each criterion names its CR id and decision.

#### Acceptance Criteria

1. **CR1-R50.1** (CR-S05, OD-A = A) THE public form and captures SHALL NOT add identities to an existing person. They SHALL queue a pending match for `/review`.
2. **CR1-R50.2** (CR-S08) A chat line or sender named "You" SHALL NOT be read as the user's line.
3. **CR1-R50.3** (CR-S09) scrypt SHALL run at most 2 at a time with a queue cap (503 beyond it). A request with no Origin SHALL be checked with `Sec-Fetch-Site`.
4. **CR1-R50.4** (CR-S10) `ap_app` SHALL NOT be able to change `workspaces.sandbox` or `signing_key_id`. The ledger lock SHALL use `hashtextextended`.
5. **CR1-R50.5** (CR-S11, OD-F = A) Sign-up SHALL be invitation or flag only until original task 36 ships. The receipt wording SHALL match what exists.
6. **CR1-R50.6** (CR-S12) The copy check and the secret scan SHALL cover the roots, routes and patterns of CR-S12.
7. **CR1-R50.7** (CR-D07) Identity resolution SHALL take the review-identity lock. The scheduler SHALL have its own entry point. `claim_job` SHALL have a priority.
8. **CR1-R50.8** (CR-D08) AI calls SHALL run outside the job transaction, with the budget reserved on the autocommit pool.
9. **CR1-R50.9** (CR-D09) The fixes of CR-D09: the workspace time zone, one owner per sender, the matched line stored, one receipt per channel, and a review item for nameless cards.
10. **CR1-R50.10** (CR-D10, OD-G) The presigned S3 path, before the first real customer.
11. **CR1-R50.11** (CR-A02, CR-A03, CR-A04) The fixes of CR-A02 to CR-A04: output allowance, the model ids from config with the India geo profile, and whole-number matching with digit normalisation.
12. **CR1-R50.12** (CR-M01, CR-M02) The MCP fixes of CR-M01 and CR-M02.
13. **CR1-R50.13** (CR-U07, CR-O02, CR-O03, CR-Q03) The fixes of CR-U07 (44 px `summary` and `select`; MCP key page; icons), CR-O02 (heartbeats, checksums, `npm ci`, poll deadline, `.gitignore`), CR-O03 (owner sizing decisions) and CR-Q03 (OD-I = A, steering amended to the stack as built).

## Traceability

| CR1 requirement | Addendum source | Original ids | Original ticks reopened or tasks pulled in |
|---|---|---|---|
| R1 | CR-S01 | AC-R25.1, AC-P1 | — |
| R2 | CR-S02 | AC-R10.1, AC-R10.5 | 23.4 |
| R3 | CR-S03 | AC-R26.5 | 8.4, 11.3 |
| R4 | CR-S04 | AC-R31.4, AC-R28.4 | 9.3 |
| R5 | CR-D01, CR-D03 | AC-R9.4c, AC-R9.2.5 | 23.1, 23.2 |
| R6 | CR-D02 | AC-R6.1, AC-R29.3 | 20.1 |
| R7 | CR-D04 | AC-R9.1 | 23.3 |
| R8 | CR-D06 | AC-R29.2 | — |
| R9, R10 | CR-T01 to CR-T03 | AC-R17, AC-R18, AC-R21, AC-R22.2 | — |
| R11 | CR-O01 | AC-R49.6 | 25.2 |
| R12 to R14 | CR-U02 to CR-U04 | AC-R34.12, AC-R35.2, AC-R34.15 | 10.2, 11.2 |
| R15 | CR-U05, CR-U08 | AC-R29.6, AC-R3.7b | 21.2 |
| R16 | CR-C01, CR-Q01, CR-Q02 | AC-R23, AC-R46 | — |
| R17 to R23 | S-01, CR-U01 | AC-R34.1 to AC-R34.8, AC-R34.10 | 10.1; task 46 pulled in |
| R24 | 15.6 | — | — |
| R25 to R28 | D1, S-02 to S-04 | AC-R13.1, AC-R34.13 | — |
| R29 to R32 | D2, D4, S-05 to S-07, S-12, S-18, S-20 | AC-R9, AC-R10, AC-R26.5 | — |
| R33, R34a, R34 | D3, S-08, S-09, CR-D05 | AC-R8.3, AC-R31, AC-R34.13 | 17.1 |
| R35 | S-10 | AC-R26, AC-R12 | — |
| R36 to R38 | D4, S-11 | AC-R10.1 to AC-R10.7 | task 55 pulled in |
| R39 to R42 | D5, S-13, S-14 | AC-R12.3 to AC-R12.8, AC-R13.5, AC-R40, AC-P8, AC-P12 | tasks 33, 35, 44 pulled in |
| R43 to R45 | D6, S-15, S-16, CR-A01 | AC-R3, AC-R19, AC-R22, AC-R29 | tasks 47, 48 pulled in |
| R46 | D1, D2, D4 | AC-R12.9, AC-R38 | task 42 pulled in |
| R47, R48 | S-17, S-19, CR-U06 | AC-R48.3 | 32.2 |
| R49 | OD-V | AC-R46 | — |
| R50 | Section 4 | as listed | task 36 (with CR1-R50.5) |
| R51 | OD-W, 16.2 | AC-R35.2 | tasks 34, 38 pulled in |
| R52 | 16.8 | AC-R34.14 | — |
| R53, R54 | OD-W, 16.1, 16.3; CR-O02 | AC-R32 (jobs), AC-R47 (health) | — |
| R55 to R59 | 16.4 to 16.7, OD-X to OD-Z | AC-R32.11 (cost estimate), AC-R28 (AI budget) | — |
