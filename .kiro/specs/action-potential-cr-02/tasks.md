# Implementation Plan: Change Request 02

## Overview

This plan builds `requirements.md` and `design.md` in this folder. Its source is `PRD/ActionPotential-prd-addendum-02.md`.
It adds to the original and CR-01 plans and does not change them, except that CR-01 task 51 is split into checkboxes
51.1 to 51.13, ticked when the CR-02 tasks named there pass their gate.

**Order of work.** Five waves, each closed by a gate:

- Wave 0: contracts and a green baseline (Z0 alone), gate G0;
- Wave 1: Priority 1, bugs and loop breaks (10 zones in parallel; ZH and ZL start later), gate G1;
- Wave 2: Priority 2 and 3, features, journeys and one shell (parallel), gate G2;
- Wave 3: hardening and the long tail (ZL joins), gate G3;
- Wave 4: release, gate G4.

**86 tasks:** W0 8, W1 29, W2 31, W3 15, W4 3. 22 are marked ▶ video. Wave 5 adds the pre-submission fixes, one task per fix.

**Conventions:**

- A task id is `W<wave>-<zone letter><n>`; the zone letter is the owning zone (design, "Zones"). Z0 tasks use the
  wave's own number (`W0-01`) or `Z` (`W2-Z1`).
- Every task lists its zone and size (S, M, L), its sources, the files it owns, `_Requirements:_`, `_Depends on:_`,
  its zone check and a "Done when" line.
- A zone runs only its task's zone check while building. The full suite runs once at each gate (design, "Gates").
- One branch per zone per wave, `cr2/w<wave>-z<letter>`, merged by Z0 into `cr2/integration` in the order ZJ, ZA, ZB,
  ZD, ZF, ZC, ZE, ZG, ZI, ZH, ZK, ZL. After a gate, integration merges to `main` before the `submission` tag and to
  `develop` after it (D9).
- A task that needs an open decision follows the recommended default (requirements, "Decisions assumed").
- `docs/task-status.md` is regenerated at the end of each wave.

## Tasks

### Wave 0. Contracts and a green baseline (Z0 alone)

- [x] W0-01 Baseline on a fresh clone
  - Verified 2026-12-03: baseline run 47060106620 on main ae58db8 timed (docs/build-log.md); gate G0 run 47067654927 on cr2/w0-build green in every job, e2e included (desktop-1440 18 m, mobile-360 15 m, narrow-320 18 m).
  - Zone: Z0 · Size: S · Source: Gate G0
  - Files: none (read only)
  - _Requirements: CR2-R1.1_
  - _Depends on: —_
  - Zone check: push the baseline branch and read CI.
  - Done when full CI is green on the baseline branch except the known mobile-360 test, and the time of each job is
    recorded.
- [x] W0-02 Fix the mobile-360 card X-ray reticle (red CI job)
  - Verified 2026-12-03 on branch cr2/w0-build: both reticle specs (stitch-board, card-review) read the two boxes in one frame; card-xray.tsx sets its remembered box in an effect; 4 to 5 repeated runs pass at 320, 360 and 1440 px.
  - Zone: Z0 (borrows the file from ZK for Wave 0) · Size: M · Source: B1; LM-06 (card X-ray setState)
  - Files: `components/cards/card-xray.tsx`
  - _Requirements: CR2-R1.2_
  - _Depends on: —_
  - Zone check: `npx playwright test tests/e2e/stitch-board.spec.ts --project=mobile-360 --trace off`
  - Done when at 360 px the outline moves down to the focused field (the test expects more than 5 px; CI got −495 and
    −554), and `setLast` has moved out of render into an effect or derived state.
- [x] W0-03 Write every contract with `NotBuilt` stubs
  - Verified 2026-12-03 on branch cr2/w0-build: ten contract files listed in `src/platform/contracts.ts`, `tests/unit/cr2-contracts.test.ts` (every stub throws NotBuilt with its zone); `SIGNUP_OPEN` read from config by /pricing.
  - Zone: Z0 · Size: M · Source: contracts before agents
  - Files: the ten contract files of the design, `src/platform/contracts.ts` (`NotBuilt`), `SIGNUP_OPEN` in
    `src/platform/config`, `.env.example`, `infra/parameters.json`
  - _Requirements: CR2-R2.1, CR2-R2.2, CR2-R2.3, CR2-R2.4, CR2-R2.5, CR2-R2.6, CR2-R2.7, CR2-R2.8, CR2-R2.9,
    CR2-R2.10, CR2-R2.11_
  - _Depends on: W0-01_
  - Zone check: `npm run typecheck`
  - Done when each contract compiles, exports its types, throws `NotBuilt`, and has a one-line comment naming its
    implementing zone; `SIGNUP_OPEN` is read from config.
- [x] W0-04 Reserve migration numbers and the RLS checklist
  - Verified 2026-12-03 on branch cr2/w0: design.md "Migration slots" (0037 to 0046 by zone, 0047 to 0049 spare) and the agent brief carry the RLS and twice-applied rules.
  - Zone: Z0 · Size: S · Source: collision guard
  - Files: design, "Migration slots"
  - _Requirements: CR2-R3.1, CR2-R3.2_
  - _Depends on: —_
  - Zone check: —
  - Done when every zone knows its file name, and the `check:migrations` rules (RLS on every new table, applied twice)
    are in the agent brief.
- [x] W0-05 Add the CR-02 spec so every new id exists before builders start
  - Verified 2026-12-03 on branch cr2/w0: spec:sync reports all three specs with no uncovered CR-02 criterion (`tests/unit/spec-sync.test.ts` pins 86 tasks and 22 ▶ video); task-status has a CR-02 section; CR-01 task 51 has 51.1 to 51.13; tech, structure, product and build-workflow steering updated.
  - Zone: Z0 · Size: M · Source: LM-10; ACT-06; CR1-R50.13 (CR-Q03)
  - Files: `.kiro/specs/action-potential-cr-02/{requirements,design,tasks}.md`, `.kiro/steering/{tech,structure,product,build-workflow}.md`,
    `scripts/spec-sync.ts`, `scripts/task-status.ts`, `docs/task-status.md`, CR-01 `tasks.md` task 51
  - _Requirements: CR2-R4.1, CR2-R4.2, CR2-R4.3, CR2-R4.4, CR2-R4.5_
  - _Depends on: —_
  - Zone check: `npm run spec:sync`; `node --experimental-strip-types scripts/task-status.ts --check`
  - Done when every task id has a requirement id; `spec:sync` scans AC, CR1 and CR2 ids; task 51's bullets are
    checkboxes; steering names the real stack.
- [x] W0-06 Navigation, deep links and the judge tour
  - Verified 2026-12-03 on branch cr2/w0-build: `CAMPAIGNS_IN_NAV` hides /campaigns; two deep links allowed; step 8 pinned; tests in shell-chrome, demo-next and judge-tour.
  - Zone: Z0 · Size: S · Source: UX-route items; LM-07; B8
  - Files: `components/nav-model.ts`, `src/views/demo-next.ts`, `src/platform/judge-tour.ts`
  - _Requirements: CR2-R5.1, CR2-R5.2, CR2-R5.3_
  - _Depends on: —_
  - Zone check: `node --experimental-strip-types --test tests/unit/demo-next*.test.ts tests/unit/judge-tour*.test.ts`
  - Done when `/campaigns` is in the nav (hidden until ZH ships); `/admin?tab=integrations` and
    `/trust#trust-passport-h` are allowed; tour step 8 keeps `/consent#passport-wallet`.
- [x] W0-07 V1 page wrapper for the shell migration
  - Verified 2026-12-03 on branch cr2/w0-build: `AppPage` and `styles/shell.css`; a scratch /review conversion (reverted) matched the /pipeline head and passed axe in four themes at three widths.
  - Zone: Z0 · Size: M · Source: UX-1 (visual split); WIN-05 (part)
  - Files: `components/shell/app-page.tsx`, `styles/shell.css`
  - _Requirements: CR2-R6.1, CR2-R6.2_
  - _Depends on: —_
  - Zone check: axe in four themes on the scratch page
  - Done when one wrapper renders V1 chrome for any page, and `/review` converted on a scratch branch looks like
    `/pipeline` in all four themes.
- [x] W0-08 Agent brief and branch rules
  - Verified 2026-12-03 on branch cr2/w0: design.md "Agent brief" holds the principles, working rules, JSON report shape, the zone prompt template and Z0 duties; branches `cr2/w<wave>-z<letter>`.
  - Zone: Z0 · Size: S · Source: build method
  - Files: design, "Agent brief"
  - _Requirements: CR2-R7.1, CR2-R7.2_
  - _Depends on: —_
  - Zone check: —
  - Done when the brief gives one branch per zone per wave (`cr2/w1-za` …), zones never edit outside Owns, and
    requests go in the JSON report.

### Wave 1. Priority 1: bugs and loop breaks (parallel)

- [x] W1-A1 Rate limit answers 429, not "session ended"
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZA · Size: S · Source: Loop D BREAK 3; LM-01; ACT-01
  - Files: `app/api/palette/route.ts`
  - _Requirements: CR2-R8.1_
  - _Depends on: G0_
  - Zone check: `node --experimental-strip-types --test tests/unit/palette*.test.ts`; e2e `palette.spec.ts`
  - Done when a limited `requireSession` makes the route return `apiLimitResponse` (429 and `Retry-After`), and signed
    out still returns 401.
