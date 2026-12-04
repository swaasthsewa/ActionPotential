# Requirements Document: Change Request 02 (loop breaks, new journeys and hardening)

## Introduction

This spec adds to `.kiro/specs/action-potential/` and `.kiro/specs/action-potential-cr-01/` and does not change them,
except that CR-01 task 51 is split into checkboxes that the CR-02 tasks tick (Addendum 02 section 10). Its only source is
`PRD/ActionPotential-prd-addendum-02.md`:

- section 2 gives the principles every task keeps and the amendments to the PRD and steering;
- section 5 gives the 86 tasks by wave (W0 to W4), with their sources;
- section 6 gives the new capabilities in detail;
- section 7 gives the migration slots;
- section 9 gives decisions D1 to D9.

### Ids and conventions

- Requirements are `CR2-R<n>`, acceptance criteria `CR2-R<n>.<m>`, correctness properties `CR2-P<n>`.
- Task ids are `W<wave>-<zone letter><n>` (for example `W1-A1`), as in the Addendum. Each criterion names the task that
  delivers it in brackets.
- **Zone** is the owning zone (design, "Zones"). **Wave** is W0 to W4. **Decision** names the decision the criterion
  assumes; until the owner answers, the recommended default is used.
- Product copy in double quotes is used as written, following `copy-voice.md`.

### Decisions assumed

| Decision | Assumed | Status |
|---|---|---|
| D1 password reset | B with placeholders: reset links mailed through the account mail port; a placeholder sender until the owner sets one up; issued links kept | **Decided by owner** (2026-12-03) |
| D2 verification keys | Nothing public: verification inside the signed-in workspace; highlighted for judges in their demo copy | **Decided by owner** (2026-12-03) |
| D3 morning brief | A: opt-in webhook, counts and first names only | Builder decides at W2-D4 (Addendum 02 section 9.0) |
| D4 guardian follow-up target | A: the guardian's contact after confirmation | Builder decides at W2-F3 |
| D5 sign-up | A: closed behind `SIGNUP_OPEN` until Go live ships | Builder decided: A (W0-03) |
| D6 handed over | A: opened in the App; "I sent it" is separate | Builder decides at W1-B1 |
| D7 group chats | A: build in Wave 3 | Builder decides at W3-G7 |
| D8 live voice | A: build in Wave 3 after presigned uploads, off until configured | Builder decides at W3-E10 |
| D9 after the tag | A: tag what is green; later work on `develop` | Builder decides at each gate |

## Glossary

- **Zone:** a set of paths one builder agent owns (design, "Zones"). **Z0** is the orchestrator.
- **Contract:** a typed function signature written by Z0 in Wave 0 with a `NotBuilt` stub, implemented by one zone.
- **Gate:** the full test suite run once per wave on `cr2/integration` (G0 to G4).
- **compose_Draft:** `composeDraft` in `src/modules/drafts/contracts.ts`, the only way to create a draft.
- **Purpose:** one of `follow_up`, `marketing_email`, `marketing_whatsapp`, `event_updates`, `admissions_updates`.
- **Hand_Over:** opening a waiting draft in the user's own WhatsApp or mail. **Sent_Confirmation:** the user's "I sent it".
- **Reminder:** a user-set reminder about a person (`reminders`). The engine's single suggestion stays the next action.
- **Own_Identifiers:** the business's own phones, emails, GSTIN and SKU codes.
- **Handshake_QR:** the full-screen QR Expo Mode shows after a not-asked capture.
- **Campaign:** an owner's audience filter plus waves of drafts. **Audience:** the eligible and excluded people of a filter.
- **AppPage:** the V1 page wrapper in `components/shell/app-page.tsx`.
- **Go_Live:** an operator moving a workspace out of Sandbox_Mode after preflight checks.
- Every other term is as defined in the original and CR-01 glossaries.

## Correctness properties

| Id | Property | Checked by |
|---|---|---|
| CR2-P1 | The App sends no message to a contact. The only outbound calls are the opt-in morning brief to the owner's webhook and account mail to a user's own address | Static test: no route, job or module calls a messaging API; only `src/platform/account-mail/` sends mail and only to the account's own address; the webhook module is the only one that posts to a user-given URL (CR2-R9, CR2-R18, CR2-R21) |
| CR2-P2 | Every draft exists only if the Consent_Gate allowed its own purpose and channel at creation | Property test over purposes, channels and bases, at least 100 runs; static test that no module but `src/modules/drafts` inserts into `drafts` (CR2-R9) |
| CR2-P3 | A number in a draft passes the check if and only if it occurs as a whole number, after digit normalisation, in the draft's sources or in Own_Identifiers | Property test with generated numbers and Indian digit sets (CR2-R9, CR2-R30) |
| CR2-P4 | For any audience filter, eligible and excluded are disjoint, every eligible person passes the gate for the purpose and channel, and no excluded person gets a campaign draft | Postgres property test (CR2-R27) |
| CR2-P5 | No field of a minor's own contact is stored by any CR-02 path; a guardian draft is addressed only to the guardian's contact; no voice note is kept for a minor | Postgres tests per path (CR2-R12, CR2-R25) |
| CR2-P6 | The ledger and every receipt still verify after handshake, guardian, campaign, quick lead and export actions; no ledger row is updated or deleted | Postgres test (CR2-R23, CR2-R25, CR2-R27, CR2-R20) |
| CR2-P7 | A draft counts as sent in Outcomes, Today and reminders only when `sent_confirmed_at` is set | Unit and Postgres tests (CR2-R9) |
| CR2-P8 | No public form, capture or quick lead adds an identity to an existing person or re-activates a withdrawn one | Postgres property test (CR2-R34, CR2-R20) |
| CR2-P9 | No database transaction is open while an AI call runs | Postgres test with an instrumented client (CR2-R36) |
| CR2-P10 | No exported CSV cell starts with `=`, `+`, `-`, `@`, tab or carriage return unescaped | Property test (CR2-R28) |
| CR2-P11 | `clock_offset_days` changes only in a demo copy and only through the demo action | Postgres test (CR2-R31, CR2-R40) |
| CR2-P12 | The morning brief never connects to a loopback, private, link-local, unique-local or metadata address, including after DNS resolution and on redirects | Unit property test over address ranges (CR2-R21) |
| CR2-P13 | A person can hold any number of open Reminders, and still at most one open next action | Postgres test (CR2-R11) |

