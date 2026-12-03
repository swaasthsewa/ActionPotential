# Implementation Plan: Change Request 01

## Overview

This plan builds `requirements.md` and `design.md` in this folder. It adds to `.kiro/specs/action-potential/tasks.md`
and does not change it. The only edit to the original plan is ticking an original box (listed under "Ticks") when the
CR1 task that delivers it passes in CI.

**Order of work.** Phases A to K, from Addendum 15.12:

- A, security first;
- B, visual system;
- C, dashboards;
- D, category story;
- E, trust;
- E2, workspace admin;
- F, marketing and judging (with how it works, features and pricing);
- G, Expo and Kiro;
- H, minors;
- I, finish;
- J, extra capture modes;
- L, operator console;
- M, pricing, limits and costing;
- K, before real customers.

If time runs out, cut from the latest phase. When 8 hours remain before 2026-12-04 14:00 PT, phase I moves ahead of
anything unfinished. Addendum 16.10 recommends that A to F (without E2) and I go into the submission, and that E2, G,
H, J, L, M and K follow on `develop`. Phases L and M come before the first paying customer.

Task numbers are unique but not in reading order: tasks 52 to 66 were added for Addendum 16.

**Conventions:**

- Every leaf task lists `_Requirements:_` (CR1 ids, and the original ids it restores) and `_Depends on:_`, and ends
  with a "Done when" line that names its tests.
- A phase ends with a gate: unit tests with Postgres, e2e on desktop-1440, mobile-360 and narrow-320, `npm run build`,
  and every check script, all passing. From phase I on, CI must be green on the PR.
- One PR per phase, from a branch named `cr1/<phase letter>-<topic>`.
- `docs/task-status.md` is regenerated at the end of each phase, covering both plans.
- Every decision this plan assumes is listed in `requirements.md` "Decisions assumed". When the owner answers, the
  affected tasks are updated before they start.

## Tasks

### Phase A. Security first

- [x] 1. Run Web stores in the caller's workspace transaction
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 1.1 Replace `dataClient()` in `src/web-data.ts` with `workspaceTx()` over `createPgTx(dataPool).client`; move
    every store factory onto it; make `dataClient()` throw
    - _Requirements: CR1-R1.1, CR1-R1.2, AC-R25.1_
    - _Depends on: —_
    - Done when the unit suite passes and no caller of `dataClient()` remains.
  - [x] 1.2 Add the store-tenancy guard test and the Postgres property test (50 concurrent mixed-workspace reads, pool
    of 5, at least 100 runs)
    - _Requirements: CR1-R1.3, CR1-R1.4, CR1-P1, AC-P1_
    - _Depends on: 1.1_
    - Done when `tests/unit/web-store-tenancy.test.ts` and the CR1-P1 Postgres test pass.
- [x] 2. Make Revive run every real check
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 2.1 Add `reviveChecks(person, deal)` returning the six checks with status and reason; use it in `reviveAction`
    (derive `saidNo` from `clear_no` and `chose_another_option`, refuse non-stalled deals, read `minor_flag`)
    - _Requirements: CR1-R2.1 to CR1-R2.4, CR1-P2, AC-R10.1, AC-R10.5_
    - _Depends on: 1.1_
    - Done when unit and Postgres tests refuse each case with its reason.
- [x] 3. Write audit rows for every state change
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 3.1 Call `recordAudit` (masked) in the same transaction in the DraftStore, the PersonWriter, `setStatus`,
    withdrawals and the visitor-form insert
    - _Requirements: CR1-R3.1 to CR1-R3.3, CR1-P3, AC-R26.5_
    - _Depends on: 1.1_
    - Done when a Postgres test shows exactly one masked row per action.
- [x] 4. Scan card reads in the Gateway
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 4.1 Run `findSecret` and `leaksPrompt` in `createCardReader`; add `prompts/card_read/redteam/` cases
    - _Requirements: CR1-R4.1, CR1-R4.2, AC-R31.4, AC-R28.4_
    - _Depends on: —_
    - Done when `npm run redteam` covers 9 of 9 purposes and a card printing a fake key is refused.
- [x] 5. Fix Today counts and facts
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 5.1 Use the `/review` predicate for the review count; batch-read hot captures and the last revival in
    `loadPersonFacts`
    - _Requirements: CR1-R5.1, CR1-R5.2, AC-R9.4c, AC-R9.2.5_
    - _Depends on: 1.1_
    - Done when Postgres tests show the count at 0 after "accept all" and both rules firing.
- [x] 6. Import single `.eml` files and Windows-1252
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 6.1 Sniff RFC 822 headers; pass raw bytes to `parseMailbox`; add text for every refusal code
    - _Requirements: CR1-R6.1 to CR1-R6.3, AC-R6.1, AC-R29.3_
    - _Depends on: —_
    - Done when unit tests import an `.eml` of one mail, keep a 1252 "é", and find text for every code.
- [x] 7. Store organisations
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 7.1 Upsert `organisations` and set `people.organisation_id` in identity save, the PersonWriter and capture
    - _Requirements: CR1-R7.1, AC-R9.1_
    - _Depends on: 1.1_
    - Done when an e2e shows the organisation on People and Person for an imported and a captured person.
- [x] 8. Limit uploads
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 8.1 Refuse a missing or invalid `Content-Length` on `/api/imports` and `/api/captures`; set Caddy
    `request_body max_size` per path and `mem_limit` per container
    - _Requirements: CR1-R8.1, CR1-R8.2, AC-R29.2_
    - _Depends on: —_
    - Done when the unit test passes and the Caddyfile and compose diffs are reviewed.
- [x] 9. Make scripts and hooks Windows-safe; fix the Kiro fetch server and agent paths
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 9.1 One shared `isMain` helper used by every entry point
    - _Requirements: CR1-R9.1_
    - _Depends on: —_
    - Done when the unit test passes with a Windows-style path and a path with a space.
  - [x] 9.2 Move inline hook commands to `scripts/hooks/*.ts`; normalise slashes; match `git … commit`
    - _Requirements: CR1-R9.2, CR1-R9.3, AC-R17.8_
    - _Depends on: 9.1_
    - Done when `kiro-hooks.test.ts` passes with Windows and POSIX payloads.
  - [x] 9.3 Replace `@modelcontextprotocol/server-fetch` with an existing fetch server; rewrite the importer-builder
    agent's paths and tooling
    - _Requirements: CR1-R10.1, CR1-R10.2, AC-R18.1, AC-R21.1_
    - _Depends on: —_
    - Done when the config test passes (owner check in Kiro listed for task 41).