- [x] W1-A2 One sign-up rule everywhere
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZA · Size: S · Source: Loop D BREAK 1; persona 6; CR1-R50.5; B3 · Decision: D5
  - Files: `src/views/pricing.ts`, `app/signup/**`, `app/api/auth/signup/route.ts`, `app/signin/page.tsx`
  - _Requirements: CR2-R8.2_
  - _Depends on: W0-03_
  - Zone check: unit auth handlers; e2e `auth.spec.ts`
  - Done when, with `SIGNUP_OPEN` off, `/signup` shows a closed notice, the API refuses and `/signin` hides "Create an
    account"; with it on, all three agree.
- [x] W1-A3 Public pages render without JavaScript
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZA · Size: S · Source: persona 6; LM-05; B7
  - Files: `app/loading.tsx` (removed), NEW `loading.tsx` in signed-in route folders that lack one
  - _Requirements: CR2-R8.3_
  - _Depends on: G0_
  - Zone check: e2e `showcase.spec.ts` with `javaScriptEnabled: false`
  - Done when `/` and `/pricing` with JavaScript off show real content, not "Loading…", and signed-in routes still
    show skeletons.
- [x] W1-A4 Rate-limited form posts return to the page they came from
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZA · Size: S · Source: LM-08
  - Files: `src/api-limit.ts`
  - _Requirements: CR2-R8.4_
  - _Depends on: G0_
  - Zone check: `node --experimental-strip-types --test tests/unit/api-limit*.test.ts`
  - Done when the redirect uses the request's own path (`x-ap-path`) with `?error=`, never `/`.
- [x] W1-A5 CSRF: accept `Sec-Fetch-Site: same-origin` when Origin is null
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZA · Size: S · Source: CR1-R50.3 (CSRF half)
  - Files: `src/platform/auth/handlers.ts` (`isSameOrigin`)
  - _Requirements: CR2-R8.5_
  - _Depends on: G0_
  - Zone check: unit handlers
  - Done when a same-origin POST with `Origin: null` and `Sec-Fetch-Site: same-origin` passes and a cross-site one
    still fails.
- [x] W1-B1 Split "Open in WhatsApp or mail" from "I sent it" ▶ video
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZB · Size: M · Source: Loop A BREAK 3; ACT-09 (part) · Decision: D6
  - Files: `src/modules/drafts/index.ts`, `src/modules/outcomes/**`, `app/approvals/page.tsx`, `src/views/approvals.ts`,
    `0038_draft_origin_sent.sql`
  - _Requirements: CR2-R9.1, CR2-R9.2, CR2-P7_
  - _Depends on: W0-03_
  - Zone check: unit drafts and outcomes; e2e `approvals-outcomes.spec.ts`
  - Done when Open keeps the consent check and records `handed_over`, and reminders, Today counts and Outcomes treat a
    draft as sent only after "I sent it" (`sent_confirmed_at`).
- [x] W1-B2 Number check accepts the business's own numbers and matches whole numbers
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZB · Size: M · Source: Loop A BREAK 2; persona 1; CR1-R50.11 (CR-A04)
  - Files: `src/modules/drafts/index.ts` (`checkNumbers`), `src/platform/ai-gateway/draft-guard.ts`,
    `components/approvals/number-check.tsx`
  - _Requirements: CR2-R9.3, CR2-P3_
  - _Depends on: W0-03_
  - Zone check: unit draft-guard and drafts; property test for whole-number matching
  - Done when numbers in `ownIdentifiers` pass (the stub returns empty lists until W2-J6), "500" no longer matches
    inside "15000", Indian digits are normalised, and everything else still fails closed with the same message.
- [x] W1-B3 Implement `composeDraft` for all five purposes
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZB · Size: M · Source: Loop B BREAK 1; persona 2 (foundation)
  - Files: `src/modules/drafts/**` behind `src/modules/drafts/contracts.ts`; caller changes as requests to ZE, ZC, ZK
  - _Requirements: CR2-R9.4, CR2-R9.5, CR2-P1, CR2-P2_
  - _Depends on: W0-03_
  - Zone check: unit drafts (one test per purpose, allowed and blocked)
  - Done when `composeDraft` works for `follow_up`, `marketing_email`, `marketing_whatsapp`, `event_updates` and
    `admissions_updates`, each runs the gate for its own purpose, and existing callers keep working.
- [x] W1-C1 One stage vocabulary
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZC · Size: S · Source: UX-2
  - Files: `src/modules/pipeline/board.ts`, `src/views/people.ts`
  - _Requirements: CR2-R10.1_
  - _Depends on: G0_
  - Zone check: unit board and people; e2e `people-pipeline.spec.ts`
  - Done when People and Pipeline read one label map, "Handed over or Won" reads "Won", and Negotiating shows as its
    own label in both places (the column may still group it under Quoted, with the badge visible).
- [x] W1-C2 Revival naming and breadcrumb
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZC · Size: S · Source: UX-3
  - Files: `src/views/deal-autopsy.ts`, `app/revival/**`
  - _Requirements: CR2-R10.2_
  - _Depends on: G0_
  - Zone check: unit deal-autopsy
  - Done when nav and headings say Revival and the autopsy reads "Revival › Deal autopsy", with "Resurrection" kept
    only as a Kiroween kicker.
- [x] W1-C3 Revival says which AI budget ran out and when it resets
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZC · Size: S · Source: LM-03 (UI half)
  - Files: `src/views/revival.ts`
  - _Requirements: CR2-R10.3_
  - _Depends on: W0-03 (`BudgetRefusal`), W1-J3_
  - Zone check: unit revival view
  - Done when the daily, plan-day and plan-month limits each get their own sentence with the reset date.
- [x] W1-D1 Reminders: many per person (data and service)
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZD · Size: M · Source: Loop B BREAK 2; persona 1
  - Files: `0037_reminders.sql`, `src/modules/next-action/**`
  - _Requirements: CR2-R11.1, CR2-R11.2, CR2-P13_
  - _Depends on: W0-03_
  - Zone check: `npm run check:migrations`; unit and Postgres tests for reminders
  - Done when a person can hold several open reminders, the engine's single next action is unchanged, and the new
    table has RLS.
- [x] W1-E1 Expo Mode: no silent "Not asked" saves ▶ video
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZE · Size: M · Source: persona 3; Loop A; B5
  - Files: `components/expo-capture.tsx`, `src/views/event*.ts`, `app/events/[id]/page.tsx`
  - _Requirements: CR2-R12.1_
  - _Depends on: G0_
  - Zone check: e2e `expo.spec.ts`, `capture-modes.spec.ts`
  - Done when saving needs a consent choice or shows "No follow-up will be drafted. Ask now" with the visitor QR one tap
    away, and the event page counts not-asked captures with an "Ask via QR" action.
- [x] W1-E2 Installed app opens offline
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZE · Size: S · Source: Loop E BREAK 1; persona 3
  - Files: `src/platform/expo/sw.ts`
  - _Requirements: CR2-R12.2_
  - _Depends on: G0_
  - Zone check: e2e `expo.spec.ts` offline case
  - Done when `start_url` `/events` and the event list are cached, and an offline launch shows the list and links into
    cached capture screens.
- [x] W1-E3 Visible banner when sync is signed out or the server is busy
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZE · Size: S · Source: persona 3
  - Files: `components/expo-capture.tsx`
  - _Requirements: CR2-R12.3_
  - _Depends on: G0_
  - Zone check: e2e `expo.spec.ts`
  - Done when 401 shows "Sign in again to sync N cards" with a sign-in link that returns to the capture page, 503 shows
    "Will retry", and nothing is lost.
- [x] W1-E4 Voice audio survives a failed transcription
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZE · Size: S · Source: Loop E BREAK 2; LM-04; ACT-04
  - Files: `src/modules/capture/voice.ts`, `src/modules/capture/voice-pg-store.ts`
  - _Requirements: CR2-R12.4_
  - _Depends on: G0_
  - Zone check: unit voice with a throwing save
  - Done when audio is deleted only after the outcome is saved and committed, and a thrown error leaves the audio for a
    retry (an autocommit client, if needed, is a request to ZL).
- [x] W1-E5 Nameless cards and blurry minors go to review instead of vanishing
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZE · Size: M · Source: Loop C BREAK 1; persona 5; CR1-R50.9 (one receipt per channel, nameless cards)
  - Files: `src/modules/capture/index.ts`
  - _Requirements: CR2-R12.5, CR2-P5_
  - _Depends on: G0_
  - Zone check: unit capture
  - Done when a capture with no readable name is kept for review (a minor keeps no contact field, only the photo until
    reviewed, then deleted), and a card with phone and email records a basis per channel.
- [x] W1-F1 Visitor QR submissions create drafts ▶ video
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZF · Size: M · Source: Loop A BREAK 1; PLUG-02 (part)
  - Files: `src/views/public-consent.ts` (`submitVisitor`)
  - _Requirements: CR2-R13.1_
  - _Depends on: W1-B3 (built against the contract; ZB merges first)_
  - Zone check: unit public-consent; e2e `public-consent.spec.ts`
  - Done when each purpose the visitor ticked yields at most one waiting draft through `composeDraft` (`follow_up`
    first) and nothing is sent.
- [x] W1-F2 Guardian link share buttons
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZF · Size: S · Source: Loop C BREAK 2; persona 5
  - Files: `app/c/g/[token]/page.tsx`, `components/guardian/**`
  - _Requirements: CR2-R13.2_
  - _Depends on: G0_
  - Zone check: e2e `minors.spec.ts`
  - Done when a WhatsApp share button (`wa.me` with prefilled text) and a QR of the link sit beside Copy, and the App
    still sends nothing.