## Requirements

### Part 0. Contracts and a green baseline (Wave 0, Z0)

### Requirement CR2-R1: Baseline

**Source:** Gate G0; B1; LM-06. **Zone:** Z0. **Wave:** W0.

#### Acceptance Criteria

1. **CR2-R1.1** (W0-01) THE baseline branch SHALL run the full CI on a fresh clone, and every job SHALL pass except
   the known mobile-360 card X-ray test, with the time of each job recorded in `docs/build-log.md`.
2. **CR2-R1.2** (W0-02) WHEN a card field is focused at 360 px, THE card X-ray outline SHALL move to that field (more
   than 5 px down for a lower field), and `components/cards/card-xray.tsx` SHALL NOT set state during render.

### Requirement CR2-R2: Contracts

**Source:** contracts before agents. **Zone:** Z0 writes; the named zone implements. **Wave:** W0.

#### Acceptance Criteria

1. **CR2-R2.1** (W0-03) `src/modules/drafts/contracts.ts` SHALL export `composeDraft(input, ctx): Promise<Draft |
   Blocked>` with input `{ personId, purpose, channel, subject?, body?, origin, campaignId?, sources? }`, `DraftOrigin`
   and `Blocked` (implemented by ZB).
2. **CR2-R2.2** (W0-03) `src/modules/next-action/contracts.ts` SHALL export `scheduleReminder`, `listReminders`,
   `snooze` and `done` with the `Reminder` type (implemented by ZD).
3. **CR2-R2.3** (W0-03) `src/modules/consent/contracts.ts` SHALL export `eligibleAudience({ purpose, channel, eventId?,
   tag?, stage? }, ctx)` returning `{ eligible, excluded }` with the reasons `no_basis`, `withdrawn`, `minor`,
   `no_channel` and `clear_no` (implemented by ZF). It SHALL record nothing.
4. **CR2-R2.4** (W0-03) `src/modules/people/contracts.ts` SHALL export `createPersonManual(input, ctx)` returning `{
   personId, matched? }`, with consent methods `staff_verbal`, `card_given` and `ask_via_qr` (implemented by ZC).
5. **CR2-R2.5** (W0-03) `src/ops/contracts.ts` SHALL export `ownIdentifiers(ws)` and `goLiveStatus(ws)` (implemented
   by ZJ).
6. **CR2-R2.6** (W0-03) `src/modules/consent/ledger/contracts.ts` SHALL export `verificationKeyBundle(ctx)` returning `{
   keyId, publicKey, checkpoints } | null` for the signed-in workspace only (implemented by ZI; D2).
7. **CR2-R2.7** (W0-03) `src/modules/imports/contracts.ts` SHALL export `importSnippet({ text, photo? }, ctx)` returning
   `{ importId }` (implemented by ZG).
8. **CR2-R2.8** (W0-03) `components/shell/app-page.tsx` SHALL export `<AppPage title kicker actions>` (built by Z0 in
   W0-07).
9. **CR2-R2.9** (W0-03) `src/platform/ai-gateway/budget-contracts.ts` SHALL export `BudgetRefusal` (`{ limit: "daily" |
   "plan_day" | "plan_month", resetsAt }`), and `src/platform/config` SHALL read `SIGNUP_OPEN` (default false), so
   zones in one wave build against them.
10. **CR2-R2.10** (W0-03) EVERY contract SHALL compile, export its types, throw `NotBuilt` until implemented, and name
    its implementing zone in a one-line comment.
11. **CR2-R2.11** (W0-03) `src/platform/account-mail/contracts.ts` SHALL export the account mail port, a placeholder
    sender that refuses with "Email is not set up for this site yet.", and `sendAccountMail` (implemented by ZA; D1).

### Requirement CR2-R3: Migration slots

**Source:** collision guard. **Zone:** Z0. **Wave:** W0.

#### Acceptance Criteria

1. **CR2-R3.1** (W0-04) THE design SHALL reserve migrations 0037 to 0046 by zone, and 0047 to 0049 as spares that only
   Z0 assigns.
2. **CR2-R3.2** (W0-04) EVERY new table SHALL have `workspace_id` and forced RLS, or be listed as a platform table in
   `scripts/check-migration-rls.ts`, and EVERY migration SHALL apply twice with the second run applying nothing.

### Requirement CR2-R4: Spec, steering and status tooling

**Source:** LM-10; ACT-06; CR1-R50.13 (CR-Q03). **Zone:** Z0. **Wave:** W0.

#### Acceptance Criteria

1. **CR2-R4.1** (W0-05) EVERY task of `tasks.md` SHALL cite at least one CR2 criterion, and every CR2 criterion SHALL be
   cited by a task.
2. **CR2-R4.2** (W0-05) `npm run spec:sync` SHALL report the original, CR-01 and CR-02 specs, reading AC, CR1 and CR2
   ids and `W<n>-<id>` task headings.
3. **CR2-R4.3** (W0-05) `docs/task-status.md` SHALL include a CR-02 section generated by `scripts/task-status.ts`.
4. **CR2-R4.4** (W0-05) CR-01 task 51 SHALL hold checkboxes 51.1 to 51.13, one per CR1-R50 criterion, each naming the
   CR-02 tasks that deliver it.
5. **CR2-R4.5** (W0-05) `tech.md` and `structure.md` SHALL name the stack as built (raw SQL and `pg`, own scrypt and
   session auth, hand-written validators, `node:test` and a seeded property helper, npm), and `product.md` SHALL carry
   the non-goal amendment of Addendum 02 section 2.2.

### Requirement CR2-R5: Navigation, deep links and the judge tour

**Source:** UX-route items; LM-07; B8. **Zone:** Z0. **Wave:** W0.

#### Acceptance Criteria