- [x] 10. Turn on the demo for the public stack
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - [x] 10.1 Set `DEMO_ENABLED=true` in `infra/parameters.json` and `docs/aws-setup.md`
    - _Requirements: CR1-R11.1, AC-R49.6_
    - _Depends on: —_
    - Done when the infra tests pass (redeploy is task 41).
- [x] 11. Phase A gate
  - Verified 2026-12-02: phase A gate on branch cr1/a-security (PR #35): unit 1138 of 1138, e2e 189 of 189, build, lint, typecheck and every check script.
  - Done when the full local suite passes and the PR for phase A is open. Ticks: original 8.4, 9.3, 11.3, 20.1 (with
    the H1 check), 23.1 to 23.4, 25.2 (after task 41).

### Phase B. Visual system

- [x] 12. Tokens and fonts
  - Verified 2026-12-02: phase B gate on branch cr1/b-visual-system (PR #36): unit 1233 of 1233, e2e 255 (2 axe reads during a theme transition fixed and rerun), build, lint, typecheck and every check script.
  - [x] 12.1 Write every token of Addendum 15.2 into `styles/tokens.json` and `styles/tokens.css` for light, dark,
    kiroween and system; keep the old names as aliases; add `--on-plum`
    - _Requirements: CR1-R17.1 to CR1-R17.3, AC-R34.1, AC-R34.3_
    - _Depends on: —_
    - Done when `tests/unit/theme.test.ts` checks that the two files agree with each other and with the Addendum table.
  - [x] 12.2 Extend `check:contrast` to every opaque pair and the translucent pairs composited over `--surface` and
    `--bg`
    - _Requirements: CR1-R17.4, AC-R34.5_
    - _Depends on: 12.1_
    - Done when `npm run check:contrast` passes in all four themes.
  - [x] 12.3 Self-host Baloo 2 and Nunito (WOFF2, OFL) in `public/fonts/`; add `@font-face`; list them in
    `THIRD_PARTY_NOTICES.md`
    - _Requirements: CR1-R17.5_
    - _Depends on: 12.1_
    - Done when `check:licences` passes and an e2e shows no request to a third-party host.
- [x] 13. Base, component, shell and motion styles
  - Verified 2026-12-02: phase B gate on branch cr1/b-visual-system (PR #36): unit 1233 of 1233, e2e 255 (2 axe reads during a theme transition fixed and rerun), build, lint, typecheck and every check script.
  - [x] 13.1 Write `styles/base.css` and `styles/components.css` (page wrap, cards and tints, seam card and line,
    kicker, pills, buttons, chips, fields, grids, legal strip, *Simulated* tag, toast, modal, badge tones); move
    `app/auth.css`, `components/public.css` and `components/review-screens.css` onto the tokens
    - _Requirements: CR1-R18.1, CR1-R18.2, CR1-R18.5_
    - _Depends on: 12.1_
    - Done when the a11y e2e passes and a unit check finds no raw colour values in components.
  - [x] 13.2 Write `styles/motion.css` with the full, calm and off rules (two valid off rules; smooth scrolling gated;
    arrow markers at off)
    - _Requirements: CR1-R23.1 to CR1-R23.4, CR1-P4, AC-R34.8_
    - _Depends on: 13.1_
    - Done when an e2e shows `document.getAnimations()` empty at off and under emulated reduced motion with no choice.
- [x] 14. Theme and motion switches before first paint
  - Verified 2026-12-02: phase B gate on branch cr1/b-visual-system (PR #36): unit 1233 of 1233, e2e 255 (2 axe reads during a theme transition fixed and rerun), build, lint, typecheck and every check script.
  - [x] 14.1 Extend `init-script.ts` with `ap-motion`, `data-motion-chosen` and `data-sandbox`; update the script hash
    test
    - _Requirements: CR1-R20.2, CR1-R21.1, CR1-R21.2, AC-R34.4, AC-R34.7_
    - _Depends on: 12.1_
    - Done when the unit tests cover every stored and unstored case.
  - [x] 14.2 Add the theme switch (Light, Dark, Kiroween, System) and the motion switch (Full, Calm, Off) islands; the
    `aptheme` event; apply `.seam` and `.spark-live` (Timeline connectors, merge pairs, live sync, new ledger events)
    - _Requirements: CR1-R20.1, CR1-R20.3, CR1-R20.4, CR1-R21.1, AC-R34.2, AC-R34.3_
    - _Depends on: 14.1, 13.1_
    - Done when an e2e shows the choice persisting across reloads, applied before first paint, in every theme.
- [x] 15. Shell
  - Verified 2026-12-02: phase B gate on branch cr1/b-visual-system (PR #36): unit 1233 of 1233, e2e 255 (2 axe reads during a theme transition fixed and rerun), build, lint, typecheck and every check script.
  - [x] 15.1 Build `TopBar` (bolt mark, name, *Simulated demo* tag, member or showcase nav, switches, skip link) and
    `LegalStrip`; render them in `app/layout.tsx`
    - _Requirements: CR1-R19.1 to CR1-R19.4, CR1-R22.1, CR1-R22.2_
    - _Depends on: 14.2_
    - Done when the e2e at 1440, 360 and 320 px shows the bar wrapping below 980 px with no horizontal scroll.
  - [x] 15.2 Build `Toast` (event bus) and `Modal` (`<dialog>`)
    - _Requirements: CR1-R18.3, CR1-R18.4_
    - _Depends on: 13.1_
    - Done when unit and e2e tests cover focus return, Esc and the live region.
  - [x] 15.3 Add the parallax island (CSSOM `--px` and `--py`, rAF, full and 640 px only)
    - _Requirements: CR1-R23.1_
    - _Depends on: 14.2_
    - Done when a unit test covers the gate conditions.
- [x] 16. Badges, owner-only and error pages, *Simulated* labels
  - Verified 2026-12-02: phase B gate on branch cr1/b-visual-system (PR #36): unit 1233 of 1233, e2e 255 (2 axe reads during a theme transition fixed and rerun), build, lint, typecheck and every check script.
  - [x] 16.1 `StatusBadge` with six original icons and pill tones on every status
    - _Requirements: CR1-R12.1, CR1-R12.2, AC-R34.12_
    - _Depends on: 13.1_
    - Done when the badge-map unit test passes and an e2e finds a badge with an icon on each listed page.
  - [x] 16.2 Owner-only refusal on owner pages; `app/error.tsx`, `app/not-found.tsx`; neutral root and public loading
    states
    - _Requirements: CR1-R13.1, CR1-R13.2, AC-R35.2, AC-R34.11_
    - _Depends on: 15.1_
    - Done when the e2e passes as a staff persona and the unit tests of the error views pass.
  - [x] 16.3 Migration 0021 (`simulated` flags); set the flags from the port; render `<Simulated />`
    - _Requirements: CR1-R14.1, CR1-R14.2, AC-R34.15_
    - _Depends on: 13.1_
    - Done when an e2e in a demo copy finds the label on every AI-made value.
- [x] 17. Phase B gate
  - Verified 2026-12-02: phase B gate on branch cr1/b-visual-system (PR #36): unit 1233 of 1233, e2e 255 (2 axe reads during a theme transition fixed and rerun), build, lint, typecheck and every check script.
  - Done when the full local suite passes, including axe in four themes. Ticks: original 10.1, 10.2, 11.2, and 46.

### Phase C. Dashboards

- [x] 18. Sample data additions
  - Verified 2026-12-02: phase C gate on branch cr1/c-dashboards (PR #37): unit 1353 of 1353, e2e 315 (2 locator fixes rerun), build, lint, typecheck and every check script.
  - [x] 18.1 Add to `seed/index.ts` the cases of CR1-R49.1, without changing existing people or the stalled deal
    - _Requirements: CR1-R49.1, CR1-R49.2_
    - _Depends on: —_
    - Done when the seed unit tests and the unchanged demo-path e2e pass.
- [x] 19. Stages, history and moves
  - Verified 2026-12-02: phase C gate on branch cr1/c-dashboards (PR #37): unit 1353 of 1353, e2e 315 (2 locator fixes rerun), build, lint, typecheck and every check script.
  - [x] 19.1 Migration 0022 (`won`, `lost`, closed value, lost reason, `opportunity_stage_history` with RLS and
    append-only trigger)
    - _Requirements: CR1-R31.1_
    - _Depends on: 1.1_
    - Done when the migration and RLS checks pass.
  - [x] 19.2 `src/modules/pipeline/board.ts` (column mapping, stalled takes priority) and `moveStage` with the basis
    check, history row and audit row
    - _Requirements: CR1-R31.2, CR1-R31.4, CR1-P3_
    - _Depends on: 19.1, 2.1, 3.1_
    - Done when the unit tests of the mapping and the Postgres tests of moves pass.
  - [x] 19.3 `POST /api/opportunities/[id]/move`
    - _Requirements: CR1-R31.4_
    - _Depends on: 19.2_
    - Done when the route test covers allowed, refused (409 with reason) and cross-workspace cases.
- [x] 20. Outcome loop
  - Verified 2026-12-02: phase C gate on branch cr1/c-dashboards (PR #37): unit 1353 of 1353, e2e 315 (2 locator fixes rerun), build, lint, typecheck and every check script.
  - [x] 20.1 Migration 0023 (`drafts.outcome`, `outcome_at`, `outcome_note`)
    - _Requirements: CR1-R32.1_
    - _Depends on: 1.1_
    - Done when the migration check passes.
  - [x] 20.2 `recordOutcome` (sent creates a next action in 3 days; replied stores an inbound interaction with the
    quote; clear no sets `clear_no`; won sets the stage and value; lost sets the stage and reason), with one audit row;
    `POST /api/drafts/[id]/outcome`
    - _Requirements: CR1-R32.3, CR1-R32.5, CR1-P2, CR1-P3, AC-R10.5_
    - _Depends on: 20.1, 19.2_
    - Done when Postgres tests cover each Outcome, and revival refuses after a clear no.
  - [x] 20.3 Outcome strip, modals (reply, won value, lost reason) and outcome log on the Approval Desk
    - _Requirements: CR1-R32.2, CR1-R32.4_
    - _Depends on: 20.2, 15.2_
    - Done when an e2e hands over, records each Outcome and sees the plain-words log.
- [x] 21. Today
  - Verified 2026-12-02: phase C gate on branch cr1/c-dashboards (PR #37): unit 1353 of 1353, e2e 315 (2 locator fixes rerun), build, lint, typecheck and every check script.
  - [x] 21.1 `today-store.ts`: quoted value, hot captures 72 h, blocked count, erasure requests; the weekly brief
    - _Requirements: CR1-R29.2, CR1-R29.3, AC-R9.4_
    - _Depends on: 5.1, 18.1_
    - Done when unit and Postgres tests cover each value and the brief.
  - [x] 21.2 Today page (D2 header, KPI cards, buttons, clipboard brief with toast)
    - _Requirements: CR1-R29.1 to CR1-R29.3, AC-R34.9_
    - _Depends on: 21.1, 15.1_
    - Done when the Today e2e passes at three viewports.
- [x] 22. Pipeline funnel, filters and Kanban
  - Verified 2026-12-02: phase C gate on branch cr1/c-dashboards (PR #37): unit 1353 of 1353, e2e 315 (2 locator fixes rerun), build, lint, typecheck and every check script.
  - [x] 22.1 Funnel ribbon, search, chips and URL filters (server-rendered; links)
    - _Requirements: CR1-R30.1 to CR1-R30.4_
    - _Depends on: 19.2, 18.1_
    - Done when an e2e combines stage, chip and search, and reloads with the same filters.
  - [x] 22.2 Kanban columns and deal cards (D2), "Move to" menu, drag and drop island, protected people per OD-P
    - _Requirements: CR1-R31.2, CR1-R31.3, CR1-R31.5, CR1-R37.2_
    - _Depends on: 22.1, 19.3, 16.1_
    - Done when an e2e moves a card both ways (menu and drag) at 1440 px, by menu at 360 px, and sees an audit row.
- [x] 23. Phase C gate
  - Verified 2026-12-02: phase C gate on branch cr1/c-dashboards (PR #37): unit 1353 of 1353, e2e 315 (2 locator fixes rerun), build, lint, typecheck and every check script.
  - Done when the full local suite passes.

### Phase D. Category story

- [x] 24. Unstitch
  - Verified 2026-12-02: phase D gate on branch cr1/d-story (PR #38): unit 1443 of 1443, e2e 357 (desktop fixes rerun), build, lint, typecheck and every check script.
  - [x] 24.1 Undo merge (restore both people, store keep-apart, audit row); `POST /api/people/[id]/unstitch`;
    the review-history button
    - _Requirements: CR1-R34a.1, CR1-R34a.2, AC-R8.3_
    - _Depends on: 3.1_
    - Done when an e2e merges, then undoes, and both people return.
- [x] 25. Stitch_Board
  - Verified 2026-12-02: phase D gate on branch cr1/d-story (PR #38): unit 1443 of 1443, e2e 357 (desktop fixes rerun), build, lint, typecheck and every check script.
  - [x] 25.1 `stitchView(personId)` in `people-store.ts`; `src/views/stitch-geometry.ts`; migration 0025b
    (`facts.ai_purpose`, `facts.ai_model`)
    - _Requirements: CR1-R33.2, CR1-R35.3_
    - _Depends on: 7.1, 18.1_
    - Done when the geometry unit tests (1 to 4 sources) and the store Postgres test pass.
  - [x] 25.2 Stitch_Board island: header, source nodes, SVG veins, pulses, hub, synapse, fact buttons, status pill,
    gate states, merge audit card
    - _Requirements: CR1-R33.1 to CR1-R33.4, CR1-R33.6, AC-R34.13_
    - _Depends on: 25.1, 24.1, 13.2_
    - Done when an e2e hovers, focuses and clicks each fact, sees the source line, and passes axe at off and full.
  - [x] 25.3 "Test consent gate block" in demo copies (`/api/demo/gate-test`)
    - _Requirements: CR1-R33.5_
    - _Depends on: 25.2_
    - Done when an e2e in a demo copy blocks the gate, and a real workspace shows no button.
- [x] 26. Card X-ray
  - Verified 2026-12-02: phase D gate on branch cr1/d-story (PR #38): unit 1443 of 1443, e2e 357 (desktop fixes rerun), build, lint, typecheck and every check script.
  - [x] 26.1 `components/cards/card-xray.tsx` on the Person page and `/captures/[id]`; reticle on field focus and
    active fact; confirm deletes the photo
    - _Requirements: CR1-R34.1 to CR1-R34.3, AC-R31_
    - _Depends on: 25.2, 4.1_
    - Done when an e2e focuses each field and sees the reticle move.
  - [x] 26.2 Seven-day purge of unconfirmed photos (job and the note on the capture page)
    - _Requirements: CR1-R34.4_
    - _Depends on: 26.1_
    - Done when a Postgres test with the Clock purges an 8-day-old photo and keeps a 6-day-old one.
- [x] 27. Lens
  - Verified 2026-12-02: phase D gate on branch cr1/d-story (PR #38): unit 1443 of 1443, e2e 357 (desktop fixes rerun), build, lint, typecheck and every check script.
  - [x] 27.1 Sales and Audit lens on Person and Revival (`?lens=`), with the audit data of CR1-R35.3
    - _Requirements: CR1-R35.1 to CR1-R35.3_
    - _Depends on: 25.2_
    - Done when an e2e switches lenses and sees each audit item.
- [x] 28. Deal_Autopsy
  - Verified 2026-12-02: phase D gate on branch cr1/d-story (PR #38): unit 1443 of 1443, e2e 357 (desktop fixes rerun), build, lint, typecheck and every check script.
  - [x] 28.1 `src/views/seismograph.ts` and the seismograph SVG
    - _Requirements: CR1-R36.2_
    - _Depends on: 18.1_
    - Done when the unit tests with fixed dates pass.
  - [x] 28.2 `src/modules/revival/why-now.ts` (original task 55) and the chips with the editable reason
    - _Requirements: CR1-R36.3_
    - _Depends on: 28.1_
    - Done when the unit tests show that only fact chips are preselected.
  - [x] 28.3 Autopsy card, channel select, "Update draft on the Approval Desk", preflight strip from `reviveChecks`
    - _Requirements: CR1-R36.1, CR1-R36.4, CR1-R36.5_
    - _Depends on: 28.2, 2.1_
    - Done when an e2e drafts a revival and sees each check; a failed check blocks.
  - [x] 28.4 Protected people (`details`, OD-P display rule; active-only revival list)
    - _Requirements: CR1-R37.1 to CR1-R37.3_
    - _Depends on: 28.3_
    - Done when e2e tests cover a demo copy (names) and a real workspace (count only).
- [x] 29. Approval Desk
  - Verified 2026-12-02: phase D gate on branch cr1/d-story (PR #38): unit 1443 of 1443, e2e 357 (desktop fixes rerun), build, lint, typecheck and every check script.
  - [x] 29.1 Status pill states, live server number check (`/api/drafts/check`, debounced), Approve, Open in
    WhatsApp, Skip
    - _Requirements: CR1-R38.1 to CR1-R38.3_
    - _Depends on: 20.3_
    - Done when an e2e types an ungrounded number, sees Approve disabled with the reason, and hands over after fixing it.
- [x] 30. Phase D gate
  - Verified 2026-12-02: phase D gate on branch cr1/d-story (PR #38): unit 1443 of 1443, e2e 357 (desktop fixes rerun), build, lint, typecheck and every check script.
  - Done when the full local suite passes. Ticks: original 17.1, 55.

### Phase E. Trust

- [x] 31. Checkpoints and `/verify`
  - Verified 2026-12-02: phase E gate on branch cr1/e-trust (PR #39): unit 1519 of 1519, e2e 387 (one trust spec timeout fixed and rerun), build, lint, typecheck and every check script.
  - [x] 31.1 Deliver original task 33 (signed checkpoints hourly and after each erasure; shown on `/consent`)
    - _Requirements: CR1-R40.1, AC-R12.8, AC-P8b_
    - _Depends on: 1.1_
    - Done when the original task's tests pass.
  - [x] 31.2 Deliver original task 44, hosted on `/trust#verify`, with `/verify` redirecting
    - _Requirements: CR1-R40.2_
    - _Depends on: 31.1, 34.1_
    - Done when the original task's tests pass.
- [x] 32. Tamper_Lab
  - Verified 2026-12-02: phase E gate on branch cr1/e-trust (PR #39): unit 1519 of 1519, e2e 387 (one trust spec timeout fixed and rerun), build, lint, typecheck and every check script.
  - [x] 32.1 Chain track, status banner, sweep by Motion_Level, tamper controls, reset; posts to
    `/api/consent/verify`
    - _Requirements: CR1-R39.1 to CR1-R39.5, CR1-P6, CR1-P8, AC-R13.5, AC-P8_
    - _Depends on: 31.1, 13.2_
    - Done when e2e tests break the chain by purpose and by deletion, and a Postgres test shows the ledger unchanged.
- [x] 33. Export and erasure
  - Verified 2026-12-02: phase E gate on branch cr1/e-trust (PR #39): unit 1519 of 1519, e2e 387 (one trust spec timeout fixed and rerun), build, lint, typecheck and every check script.
  - [x] 33.1 Deliver original task 35 (owner export and erasure)
    - _Requirements: CR1-R42.1, AC-R12.7, AC-R40.4 to AC-R40.8_
    - _Depends on: 31.1_
    - Done when the original task's tests and the CR1-P7 property pass.
  - [x] 33.2 Migration 0026 (`erasure_requests`); receipt export and erase routes (demo copy instant; otherwise a
    request); owner "Complete erasure" on Today
    - _Requirements: CR1-R42.2 to CR1-R42.4, CR1-P7_
    - _Depends on: 33.1, 21.2_
    - Done when e2e tests cover both paths and the chain still verifies after an erasure.
- [x] 34. Passport
  - Verified 2026-12-02: phase E gate on branch cr1/e-trust (PR #39): unit 1519 of 1519, e2e 387 (one trust spec timeout fixed and rerun), build, lint, typecheck and every check script.
  - [x] 34.1 Receipt page as the wallet card and live record card (D5); per-purpose withdrawal (OD-B = A); keep
    AC-R12.3 and AC-R37.10 elements
    - _Requirements: CR1-R41.1 to CR1-R41.5, AC-R12.3, AC-R12.4, AC-P9_
    - _Depends on: 13.1, 3.1_
    - Done when the public-consent e2e passes with the new layout, and withdrawal blocks a waiting draft.
- [x] 35. Phase E gate
  - Verified 2026-12-02: phase E gate on branch cr1/e-trust (PR #39): unit 1519 of 1519, e2e 387 (one trust spec timeout fixed and rerun), build, lint, typecheck and every check script.
  - Done when the full local suite passes. Ticks: original 33, 35, 44.

### Phase E2. Workspace admin

- [x] 52. `/admin` for owners
  - Verified 2026-12-02: phase E2 gate on branch cr1/e2-admin: unit 1599 of 1599 with Postgres, e2e 416 on three viewports (admin locators fixed and rerun 66 of 66), build, lint, typecheck and every check script.
  - [x] 52.1 `/admin` shell with tabs; Workspace tab (today's settings fields); `/settings` redirect; owner-only
    refusal for staff
    - _Requirements: CR1-R51.1, CR1-R51.2, CR1-R13.1_
    - _Depends on: 16.2_
    - Done when an e2e as owner and as staff passes.
  - [x] 52.2 Members and roles tab with the permission matrix; deliver original task 38 (invites); last-owner guard
    - _Requirements: CR1-R51.2, CR1-R51.3_
    - _Depends on: 52.1, 3.1_
    - Done when the original task's tests pass, and a Postgres test refuses removing the last owner.
  - [x] 52.3 Integrations tab; deliver original task 34 (MCP key revoke); restyle the key display (CR-U07)
    - _Requirements: CR1-R51.2_
    - _Depends on: 52.1_
    - Done when the original task's tests pass and a revoked key is refused by the MCP server.
  - [x] 52.4 AI usage and budget tab; Data and privacy tab (erasure requests, export, retention table, checkpoints,
    key id); Audit log tab (`audit-store.ts`, filters, paging)
    - _Requirements: CR1-R51.2, CR1-R51.3_
    - _Depends on: 52.1, 33.2, 31.1_
    - Done when an e2e filters the audit log and completes an erasure request from the tab.
- [x] 53. Phase E2 gate
  - Verified 2026-12-02: phase E2 gate on branch cr1/e2-admin: unit 1599 of 1599 with Postgres, e2e 416 on three viewports (admin locators fixed and rerun 66 of 66), build, lint, typecheck and every check script.
  - Done when the full local suite passes. Ticks: original 34, 38.

### Phase F. Marketing and judging

- [x] 36. Sample_Data build
  - Verified 2026-12-02: phase F gate on branch cr1/f-showcase: unit 1730 of 1730 with Postgres, e2e 534 on three viewports (528 passed, 6 skipped by design), build, lint, typecheck and every check script.
  - [x] 36.1 `scripts/build-sample.ts` at `prebuild` writing `generated/sample-data.json` (people, facts, sources,
    stalled deal, Venn counts, funnel, sample ledger signed with a fixed sample key, sample MCP answer)
    - _Requirements: CR1-R25.2, CR1-P5_
    - _Depends on: 18.1, 32.1_
    - Done when a unit test rebuilds it and it matches a checked-in snapshot.
- [x] 37. Public routes and showcase
  - Verified 2026-12-02: phase F gate on branch cr1/f-showcase: unit 1730 of 1730 with Postgres, e2e 534 on three viewports (528 passed, 6 skipped by design), build, lint, typecheck and every check script.
  - [x] 37.1 Make `/`, `/trust` and `/lab` public; `/` shows Today to members and the showcase otherwise
    - _Requirements: CR1-R25.1_
    - _Depends on: 36.1_
    - Done when the edge-guard unit tests and an e2e signed in and signed out pass.
  - [x] 37.2 Hero, launch card (persona demo copies), product cycle
    - _Requirements: CR1-R25.3 to CR1-R25.5_
    - _Depends on: 37.1_
    - Done when an e2e starts each persona and lands on its page (the admissions persona waits for phase H).
  - [x] 37.3 Venn
    - _Requirements: CR1-R26.1 to CR1-R26.3_
    - _Depends on: 37.1, 15.3_
    - Done when an e2e opens each region by keyboard and click.
  - [x] 37.4 X-ray curtain
    - _Requirements: CR1-R27.1 to CR1-R27.4_
    - _Depends on: 37.1_
    - Done when an e2e drags, uses the arrow keys, and sees the stacked layout at 360 px and at off.
  - [x] 37.5 Playground (`playground-rules.ts`, browser bundle, text-only output)
    - _Requirements: CR1-R28.1 to CR1-R28.4, CR1-P6_
    - _Depends on: 37.1_
    - Done when unit tests cover the three presets and HTML input, and an e2e sees no network request on run.
  - [x] 37.6 `/trust` page (sample Tamper_Lab, sample Passport, verifier anchor)
    - _Requirements: CR1-R39.5, CR1-R40.2_
    - _Depends on: 37.1, 32.1, 34.1_
    - Done when an e2e runs the sample tamper flow with the database stopped.
- [x] 38. Judge_Tour
  - Verified 2026-12-02: phase F gate on branch cr1/f-showcase: unit 1730 of 1730 with Postgres, e2e 534 on three viewports (528 passed, 6 skipped by design), build, lint, typecheck and every check script.
  - [x] 38.1 `src/platform/judge-tour.ts` and the panel island; demo-copy start on step links; hidden in real
    workspaces
    - _Requirements: CR1-R24.1 to CR1-R24.4_
    - _Depends on: 37.2_
    - Done when an e2e follows all 9 steps from a signed-out start.
- [x] 54. Marketing pages
  - Verified 2026-12-02: phase F gate on branch cr1/f-showcase: unit 1730 of 1730 with Postgres, e2e 534 on three viewports (528 passed, 6 skipped by design), build, lint, typecheck and every check script.
  - [x] 54.1 Showcase nav (Product, How it works, Pricing, Trust, Kiro Lab, "Try the demo"); pricing and how-it-works
    teasers on `/`
    - _Requirements: CR1-R52.1, CR1-R52.6_
    - _Depends on: 37.2_
    - Done when the showcase e2e passes at three viewports.
  - [x] 54.2 `/how-it-works` with the three workflows, step diagrams and demo links
    - _Requirements: CR1-R52.2_
    - _Depends on: 54.1_
    - Done when an e2e follows each step link into a demo copy.
  - [x] 54.3 `/features` with one card per area, each with what it does and does not do
    - _Requirements: CR1-R52.3, CR1-R52.7_
    - _Depends on: 54.1_
    - Done when the e2e passes and `check:copy` covers the route.
  - [x] 54.4 `/pricing` on the views `published_plans` and `published_service_charges` (a read-only public role);
    monthly or yearly switch; limits table; charges list; FAQ; "Pricing is being finalised" with no published plan.
    This needs the plan tables, so it pulls migration 0030 forward from task 61.1
    - _Requirements: CR1-R52.4, CR1-R52.5, CR1-P5_
    - _Depends on: 54.1_
    - Done when e2e tests pass with no published plan and with one published test plan.
- [x] 39. Phase F gate
  - Verified 2026-12-02: phase F gate on branch cr1/f-showcase: unit 1730 of 1730 with Postgres, e2e 534 on three viewports (528 passed, 6 skipped by design), build, lint, typecheck and every check script.
  - Done when the full local suite passes, including the showcase e2e with the database stopped (CR1-P5).

### Phase G. Expo and Kiro

- [x] 40. Expo Mode, recap and standee
  - Verified 2026-12-02: phase G gate on branch cr1/g-expo-lab: unit 1792 of 1792 with Postgres, e2e 568 on three viewports (562 passed, 6 skipped by design; the lab alert locator fixed and rerun 21 of 21), build, lint, typecheck and every check script.
  - [x] 40.1 Migration 0024 (capture timing); Expo Mode restyle to D6 with chips, 48 px tags, network pill (demo
    simulated offline), queue card; HEIC conversion (CR-U05)
    - _Requirements: CR1-R43.1, CR1-R43.2, CR1-R15.1, AC-R29.6_
    - _Depends on: 13.1, 18.1_
    - Done when the Expo e2e passes at 360 px, offline and online, with the HEIC fixture.
  - [x] 40.2 Recap card (`src/views/event-recap.ts`) and the standee QR; "Copy visitor link" copies the booth form
    link (OD-Q = A); capture note edit after sync (CR-U08)
    - _Requirements: CR1-R43.3 to CR1-R43.5, CR1-R15.2, AC-R3.7b_
    - _Depends on: 40.1_
    - Done when unit tests of the stats (including "Not measured yet") and an e2e of the recap pass.
- [ ] 41. Redeploy and owner checks
  - Owner actions:
    - set SSM `DEMO_ENABLED=true`;
    - run `bash scripts/deploy/push-and-deploy.sh <InstanceId>`;
    - confirm `/demo` on the Public_URL;
    - confirm each Kiro MCP server connects.
  - _Requirements: CR1-R11.2, CR1-R10.1_
  - _Depends on: 11, 10.1_
  - Done when the owner confirms.
- [x] 42. Kiro Lab
  - Verified 2026-12-02: phase G gate on branch cr1/g-expo-lab: unit 1792 of 1792 with Postgres, e2e 568 on three viewports (562 passed, 6 skipped by design; the lab alert locator fixed and rerun 21 of 21), build, lint, typecheck and every check script.
  - [x] 42.1 `docs/kiro-usage.md`; `/lab` content with links; phone-frame Expo preview on Sample_Data
    - _Requirements: CR1-R45.1, CR1-R45.4_
    - _Depends on: 37.1, 40.1_
    - Done when the `/lab` e2e passes with the database stopped.
  - [x] 42.2 Token logging (CR-A01: `tokens` as a safe log key, per-model rate from config); `/api/lab/mcp-run` on
    the sample sandbox workspace through the MCP handlers; rate limit
    - _Requirements: CR1-R45.2, CR1-R45.3, AC-R19_
    - _Depends on: 42.1, 1.1_
    - Done when a Postgres test shows a withdrawn person only as `{ "status": "withdrawn" }`, and the e2e runs the
      prompt.
- [x] 43. Phase G gate
  - Verified 2026-12-02: phase G gate on branch cr1/g-expo-lab: unit 1792 of 1792 with Postgres, e2e 568 on three viewports (562 passed, 6 skipped by design; the lab alert locator fixed and rerun 21 of 21), build, lint, typecheck and every check script.
  - Done when the full local suite passes. Ticks: original 21.2.

### Phase H. Minors

- [x] 44. Minors and guardian requests
  - Verified 2026-12-02: phase H gate on branch cr1/h-minors: unit 1834 of 1834 with Postgres (Property 12, 100 iterations), e2e 588 on three viewports (582 passed, 6 skipped by design), build, lint, typecheck and every check script.
  - [x] 44.1 Deliver original task 42 (college fair kind, minor flag in the Consent_Gate, Guardian_Request link);
    migration 0027
    - _Requirements: CR1-R46.1, CR1-R2.3, AC-R12.9, AC-R38_
    - _Depends on: 2.1_
    - Done when the original task's tests pass.
  - [x] 44.2 Wire the "Minor protected" chip, the minor badge, the playground preset and the admissions persona
    - _Requirements: CR1-R46.2_
    - _Depends on: 44.1, 22.1, 37.5, 37.2_
    - Done when an e2e starts the admissions persona and sees the guardian request.
- [x] 45. Phase H gate
  - Verified 2026-12-02: phase H gate on branch cr1/h-minors: unit 1834 of 1834 with Postgres (Property 12, 100 iterations), e2e 588 on three viewports (582 passed, 6 skipped by design), build, lint, typecheck and every check script.
  - Done when the full local suite passes. Ticks: original 42.

### Phase I. Finish

- [x] 46. Command palette
  - Verified 2026-12-02: phase I gate on branch cr1/i-finish: unit 1879 of 1879 with Postgres, e2e 603 on three viewports (597 passed, 6 skipped by design; the two new demo-path steps fixed and rerun 12 of 12), build, lint, typecheck and every check script.
  - [x] 46.1 Ctrl K or Cmd K palette (pages, people, actions), keyboard only
    - _Requirements: CR1-R47.1_
    - _Depends on: 15.2_
    - Done when an e2e opens it, finds a person and jumps there by keyboard.
- [x] 47. Gallery
  - Verified 2026-12-02: phase I gate on branch cr1/i-finish: unit 1879 of 1879 with Postgres, e2e 603 on three viewports (597 passed, 6 skipped by design; the two new demo-path steps fixed and rerun 12 of 12), build, lint, typecheck and every check script.
  - [x] 47.1 `scripts/gallery.ts` over light, dark and Kiroween for every key page including D1 to D6
    - _Requirements: CR1-R48.1, AC-R48.3_
    - _Depends on: 39, 43_
    - Done when the gallery README lists three themes for each page.
- [x] 48. CI, demo-path assertions, docs and dates
  - [x] 48.1 CI on every PR to `main` (checks, Postgres unit tests, build), `npm ci` with cache, infra test job
    - Verified 2026-12-02: ci.yml runs checks, Postgres unit tests, Windows unit tests, the Docker image build, infra tests and the build on every PR to main (OD-D = A). Green on PRs #46, #47, #48 and #49. No ci run was recorded for the phase I PR (#45), so these later PRs stand in for it.
    - _Requirements: CR1-R16.1, AC-R23.1 to AC-R23.12_
    - _Depends on: —_
    - Done when CI is green on the phase I PR.
  - [x] 48.2 Add the Edit, three-source Evidence and "Open in WhatsApp" assertions to demo-path
    - _Requirements: CR1-R16.2, AC-R46.4, AC-R46.5, AC-R46.7_
    - _Depends on: 25.2_
    - Done when demo-path passes locally and on the Public_URL.
  - [x] 48.3 Correct the stale notes, the future dates and the "deadline has passed" statement; update the four docs
    pages; regenerate `docs/task-status.md`
    - _Requirements: CR1-R16.3_
    - _Depends on: —_
    - Done when `check:copy` passes and a reviewer reads the diff.
- [ ] 49. Redeploy and submission checks
  - Owner actions: redeploy; run `demo-path` against `E2E_BASE_URL`; tag `gp-complete` and `submission`; video;
    Devpost.
  - _Depends on: 47, 48_
  - Done when the owner confirms. Ticks: original 32.2.

### Phase J. Extra capture modes

- [x] 50. Badge QR and voice notes
  - [x] 50.1 "Coming soon" chips until built
    - _Requirements: CR1-R44.1_
    - _Depends on: 40.1_
    - Done when an e2e sees both chips disabled with the reason.
  - [x] 50.2 Deliver original task 47 (badge QR reading) and enable its chip
    - _Requirements: CR1-R44.2_
    - _Depends on: 50.1_
    - Done when the original task's tests pass.
  - [x] 50.3 Deliver original task 48 (voice notes) and enable its chip
    - _Requirements: CR1-R44.2_
    - _Depends on: 50.1_
    - Done when the original task's tests pass. Ticks: original 47, 48.

### Phase L. Operator console

- [x] 55. Operator platform tables and role
  - [x] 55.1 Migration 0029 (`operators`, `ops_sessions`, `ops_audit` append-only, `process_heartbeats`, role `ap_ops`);
    extend `check:migration-rls` to fail on any `ap_ops` grant on a workspace table
    - _Requirements: CR1-R53.5, CR1-R53.6, CR1-P12_
    - _Depends on: 1.1_
    - Done when the migration checks pass and a Postgres test shows `ap_ops` refused on `people`.
- [x] 56. Operator sign-in
  - [x] 56.1 `src/ops/totp.ts` (RFC 6238, replay guard) and AES-GCM secret storage
    - _Requirements: CR1-R53.1, CR1-R53.3_
    - _Depends on: —_
    - Done when the RFC test vectors and the replay test pass.
  - [x] 56.2 `npm run ops:add-operator`; `/ops/signin` with the allow-list, optional CIDR list, password, TOTP and
    rate limits; the `ap_ops` cookie rules; zone separation in `middleware.ts`; `noindex`
    - _Requirements: CR1-R53.1 to CR1-R53.4, CR1-R53.7_
    - _Depends on: 55.1, 56.1_
    - Done when e2e tests cover sign-in, a wrong code, an address not on the list, idle timeout, and each zone refusing
      the other's session.
- [x] 57. Heartbeats and health
  - [x] 57.1 Heartbeat writer in each process; `/api/health` reporting Worker and Scheduler (CR-O02)
    - _Requirements: CR1-R54.1_
    - _Depends on: 55.1_
    - Done when a Postgres test with the Clock marks a process down after 90 seconds.
- [x] 58. Definer functions
  - [x] 58.1 Migration 0031 with the functions of `design.md`; result-column allow-list test
    - _Requirements: CR1-R53.6, CR1-P9_
    - _Depends on: 55.1_
    - Done when the CR1-P9 Postgres test passes for every function.
- [x] 59. Operator views
  - [x] 59.1 Health, Jobs, AI spend, Demo copies (with "Run demo purge now"), Flags (read-only)
    - _Requirements: CR1-R54.1 to CR1-R54.5_
    - _Depends on: 56.2, 57.1, 58.1_
    - Done when an e2e opens each tab and queues a purge with one `ops_audit` row.
  - [x] 59.2 Workspaces and Operator audit tabs
    - _Requirements: CR1-R54.6, CR1-R54.7_
    - _Depends on: 59.1_
    - Done when an e2e filters the audit list; the Workspaces tab shows no person data (CR1-P9).
- [x] 60. Phase L gate
  - Done when the full local suite passes, and the deploy docs cover `OPS_DATABASE_URL`, `OPS_ALLOWED_EMAILS`,
    `OPS_ALLOWED_CIDRS` and `OPS_TOTP_KEY` in SSM.

### Phase M. Pricing, limits and costing

- [x] 61. Plan and billing tables
  - [x] 61.1 Migration 0030 (plans and versions, limits, unit costs, service charges, the public views, workspace
    plan, charges, usage counters, plan requests, `ai_usage` columns), with the draft seed plans and charges (pulled
    forward by 54.4 if F runs first)
    - _Requirements: CR1-R55.3, CR1-R58.2, CR1-R57.2_
    - _Depends on: 55.1_
    - Done when the migration and RLS checks pass.
- [x] 62. Plans in `/ops`
  - [x] 62.1 Plans and pricing tab: create, edit (new draft version), publish, retire, order; assign plan through
    `ops_assign_plan`
    - _Requirements: CR1-R55.1, CR1-R55.2, CR1-R55.4_
    - _Depends on: 61.1, 59.2_
    - Done when Postgres tests show a published plan unchanged after an edit, and an e2e assigns a plan.
- [x] 63. Limits
  - [x] 63.1 `src/platform/limits/` (`limitFor`, `count`, `check`, `NEVER_LIMITED_ROUTES`) and the Limits tab
    - _Requirements: CR1-R56.1, CR1-R56.2, CR1-R56.7, CR1-P11_
    - _Depends on: 61.1_
    - Done when unit tests per mode and the rollback test pass.
  - [x] 63.2 Enforcement at the AI Gateway, upload routes, capture sync, invites, event creation, MCP keys and the MCP
    limiter, and the per-workspace API limiter; 80% notices on Today and `/admin`
    - _Requirements: CR1-R56.3 to CR1-R56.6, CR1-P10_
    - _Depends on: 63.1, 52.2, 52.3_
    - Done when e2e tests show a hard refusal message, a soft overage, and every never-limited action working with
      all limits at 0.
  - [x] 63.3 Demo plan for demo copies (16.12 values, all soft except AI tokens, no 80% notices);
    `DEMO_SIGNIN_PER_MINUTE` (default 30); `/lab` limit 30 per minute; Judge_Tour reuses the demo copy
    - _Requirements: CR1-R56.8 to CR1-R56.10_
    - _Depends on: 63.2, 38.1_
    - Done when the e2e runs the tour twice in one copy and once from five copies on one address with no refusal.
- [x] 64. Costing
  - [x] 64.1 Record purpose, model and input and output tokens in `ai_usage`; storage bytes; `src/ops/costing.ts`;
    Unit costs tab; cost, revenue and margin views labelled "Estimate"
    - _Requirements: CR1-R57.1 to CR1-R57.3_
    - _Depends on: 61.1, 42.2, 59.2_
    - Done when the costing unit tests pass with fixed rates and an e2e enters a rate and sees the estimate change.
- [x] 65. Service charges and the owner's view
  - [x] 65.1 Service charges tab and "Add service charge" (`ops_add_charge`, price copied)
    - _Requirements: CR1-R58.1, CR1-R58.3_
    - _Depends on: 61.1, 59.2_
    - Done when a Postgres test shows the price unchanged after the catalogue price changes.
  - [x] 65.2 Plan and usage tab on `/admin` (plan, limit bars, charges, statement estimate); "Request a plan change";
    Plan requests tab in `/ops`
    - _Requirements: CR1-R59.1, CR1-R59.2_
    - _Depends on: 65.1, 63.1, 52.1_
    - Done when an e2e shows a request made by an owner, closed by an operator, with the note seen by the owner.
- [x] 66. Phase M gate
  - Done when the full local suite passes and CI is green.

### Phase K. Before real customers (after the `submission` tag, on `develop`)

- [ ] 51. Remaining SHOULD change requests, one sub-task per criterion of CR1-R50, in this order
  - Delivered by CR-02 (`.kiro/specs/action-potential-cr-02/`, Addendum 02 section 10). Each sub-task is ticked when the
    CR-02 tasks it names pass their gate.
  - [ ] 51.1 CR1-R50.1: pending match (CR-S05)
    - _Requirements: CR1-R50.1_
    - _Depends on: CR-02 W3-C8_
    - Done when CR-02 task W3-C8 passes its gate.
  - [ ] 51.2 CR1-R50.5: sign-up and receipt wording, with original task 36 (CR-S11)
    - _Requirements: CR1-R50.5_
    - _Depends on: CR-02 W1-A2, W1-J2, W3-L8_
    - Done when CR-02 tasks W1-A2, W1-J2, W3-L8 pass their gate.
  - [ ] 51.3 CR1-R50.3: scrypt limit and `Sec-Fetch-Site` (CR-S09)
    - _Requirements: CR1-R50.3_
    - _Depends on: CR-02 W1-A5, W3-A7_
    - Done when CR-02 tasks W1-A5, W3-A7 pass their gate.
  - [ ] 51.4 CR1-R50.4: workspace columns and the ledger lock key (CR-S10)
    - _Requirements: CR1-R50.4_
    - _Depends on: CR-02 W3-L6_
    - Done when CR-02 task W3-L6 passes its gate.
  - [ ] 51.5 CR1-R50.2: a sender named "You" (CR-S08)
    - _Requirements: CR1-R50.2_
    - _Depends on: CR-02 W1-G4_
    - Done when CR-02 task W1-G4 passes its gate.
  - [ ] 51.6 CR1-R50.6: copy check and secret scan roots (CR-S12)
    - _Requirements: CR1-R50.6_
    - _Depends on: CR-02 W3-Z2_
    - Done when CR-02 task W3-Z2 passes its gate.
  - [ ] 51.7 CR1-R50.7: identity lock, scheduler entry point, job priority (CR-D07)
    - _Requirements: CR1-R50.7_
    - _Depends on: CR-02 W3-L2_
    - Done when CR-02 task W3-L2 passes its gate.
  - [ ] 51.8 CR1-R50.8: AI calls outside the job transaction (CR-D08)
    - _Requirements: CR1-R50.8_
    - _Depends on: CR-02 W3-L1_
    - Done when CR-02 task W3-L1 passes its gate.
  - [ ] 51.9 CR1-R50.9: time zone, one owner per sender, matched line, one receipt per channel, nameless cards (CR-D09)
    - _Requirements: CR1-R50.9_
    - _Depends on: CR-02 W1-G1, W3-G7, W2-G5, W1-E5_
    - Done when CR-02 tasks W1-G1, W3-G7, W2-G5, W1-E5 pass their gate.
  - [ ] 51.10 CR1-R50.11: output allowance, model ids, whole-number matching (CR-A02 to CR-A04)
    - _Requirements: CR1-R50.11_
    - _Depends on: CR-02 W3-L4, W1-B2, W1-G4_
    - Done when CR-02 tasks W3-L4, W1-B2, W1-G4 pass their gate.
  - [ ] 51.11 CR1-R50.12: MCP fixes (CR-M01, CR-M02)
    - _Requirements: CR1-R50.12_
    - _Depends on: CR-02 W3-L5_
    - Done when CR-02 task W3-L5 passes its gate.
  - [ ] 51.12 CR1-R50.13: hygiene, owner sizing, steering (CR-U07, CR-O02, CR-O03, CR-Q03)
    - _Requirements: CR1-R50.13_
    - _Depends on: CR-02 W3-L7, W2-J6, W4-01, W0-05_
    - Done when CR-02 tasks W3-L7, W2-J6, W4-01, W0-05 pass their gate.
  - [ ] 51.13 CR1-R50.10: the presigned S3 path, before the first real customer (CR-D10)
    - _Requirements: CR1-R50.10_
    - _Depends on: CR-02 W3-L3_
    - Done when CR-02 task W3-L3 passes its gate.
  - _Depends on: 49_
  - Done when each criterion has a passing test or an owner confirmation, and CI is green.