- [x] W1-G1 WhatsApp times use the workspace time zone
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZG · Size: S · Source: persona 4; CR1-R50.9; B6
  - Files: `src/modules/imports/index.ts`
  - _Requirements: CR2-R14.1_
  - _Depends on: G0_
  - Zone check: unit imports with an IST fixture
  - Done when times are read in the workspace time zone (default Asia/Kolkata), stored instants are correct UTC, and
    existing imports are shown correctly.
- [x] W1-G2 Saved-name chats ask for the phone number
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZG · Size: M · Source: persona 4
  - Files: `src/modules/imports/conversation.ts`, `src/views/import-flows.ts`, `app/imports/[id]/page.tsx`
  - _Requirements: CR2-R14.2_
  - _Depends on: G0_
  - Zone check: unit conversation; e2e `imports.spec.ts`
  - Done when, for another person with no phone or email, the result asks for one inline, and entering it records the
    contact and unblocks the follow-up.
- [x] W1-G3 Import status refreshes by itself
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZG · Size: S · Source: persona 4
  - Files: `app/imports/[id]/page.tsx`
  - _Requirements: CR2-R14.3_
  - _Depends on: G0_
  - Zone check: e2e `imports.spec.ts`
  - Done when the page refreshes every 3 seconds while in progress (meta refresh with JavaScript off) and "Check again"
    stays.
- [x] W1-G4 Literal "You" sender handled the same in parser and prompt
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZG · Size: S · Source: CR1-R50.2 (CR-S08); CR-A04 (prompt wording)
  - Files: `src/modules/imports/index.ts`, `src/modules/imports/conversation.ts`, `prompts/chat_extract/prompt.md`
  - _Requirements: CR2-R14.4_
  - _Depends on: G0_
  - Zone check: unit conversation; `npm run redteam`
  - Done when "You" and "me" are treated the same, a contact's line or name "You" cannot pose as the user, and the
    red-team set passes.
- [x] W1-I1 Passport wallet on `/consent` (fixes tour step 8) ▶ video
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZI · Size: S · Source: persona 6; LM-07; B2
  - Files: `app/consent/page.tsx`, `components/trust/passport.tsx`
  - _Requirements: CR2-R15.1_
  - _Depends on: G0_
  - Zone check: e2e `consent.spec.ts`, `trust.spec.ts`
  - Done when `/consent` renders the wallet with id `passport-wallet` for the signed-in workspace and tour step 8
    lands on it.
- [x] W1-J1 Rupee sign and Phase M audit labels
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZJ · Size: S · Source: UX-4; LM-09
  - Files: `src/views/ops-flags.ts`, `src/views/admin-ai-usage.ts`, `src/views/ops-audit.ts`, `app/ops/audit/page.tsx`
  - _Requirements: CR2-R16.1_
  - _Depends on: G0_
  - Zone check: unit ops and admin views
  - Done when "Rs " becomes "₹", `plan.*`, `limit.*`, `charge.*`, `unit_cost.*` and `plan_request.*` have labels and
    targets, costing dead code is removed and the yearly price is honoured.
- [x] W1-J2 Admin plan copy matches the sign-up rule
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZJ · Size: S · Source: Loop D BREAK 1 (copy)
  - Files: `src/views/admin-plan.ts`
  - _Requirements: CR2-R16.2_
  - _Depends on: W0-03 (`SIGNUP_OPEN`), W1-A2_
  - Zone check: unit admin-plan
  - Done when the copy follows `SIGNUP_OPEN` (no "sign up" prompt when sign-up is closed).
- [x] W1-J3 Typed AI budget refusals
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZJ · Size: S · Source: LM-03 (data half)
  - Files: `src/platform/ai-gateway/budget-store.ts`
  - _Requirements: CR2-R16.3_
  - _Depends on: W0-03 (`BudgetRefusal`)_
  - Zone check: unit budget-store
  - Done when `reserve()` returns which limit refused and when it resets, instead of `false`.
- [x] W1-K1 One tap count in all copy
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZK · Size: S · Source: UX-4
  - Files: `src/views/marketing.ts`, `src/views/showcase.ts`
  - _Requirements: CR2-R17.1_
  - _Depends on: G0_
  - Zone check: `npm run check:copy`; unit marketing
  - Done when the real taps on the capture screen are counted and that number is used everywhere (the limit is three).
- [x] W1-K2 Showcase curtain slider usable on phones and with motion off
  - Verified 2026-12-03, Wave 1 gate on cr2/integration: unit 2435 of 2435 with Postgres; local e2e desktop-1440 (10 failures fixed, failed specs rerun green), mobile-360 235 passed, narrow-320 235 passed; lint, typecheck, build and every check script.
  - Zone: ZK · Size: S · Source: persona 6; LM-06; CR1-R27.3
  - Files: `styles/pages/showcase-islands.css`, `components/showcase/xray-curtain.tsx`
  - _Requirements: CR2-R17.2_
  - _Depends on: G0_
  - Zone check: e2e `showcase-islands.spec.ts` at 360 and 320
  - Done when the range input stays visible and keyboard usable below 640 px and with motion off (the handle and
    divider may still hide).

### Wave 2. Priority 2 and 3: features, journeys, one shell (parallel)

- [x] W2-A6 Password reset
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZA · Size: M · Source: persona 1 · Decision: D1 (owner: email, with placeholders)
  - Files: `app/signin/**`, NEW `app/reset/**`, `src/platform/auth/**`, `src/platform/account-mail/**`,
    `0043_password_reset.sql`; the `/admin` and `/ops` buttons as requests to ZJ
  - _Requirements: CR2-R18.1, CR2-R18.2, CR2-R18.3, CR2-R18.4_
  - _Depends on: W0-03_
  - Zone check: unit auth and account mail; e2e `auth.spec.ts` and NEW `password-reset.spec.ts`
  - Done when "Forgot password" mails a one-time link through the account mail port (the placeholder sender's refusal
    shows the "not set up" words; the Simulator outbox carries it in tests and demo copies), owner-issued and
    operator-issued links work, and links are single use, hashed, expire after 30 minutes and are audited.
- [x] W2-B4 Manual draft composer component ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZB · Size: M · Source: PLUG-01; persona 1
  - Files: NEW `components/approvals/composer.tsx`, `src/modules/drafts/**`
  - _Requirements: CR2-R19.1_
  - _Depends on: W1-B3_
  - Zone check: unit composer view; e2e `approvals.spec.ts`
  - Done when the composer offers purpose (only consented purposes enabled, with the reason for the others), channel and
    text, checks numbers live, and saves a waiting draft; ZC mounts it on the person page.
- [x] W2-B5 "I sent it · remind me on …" with a date picker
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZB · Size: S · Source: persona 1; PLUG-03 (part)
  - Files: `src/modules/outcomes/pg-store.ts`, `app/approvals/**`
  - _Requirements: CR2-R19.2_
  - _Depends on: W1-D1, W1-B1_
  - Zone check: e2e `approvals-outcomes.spec.ts`
  - Done when the fixed 3 days is replaced by 1, 3 or 7 days or a date, and a reminder is created through
    `scheduleReminder`.
- [x] W2-B6 Approval desk on the V1 shell, with keyboard shortcuts ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZB · Size: M · Source: UX-1; WIN-05 (part); PRD F8 P1
  - Files: `app/approvals/**`, `components/approvals/**`
  - _Requirements: CR2-R19.3, CR2-R32.6_
  - _Depends on: W0-07_
  - Zone check: `a11y.spec.ts`; `approvals.spec.ts`
  - Done when the desk uses `AppPage`, and J and K move, A approves, E edits and S skips, with a visible shortcut hint
    and no conflict with screen readers.
- [x] W2-C4 Quick lead drawer everywhere (and from the palette) ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZC · Size: L · Source: PLUG-01; persona 1; ACT-07
  - Files: NEW `components/quick-lead/**`, NEW `app/api/people/new/**`, `src/modules/people/**`; mounts on Today (request
    to ZD) and in the palette (request to ZA)
  - _Requirements: CR2-R20.1, CR2-R20.2, CR2-R20.3, CR2-P8_
  - _Depends on: W1-B3_
  - Zone check: unit people and identity; e2e NEW `quick-lead.spec.ts` (three widths, axe)
  - Done when the drawer takes name, phone or email, organisation, quote in ₹, note, consent method and an optional
    "draft a follow-up now", possible duplicates go to `/review`, and a lead takes under 20 seconds by keyboard.