1. **CR2-R5.1** (W0-06) THE nav model SHALL hold `/campaigns`, hidden until ZH's pages ship.
2. **CR2-R5.2** (W0-06) THE demo deep-link allow-list SHALL include `/admin?tab=integrations` and
   `/trust#trust-passport-h`.
3. **CR2-R5.3** (W0-06) THE Judge_Tour step 8 SHALL keep `/consent#passport-wallet`.
4. **CR2-R5.4** (W6-01) WHEN a member of a demo copy (owner or staff) is signed in, THE member nav SHALL end with a "Kiro
   Lab" link to `/lab` and THE command palette SHALL list it as a page; a real workspace's nav and palette SHALL stay as
   they are. THE Judge_Tour step 9 SHALL keep opening Expo Mode and SHALL show the words "Kiro Lab" in its text as a
   separate link to `/lab`. This adds to CR1-R19.2 and CR1-R47.1 for a demo copy and to the step 9 of CR2-R33.2.

### Requirement CR2-R6: V1 page wrapper

**Source:** UX-1; WIN-05 (part). **Zone:** Z0. **Wave:** W0.

#### Acceptance Criteria

1. **CR2-R6.1** (W0-07) `AppPage` SHALL render the V1 `ap-wrap` chrome (kicker, title, actions) and map the legacy
   `.app-*` classes, so converting a page is a wrapper swap plus class clean-up.
2. **CR2-R6.2** (W0-07) WHEN `/review` is converted on a scratch branch, it SHALL match `/pipeline`'s chrome in light,
   dark, Kiroween and system themes with no axe violation.

### Requirement CR2-R7: Zone and branch rules

**Source:** build method. **Zone:** Z0. **Wave:** W0.

#### Acceptance Criteria

1. **CR2-R7.1** (W0-08) THE design SHALL give the agent brief, one branch per zone per wave (`cr2/w<n>-z<letter>`),
   the merge order and the JSON report shape.
2. **CR2-R7.2** (W0-08) A zone SHALL edit only its Owns paths; any other change SHALL be a request in its report.

### Part 1. Bugs and loop breaks (Wave 1)

### Requirement CR2-R8: Auth and platform routes

**Source:** Loop D BREAK 1 and 3; persona 6; LM-01, LM-05, LM-08; ACT-01; CR1-R50.3, CR1-R50.5; B3, B7. **Zone:**
ZA. **Wave:** W1. **Decision:** D5.

#### Acceptance Criteria

1. **CR2-R8.1** (W1-A1) WHEN `requireSession` returns limited for `/api/palette`, THE route SHALL answer
   `apiLimitResponse` (429 with `Retry-After`); WHEN signed out, it SHALL answer 401.
2. **CR2-R8.2** (W1-A2) WHILE `SIGNUP_OPEN` is false, `/signup` SHALL show a closed notice that says how to ask for an
   invite, `/api/auth/signup` SHALL refuse, and `/signin` SHALL NOT show "Create an account". WHILE it is true, all
   three SHALL offer sign-up.
3. **CR2-R8.3** (W1-A3) WITH JavaScript off, `/` and `/pricing` SHALL render their content, not "Loading…"; signed-in
   routes SHALL still show their own loading skeletons.
4. **CR2-R8.4** (W1-A4) WHEN a form post is rate limited, THE answer SHALL redirect with `?error=` to the page the form
   was on (the same-origin Referer), else to the request's own path when it is a page, else to Today; never to an `/api`
   route.
5. **CR2-R8.5** (W1-A5) A same-origin POST with `Origin: null` and `Sec-Fetch-Site: same-origin` SHALL pass the CSRF
   check; a cross-site request SHALL fail it.

### Requirement CR2-R9: Draft lifecycle

**Source:** Loop A BREAK 2 and 3; Loop B BREAK 1; ACT-09; persona 1 and 2; CR1-R50.11 (CR-A04). **Zone:** ZB.
**Wave:** W1. **Decision:** D6.

#### Acceptance Criteria

1. **CR2-R9.1** (W1-B1) WHEN the user opens a draft in WhatsApp or mail, THE App SHALL run the consent check and
   record `handed_over`; WHEN the user chooses "I sent it", THE App SHALL set `sent_confirmed_at` (migration 0038).
2. **CR2-R9.2** (W1-B1) Outcomes, Today counts and reminders SHALL treat a draft as sent only when `sent_confirmed_at`
   is set (CR2-P7).
3. **CR2-R9.3** (W1-B2) THE number check SHALL accept a number that occurs as a whole number in the sources or in
   Own_Identifiers, after normalising Devanagari and other Indian digits; "500" SHALL NOT match inside "15000"; every
   other number SHALL fail closed with the existing message (CR2-P3).
4. **CR2-R9.4** (W1-B3) `composeDraft` SHALL create a waiting draft for each of the five Purposes only when the
   Consent_Gate allows that Purpose and channel, run the injection and number checks, store `origin`, and never send
   (CR2-P1, CR2-P2).
5. **CR2-R9.5** (W1-B3) EVERY existing caller (capture, revival, demo) SHALL create its drafts through `composeDraft`
   with its existing behaviour unchanged.

### Requirement CR2-R10: Pipeline, people and revival wording

**Source:** UX-2, UX-3; LM-03. **Zone:** ZC. **Wave:** W1.

#### Acceptance Criteria

1. **CR2-R10.1** (W1-C1) People and Pipeline SHALL read stage labels from one map; "Handed over or Won" SHALL read
   "Won"; Negotiating SHALL show its own label in both places.
2. **CR2-R10.2** (W1-C2) Nav and headings SHALL say Revival, and the autopsy SHALL read "Revival › Deal autopsy", with
   "Resurrection" only as the Kiroween kicker.
3. **CR2-R10.3** (W1-C3) WHEN an AI budget refuses a revival draft, THE Revival page SHALL say which limit (daily, plan
   day or plan month) ran out and when it resets, from `BudgetRefusal`.

### Requirement CR2-R11: Reminders data

**Source:** Loop B BREAK 2; persona 1. **Zone:** ZD. **Wave:** W1.

#### Acceptance Criteria

1. **CR2-R11.1** (W1-D1) Migration 0037 SHALL create `reminders` with forced RLS, and a person SHALL be able to hold any
   number of open Reminders (CR2-P13).
2. **CR2-R11.2** (W1-D1) `scheduleReminder`, `listReminders`, `snooze` and `done` SHALL write an audit row per change,
   and the engine's single next action SHALL be unchanged.
3. **CR2-R11.3** (W5-06) WHEN an Owner exports a Person (AC-R40.8), THE export SHALL list the Person's Reminders, and those
   of everyone merged into them, with title, kind, note, due day, snooze day, state, created and done times and no
   reminder, member or actor id. New: closes the W1-D1 parked item; AC-R40.8 and CR1-R42.1 are unchanged otherwise.

### Requirement CR2-R12: Expo Mode reliability

**Source:** persona 3 and 5; Loop A; Loop C BREAK 1; Loop E BREAK 1 and 2; LM-04; ACT-04; CR1-R50.9; B5. **Zone:**
ZE. **Wave:** W1.

#### Acceptance Criteria

1. **CR2-R12.1** (W1-E1) Expo Mode SHALL NOT save a capture with no consent choice unless it shows "No follow-up will
   be drafted. Ask now" with the visitor QR one tap away; THE event page SHALL count not-asked captures with an "Ask
   via QR" action.
2. **CR2-R12.2** (W1-E2) THE service worker SHALL cache `start_url` `/events` and the event list, so an offline launch
   shows the list and links into cached capture screens.
3. **CR2-R12.3** (W1-E3) WHEN sync answers 401, Expo Mode SHALL show "Sign in again to sync N cards" with a sign-in
   link back to the capture page; WHEN it answers 503, it SHALL show "Will retry"; no capture SHALL be lost.
4. **CR2-R12.4** (W1-E4) THE voice job SHALL delete the audio only after the outcome is saved and committed; WHEN saving
   throws, the audio SHALL stay for a retry.
5. **CR2-R12.5** (W1-E5) A capture with no readable name SHALL be kept for review; for a minor, no contact field SHALL
   be kept, only the photo until reviewed, then deleted (CR2-P5); a card with phone and email SHALL record a basis per
   channel.
6. **CR2-R12.6** (W5-01) Expo Mode SHALL start every capture with no agreement answer chosen, on first load and after
   every save, and SHALL NOT keep the answer on the phone, because a basis belongs to the one person who gave it
   (`compliance.md`). This replaces AC-R3.3b, which preselected the last answer used at the event.

### Requirement CR2-R13: Visitor and guardian loops

**Source:** Loop A BREAK 1; Loop C BREAK 2; PLUG-02; persona 5. **Zone:** ZF. **Wave:** W1.

#### Acceptance Criteria

1. **CR2-R13.1** (W1-F1) WHEN a visitor submits the booth form, EACH Purpose the visitor ticked SHALL yield at most
   one waiting draft through `composeDraft`, `follow_up` first; nothing SHALL be sent.
2. **CR2-R13.2** (W1-F2) THE guardian link page SHALL offer a WhatsApp share button (`wa.me` with prefilled text) and a
   QR of the link beside Copy.

### Requirement CR2-R14: Import correctness

**Source:** persona 4; CR1-R50.2 (CR-S08), CR1-R50.9; CR-A04 (prompt); B6. **Zone:** ZG. **Wave:** W1.

#### Acceptance Criteria

1. **CR2-R14.1** (W1-G1) WhatsApp times SHALL be read in the workspace time zone (default Asia/Kolkata) and stored as
   correct UTC instants; existing imports SHALL be shown correctly.
2. **CR2-R14.2** (W1-G2) WHEN the other person of a chat has no phone or email, THE result SHALL ask for one inline,
   and entering it SHALL record the contact and unblock the follow-up.
3. **CR2-R14.3** (W1-G3) WHILE an import is in progress, its page SHALL refresh every 3 seconds, with a meta refresh
   when JavaScript is off, and SHALL keep "Check again".
4. **CR2-R14.4** (W1-G4) THE parser and the `chat_extract` prompt SHALL treat "You" and "me" the same; a contact's line
   or sender name "You" SHALL NOT be read as the user's own (unspoofable marker, `You:` escaped at line starts); the
   red-team set SHALL pass.

### Requirement CR2-R15: Consent wallet

**Source:** persona 6; LM-07; B2. **Zone:** ZI. **Wave:** W1.

#### Acceptance Criteria

1. **CR2-R15.1** (W1-I1) `/consent` SHALL render the Passport wallet with id `passport-wallet` for the signed-in
   workspace, and Judge_Tour step 8 SHALL land on it.

### Requirement CR2-R16: Admin, ops and budget messages

**Source:** UX-4; LM-03, LM-09; Loop D BREAK 1. **Zone:** ZJ. **Wave:** W1.

#### Acceptance Criteria

1. **CR2-R16.1** (W1-J1) EVERY money amount on `/admin` and `/ops` SHALL use "₹"; the audit actions `plan.*`,
   `limit.*`, `charge.*`, `unit_cost.*` and `plan_request.*` SHALL have labels and targets; the yearly price SHALL be
   used where a plan is billed yearly; unused costing code SHALL be removed.
2. **CR2-R16.2** (W1-J2) `/admin` plan copy SHALL follow `SIGNUP_OPEN` and SHALL NOT invite sign-up while it is false.
3. **CR2-R16.3** (W1-J3) `reserve()` SHALL return a `BudgetRefusal` naming the limit and its reset time instead of
   `false`.

### Requirement CR2-R17: Public copy and showcase

**Source:** UX-4; persona 6; LM-06; CR1-R27.3. **Zone:** ZK. **Wave:** W1.

#### Acceptance Criteria

1. **CR2-R17.1** (W1-K1) THE number of taps from camera to "Saved" SHALL be counted on the capture screen, and that one
   number SHALL be used in every copy that states it (at most three).