- [x] W2-C5 Person page actions ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZC · Size: M · Source: PLUG-01; personas 1 and 5
  - Files: `app/people/[id]/**`
  - _Requirements: CR2-R20.4_
  - _Depends on: W2-B4, W2-D2_
  - Zone check: e2e `people-pipeline.spec.ts`
  - Done when the person page offers Draft message (the composer), Add reminder (ZD's form), Edit deal value, and for a
    guardian-confirmed minor "Draft admissions update".
- [x] W2-C6 People, person, review and revival pages on the V1 shell
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZC · Size: M · Source: UX-1; WIN-05
  - Files: `app/people/**`, `app/review/**`, `app/revival/**`
  - _Requirements: CR2-R20.5, CR2-R32.6_
  - _Depends on: W0-07, W2-C4_
  - Zone check: `a11y.spec.ts`
  - Done when every page in the zone uses `AppPage`, and empty states offer "Add a person" as well as import.
- [x] W2-D2 Reminders on Today and the person page ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZD · Size: M · Source: persona 1; PLUG-03
  - Files: `src/views/today.ts`, `components/today/**`, NEW `components/today/reminder-form.tsx`
  - _Requirements: CR2-R21.1_
  - _Depends on: W1-D1_
  - Zone check: unit today; e2e `today.spec.ts`
  - Done when Today lists every due reminder with Done and Snooze (1 day, 3 days, a date), overdue first, and the form
    component is exported for ZC.
- [x] W2-D3 Calendar files
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZD · Size: S · Source: PLUG-03 (a)
  - Files: NEW `app/api/reminders/[id]/ics/route.ts`, NEW `app/api/reminders/week.ics/route.ts`
  - _Requirements: CR2-R21.2_
  - _Depends on: W1-D1_
  - Zone check: unit ics generator (validated by parsing the output)
  - Done when valid RFC 5545 files are served for one reminder or the next 7 days, with names only and no phone or
    email.
- [x] W2-D4 Opt-in morning brief
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZD · Size: M · Source: PLUG-03 (b) · Decision: D3
  - Files: `src/modules/scheduler-jobs/**`, `app/api/reminders/**`; the settings field as a request to ZJ
  - _Requirements: CR2-R21.3, CR2-R21.4, CR2-P12_
  - _Depends on: W1-D1_
  - Zone check: unit job and SSRF guard
  - Done when the owner turns it on with an HTTPS webhook (Slack, Discord or Zapier format) and a time, the brief lists
    counts and first names only, the SSRF guard refuses private addresses, and failures are logged and retried at most 3
    times.
- [x] W2-E6 Card batch upload (PRD P0, AC-R4) ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZE · Size: L · Source: PRD task 5.2; original task 37
  - Files: NEW `app/events/[id]/cards/**`, `src/modules/cards/**`, `0044_card_batches.sql`; the demo action as a request
    to ZK
  - _Requirements: CR2-R22.1, CR2-R22.2_
  - _Depends on: W0-03_
  - Zone check: unit cards; e2e `card-review.spec.ts`
  - Done when up to 200 images upload, the estimated AI cost is shown and confirmed first (zero in Sandbox_Mode), each
    card goes to the existing review, `card_given` is recorded only when the user confirms, and "Upload 12 sample cards"
    works in a demo copy.
- [x] W2-E7 Booth handshake QR (WIN-01) ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZE · Size: M · Source: WIN-01; persona 3
  - Files: `components/expo-capture.tsx`, NEW `components/expo/handshake-qr.tsx`, NEW
    `app/api/captures/[id]/handshake/route.ts` (ZE) and `app/c/e/[eventToken]/contact/route.ts` (public vCard, ZF path)
  - _Requirements: CR2-R23.1_
  - _Depends on: W1-E1, W2-F4_
  - Zone check: e2e `expo.spec.ts` at 360 with two browser contexts
  - Done when, after a not-asked capture, a full-screen QR opens `/c/e/<event>?capture=<token>`, the visitor gets the
    rep's vCard and a one-tap consent form, and on submit the capture gains a signed receipt and a draft.
- [x] W2-E8 Event recap with staff attribution
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZE · Size: M · Source: persona 2; original task 54
  - Files: `src/views/event-recap.ts`, `app/events/[id]/**`
  - _Requirements: CR2-R24.1_
  - _Depends on: G1_
  - Zone check: unit event-recap; e2e `expo-recap.spec.ts`
  - Done when the recap shows, per staff member, captures, consent rate and drafts approved, plus the event's quoted
    pipeline, to the owner only.
- [x] W2-E9 Events, capture and card pages on the V1 shell
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZE · Size: M · Source: UX-1; WIN-05
  - Files: `app/events/**`, `app/capture/**`, `app/captures/**`
  - _Requirements: CR2-R32.1, CR2-R32.6_
  - _Depends on: W0-07_
  - Zone check: `a11y.spec.ts` at three widths
  - Done when every page in the zone uses `AppPage` and the capture screen keeps its phone-first layout.
- [x] W2-F3 Guardian confirmation ends in a deliverable draft ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZF · Size: M · Source: Loop C BREAK 3; PLUG-02; parked H/44.1 · Decision: D4
  - Files: `src/modules/guardian/**`, `0041_guardian_handover.sql`
  - _Requirements: CR2-R25.1, CR2-R25.2, CR2-P5_
  - _Depends on: W1-B3_
  - Zone check: unit guardian; e2e `minors.spec.ts`
  - Done when, after a guardian confirms, an `admissions_updates` draft addressed to the guardian's contact waits on the
    desk, hand-over opens WhatsApp or mail to the guardian, and revival stays blocked.
- [x] W2-F4 Capture-linked consent from the handshake QR ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZF · Size: M · Source: WIN-01 (consent side)
  - Files: `src/views/public-consent.ts`, `app/c/e/**`
  - _Requirements: CR2-R23.2, CR2-R23.3, CR2-P6_
  - _Depends on: W1-F1_
  - Zone check: unit public-consent
  - Done when `?capture=<token>` links the form to the capture, submitting records the visitor's own basis on that
    person and calls `composeDraft`, and a used or expired token falls back to the plain booth form.
- [x] W2-F5 Public consent and guardian pages on the V1 public style
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZF · Size: S · Source: UX-1
  - Files: `app/c/e/**`, `app/c/g/**`
  - _Requirements: CR2-R32.2, CR2-R32.6_
  - _Depends on: W0-07_
  - Zone check: `a11y.spec.ts`
  - Done when the pages use the same tokens and type as `/trust`, are readable at 320 px and are axe clean.
- [x] W2-G5 Paste-and-stitch backend (WIN-02) ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZG · Size: M · Source: WIN-02; CR1-R50.9 (store and quote the matched line)
  - Files: `src/modules/imports/**` (`importSnippet`)
  - _Requirements: CR2-R26.1, CR2-R26.2_
  - _Depends on: W0-03_
  - Zone check: unit imports; `npm run redteam`
  - Done when pasted text (up to 20 kB) runs the normal pipeline with each fact quoting its matched line, and the result
    links to the stitched person and any draft.
- [x] W2-G6 Imports pages on the V1 shell
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZG · Size: M · Source: UX-1; WIN-05
  - Files: `app/imports/**`
  - _Requirements: CR2-R32.3, CR2-R32.6_
  - _Depends on: W0-07_
  - Zone check: `a11y.spec.ts`
  - Done when the list, new and result pages use `AppPage`.
- [x] W2-H1 Audience builder (`/campaigns`) ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZH · Size: L · Source: PLUG-04; persona 2; Loop B BREAK 3
  - Files: NEW `app/campaigns/**`, NEW `src/modules/campaigns/**`, `0039_campaigns.sql`
  - _Requirements: CR2-R27.1, CR2-P4_
  - _Depends on: W0-03, W1-B3_
  - Zone check: unit campaigns; Postgres tests; e2e NEW `campaigns.spec.ts`
  - Done when the owner filters by event, tag, stage, purpose and channel and sees live counts such as "28 eligible · 4
    no marketing opt-in · 2 withdrawn" from `eligibleAudience`.
- [x] W2-H2 Wave composer and launch queue ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZH · Size: L · Source: PLUG-04
  - Files: `src/modules/campaigns/**`, NEW `app/campaigns/[id]/**`
  - _Requirements: CR2-R27.2, CR2-R27.3_
  - _Depends on: W2-H1, W1-B1_
  - Zone check: unit and e2e `campaigns.spec.ts`
  - Done when one template becomes one waiting draft per eligible person through `composeDraft` (with a withdraw link),
    drafts appear on the desk filtered by campaign, and progress shows per wave.
- [x] W2-H3 CSV exports
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZH · Size: M · Source: persona 2; original task 49
  - Files: NEW `app/api/exports/**`, NEW `src/views/export*.ts`
  - _Requirements: CR2-R28.1, CR2-P10_
  - _Depends on: W2-H1_
  - Zone check: unit export (formula-injection cases)
  - Done when people, pipeline and an audience export as CSV (UTF-8 BOM, formula-injection safe), owner only, each
    export audited.
- [x] W2-H4 Printable receipt and event packet
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZH · Size: M · Source: persona 2; original task 45; WIN-05 (export)
  - Files: NEW `app/exports/receipt/[id]/**`, NEW `app/exports/event/[id]/**`
  - _Requirements: CR2-R28.2_
  - _Depends on: W2-E8_
  - Zone check: e2e print media screenshot
  - Done when print-styled pages exist (the browser's Save as PDF; no PDF library), the receipt shows hashes and the
    verify QR, and the packet shows recap and pipeline.
- [x] W2-I2 Verify real workspace exports inside the workspace (WIN-03) ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZI · Size: L · Source: Loop E BREAK 3; WIN-03 · Decision: D2 (owner: nothing public)
  - Files: `app/verify/**`, `app/consent/**`, `components/trust/**`, `src/modules/consent/ledger/**`, NEW `src/views/verify*.ts`
  - _Requirements: CR2-R29.1, CR2-R29.2, CR2-R29.3_
  - _Depends on: G1_
  - Zone check: unit verifier; e2e `trust.spec.ts` and `consent.spec.ts`
  - Done when a signed-in user verifies an export of their own workspace on `/verify` (a changed line is named), the
    Trust panel on `/consent` carries the Judge Mode highlight in a demo copy, and no route serves a key or result to
    anyone outside that workspace.
- [x] W2-I3 Consent page on the V1 shell
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZI · Size: S · Source: UX-1
  - Files: `app/consent/**`
  - _Requirements: CR2-R32.4, CR2-R32.6_
  - _Depends on: W0-07, W1-I1_
  - Zone check: `a11y.spec.ts`
  - Done when `/consent` uses `AppPage` and keeps the wallet from W1-I1.
- [x] W2-J5 Sandbox graduation ("Go live")
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZJ · Size: M · Source: Loop D BREAK 2; PLUG-05; persona 1
  - Files: `app/ops/workspaces/**`, `app/admin/**`, `src/ops/**`, `0040_workspace_go_live.sql`
  - _Requirements: CR2-R30.1, CR2-R30.2_
  - _Depends on: W0-03_
  - Zone check: unit and Postgres ops tests; e2e `ops-console.spec.ts`
  - Done when the operator sees preflight checks (grievance contact, plan, owner MFA, domain if required) and a Go live
    action with a reason, the owner sees the status, and both directions are audited and reversible by an operator.
- [x] W2-J6 Own numbers settings
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZJ · Size: S · Source: PLUG-05 (allow-list); CR1-R50.13 (CR-U07, the MCP key page)
  - Files: `app/admin/**` (Business details tab), `src/ops/contracts.ts` implementation, `app/api/settings/mcp-key/**`
  - _Requirements: CR2-R30.3, CR2-R30.4_
  - _Depends on: W1-B2_
  - Zone check: unit settings; e2e `admin-tabs.spec.ts`
  - Done when the owner lists business phones, emails, GSTIN and SKU codes, `ownIdentifiers` returns them, the number
    check uses them, and the MCP key shows inside `/admin` instead of bare HTML.
- [x] W2-K4 Time travel in demo copies (WIN-04) ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZK · Size: M · Source: WIN-04; original task 43
  - Files: `src/modules/demo/**`, `app/demo/**`, NEW `app/api/demo/clock/**`
  - _Requirements: CR2-R31.1, CR2-R31.2, CR2-P11_
  - _Depends on: G1_
  - Zone check: unit demo; e2e `demo.spec.ts`
  - Done when +14 days and +30 days set `clock_offset_days` on demo copies only, with Reset, Today, Revival and
    reminders move, and the action is refused outside demo copies.
- [x] W2-K5 Paste-and-stitch UI on `/demo` (WIN-02) ▶ video
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZK · Size: M · Source: WIN-02
  - Files: `app/demo/**`, `components/stitch/**`
  - _Requirements: CR2-R26.3_
  - _Depends on: W2-G5_
  - Zone check: e2e `demo.spec.ts`; `motion.spec.ts`
  - Done when a paste box with a sample Hinglish snippet shows sources joining one person and a draft appearing, and
    motion off shows the end state.
- [x] W2-K6 Demo page on the V1 shell
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: ZK · Size: S · Source: UX-1
  - Files: `app/demo/**`
  - _Requirements: CR2-R32.5, CR2-R32.6_
  - _Depends on: W0-07_
  - Zone check: `a11y.spec.ts`
  - Done when `/demo` uses `AppPage` with the persona buttons unchanged.
- [x] W2-Z1 Wire new features into nav, tour, `/lab` and docs
  - Verified 2026-12-03, Wave 2 gate on cr2/integration: unit 2730 of 2730 with Postgres; local e2e desktop-1440 (26 failures fixed, full rerun 302 passed, 3 skipped), mobile-360 299 passed, narrow-320 299 passed (6 skipped each); lint, typecheck, build and every check script.
  - Zone: Z0 · Size: M · Source: integration
  - Files: `components/nav-model.ts`, `src/platform/judge-tour.ts`, `docs/*.md`, `README.md`; the `/lab` spec list as a
    request to ZK
  - _Requirements: CR2-R33.1_
  - _Depends on: every other Wave 2 task_
  - Zone check: unit tour; `npm run check:copy`
  - Done when the tour gains time-travel and handshake steps, `/campaigns` shows in the nav, `/lab` lists CR-02, and
    `/docs` has a page per new feature (what, limits, troubleshooting).

### Wave 3. Hardening and the long tail

- [x] W3-C8 Pending identity matches go to review, never auto-merge
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZC · Size: L · Source: CR1-R50.1 (CR-S05); ACT-13
  - Files: `src/modules/identity/**`; requests to ZF (`src/views/public-store.ts`) and ZE (`src/modules/capture/index.ts`)
  - _Requirements: CR2-R34.1, CR2-P8_
  - _Depends on: G2_
  - Zone check: unit and Postgres identity
  - Done when a public form or card that matches an existing email or phone creates a pending match in `/review`, and
    nothing is re-activated without a person deciding.
- [x] W3-A7 Cap concurrent password hashing at 2
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZA · Size: S · Source: CR1-R50.3 (scrypt half)
  - Files: `src/platform/auth/password.ts`
  - _Requirements: CR2-R35.1_
  - _Depends on: G2_
  - Zone check: unit password
  - Done when a queue limits scrypt to 2 at once with a queue cap that answers 503 beyond it, so sign-in latency under
    load stays bounded.
- [x] W3-L1 AI calls run outside the job's database transaction
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZL · Size: L · Source: CR1-R50.8 (CR-D08)
  - Files: `src/platform/jobs/index.ts` and callers through requests
  - _Requirements: CR2-R36.1, CR2-P9_
  - _Depends on: G2_
  - Zone check: Postgres tests for jobs
  - Done when no transaction is held across an AI call, the budget is reserved on the autocommit pool, job results are
    written in a short second transaction, and a retry is idempotent.
- [x] W3-L2 Separate scheduler process, review-identity lock, job priority
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZL · Size: M · Source: CR1-R50.7 (CR-D07)
  - Files: `Dockerfile`, NEW `src/main-scheduler.ts`, `0045_workspace_locks.sql`
  - _Requirements: CR2-R36.2_
  - _Depends on: G2_
  - Zone check: Postgres tests; docker build
  - Done when the Scheduler and the Worker run as two processes, `claim_job` honours priority, and identity review
    takes its lock.
- [x] W3-L3 Presigned S3 uploads
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZL · Size: L · Source: CR1-R50.10 (CR-D10); ACT-14
  - Files: `src/platform/storage/s3.ts`, `infra/**`; upload routes through requests to ZG and ZE
  - _Requirements: CR2-R37.1_
  - _Depends on: G2_
  - Zone check: unit and infra tests
  - Done when browser uploads go straight to S3 `raw/` with strict CORS and a lifecycle rule, the Web process never
    buffers 200 MB, and Postgres no longer stores `bytea` for new uploads.
- [x] W3-L4 Model configuration and output limits
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZL · Size: S · Source: CR1-R50.11 (CR-A02, CR-A03)
  - Files: `src/platform/ai-live/bedrock.ts`, `prompts/*/budget.json`; config keys as a request to Z0
  - _Requirements: CR2-R38.1_
  - _Depends on: G2_
  - Zone check: unit ai-live
  - Done when the model id and India inference profile come from config, every `budget.json` has `maxOutputTokens`,
    the day is computed once, missing usage counts as the reserved amount, and the revival budget is read from its file.
- [x] W3-L5 MCP uses the same person listing as the web
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZL · Size: S · Source: CR1-R50.12 (CR-M01, CR-M02)
  - Files: `mcp/pg-adapters.ts`, `mcp/server.ts`
  - _Requirements: CR2-R39.1_
  - _Depends on: G2_
  - Zone check: unit mcp
  - Done when MCP shares `LISTED_PERSON_SQL`, a read-only "people without a basis" tool exists, `today` lists recent
    events with dates, and RPC framing is hardened.
- [x] W3-L6 Workspace mutation trigger and 64-bit lock keys
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZL · Size: M · Source: CR1-R50.4 (CR-S10)
  - Files: `0045_workspace_locks.sql`; `src/modules/consent/ledger/pg-store.ts` through a request to ZI
  - _Requirements: CR2-R40.1, CR2-P11_
  - _Depends on: G2_
  - Zone check: Postgres tests; `npm run check:append-only`
  - Done when `sandbox` and `signing_key_id` change only through the audited path, `clock_offset_days` only through
    the demo action, and the ledger and 0032 locks use `hashtextextended`.
- [x] W3-L7 Stack hygiene
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZL · Size: S · Source: CR1-R50.13 (CR-O02, CR-U07)
  - Files: `scripts/deploy/push-and-deploy.sh`, `docker-compose.yml`; `.gitignore`, `public/` icons and styles through
    requests to Z0
  - _Requirements: CR2-R41.1_
  - _Depends on: G2_
  - Zone check: infra tests
  - Done when the compose download is checksummed, the SSM poll is bounded, `cdk.context.json` is ignored, PNG app icons
    ship, and `summary` and `select` have 44 px targets.
- [x] W3-L8 Retention purge and signing key rotation
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZL · Size: M · Source: original tasks 36 and 57; CR1-R50.5 (receipt wording)
  - Files: `src/platform/keys/**`, `0046_retention.sql`, a scheduler job; receipt copy as a request to ZF
  - _Requirements: CR2-R42.1, CR2-R42.2_
  - _Depends on: W3-L2_
  - Zone check: Postgres tests
  - Done when a scheduled purge follows the receipt's retention words and key rotation keeps old receipts verifiable.
- [x] W3-E10 Live voice transcription
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZE · Size: L · Source: persona 3; Loop E BREAK 2 · Decision: D8
  - Files: `src/platform/ai-live/transcribe.ts`
  - _Requirements: CR2-R37.2_
  - _Depends on: W3-L3_
  - Zone check: unit with a stub; live smoke test
  - Done when Amazon Transcribe batch runs through S3 and job polling, the audio is deleted after the job whatever the
    outcome, and voice notes are on in production when configured.
- [x] W3-E11 Two-sided and Indian-language cards
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZE · Size: M · Source: original task 51
  - Files: `src/modules/cards/**`, `prompts/card_extract/**`
  - _Requirements: CR2-R43.1_
  - _Depends on: G2_
  - Zone check: unit cards
  - Done when front and back merge, and Devanagari and Tamil names are kept as written plus a Latin transliteration.
- [x] W3-G7 WhatsApp group chats and multi-party mail
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: ZG · Size: L · Source: persona 4; original task 50; CR1-R50.9 (one owner per sender) · Decision: D7
  - Files: `src/modules/import-whatsapp/**`, `src/modules/import-mailbox/**`, `src/views/import-flows.ts`
  - _Requirements: CR2-R44.1, CR2-R44.2_
  - _Depends on: G2_
  - Zone check: unit and e2e imports
  - Done when a group import asks which participants are buyers and creates one person per chosen participant, and a
    multi-party mail thread gives each sender their own person.
- [x] W3-Z2 Check scripts cover views and components
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: Z0 · Size: M · Source: CR1-R50.6 (CR-S12)
  - Files: `scripts/check-copy.ts`, `scripts/scan-secrets.ts`
  - _Requirements: CR2-R45.1, CR2-R45.2_
  - _Depends on: G2_
  - Zone check: `npm run check:copy`; `npm run scan:secrets`
  - Done when `check:copy` reads `src/views`, `components`, README, prompts and power with an explicit compliance-route
    list, and `scan:secrets` skips only the matched `process.env` span and catches `scheme://user:pass@`.
- [x] W3-Z3 Upgrade Next.js to 16 (clears the PostCSS advisory)
  - Verified 2026-12-03, Wave 3 gate on cr2/w3-next16: unit 2915 of 2915 with Postgres; infra 24 of 24; local e2e desktop-1440 298 passed, 7 failed then fixed and rerun green, mobile-360 302 passed and narrow-320 302 passed (6 skipped each); lint, typecheck, Next.js 16 build and every check script; npm audit --omit=dev clean.
  - Zone: Z0 · Size: L · Source: npm audit (1 high, 1 moderate via `next@15.5.29`)
  - Files: `package.json`, `package-lock.json`, `next.config.mjs`, `middleware.ts` and any API fallout (requests to
    owning zones)
  - _Requirements: CR2-R46.1_
  - _Depends on: every other Wave 3 task_
  - Zone check: the full gate
  - Done when `npm audit --omit=dev` is clean and the full gate is green, done last and alone on its own branch.

### Wave 4. Release

- [ ] W4-01 Deploy and prove the golden path on the public URL ▶ video
  - Zone: Z0 · Size: M · Source: Gate G4; README golden path; CR1-R50.13 (CR-O03)
  - Files: infra, the deploy workflow
  - _Requirements: CR2-R47.1_
  - _Depends on: G3 (or G1 for the submission build)_
  - Zone check: `npx playwright test demo-path --trace off`
  - Done when `demo-path` passes with `E2E_BASE_URL`, steps 4 to 6 and 11 are walked by hand and recorded, and the owner
    has confirmed the stack sizes and domain.
- [ ] W4-02 Gallery screenshots and the screenshot book ▶ video
  - Zone: Z0 · Size: M · Source: README owner TODO
  - Files: `docs/gallery/**`
  - _Requirements: CR2-R47.2_
  - _Depends on: W4-01_
  - Zone check: the gallery Playwright script
  - Done when light, dark and Kiroween screenshots exist at desktop and phone for every page in the video.
- [ ] W4-03 Kiro evidence, AI-tool disclosure, video, Devpost, tag ▶ video
  - Zone: owner · Size: M · Source: README owner TODOs
  - Files: `README.md` (the owner writes the disclosure)
  - _Requirements: CR2-R47.3_
  - _Depends on: W4-01_
  - Zone check: the judged-branch workflow
  - Done when the repo is public, the category is confirmed, the video is 3 minutes or less, and the `submission` tag
    and the `develop` branch exist.

### Wave 5: pre-submission fixes

Fixes found after the Wave 4 release, one branch and one pull request each (`fix/<short-name>`), built test first, before
the code freeze on 2026-12-04 at 15:30 UTC.

- [x] W5-01 Expo Mode: the agreement answer never carries over to the next visitor
  - Verified 2026-12-04 on fix/expo-agreement-reset: unit 2920 of 2920 with Postgres; e2e expo, capture-modes and demo-path at 1440, 360 and 320 px (expo 36 passed); lint, typecheck and every check.
  - Zone: Z0 · Size: S · Source: owner review of Expo Mode, 2026-12-04
  - Files: `components/expo-capture.tsx`, `src/views/expo-consent.ts`; tests `tests/unit/expo-consent.test.ts`,
    `tests/e2e/expo.spec.ts`
  - _Requirements: CR2-R12.6, CR2-R12.1; supersedes AC-R3.3b; `.kiro/steering/compliance.md` (a basis belongs to one person)_
  - Zone check: unit `expo-consent`; e2e `expo`, `capture-modes` and `demo-path` at 1440, 360 and 320 px
  - Done when every capture starts with no agreement chosen, on first load and after every save, nothing about the
    agreement is read from or written to the phone's storage (the old per-event key is removed on load), and a capture
    with nothing chosen is still saved as not asked with the visitor QR offered.
- [x] W5-07 Live smoke test for the Bedrock text and vision adapters
  - Verified 2026-12-04 on fix/w5-07-bedrock-smoke: unit 2934 of 2934 with Postgres; bedrock-live 14 of 14 (injected fetch; failed first with the script
    missing, and the workflow case with the workflow missing), config and bedrock unit green; lint, typecheck, check:copy
    and scan:secrets clean. The live run on the host is the `bedrock-smoke` workflow after the deploy (docs/build-log.md).
  - Zone: ZL · Size: S · Source: OD-E Live AI (docs/decisions.md, "the India geo inference profile after a smoke test");
    W3-L4; modelled on the W3-E10 Transcribe smoke test · Decision: D8 (live adapters behind config, smoke-tested by the
    owner before they are switched on)
  - Files: `scripts/smoke/bedrock-live.ts`, `.github/workflows/bedrock-smoke.yml`, `tests/unit/bedrock-live.test.ts`,
    `docs/aws-setup.md`
  - _Requirements: CR2-R38.1_
  - Zone check: unit bedrock-live (injected fetch); the `bedrock-smoke` run on the host
  - Done when `scripts/smoke/bedrock-live.ts` sends chat_extract over a synthetic Hinglish chat and one sample card through
    card_read and card_extract with the live adapters and the Gateway's checks, prints the model, latency, tokens, checks,
    facts and fields without credentials, headers or prompts, exits 0 only when both pass and 2 when not configured, imports
    nothing under `tests/`, ships in the image, `docs/aws-setup.md` says how to run it, and the `bedrock-smoke` workflow runs
    it on the host in the web container through SSM.

- [x] W5-02 Today's revival count matches /revival
  - Verified 2026-12-04 on fix/w5-02-revival-count: Postgres `today-revival-count-pg` failed first (fresh copy: Today 0, /revival 1), then passed (fresh copy 1 = 1, +30 days 2 = 2, 1 protected left out); unit and Postgres today, views-today, today-dashboard, mcp-server, demo-seed-cases, demo-clock, deal-autopsy 30 of 30 with Postgres; lint, typecheck, check:copy, scan:secrets; e2e today, time-travel, deal-autopsy and demo-path at 1440, 360 and 320 px, 66 of 66.
  - Zone: ZD · Size: S · Source: pre-submission check (fresh demo copy: Today 0, /revival 1; they drift further after +30 days)
  - Files: `src/modules/today/index.ts`, `src/views/today-store.ts`, `src/views/revival-store.ts`, `tests/unit/today*.test.ts`,
    `tests/unit/views-today.test.ts`, `tests/unit/mcp-server.test.ts` (the fake store), NEW `tests/unit/today-revival-count-pg.test.ts`, `tests/e2e/time-travel.spec.ts`
  - _Requirements: AC-R9.4c, AC-R34.9, AC-R10.3c, CR1-R37.3, CR2-R31.2, CR2-R31.3_
  - Zone check: unit today and views-today; Postgres `today-revival-count-pg`, `today-store-pg`; e2e `today.spec.ts`,
    `time-travel.spec.ts`, `deal-autopsy.spec.ts`, `demo-path.spec.ts` (Z0)
  - Done when Today's "Review revival queue (n)" and its "stalled deals are worth reviving" sentence take n from the one
    count /revival lists its deals with (revivalRows over loadRevivalData), at the workspace Clock with the demo offset, so a
    fresh demo copy and the same copy after +30 days show the same n on both pages.

- [x] W5-04 Seed sample reminders and a draft campaign in each owner demo copy
  - Verified 2026-12-04 on fix/w5-04-demo-seed: Postgres slot 3, demo-seed-samples-pg 4 of 4 (failed first with 0 reminders and 0 campaigns), demo-seed-cases-pg 9 of 9 and the other demo-copy Postgres tests green; owner copy median 219-228 ms before, 237-245 ms after; lint, typecheck, check:copy, scan:secrets. e2e written, not run (Z0).
  - Zone: ZK · Size: S · Source: pre-submission review (Today shows no reminders, /campaigns says "No campaigns yet")
  - Files: `src/modules/demo/index.ts`, `src/modules/demo/pg-store.ts`, `src/web-data.ts` (the copy's app base URL),
    NEW `tests/unit/demo-seed-samples-pg.test.ts`, `tests/unit/demo-seed-cases-pg.test.ts`, `tests/e2e/reminders.spec.ts`,
    `tests/e2e/campaigns.spec.ts` and the e2e specs whose Approval desk counts the seeded drafts change
  - _Requirements: CR2-R31.4, AC-R13.7, AC-R13.8, AC-R13.1, AC-R10.5, CR2-R11.1, CR2-R11.2, CR2-R21.1, CR2-R27.2, CR2-R27.3, CR2-P4_
  - Zone check: `node --experimental-strip-types --test tests/unit/demo-seed-samples-pg.test.ts tests/unit/demo-seed-cases-pg.test.ts`
    through a Postgres slot; e2e `reminders.spec.ts`, `campaigns.spec.ts`, `demo-path.spec.ts`, `approvals.spec.ts` (Z0)
  - Done when a fresh owner copy holds 2 open reminders (1 overdue by 2 days, 1 due tomorrow) written through the
    reminder service, and 1 campaign (follow-up by email, Hot cards) whose first wave's drafts all wait on the Approval
    desk, are labelled Simulated, pass the Consent_Gate and go only to the people who agreed to its purpose and channel;
    no seeded draft starts a revival cooldown, nothing is sent, and the copy is made less than 300 ms slower.

- [x] W5-06 A person's data export includes their reminders
  - Verified 2026-12-04 on fix/w5-06-export-reminders: views-erasure 11 of 11 and erasure-pg 9 of 9 (both failed first on the missing reminders); Postgres erasure-pg, reminders-pg, receipt-erasure-pg and erasure-property-pg 19 of 19 on slot 4; today-reminders unit green; lint, typecheck, check:copy and scan:secrets clean; no SQL changed; e2e exports.spec.ts written, not run.
  - Zone: ZD · Size: S · Source: parked item W1-D1 (`docs/parked.md`); the owner's person export (original task 35.2)
  - Files: `src/modules/erasure/index.ts`, `src/modules/erasure/pg-store.ts`, `src/views/person-export.ts`,
    `src/views/today-reminders.ts` (exports the existing title rule), `tests/unit/erasure-pg.test.ts`,
    `tests/unit/views-erasure.test.ts`, `tests/e2e/exports.spec.ts`, `docs/parked.md` (the W1-D1 line)
  - _Requirements: AC-R12.7, AC-R40.8, CR1-R42.1, CR2-R11.3_
  - Zone check: unit views-erasure; Postgres erasure-pg
  - Done when the owner's JSON and printable export list each of the person's reminders (the merged group's too) with
    its title, kind, note, due day, snooze day, state, created and done times and no reminder, member or actor id; staff
    are still refused; and erasing the person leaves no reminder row (erase_person, last restated in 0045, already
    deletes them, so no migration).

- [x] W5-03 /demo inside a demo copy looks like part of the app
  - Verified 2026-12-04 on fix/w5-03-demo-chrome: unit shell-chrome 15/15, chrome-showcase-home 5/5, palette 21/21, demo
    18/18, demo-paste 5/5, judge-tour 11/11, shell-components 10/10, check-copy 22/22 (the new cases failed first); lint,
    typecheck, check:copy and scan:secrets clean; e2e demo, chrome and showcase specs written, not run (Z0 runs them).
  - Zone: ZK · Size: S · Source: pre-submission review (a signed-in demo copy saw the public top bar and "Sign in as" on
    /demo, and the Judge Mode panel opened over the role cards at narrow widths)
  - Files: `components/shell/chrome-model.ts`, `components/shell/judge-tour.tsx` (one prop), `app/layout.tsx`,
    `app/demo/page.tsx`, `src/views/demo.ts`; tests `tests/unit/shell-chrome.test.ts`, `tests/unit/demo.test.ts`,
    `tests/unit/demo-paste.test.ts`, `tests/e2e/demo.spec.ts`, `tests/e2e/chrome.spec.ts`, `tests/e2e/showcase.spec.ts`
  - _Requirements: CR2-R32.7 (replaces "persona buttons unchanged" in CR2-R32.5 for a demo copy), CR1-R19.2, CR1-R24.1,
    CR1-R24.4, CR2-R26.3, CR2-R31.1_
  - Zone check: unit shell-chrome, chrome-showcase-home, palette, demo, demo-paste; lint; typecheck; check:copy;
    scan:secrets
  - Done when, in a demo copy, /demo shows the member nav with Sign out and the three "Start a fresh copy as ..." buttons
    with "This replaces your current demo copy." under them; a visitor and a member of a real workspace see /demo as
    before; and the Judge Mode panel starts folded everywhere except /demo and Today on wide screens, so at 360 px it starts
    as its header button alone and covers no primary button.

- [x] W5-05 Judge Mode tour: own steps for paste-and-stitch and quick lead; the handshake step opens Expo Mode
  - Verified 2026-12-04 on fix/w5-05-tour-steps: unit judge-tour 13 of 13 (7 failed first), demo-next 9 of 9 (1 failed first), lab 13 of 14 (step 9 failed first, then passed; the kiro-usage count test fails only because of the new task and criterion), consent-wallet 10 of 10, demo-next-pg 1 of 1 on slot 6; lint, typecheck, check:copy, scan:secrets; e2e judge-limits, demo-targets and showcase written, not run (Z0).
  - Zone: Z0 · Size: S · Source: pre-submission review (step 9 bundled Expo capture, the handshake QR and the MCP
    redaction, and its link landed on `/lab`)
  - Files: `src/platform/judge-tour.ts`, `src/views/demo-next.ts`, `tests/unit/judge-tour.test.ts`,
    `tests/unit/lab.test.ts`, `tests/unit/demo-next.test.ts`, `tests/e2e/judge-limits.spec.ts`,
    `tests/e2e/demo-targets.spec.ts`, `tests/e2e/showcase.spec.ts`, `docs/demo.md`
  - _Requirements: CR1-R24.1, CR1-R24.2, CR1-R24.3, CR2-R33.1, CR2-R33.2, CR2-R26.3, CR2-R20.1, CR1-R56.10_
  - Zone check: unit judge-tour, lab and demo-next; e2e judge-limits, demo-targets and showcase (Z0)
  - Done when the tour has 11 steps, step 9 opens Expo Mode for the copy's booth event (`/api/demo/open?to=expo`) and
    still counts `/lab`, step 10 opens `/demo#paste` and step 11 opens `/people/new` in a copy, every `next` is on the
    demo sign-in allow-list, and stored progress for steps 1 to 9 keeps its meaning.

- [x] W5-08 Public pages for the submission: no to-do lists, the latest screenshots, and the manual on GitHub Pages
  - Verified 2026-12-04 on docs/submission-cleanup: gallery retaken from the live site on 72489b8 (72 screenshots, 31
    changed); journeys 4 of 4 against the live site and the manual rebuilt (40 steps, PDF); process flow re-rendered
    (unchanged); lint, check:copy, scan:secrets and the unit suite.
  - Zone: Z0 · Size: S · Source: owner request before the submission tag
  - Files: `README.md`, `docs/submission.md`, `docs/video/README.md`, `docs/aws-setup.md`, `docs/decisions.md`,
    `docs/gallery/*`, `docs/manual/*`, NEW `site/`, NEW `.github/workflows/pages.yml`
  - _Requirements: CR2-R47.3, CR1-R48.1, AC-R48.3_
  - Zone check: the `pages` workflow publishes <https://swaasthsewa.github.io/ActionPotential/>
  - Done when no public page holds an owner to-do list, the gallery and manual show the deployed build, and the manual,
    gallery, process flow and reviewers page are served from GitHub Pages.

### Wave 6: pre-tag fixes

Fixes found in the last review before the `submission` tag, built together and merged in one pull request at the owner's
request, each test first on its own branch (`fix/w6-0N-<short-name>`).

- [x] W6-01 Kiro Lab link in a demo copy: the member nav, the command palette and the tour's step 9
  - Verified 2026-12-04 on fix/w6-01-lab-link: unit shell-chrome 18 of 18 (3 failed first), judge-tour 15 of 15 (failed
    first: stepTextParts missing, then the island test), palette 21 of 21, chrome-showcase-home 5 of 5, shell-components
    10 of 10, demo-next 9 of 9, spec-sync 7 of 7; lint, typecheck, check:copy, scan:secrets; lab and task-status fail
    only on the new task and criterion counts (Z0); e2e chrome, demo, palette, judge-limits, demo-targets and showcase
    written, not run (Z0).
    Integrated on fix/w6-04-persona-copy: unit 2961 of 2961 with Postgres; e2e at 1440, 360 and 320 px, 24 specs, 474 passed
    after three test fixes (role-card forms only, the handle read above 640 px, staff buttons' next in a copy).
  - Zone: Z0 · Size: S · Source: owner review before the tag (in a demo copy a judge could not reach `/lab`: tour step 9
    opens Expo Mode and the member nav had no Kiro Lab link)
  - Files: `components/shell/chrome-model.ts`, `src/platform/judge-tour.ts`, `components/shell/judge-tour.tsx`,
    `styles/judge-tour.css`, `tests/unit/shell-chrome.test.ts`, `tests/unit/judge-tour.test.ts`,
    `tests/e2e/chrome.spec.ts`, `tests/e2e/demo.spec.ts`, `tests/e2e/palette.spec.ts`, `tests/e2e/judge-limits.spec.ts`,
    `tests/e2e/demo-targets.spec.ts`, `tests/e2e/showcase.spec.ts`, `docs/demo.md`
  - _Requirements: CR2-R5.4 (adds to CR1-R19.2, CR1-R47.1 and CR2-R33.2 for a demo copy), CR1-R24.1, CR2-R32.7_
  - Zone check: unit shell-chrome, judge-tour, palette and chrome-showcase-home; lint; typecheck; check:copy;
    scan:secrets; e2e chrome, demo, palette, judge-limits, demo-targets and showcase (Z0)
  - Done when, in a demo copy, the owner's and staff's member nav ends with "Kiro Lab" (`/lab`) and the command palette
    lists it, a real workspace's nav and palette are unchanged, and tour step 9 still opens Expo Mode while the words
    "Kiro Lab" in its text are a separate link to `/lab`.

- [x] W6-05 Today's reminder note counts the overdue ones as part of the due ones
  - Verified 2026-12-04 on fix/w6-05-reminder-wording: unit today-reminders 8 of 8 (2 failed first), morning-brief 10 of 10, approval-outcomes 19 of 19; lint, typecheck, check:copy, scan:secrets; e2e reminders written, not run (Z0).
    Integrated on fix/w6-04-persona-copy: unit 2961 of 2961 with Postgres; e2e at 1440, 360 and 320 px, 24 specs, 474 passed
    after three test fixes (role-card forms only, the handle read above 640 px, staff buttons' next in a copy).
  - Zone: ZD · Size: S · Source: owner review ("1 reminder is due, 1 overdue" reads as two reminders)
  - Files: `src/views/today-reminders.ts`, `tests/unit/today-reminders.test.ts`, `tests/e2e/reminders.spec.ts`
  - _Requirements: CR2-R21.1_
  - Zone check: unit today-reminders; lint; typecheck; check:copy; scan:secrets; e2e reminders (Z0)
  - Done when the note on Today reads "1 reminder is overdue." or "2 reminders are overdue." when every due one is
    overdue, "3 reminders are due, 1 of them overdue." when some are, and "… due today." when none are, each followed by
    "Done clears one; Snooze hides it until the day you pick."

- [x] W6-02 The home page X-ray slider starts at 52 on every page show and never cuts a panel to a sliver
  - Verified 2026-12-04 on fix/w6-02-xray-start: unit curtain-view 11 of 11 (5 failed first: the 25 to 85 bounds, keys,
    pointer, reveal and the page-show reset), showcase-curtain-css 5 of 5; lint, typecheck, check:copy and scan:secrets
    clean; e2e showcase-islands.spec.ts written, not run (Z0).
    Integrated on fix/w6-04-persona-copy: unit 2961 of 2961 with Postgres; e2e at 1440, 360 and 320 px, 24 specs, 474 passed
    after three test fixes (role-card forms only, the handle read above 640 px, staff buttons' next in a copy).
  - Zone: ZK · Size: S · Source: owner screenshot (the "X-ray split position" slider at its far left, the raw-input panel
    cut to a sliver with half-cut text)
  - Files: `src/views/curtain.ts`, `components/showcase/xray-curtain.tsx`, `tests/unit/curtain-view.test.ts`,
    `tests/e2e/showcase-islands.spec.ts`
  - _Requirements: CR2-R17.3 (replaces the 10 to 92% range of CR1-R27.2), CR1-R27.1, CR1-R27.2, CR2-R17.2_
  - Zone check: unit curtain-view and showcase-curtain-css; lint; typecheck; check:copy; scan:secrets; e2e
    showcase-islands at 1440, 360 and 320 (Z0)
  - Done when the split runs from 25 to 85, a page restored from the back-forward cache starts again at 52 with neither
    the handle nor the range focused, the range input has `autoComplete="off"` so no browser restores an old value, nothing
    focuses the handle on load, and at 25 the raw panel's first message line is visible and not cut mid-word at 1440 px.

- [x] W6-03 Expo Mode: the folded Judge Mode panel no longer covers the agreement answers or the Capture button on phones
  - Verified 2026-12-04 on fix/w6-03-judge-bar-expo: unit judge-tour 17/17 (the 4 new cases failed first), styles 15/15,
    shell-chrome 15/15, shell-components 10/10, consent-wallet 10/10, demo-next 9/9; lint, typecheck, check:copy and
    scan:secrets clean; e2e expo spec written, not run (Z0 runs it at 1440, 360 and 320 px).
    Integrated on fix/w6-04-persona-copy: unit 2961 of 2961 with Postgres; e2e at 1440, 360 and 320 px, 24 specs, 474 passed
    after three test fixes (role-card forms only, the handle read above 640 px, staff buttons' next in a copy).
  - Zone: ZK · Size: S · Source: pre-tag review (at 375, 360 and 320 px the folded full-width Judge Mode bar sat over the
    "How did they agree?" options and the Capture button on `/capture/*`)
  - Files: `src/platform/judge-tour.ts` (two helpers), `components/shell/judge-tour.tsx` (the compact flag and the title
    split), `styles/judge-tour.css`; tests `tests/unit/judge-tour.test.ts`, `tests/e2e/expo.spec.ts`
  - _Requirements: CR2-R32.8 (W6-03) (replaces the `min(330px, 92vw)` width of CR1-R24.1 for the folded panel on
    `/capture/*` below 768 px), CR1-R24.1, CR2-R32.1, CR2-R32.6, CR2-R32.7_
  - Zone check: unit judge-tour; lint; typecheck; check:copy; scan:secrets
  - Done when, below 768 px on a page with the Judge_Tour, the page ends with bottom room of the panel's height plus 16 px
    and a control scrolled into view stops above the panel; on `/capture/*` below 768 px the folded panel is a pill at
    most 48 px tall and 160 px wide at the bottom right whose button keeps the name "Judge Mode (3-minute tour · n/11)",
    `aria-expanded` and `aria-controls`, and still opens the full panel; at 360 and 320 px no agreement answer and not the
    Capture button, each scrolled into view, meets the panel, and axe stays clean; at 1440 px nothing changes.

- [x] W6-04 The /demo staff cards say what is true, and their buttons start the copy in Expo Mode
  - Verified 2026-12-04 on fix/w6-04-persona-copy: unit demo 20 of 20 (the 2 new W6-04 tests failed first), demo-paste 5 of 5, demo-next 9 of 9, demo-next-pg 1 of 1 and demo-seed-cases-pg on slot 4 (demo-next-pg failed first: the admissions officer's Expo Mode resolved to /events); lint, typecheck, check:copy, scan:secrets; lab and task-status fail only on the new task and criterion counts; e2e demo, expo, settings, minors and capture-modes updated, not run (Z0).
    Integrated on fix/w6-04-persona-copy: unit 2961 of 2961 with Postgres; e2e at 1440, 360 and 320 px, 24 specs, 474 passed
    after three test fixes (role-card forms only, the handle read above 640 px, staff buttons' next in a copy).
  - Zone: Z0 · Size: S · Source: owner review before the `submission` tag (the booth-staff and admissions officer cards
    said "No owner pages" while the copy opened on Today or Events with Pipeline, Revival and Approvals in the nav)
  - Files: `src/views/demo.ts`, `app/demo/page.tsx`, `src/modules/demo/pg-store.ts`, `src/web-data.ts`,
    `src/views/demo-next.ts`, `docs/demo.md`, tests `tests/unit/demo.test.ts`, `tests/unit/demo-next-pg.test.ts`,
    `tests/e2e/demo-helpers.ts`, `tests/e2e/demo.spec.ts`, `tests/e2e/expo.spec.ts`,
    `tests/e2e/settings.spec.ts`, `tests/e2e/minors.spec.ts`, `tests/e2e/capture-modes.spec.ts`
  - _Requirements: CR2-R32.9 (W6-04), CR2-R32.7, CR1-R25.4, AC-R46.1, AC-R13.2c, AC-R35.2_
  - Zone check: unit demo, demo-paste and demo-next-pg (Postgres); lint; typecheck; check:copy; scan:secrets; e2e demo,
    expo, settings, minors, capture-modes and the specs that sign in as staff through the `persona` helper (Z0)
  - Done when the booth staff and admissions officer buttons on /demo send `next` "expo", as a visitor and in a demo copy,
    and open Expo Mode on the copy's latest trade show (booth staff) or its college fair (admissions officer); the owner
    button is unchanged; and both cards name only the pages staff cannot open.

- [x] W6-06 An index for docs/, and a check that the README's links resolve
  - Verified 2026-12-04 on fix/w6-06-docs-index: unit docs-index 3 of 3 (all 3 failed first, with no docs/README.md); lab,
    task-status and spec-sync green; lint, check:copy and scan:secrets clean.
  - Zone: Z0 · Size: S · Source: owner review of the README before the `submission` tag
  - Files: NEW `docs/README.md`, NEW `tests/unit/docs-index.test.ts`
  - _Requirements: CR2-R47.3_
  - Zone check: unit `docs-index`
  - Done when GitHub shows an index at `docs/` that lists the 22 pages, the manual and its PDF in four groups with one
    line each and relative links only, and a unit test fails if a relative link in `README.md` or `docs/README.md` points
    at a file that does not exist.