2. **CR2-R17.2** (W1-K2) THE showcase curtain's range input SHALL stay visible and keyboard usable below 640 px and at
   Motion_Level off.
3. **CR2-R17.3** (W6-02) THE showcase curtain's split SHALL run from 25 to 85% (replacing the 10 to 92% of CR1-R27.2), so
   each panel always shows readable text, and SHALL start at 52% on every page show, including a page restored from the
   back-forward cache and a browser's restored form values; nothing SHALL focus the handle or the range input on load.

### Part 2. Features, journeys and one shell (Wave 2)

### Requirement CR2-R18: Password reset

**Source:** persona 1. **Zone:** ZA. **Wave:** W2. **Decision:** D1 (owner: email, with placeholders).

#### Acceptance Criteria

1. **CR2-R18.1** (W2-A6) WHEN a user asks for a reset on `/signin`, THE App SHALL mail a one-time link to the account's
   own address through the account mail port; WHILE no sender is set up, the page SHALL say "Email is not set up for
   this site yet. Ask your workspace owner for a reset link." and SHALL NOT reveal whether the address has an account.
2. **CR2-R18.2** (W2-A6) AN owner SHALL be able to issue a one-time reset link for a member from `/admin`, and an
   Operator for an owner from `/ops`; the link SHALL be shown once to the issuer.
3. **CR2-R18.3** (W2-A6) Reset tokens SHALL be stored as hashes only (migration 0043), expire after 30 minutes, work
   once, and every issue, mail and use SHALL be audited; using a link SHALL end the user's other sessions.
4. **CR2-R18.4** (W2-A6) Development, tests and demo copies SHALL use a Simulator outbox, so the mailed flow is tested
   end to end without a sender.

### Requirement CR2-R19: Composer and Approval desk

**Source:** PLUG-01, PLUG-03; UX-1; WIN-05; PRD F8 P1; persona 1. **Zone:** ZB. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R19.1** (W2-B4) THE composer SHALL enable only the Purposes the person has a basis for, give the reason for
   each disabled one, check numbers as the user types, and save a waiting draft through `composeDraft`.
2. **CR2-R19.2** (W2-B5) "I sent it" SHALL offer "remind me on" 1, 3 or 7 days or a chosen date, and SHALL create the
   Reminder through `scheduleReminder`.
3. **CR2-R19.3** (W2-B6) THE Approval desk SHALL use `AppPage` and offer J and K to move, A to approve, E to edit and S
   to skip, with a visible hint; the keys SHALL NOT act while focus is in a text field or on a control that uses them.

### Requirement CR2-R20: Quick lead and person actions

**Source:** PLUG-01; ACT-07; personas 1 and 5; UX-1; WIN-05. **Zone:** ZC. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R20.1** (W2-C4) THE quick lead drawer SHALL open from People, Pipeline, Today and the palette, and SHALL take
   name, phone or email, organisation, quote in ₹, note, consent method and an optional "draft a follow-up now".
2. **CR2-R20.2** (W2-C4) THE drawer SHALL go through identity resolution; a possible match SHALL go to `/review`, never
   an automatic merge (CR2-P8); with `ask_via_qr`, no basis SHALL be recorded until the visitor submits.
3. **CR2-R20.3** (W2-C4) A lead SHALL be addable by keyboard only in under 20 seconds, with no axe violation at 1440,
   360 and 320 px.
4. **CR2-R20.4** (W2-C5) THE person page SHALL offer Draft message (the composer), Add reminder, Edit deal value, and
   for a guardian-confirmed minor "Draft admissions update".
5. **CR2-R20.5** (W2-C6) People, person, review and revival pages SHALL use `AppPage`, and their empty states SHALL
   offer "Add a person" as well as import.

### Requirement CR2-R21: Reminders on screen, calendar files and the morning brief

**Source:** PLUG-03; persona 1. **Zone:** ZD. **Wave:** W2. **Decision:** D3.

#### Acceptance Criteria

1. **CR2-R21.1** (W2-D2) Today SHALL list due Reminders, overdue first, with Done and Snooze (1 day, 3 days, a chosen
   date), and the reminder form SHALL be exported for the person page.
2. **CR2-R21.2** (W2-D3) `/api/reminders/[id]/ics` and `/api/reminders/week.ics` SHALL return valid RFC 5545 files for
   one Reminder or the next 7 days, with names and notes only and no phone or email.
3. **CR2-R21.3** (W2-D4) THE owner SHALL be able to turn on a morning brief with an HTTPS webhook in Slack, Discord or
   Zapier format and a local time; the message SHALL hold counts and first names only.
4. **CR2-R21.4** (W2-D4) THE brief SHALL connect only to public addresses (CR2-P12), try at most 3 times, and log each
   failure without the URL's path or query.

### Requirement CR2-R22: Card batch upload

**Source:** PRD task 5.2; original task 37; AC-R4. **Zone:** ZE. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R22.1** (W2-E6) A batch SHALL take up to 200 images and show the estimated AI cost for confirmation first
   (zero in Sandbox_Mode); migration 0044 SHALL record the batch.
2. **CR2-R22.2** (W2-E6) EACH card SHALL go to the existing card review, `card_given` SHALL be recorded only when the
   user confirms it, and a demo action SHALL upload 12 sample cards.

### Requirement CR2-R23: Booth handshake

**Source:** WIN-01; persona 3. **Zones:** ZE (Expo side), ZF (consent side). **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R23.1** (W2-E7) AFTER a not-asked capture, Expo Mode SHALL offer a full-screen QR for
   `/c/e/<event>?capture=<token>` with a single-use, short-lived token; the visitor's page SHALL offer the rep's vCard
   and a one-tap consent form.
2. **CR2-R23.2** (W2-F4) WHEN the visitor submits with a valid token, THE App SHALL record the visitor's own basis on
   that capture's person, issue the signed receipt and call `composeDraft` (CR2-P6); a used or expired token SHALL
   fall back to the plain booth form.
3. **CR2-R23.3** (W2-F4) THE visitor's page SHALL show nothing about any other person.

### Requirement CR2-R24: Event recap with staff attribution

**Source:** persona 2; original task 54. **Zone:** ZE. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R24.1** (W2-E8) THE event recap SHALL show, per staff member, captures, consent rate and drafts approved, and
   the event's quoted pipeline; only the owner SHALL see it.

### Requirement CR2-R25: Guardian draft

**Source:** Loop C BREAK 3; PLUG-02; parked H/44.1. **Zone:** ZF. **Wave:** W2. **Decision:** D4.

#### Acceptance Criteria

1. **CR2-R25.1** (W2-F3) WHEN a guardian confirms, THE App SHALL create an `admissions_updates` draft addressed to the
   guardian's contact (migration 0041), waiting on the desk.
2. **CR2-R25.2** (W2-F3) Hand_Over SHALL open WhatsApp or mail to the guardian; the minor's own contact SHALL NOT be
   stored (CR2-P5); revival SHALL stay blocked.

### Requirement CR2-R26: Paste and stitch

**Source:** WIN-02; CR1-R50.9 (matched line). **Zones:** ZG (backend), ZK (UI). **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R26.1** (W2-G5) `importSnippet` SHALL run pasted text of up to 20 kB through the normal import pipeline, and
   each fact SHALL store and quote its matched line, not the whole window.
2. **CR2-R26.2** (W2-G5) THE result SHALL link to the stitched person and any draft, and the red-team set SHALL pass for
   pasted text.
3. **CR2-R26.3** (W2-K5) `/demo` SHALL offer a paste box with a sample Hinglish snippet and an animation of sources
   joining one person and a draft appearing; at Motion_Level off it SHALL show the end state.

### Requirement CR2-R27: Campaigns

**Source:** PLUG-04; persona 2; Loop B BREAK 3. **Zone:** ZH. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R27.1** (W2-H1) `/campaigns` SHALL be owner only and filter by event, tag, stage, Purpose and channel, with
   live counts from `eligibleAudience` such as "28 eligible · 4 no marketing opt-in · 2 withdrawn"; migration 0039
   SHALL create `campaigns` and `campaign_members` with RLS.
2. **CR2-R27.2** (W2-H2) A wave SHALL turn one template into one waiting draft per eligible person through
   `composeDraft`, each with a withdraw link, and no draft for an excluded person (CR2-P4).
3. **CR2-R27.3** (W2-H2) THE desk SHALL filter drafts by campaign, and the campaign SHALL show progress per wave (opened
   and "I sent it").

### Requirement CR2-R28: Exports and print pages

**Source:** persona 2; original tasks 45 and 49; WIN-05. **Zone:** ZH. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R28.1** (W2-H3) People, pipeline and an audience SHALL export as CSV with a UTF-8 BOM and formula-injection
   escaping (CR2-P10); exports SHALL be owner only and each SHALL write an audit row.
2. **CR2-R28.2** (W2-H4) A receipt and an event packet SHALL have print-styled pages; the receipt SHALL show its hashes
   and the verify QR, the packet the recap and pipeline; no PDF library SHALL be added.

### Requirement CR2-R29: Verification inside the workspace

**Source:** Loop E BREAK 3; WIN-03. **Zone:** ZI. **Wave:** W2. **Decision:** D2 (owner: nothing public).

#### Acceptance Criteria

1. **CR2-R29.1** (W2-I2) A signed-in user SHALL be able to verify an export of their own workspace on `/verify`
   against its key bundle (`verificationKeyBundle`), and THE page SHALL name the first line that breaks the chain when
   one was changed.
2. **CR2-R29.2** (W2-I2) `/consent` SHALL show a Trust panel (chain head, checkpoints, a verify button); in a judge's
   demo copy it SHALL carry the Judge Mode highlight.
3. **CR2-R29.3** (W2-I2) No route SHALL serve a workspace's key, checkpoints or verification result to anyone who is not
   signed in to that workspace; no key SHALL be published.

### Requirement CR2-R30: Go live and Own_Identifiers

**Source:** Loop D BREAK 2; PLUG-05; persona 1; CR-U07. **Zone:** ZJ. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R30.1** (W2-J5) AN Operator SHALL see preflight checks (grievance contact, plan, owner MFA, domain if
   required) and SHALL Go_Live a workspace with a reason, or return it to Sandbox_Mode; each SHALL write one
   `ops_audit` row and a workspace audit row (migration 0040).
2. **CR2-R30.2** (W2-J5) THE owner SHALL see the Go_Live status and the open checks on `/admin`.
3. **CR2-R30.3** (W2-J6) THE owner SHALL list the business's phones, emails, GSTIN and SKU codes; `ownIdentifiers`
   SHALL return them and the number check SHALL use them.
4. **CR2-R30.4** (W2-J6) THE MCP key SHALL be shown inside `/admin`, not as a bare HTML page.

### Requirement CR2-R31: Time travel in demo copies

**Source:** WIN-04; original task 43. **Zone:** ZK. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R31.1** (W2-K4) THE judge bar SHALL offer +14 days, +30 days and Reset, which set `clock_offset_days` on demo
   copies only; anywhere else the action SHALL be refused (CR2-P11).
2. **CR2-R31.2** (W2-K4) Today, Revival and Reminders SHALL move with the offset.
3. **CR2-R31.3** (W5-02) THE Today revival count (the "Review revival queue (n)" button and the "stalled deals are worth
   reviving" sentence) SHALL be the number of deals `/revival` lists for the same workspace at the same workspace time,
   demo offset included, read through the one count both pages share. This replaces the Next_Action_Engine `revive` count
   AC-R9.4c used for that number; the person page's next action is unchanged.
4. **CR2-R31.4** (W5-04) WHEN an owner Demo_Copy is created, THE Demo_Service SHALL also write, in the copy's one
   transaction, two sample Reminders for seeded people through the reminder service (one 2 days overdue, one due
   tomorrow, dated from the Clock) and one follow-up campaign by email to the Hot cards with its first wave launched
   through the campaign launch, so the Consent_Gate decides each draft: one waiting draft, labelled Simulated, per person
   who agreed to that Purpose and channel, none for anyone else, none that starts a revival cooldown (AC-R10.5), and
   nothing sent. This adds to the seed contents of AC-R13.7 and replaces the empty Approval desk an owner copy started
   with.

### Requirement CR2-R32: One shell

**Source:** UX-1; WIN-05. **Zones:** ZB, ZC, ZE, ZF, ZG, ZI, ZK. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R32.1** (W2-E9) Events, capture and card pages SHALL use `AppPage`, and the capture screen SHALL keep its
   phone-first layout.
2. **CR2-R32.2** (W2-F5) THE public consent and guardian pages SHALL use the V1 public style of `/trust` and be
   readable at 320 px.
3. **CR2-R32.3** (W2-G6) Imports list, new and result pages SHALL use `AppPage`.
4. **CR2-R32.4** (W2-I3) `/consent` SHALL use `AppPage` and keep the wallet.
5. **CR2-R32.5** (W2-K6) `/demo` SHALL use `AppPage` with the persona buttons unchanged.
6. **CR2-R32.6** (W2-B6, W2-C6, W2-E9, W2-F5, W2-G6, W2-I3, W2-K6) EVERY converted page SHALL pass axe in four themes
   at 1440, 360 and 320 px with no horizontal page scroll.
7. **CR2-R32.7** (W5-03) WHEN a member of a demo copy opens `/demo`, THE App SHALL show the member top bar with Sign out
   and label the persona buttons "Start a fresh copy as owner", "... as booth staff" and "... as admissions officer", with
   "This replaces your current demo copy." under them; a visitor and a member of a real workspace SHALL see `/demo` as
   before. THE Judge_Tour panel SHALL start folded on every page except `/demo` and Today, and at 360 px on every page.
   This replaces "persona buttons unchanged" in CR2-R32.5 for a demo copy.
8. **CR2-R32.8** (W6-03) WHERE the Judge_Tour panel is shown and the screen is narrower than 768 px, THE page SHALL end
   with bottom room of the panel's height plus 16 px, and a control scrolled into view SHALL stop above the panel. ON
   `/capture/*` below 768 px, THE folded panel SHALL be a pill at most 48 px tall and 160 px wide at the bottom right,
   whose button keeps the name "Judge Mode (3-minute tour · n/11)", `aria-expanded` and `aria-controls` and opens the
   full panel; no agreement answer and not the Capture button SHALL be under it. This replaces the `min(330px, 92vw)`
   width of CR1-R24.1 for the folded panel on `/capture/*` below 768 px.
9. **CR2-R32.9** (W6-04) WHEN booth staff or the admissions officer is chosen on `/demo`, by a visitor or in a demo
   copy, THE App SHALL start the new copy in Expo Mode: booth staff on the copy's latest trade show, the admissions
   officer on its college fair (a `next` carried by a link to `/demo` still wins). Each staff card SHALL name only pages
   staff cannot open. This replaces the first page of these two personas (Today and Events) for the `/demo` buttons,
   and "No owner pages" on their cards.

### Requirement CR2-R33: Integration of Wave 2

**Source:** integration. **Zone:** Z0. **Wave:** W2.

#### Acceptance Criteria

1. **CR2-R33.1** (W2-Z1) THE nav SHALL show `/campaigns`, the Judge_Tour SHALL gain time-travel and handshake steps,
   `/lab` SHALL list the CR-02 spec, and `/docs` SHALL have a page per new feature (what it does, its limits,
   troubleshooting).
2. **CR2-R33.2** (W5-05) THE Judge_Tour SHALL have 11 steps, with the header "Judge Mode (3-minute tour · n/11)": steps
   1 to 9 keep their numbers, step 9 opens Expo Mode for the booth event of the visitor's demo copy (and `/lab` still
   counts as step 9), step 10 "Paste a chat and watch it stitch to Priya Nair" opens `/demo#paste`, and step 11 "Add a
   quick lead" opens `/people/new`, each in the visitor's demo copy. This replaces the "n/9" of CR1-R24.1 and the 9 steps
   of CR1-R24.2.

### Part 3. Hardening and the long tail (Wave 3)

### Requirement CR2-R34: Identity safety

**Source:** CR1-R50.1 (CR-S05); ACT-13. **Zone:** ZC. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R34.1** (W3-C8) WHEN a public form or a card matches an existing email or phone, THE App SHALL create a pending
   match in `/review`, and SHALL NOT add an identity or re-activate a withdrawn person until a person decides (CR2-P8).

### Requirement CR2-R35: Password hashing limit

**Source:** CR1-R50.3 (CR-S09). **Zone:** ZA. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R35.1** (W3-A7) scrypt SHALL run at most 2 at a time, with a queue cap that answers 503 beyond it.

### Requirement CR2-R36: Jobs and AI isolation

**Source:** CR1-R50.7 (CR-D07), CR1-R50.8 (CR-D08). **Zone:** ZL. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R36.1** (W3-L1) No database transaction SHALL be open across an AI call (CR2-P9); the budget SHALL be reserved
   on the autocommit pool; results SHALL be written in a short second transaction and SHALL be idempotent on retry.
2. **CR2-R36.2** (W3-L2) THE Scheduler and the Worker SHALL run as two processes with their own entry points;
   `claim_job` SHALL honour a priority; identity resolution SHALL take the review-identity lock.

### Requirement CR2-R37: Uploads and live voice

**Source:** CR1-R50.10 (CR-D10); ACT-14; persona 3; Loop E BREAK 2. **Zones:** ZL, ZE. **Wave:** W3. **Decision:** D8.

#### Acceptance Criteria

1. **CR2-R37.1** (W3-L3) Browser uploads SHALL go straight to the private S3 bucket's `raw/` prefix through presigned
   URLs with strict CORS and a lifecycle rule; the Web process SHALL NOT buffer whole uploads; new uploads SHALL NOT be
   stored as `bytea`.
2. **CR2-R37.2** (W3-E10) WHEN live speech is configured, voice notes SHALL be transcribed by Amazon Transcribe batch
   through S3 and job polling, and the audio SHALL be deleted from S3 after the job whatever the outcome.

### Requirement CR2-R38: AI configuration

**Source:** CR1-R50.11 (CR-A02, CR-A03). **Zone:** ZL. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R38.1** (W3-L4) Model ids and the India inference profile SHALL come from config; every `budget.json` SHALL
   have `maxOutputTokens`; the day SHALL be computed once per call; missing usage SHALL count as the reserved amount;
   the revival budget SHALL be read from its file.

### Requirement CR2-R39: MCP listing and tools

**Source:** CR1-R50.12 (CR-M01, CR-M02). **Zone:** ZL. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R39.1** (W3-L5) MCP `search_people` SHALL use `LISTED_PERSON_SQL` and match in SQL; a read-only "people
   without a basis" tool SHALL exist; `today` SHALL include recent events with dates; RPC framing SHALL reject malformed
   frames.

### Requirement CR2-R40: Workspace locks

**Source:** CR1-R50.4 (CR-S10). **Zone:** ZL. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R40.1** (W3-L6) `ap_app` SHALL NOT change `workspaces.sandbox` or `signing_key_id` except through the audited
   path, nor `clock_offset_days` except through the demo action (migration 0045, CR2-P11); the ledger and 0032 locks
   SHALL use `hashtextextended`.

### Requirement CR2-R41: Stack hygiene

**Source:** CR1-R50.13 (CR-O02, CR-U07). **Zone:** ZL (with Z0 for `.gitignore`, `public/` and styles). **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R41.1** (W3-L7) THE deploy SHALL check the compose download's checksum, bound the SSM poll, ignore
   `cdk.context.json`, ship PNG app icons, and give `summary` and `select` 44 px targets.

### Requirement CR2-R42: Retention and key rotation

**Source:** original tasks 36 and 57; CR1-R50.5 (receipt wording). **Zone:** ZL. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R42.1** (W3-L8) A scheduled purge SHALL apply the retention the receipt states (migration 0046), and the
   receipt's words SHALL match what the job does.
2. **CR2-R42.2** (W3-L8) Signing key rotation SHALL keep every earlier receipt verifiable.

### Requirement CR2-R43: Two-sided and Indian-language cards

**Source:** original task 51. **Zone:** ZE. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R43.1** (W3-E11) Front and back of a card SHALL merge into one capture, and Devanagari and Tamil names SHALL
   be kept as written with a Latin transliteration.

### Requirement CR2-R44: Group chats and multi-party mail

**Source:** persona 4; original task 50; CR1-R50.9 (one owner per sender). **Zone:** ZG. **Wave:** W3. **Decision:** D7.

#### Acceptance Criteria

1. **CR2-R44.1** (W3-G7) A WhatsApp group import SHALL ask which participants are buyers and create one person per
   chosen participant, with no basis assumed from the group.
2. **CR2-R44.2** (W3-G7) A multi-party mail thread SHALL give each sender their own person (one owner per sender).

### Requirement CR2-R45: Check scripts

**Source:** CR1-R50.6 (CR-S12). **Zone:** Z0. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R45.1** (W3-Z2) `check:copy` SHALL read `src/views`, `components`, README, prompts and power, with an explicit
   list of compliance routes that must say "Not legal advice".
2. **CR2-R45.2** (W3-Z2) `scan:secrets` SHALL skip only the matched `process.env` span, not the whole line, and SHALL
   catch `scheme://user:pass@` passwords.

### Requirement CR2-R46: Next.js 16

**Source:** npm audit (1 high, 1 moderate via `next@15.5.29`). **Zone:** Z0. **Wave:** W3.

#### Acceptance Criteria

1. **CR2-R46.1** (W3-Z3) `npm audit --omit=dev` SHALL report no advisory, and the full gate SHALL pass on Next.js 16,
   upgraded last and alone on its own branch.

### Part 4. Release (Wave 4)

### Requirement CR2-R47: Release

**Source:** Gate G4; README owner TODOs; CR-O03. **Zones:** Z0, owner. **Wave:** W4. **Decision:** D9.

#### Acceptance Criteria

1. **CR2-R47.1** (W4-01) `demo-path` SHALL pass against `E2E_BASE_URL`, README golden-path steps 4 to 6 and 11 SHALL
   be walked by hand and recorded, and the owner SHALL confirm the stack sizes and domain.
2. **CR2-R47.2** (W4-02) `docs/gallery/` SHALL hold light, dark and Kiroween screenshots at desktop and phone for every
   page in the video.
3. **CR2-R47.3** (W4-03) THE repo SHALL be public with the Kiro evidence and the AI-tool disclosure, the video SHALL be
   3 minutes or less, and the `submission` tag and the `develop` branch SHALL exist.

## Traceability

| CR2 requirement | Tasks | Addendum 02 | CR-01 or original ids |
|---|---|---|---|
| R1 to R7 | W0-01 to W0-08 | 5.1 | CR1-R50.13 |
| R8 | W1-A1 to W1-A5 | 5.2, 2.2 | CR1-R50.3, CR1-R50.5 |
| R9 | W1-B1 to W1-B3 | 5.2, 6.1, 6.2 | CR1-R50.11 |
| R10 | W1-C1 to W1-C3 | 5.2 | — |
| R11 | W1-D1 | 5.2, 6.3 | — |
| R12 | W1-E1 to W1-E5 | 5.2 | CR1-R50.9 |
| R13 | W1-F1, W1-F2 | 5.2, 6.6 | — |
| R14 | W1-G1 to W1-G4 | 5.2 | CR1-R50.2, CR1-R50.9, CR1-R50.11 |
| R15 to R17 | W1-I1, W1-J1 to W1-J3, W1-K1, W1-K2 | 5.2 | CR1-R27.3 |
| R18 to R33 | Wave 2 tasks | 5.3, 6 | original tasks 37, 43, 45, 49, 54; H/44.1 |
| R34 to R46 | Wave 3 tasks | 5.4 | CR1-R50.1 to CR1-R50.13; original tasks 36, 50, 51, 57 |
| R47 | W4-01 to W4-03 | 5.5 | CR1-R50.13 |
