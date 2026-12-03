# ActionPotential PRD Addendum 02: loop breaks, new journeys and hardening (CR-02)

| | |
|---|---|
| Status | **Approved for planning by the owner on 2026-12-03** (the unified build plan CR-02). D1 and D2 answered by the owner on 2026-12-03; D3 to D9 left to the builder's judgement at each phase (section 9.0). |
| Date | 2026-12-03 |
| Applies to | `PRD/ActionPotential-prd.md`, Addendum 01, `.kiro/specs/action-potential-cr-02/{requirements,design,tasks}.md`, `.kiro/steering/*.md` |
| Inputs | (1) The owner's three priorities: Priority 1 bugs and loop breaks, Priority 2 features, Priority 3 persona fixes. (2) The uploaded audit (ids LM, ACT, PLUG, WIN, UX) and its Phase K hardening list. (3) CR-01 phase K (CR1-R50.1 to CR1-R50.13), which this addendum absorbs. (4) A claim check of 35 file and line claims against `main` at `476408c` (PR #49 merged), section 11. |
| Spec | `.kiro/specs/action-potential-cr-02/`. Requirement ids `CR2-R<n>.<m>`, properties `CR2-P<n>`, task ids `W<wave>-<zone letter><n>` (for example `W1-A1`). |

## 1. Summary

- **86 tasks**, each assigned once to one zone and one wave.
- **13 zones** with disjoint file ownership: Z0 (the orchestrator) plus 12 builder zones, ZA to ZL.
- **5 gates**, G0 to G4. The full test suite runs once per gate, not per task.
- **22 tasks marked ▶ video:** they add something worth showing in the submission video.
- **9 decisions** for the owner (D1 to D9). Each has a recommended default, so work starts on it.

Every item of the three priorities appears once:

| Source | Wave |
|---|---|
| Priority 1: bugs and loop breaks | Wave 1 |
| Priority 2: features | Wave 2 |
| Priority 3: persona fixes | Wave 2 (persona items that duplicated a loop break or a feature were merged into that task) |
| The uploaded audit's Phase K hardening, and CR-01 phase K (CR1-R50) | Wave 3 |
| Release (public URL, gallery, video, Devpost, tag) | Wave 4 |

The source column of every task (section 5 and `tasks.md`) lists every item it covers.

## 2. Product principles (kept) and amendments

### 2.1 Principles every task keeps

1. The App never sends a message to a contact. Drafts wait for a person; hand-over opens the person's own WhatsApp or mail. The only mail the App sends is account mail to a user about their own account (D1).
2. Every draft goes through `composeDraft` and the Consent_Gate for its own purpose and channel.
3. Numbers in drafts must be grounded in sources or in the workspace's own identifiers; otherwise the check fails closed.
4. Consent records are append-only, signed and hash-chained. Ledger rows are never updated or deleted.
5. Every new table has forced row-level security (`check:migrations`); every query runs as the workspace (no `BYPASSRLS`).
6. Minors: no contact data is kept for the minor; only guardian flows.
7. Outside text (chats, mail, pasted snippets, card OCR) is data, never instructions; the red-team sets must pass.
8. Simulated AI in Sandbox_Mode and demo copies; any number shown in a demo is demo data.
9. Copy follows `copy-voice.md` and `check:copy`: plain words, no promises of outcomes, ₹ for money, Indian digit grouping.
10. Accessibility: axe WCAG A and AA clean in four themes at 1440, 360 and 320 px; 44 px targets; keyboard reachable.

### 2.2 Amendments to the original PRD and steering

| Where | Was | Becomes | Why |
|---|---|---|---|
| `product.md` non-goals | "No bulk marketing. It drafts one-to-one follow-ups that a person approves and sends." | "No bulk sending. Campaigns (CR-02) prepare one waiting draft per eligible person through the Consent_Gate for that purpose and channel. Each draft is approved and opened in the user's own WhatsApp or mail by a person." | Campaigns (CR2-R27) build many drafts at once. Nothing is sent by the App, so principle 1 holds. |
| Original PRD, "the App sends no email" | No outbound call of any kind | Two outbound paths, neither to a contact: the opt-in morning brief webhook (D3), counts and first names only, to an HTTPS address the owner gives; and account mail (D1), a password reset link to the user's own address, once the owner sets up the sender | D1 and D3. |
| Draft status | `handed_over` meant "sent" for Outcomes, Today counts and reminders | `handed_over` means "opened in WhatsApp or mail"; a separate "I sent it" sets `sent_confirmed_at`, and only that counts as sent | D6 default; Loop A BREAK 3. |
| Next action | One open next action per person | Unchanged for the engine's suggestion (`next_actions`, one open); a new `reminders` table holds any number of user reminders | Loop B BREAK 2. |
| Sign-up | Live at `/signup` while `/pricing` says demo only | One flag, `SIGNUP_OPEN`, read by `/signup`, `/api/auth/signup`, `/signin`, `/pricing` and `/admin` | D5 default; Loop D BREAK 1; CR1-R50.5. |
| Sandbox | Every workspace stays in Sandbox_Mode for ever | An operator can move a workspace out of Sandbox_Mode after preflight checks ("Go live"), and back | Loop D BREAK 2. |
| `tech.md` and `structure.md` | Drizzle, better-auth, Zod, Vitest, fast-check | Raw SQL migrations and `pg`, own scrypt and session auth, hand-written validators, `node:test`, a seeded property helper, npm | CR1-R50.13 (CR-Q03, OD-I = A). |
| CR-01 phase K | Task 51, thirteen bullets | Thirteen checkboxes 51.1 to 51.13, each delivered by the CR-02 tasks named in section 10 | One plan, no double tracking. |

## 3. The five loops and what breaks them

A loop is a journey that must end in a useful result for the user. Each break is a place where the journey stops today.

| Loop | Journey | Break | Fix |
|---|---|---|---|
| A | Capture or visitor form → consent → draft → hand-over → outcome | 1. A visitor QR submission or a guardian confirmation creates no draft | W1-F1, W2-F3 |
| | | 2. The business's own phone or GST number disables Approve, and "500" matches inside "15000" | W1-B2, W2-J6 |
| | | 3. "Open in WhatsApp" marks the draft as sent before anything was sent | W1-B1 |
| B | Follow-up cadence over weeks | 1. Every draft caller hard-codes `follow_up`, so no marketing or event update can be drafted | W1-B3 |
| | | 2. One reminder per person, and "remind me in 3 days" is fixed | W1-D1, W2-B5, W2-D2 |
| | | 3. No way to reach a consented audience | W2-H1, W2-H2 |
| C | Minor at a college fair → guardian → admissions update | 1. A blurry minor card (no readable name) is dropped | W1-E5 |
| | | 2. The guardian link must be forwarded by hand | W1-F2 |
| | | 3. A guardian-approved minor dead-ends: no draft can reach the guardian | W2-F3 (D4) |
| D | Sign-up → real workspace → plan → live | 1. `/pricing` says sign-up is demo only, `/signup` is open | W1-A2, W1-J2 |
| | | 2. No way out of Sandbox_Mode | W2-J5 |
| | | 3. The palette turns a rate limit (429) into "session ended" (401) | W1-A1 |
| E | Offline booth → sync → voice → proof | 1. The installed app does not open offline | W1-E2 |
| | | 2. Voice notes are off in production, and the audio is deleted even when saving failed | W1-E4, W3-E10 |
| | | 3. `/trust` verifies only the sample key (a design choice, section 11) | W2-I2 (D2) |

## 4. Personas

Persona numbers follow the owner's priority list. The role in brackets is read from the items under each persona.

| Persona | Items | Tasks |
|---|---|---|
| 1 (owner running follow-ups) | Empty states push to imports only; no manual lead; one reminder; fixed 3 days; own numbers block approval; no password reset; no way out of sandbox | W2-C4, W2-C5, W2-C6, W1-D1, W2-D2, W2-B5, W1-B2, W2-J6, W2-A6, W2-J5 |
| 2 (sales or marketing lead) | No campaigns; no exports; recap has three numbers and no staff view; no printable receipt | W2-H1 to W2-H4, W2-E8 |
| 3 (booth staff) | "Not asked" is the silent default; sync stops silently on 401 or 503; installed app does not open offline; no live voice | W1-E1, W1-E3, W1-E2, W3-E10, W2-E7 |
| 4 (owner importing chats) | Times shifted by 5 h 30 min; saved-name chats get no phone; status needs "Check again"; groups refused | W1-G1, W1-G2, W1-G3, W3-G7 |
| 5 (admissions officer) | Blurry minor dropped; guardian link by hand; guardian-approved minor dead-ends; no admissions update | W1-E5, W1-F2, W2-F3, W2-C5 |
| 6 (judge or first visit) | Public pages show "Loading…" with JavaScript off; tour step 8 lands on nothing; curtain slider hidden on phones; tap counts disagree; deep links refused | W1-A3, W1-I1, W1-K2, W1-K1, W0-06 |

## 5. Change requests by wave

Each row is one task. "Done when" is the acceptance test; the spec turns it into EARS criteria (`requirements.md`).

### 5.1 Wave 0: contracts and a green baseline (Z0 alone)

| Id | What | Done when | Source |
|---|---|---|---|
| W0-01 | Baseline on a fresh clone | Full CI green on the baseline branch except the known mobile-360 test; the time of each job recorded | Gate G0 |
| W0-02 | Fix the mobile-360 card X-ray reticle | At 360 px the outline moves down to the focused field (the test expects more than 5 px; CI got −495 and −554). `setLast` moves out of render into an effect or derived state | B1; LM-06 (card X-ray setState) |
| W0-03 | Write every contract with `NotBuilt` stubs | Each contract compiles, exports its types, throws `NotBuilt`, and names who implements it | Contracts before agents |
| W0-04 | Reserve migration numbers and the RLS checklist | Every zone knows its file name; the `check:migrations` rules are in the brief | Collision guard |
| W0-05 | Add the CR-02 spec | Every task id has a requirement id; `spec:sync` scans AC, CR1 and CR2 ids; CR-01 task 51 bullets become checkboxes; steering names the real stack | LM-10; ACT-06; CR1-R50.13 |
| W0-06 | Navigation, deep links and the judge tour | `/campaigns` in the nav, hidden until ZH ships; `/admin?tab=integrations` and `/trust#trust-passport-h` allowed; tour step 8 keeps `/consent#passport-wallet` | UX-route items; LM-07; B8 |
| W0-07 | V1 page wrapper for the shell migration | One wrapper renders V1 chrome for any page; `/review` converted on a scratch branch looks like `/pipeline` in four themes | UX-1; WIN-05 (part) |
| W0-08 | Agent brief and branch rules | One branch per zone per wave; zones never edit outside their Owns list; requests go in the JSON report | Build method |

### 5.2 Wave 1: Priority 1, bugs and loop breaks (parallel)

| Id | Zone | What | Done when | Source |
|---|---|---|---|---|
| W1-A1 | ZA | Rate limit answers 429, not "session ended" | When `requireSession` returns limited, `/api/palette` returns `apiLimitResponse` (429 and `Retry-After`); signed out still returns 401 | Loop D BREAK 3; LM-01; ACT-01 |
| W1-A2 | ZA | One sign-up rule everywhere | With `SIGNUP_OPEN` off, `/signup` shows a closed notice, the API refuses and `/signin` hides "Create an account"; with it on, all three agree | Loop D BREAK 1; persona 6; CR1-R50.5; B3 |
| W1-A3 | ZA | Public pages render without JavaScript | `/` and `/pricing` with JavaScript off show real content, not "Loading…"; signed-in routes still show skeletons | Persona 6; LM-05; B7 |
| W1-A4 | ZA | Rate-limited form posts return to their page | The redirect uses the request's own path with `?error=`, never `/` | LM-08 |
| W1-A5 | ZA | CSRF: `Sec-Fetch-Site: same-origin` when Origin is null | A same-origin POST with `Origin: null` and `Sec-Fetch-Site: same-origin` passes; cross-site still fails | CR1-R50.3 (CSRF half) |
| W1-B1 ▶ | ZB | Split "Open in WhatsApp or mail" from "I sent it" | Open keeps the consent check and records `handed_over`; reminders, Today counts and Outcomes treat a draft as sent only after "I sent it" (`sent_confirmed_at`) | Loop A BREAK 3; ACT-09 (part); D6 |
| W1-B2 | ZB | Number check accepts the business's own numbers and matches whole numbers | Numbers in `ownIdentifiers` pass; "500" no longer matches inside "15000"; Devanagari and other Indian digits are normalised; everything else still fails closed with the same message | Loop A BREAK 2; persona 1; CR1-R50.11 (CR-A04) |
| W1-B3 | ZB | `composeDraft` for all five purposes | Works for `follow_up`, `marketing_email`, `marketing_whatsapp`, `event_updates` and `admissions_updates`; each runs the gate for its own purpose; existing callers keep working | Loop B BREAK 1; persona 2 |
| W1-C1 | ZC | One stage vocabulary | People and Pipeline read one label map; "Handed over or Won" becomes "Won"; Negotiating shows as its own label in both places | UX-2 |
| W1-C2 | ZC | Revival naming and breadcrumb | Nav and headings say Revival; the autopsy reads "Revival › Deal autopsy"; "Resurrection" stays only as a Kiroween kicker | UX-3 |
| W1-C3 | ZC | Revival says which AI budget ran out and when it resets | Daily, plan and monthly limits each get their own sentence with the reset date | LM-03 (UI half) |
| W1-D1 | ZD | Many reminders per person (data and service) | A person can hold several open reminders; the engine's single next action is unchanged; RLS on the new table | Loop B BREAK 2; persona 1 |
| W1-E1 ▶ | ZE | No silent "Not asked" saves | Saving needs a consent choice, or shows "No follow-up will be drafted. Ask now" with the visitor QR one tap away; the event page counts not-asked captures with "Ask via QR" | Persona 3; Loop A; B5 |
| W1-E2 | ZE | Installed app opens offline | `start_url` `/events` and the event list are cached; an offline launch shows the list and links into cached capture screens | Loop E BREAK 1; persona 3 |
| W1-E3 | ZE | Visible banner when sync is signed out or the server is busy | 401 shows "Sign in again to sync N cards" with a link back to the capture page; 503 shows "Will retry"; nothing is lost | Persona 3 |
| W1-E4 | ZE | Voice audio survives a failed transcription | Audio is deleted only after the outcome is saved and committed; a thrown error leaves the audio for a retry | Loop E BREAK 2; LM-04; ACT-04 |
| W1-E5 | ZE | Nameless cards and blurry minors go to review | A capture with no readable name is kept for review (a minor keeps no contact field, only the photo until reviewed, then it is deleted); a card with phone and email records a basis per channel | Loop C BREAK 1; persona 5; CR1-R50.9 |
| W1-F1 ▶ | ZF | Visitor QR submissions create drafts | Each purpose the visitor ticked yields at most one waiting draft through `composeDraft` (`follow_up` first); nothing is sent | Loop A BREAK 1; PLUG-02 (part) |
| W1-F2 | ZF | Guardian link share buttons | A WhatsApp share button (`wa.me` with prefilled text) and a QR of the link beside Copy; the App still sends nothing | Loop C BREAK 2; persona 5 |
| W1-G1 | ZG | WhatsApp times use the workspace time zone | Times are read in the workspace time zone (default Asia/Kolkata); stored instants are correct UTC; existing imports are shown correctly | Persona 4; CR1-R50.9; B6 |
| W1-G2 | ZG | Saved-name chats ask for the phone number | When the other person has no phone or email, the result asks for one inline; entering it records the contact and unblocks the follow-up | Persona 4 |
| W1-G3 | ZG | Import status refreshes by itself | While in progress the page refreshes every 3 seconds (meta refresh with JavaScript off); "Check again" stays | Persona 4 |
| W1-G4 | ZG | Literal "You" sender handled the same in parser and prompt | "You" and "me" are treated the same; a contact's line or name "You" cannot pose as the user (unspoofable marker, `You:` escaped at line starts); the red-team set passes | CR1-R50.2 (CR-S08); CR-A04 (prompt) |
| W1-I1 ▶ | ZI | Passport wallet on `/consent` | `/consent` renders the wallet with id `passport-wallet`; tour step 8 lands on it | Persona 6; LM-07; B2 |
| W1-J1 | ZJ | Rupee sign and Phase M audit labels | "Rs " becomes "₹"; `plan.*`, `limit.*`, `charge.*`, `unit_cost.*` and `plan_request.*` have labels and targets; costing dead code removed; the yearly price is honoured | UX-4; LM-09 |
| W1-J2 | ZJ | Admin plan copy follows the sign-up rule | No "sign up" prompt when sign-up is closed | Loop D BREAK 1 (copy) |
| W1-J3 | ZJ | Typed AI budget refusals | `reserve()` returns which limit refused and when it resets, instead of `false` | LM-03 (data half) |
| W1-K1 | ZK | One tap count in all copy | The real taps on the capture screen are counted and that number is used everywhere (the limit is three) | UX-4 |
| W1-K2 | ZK | Showcase curtain slider on phones and with motion off | The range input stays visible and keyboard usable below 640 px and with motion off | Persona 6; LM-06; CR1-R27.3 |

### 5.3 Wave 2: Priority 2 and 3, features, journeys and one shell (parallel)

| Id | Zone | What | Done when | Source |
|---|---|---|---|---|
| W2-A6 | ZA | Password reset | "Forgot password" mails a one-time link through the account mail port (placeholder sender until the owner sets one up; Simulator outbox in tests and demo copies); owner-issued and operator-issued links stay; links single use, hashed, 30 minutes, audited | Persona 1; D1 |
| W2-B4 ▶ | ZB | Manual draft composer | Purpose (only consented purposes enabled, with the reason for the others), channel and text; numbers checked live; saves a waiting draft; ZC mounts it on the person page | PLUG-01; persona 1 |
| W2-B5 | ZB | "I sent it · remind me on …" with a date | Replaces the fixed 3 days with 1, 3 or 7 days or a date; creates a reminder through `scheduleReminder` | Persona 1; PLUG-03 (part) |
| W2-B6 ▶ | ZB | Approval desk on the V1 shell, with keyboard shortcuts | Uses `AppPage`; J and K move, A approves, E edits, S skips, with a visible hint and no conflict with screen readers | UX-1; WIN-05 (part); PRD F8 P1 |
| W2-C4 ▶ | ZC | Quick lead drawer everywhere, and from the palette | Name, phone or email, organisation, quote in ₹, note, consent method (verbal, card given, ask via QR), optional "draft a follow-up now"; possible duplicates go to `/review`; under 20 seconds by keyboard | PLUG-01; persona 1; ACT-07 |
| W2-C5 ▶ | ZC | Person page actions | Draft message (composer), Add reminder (ZD form), Edit deal value; for a guardian-confirmed minor, "Draft admissions update" | PLUG-01; personas 1 and 5 |
| W2-C6 | ZC | People, person, review and revival pages on the V1 shell | `AppPage` everywhere in the zone; empty states offer "Add a person" as well as import | UX-1; WIN-05 |
| W2-D2 ▶ | ZD | Reminders on Today and the person page | Today lists due reminders with Done and Snooze (1 day, 3 days, a date), overdue first; the form is exported for ZC | Persona 1; PLUG-03 |
| W2-D3 | ZD | Calendar files | Valid RFC 5545 files for one reminder or the next 7 days; names only, no phone or email | PLUG-03 (a) |
| W2-D4 | ZD | Opt-in morning brief | The owner turns it on, gives an HTTPS webhook (Slack, Discord or Zapier format) and a time; counts and first names only; SSRF guard; failures logged and retried at most 3 times | PLUG-03 (b); D3 |
| W2-E6 ▶ | ZE | Card batch upload | Up to 200 images; estimated AI cost shown and confirmed first (zero in Sandbox_Mode); each card goes to the existing review; `card_given` only when the user confirms; "Upload 12 sample cards" demo action | PRD task 5.2; original task 37; AC-R4 |
| W2-E7 ▶ | ZE | Booth handshake QR | After a not-asked capture, a full-screen QR opens `/c/e/<event>?capture=<token>`; the visitor gets the rep's vCard and a one-tap consent form; on submit the capture gains a signed receipt and a draft | WIN-01; persona 3 |
| W2-E8 | ZE | Event recap with staff attribution | Per staff member: captures, consent rate, drafts approved; quoted pipeline for the event; owner only | Persona 2; original task 54 |
| W2-E9 | ZE | Events, capture and card pages on the V1 shell | `AppPage` on every page in the zone; the capture screen keeps its phone-first layout | UX-1; WIN-05 |
| W2-F3 ▶ | ZF | Guardian confirmation ends in a deliverable draft | After a guardian confirms, an `admissions_updates` draft addressed to the guardian's contact waits on the desk; hand-over opens WhatsApp or mail to the guardian; revival stays blocked | Loop C BREAK 3; PLUG-02; parked H/44.1; D4 |
| W2-F4 ▶ | ZF | Capture-linked consent from the handshake QR | `?capture=<token>` links the form to the capture; submitting records the visitor's own basis on that person and calls `composeDraft`; a used or expired token falls back to the plain booth form | WIN-01 (consent side) |
| W2-F5 | ZF | Public consent and guardian pages on the V1 public style | Same tokens and type as `/trust`; readable at 320 px; axe clean | UX-1 |
| W2-G5 ▶ | ZG | Paste-and-stitch backend | Pasted text (up to 20 kB) runs the normal pipeline; each fact stores and quotes its matched line; the result links to the stitched person and any draft | WIN-02; CR1-R50.9 (matched line) |
| W2-G6 | ZG | Imports pages on the V1 shell | `AppPage` on list, new and result pages | UX-1; WIN-05 |
| W2-H1 ▶ | ZH | Audience builder (`/campaigns`) | Filter by event, tag, stage, purpose and channel; live counts such as "28 eligible · 4 no marketing opt-in · 2 withdrawn" from `eligibleAudience`; owner only | PLUG-04; persona 2; Loop B BREAK 3 |
| W2-H2 ▶ | ZH | Wave composer and launch queue | One template becomes one waiting draft per eligible person through `composeDraft` (with a withdraw link); drafts appear on the desk filtered by campaign; progress per wave | PLUG-04 |
| W2-H3 | ZH | CSV exports | People, pipeline and audience as CSV (UTF-8 BOM, formula-injection safe); owner only; each export audited | Persona 2; original task 49 |
| W2-H4 | ZH | Printable receipt and event packet | Print-styled pages (the browser's Save as PDF; no PDF library); the receipt shows hashes and the verify QR; the packet shows recap and pipeline | Persona 2; original task 45; WIN-05 (export) |
| W2-I2 ▶ | ZI | Verify real workspace exports inside the workspace | D2: nothing public; signed-in `/verify` checks an export of the user's own workspace against its key bundle; a Trust panel on `/consent`, highlighted in a judge's demo copy | Loop E BREAK 3; WIN-03; D2 |
| W2-I3 | ZI | Consent page on the V1 shell | `AppPage`; the wallet from W1-I1 kept | UX-1 |
| W2-J5 | ZJ | Sandbox graduation ("Go live") | The operator sees preflight checks (grievance contact, plan, owner MFA, domain if required) and a Go live action with a reason; the owner sees the status; audited; reversible by an operator | Loop D BREAK 2; PLUG-05; persona 1 |
| W2-J6 | ZJ | Own numbers settings | The owner lists business phones, emails, GSTIN and SKU codes; `ownIdentifiers` returns them; the number check uses them; the MCP key page renders inside `/admin` instead of bare HTML | PLUG-05 (allow-list); CR1-R50.13 (CR-U07 key page) |
| W2-K4 ▶ | ZK | Time travel in demo copies | +14 days and +30 days pills set `clock_offset_days` on demo copies only, with Reset; Today, Revival and reminders move; refused outside demo copies | WIN-04; original task 43 |
| W2-K5 ▶ | ZK | Paste-and-stitch UI on `/demo` | A paste box with a sample Hinglish snippet; the stitch animation shows sources joining one person and a draft appearing; motion off shows the end state | WIN-02 |
| W2-K6 | ZK | Demo page on the V1 shell | `AppPage`; persona buttons unchanged | UX-1 |
| W2-Z1 | Z0 | Wire new features into nav, tour, `/lab` and docs | The tour gains time-travel and handshake steps; `/docs` gets a page per new feature; `/lab` lists the CR-02 spec | Integration |

### 5.4 Wave 3: hardening and the long tail

| Id | Zone | What | Done when | Source |
|---|---|---|---|---|
| W3-C8 | ZC | Pending identity matches go to review | A public form or card that matches an existing email or phone creates a pending match in `/review`; no identity is added and no person is re-activated without a person deciding | CR1-R50.1 (CR-S05); ACT-13 |
| W3-A7 | ZA | Cap concurrent password hashing at 2 | A queue limits scrypt to 2 at once, with a queue cap that answers 503 beyond it | CR1-R50.3 (CR-S09) |
| W3-L1 | ZL | AI calls outside the job's database transaction | No transaction is held across an AI call; the budget is reserved on the autocommit pool; results written in a short second transaction; idempotent on retry | CR1-R50.8 (CR-D08) |
| W3-L2 | ZL | Separate scheduler process, review-identity lock, job priority | Scheduler and worker run as two processes; `claim_job` honours priority; identity resolution takes the review-identity lock | CR1-R50.7 (CR-D07) |
| W3-L3 | ZL | Presigned S3 uploads | Browser uploads go straight to S3 `raw/` with strict CORS and a lifecycle rule; the Web process never buffers 200 MB; new uploads no longer store `bytea` | CR1-R50.10 (CR-D10); ACT-14 |
| W3-L4 | ZL | Model configuration and output limits | Model id and India inference profile from config; every `budget.json` has `maxOutputTokens`; the day is computed once; missing usage counts as the reserved amount; the revival budget is read from its file | CR1-R50.11 (CR-A02, CR-A03) |
| W3-L5 | ZL | MCP uses the web's person listing | Shares `LISTED_PERSON_SQL` and matches in SQL; a read-only "people without a basis" tool; `today` gets recent events with dates; RPC framing hardened | CR1-R50.12 (CR-M01, CR-M02) |
| W3-L6 | ZL | Workspace mutation trigger and 64-bit lock keys | `sandbox` and `signing_key_id` change only through the audited path, and `clock_offset_days` only through the demo action; ledger and 0032 locks use `hashtextextended` | CR1-R50.4 (CR-S10) |
| W3-L7 | ZL | Stack hygiene | Compose download checksum; bounded SSM poll; `cdk.context.json` ignored; PNG app icons; 44 px `summary` and `select` targets | CR1-R50.13 (CR-O02, CR-U07) |
| W3-L8 | ZL | Retention purge and signing key rotation | A scheduled purge matches the receipt's retention words; rotation keeps old receipts verifiable | Original tasks 36 and 57; CR1-R50.5 (receipt wording) |
| W3-E10 | ZE | Live voice transcription | Amazon Transcribe batch through S3 and job polling; voice notes on in production when configured | Persona 3; Loop E BREAK 2; D8 |
| W3-E11 | ZE | Two-sided and Indian-language cards | Front and back merged; Devanagari and Tamil names kept as written plus a Latin transliteration | Original task 51 |
| W3-G7 | ZG | WhatsApp group chats and multi-party mail | A group import asks which participants are buyers and creates one person per chosen participant; a multi-party mail thread gives one owner per sender | Persona 4; original task 50; CR1-R50.9 (one owner per sender); D7 |
| W3-Z2 | Z0 | Check scripts cover views and components | `check:copy` reads `src/views` and `components`, README, prompts and power, with an explicit list of compliance routes; `scan:secrets` skips only the matched span (not whole `process.env` lines) and catches `scheme://user:pass@` | CR1-R50.6 (CR-S12) |
| W3-Z3 | Z0 | Upgrade Next.js to 16 | `npm audit --omit=dev` clean (clears the PostCSS advisory via `next@15.5.29`); full gate green; done last, alone, on its own branch | npm audit: 1 high, 1 moderate |

### 5.5 Wave 4: release

| Id | Zone | What | Done when | Source |
|---|---|---|---|---|
| W4-01 ▶ | Z0 | Deploy and prove the golden path on the public URL | `demo-path` passes against `E2E_BASE_URL`; README golden-path steps 4 to 6 and 11 walked by hand and recorded; the owner confirms the stack sizes and domain (CR-O03) | Gate G4; CR1-R50.13 (CR-O03) |
| W4-02 ▶ | Z0 | Gallery screenshots and the screenshot book | Light, dark and Kiroween at desktop and phone for every page in the video | README owner TODO |
| W4-03 ▶ | Owner | Kiro evidence, AI-tool disclosure, video, Devpost, tag | Repo public; category confirmed; video of 3 minutes or less; `submission` tag; `develop` branch | README owner TODOs |

## 6. New capabilities in detail

### 6.1 One draft service (`composeDraft`)

- Every draft, whatever its origin (manual, Expo, visitor QR, guardian, revival, campaign, demo), is created by one call: `composeDraft({ personId, purpose, channel, subject?, body?, origin, campaignId?, sources? }, ctx)`.
- It runs the Consent_Gate for that purpose and channel, the injection check and the number check, and returns a waiting draft or `Blocked` with the reason. It never sends.
- Purposes: `follow_up`, `marketing_email`, `marketing_whatsapp`, `event_updates`, `admissions_updates`. `admissions_updates` is allowed only to a guardian's contact after the guardian confirmed.
- `drafts.origin` and `drafts.campaign_id` are stored (migration 0038).

### 6.2 Hand-over and "I sent it"

- "Open in WhatsApp" or "Open in mail" keeps the consent check at hand-over and records `handed_over` (opened).
- "I sent it" sets `sent_confirmed_at` and offers "remind me on …" (1, 3 or 7 days, or a date). Outcomes, Today counts and reminders count a draft as sent only from `sent_confirmed_at`.

### 6.3 Reminders, calendar files and the morning brief

- `reminders` (migration 0037): any number per person, with due date, note, kind, assignee, `snoozed_until` and `done_at`. The engine's suggestion in `next_actions` stays one per person.
- Today lists due reminders, overdue first, with Done and Snooze. The person page has "Add reminder".
- Calendar files: one reminder, or the next 7 days, as RFC 5545. The file holds names and notes only, never a phone or email.
- Morning brief (D3): opt in, an HTTPS webhook in Slack, Discord or Zapier format and a local time. The message holds counts and first names only. The URL must resolve to a public address (no loopback, private, link-local or metadata ranges, checked after DNS and on every redirect). At most 3 attempts; each failure is logged without the URL's secret part.

### 6.4 Quick lead and person actions

- A drawer reachable from People, Pipeline, Today and the palette: name, phone or email, organisation, quote in ₹, note, consent method (`staff_verbal`, `card_given`, `ask_via_qr`) and an optional "draft a follow-up now".
- It goes through identity resolution; a possible match goes to `/review`, never an automatic merge. With `ask_via_qr`, no basis is recorded until the visitor submits.
- The person page gains Draft message, Add reminder, Edit deal value, and "Draft admissions update" for a guardian-confirmed minor.

### 6.5 Booth handshake QR (WIN-01)

- After a not-asked capture, Expo Mode shows a full-screen QR with a one-time capture token (`/c/e/<event>?capture=<token>`).
- The visitor's phone shows the rep's vCard and a one-tap consent form. Submitting records the visitor's own basis on that capture's person, issues the signed receipt, and calls `composeDraft`.
- A used or expired token falls back to the plain booth form. The token is single use and short lived; the visitor never sees anything about another person.

### 6.6 Guardian loop

- The guardian link page gets a WhatsApp share button and a QR beside Copy.
- After a guardian confirms (D4), an `admissions_updates` draft addressed to the guardian's contact waits on the desk. Hand-over opens WhatsApp or mail to the guardian. Nothing about the minor's own contact is stored. Revival stays blocked.

### 6.7 Paste and stitch (WIN-02)

- Pasted text (up to 20 kB) runs the normal import pipeline with evidence: each fact keeps the matched line, not the whole window.
- `/demo` gets a paste box with a sample Hinglish snippet and an animation of sources joining one person and a draft appearing. With motion off it shows the end state.

### 6.8 Campaigns (Loop B BREAK 3)

- `/campaigns` (owner only): filter by event, tag, stage, purpose and channel. Counts come from `eligibleAudience`, which reads the gate and records nothing: "28 eligible · 4 no marketing opt-in · 2 withdrawn".
- A wave turns one template into one waiting draft per eligible person through `composeDraft`, with a withdraw link. Drafts appear on the desk filtered by campaign. Progress shows opened and "I sent it" per wave.
- Exclusion reasons: no basis, withdrawn, minor, no channel, clear no. An excluded person never gets a draft.

### 6.9 Exports and print pages

- CSV of people, pipeline and an audience: UTF-8 with a BOM, every cell that starts with `=`, `+`, `-`, `@`, tab or carriage return escaped. Owner only; each export writes an audit row.
- Print-styled receipt (hashes and verify QR) and event packet (recap and pipeline), saved with the browser's Save as PDF.

### 6.10 Verification inside the workspace (WIN-03, D2)

- D2 (owner): nothing is public. No key is published, and there is no public verification page or badge.
- `/verify` for a signed-in user checks an export of their own workspace against its key bundle (`verificationKeyBundle`), and says which line breaks the chain if one was changed.
- `/consent` gets a "Trust" panel: the chain head, the checkpoints and a verify button. In a judge's demo copy it carries the Judge Mode highlight, so judges see the feature in their own sign-in.

### 6.11 Go live and own identifiers

- An operator sees preflight checks for a workspace (grievance contact, plan, owner MFA, domain if required) and can Go live with a reason, or return it to Sandbox_Mode. Both write `ops_audit` and a workspace audit row (migration 0040).
- The owner lists the business's own phones, emails, GSTIN and SKU codes. `ownIdentifiers` returns them; the number check accepts them.

### 6.12 Password reset (D1)

- D1 (owner): email, with placeholders until the owner arranges the sender. "Forgot password" on `/signin` mails a one-time link through the account mail port. Until a sender is set up, the placeholder refuses and the page says "Email is not set up for this site yet. Ask your workspace owner for a reset link."
- Development, tests and demo copies use a Simulator outbox, so the flow is testable end to end.
- Owner-issued links (for a member, from `/admin`) and operator-issued links (for an owner, from `/ops`) stay as the way in while there is no sender. The link is shown once to the issuer.
- Tokens are stored as hashes, expire after 30 minutes, work once, and every issue, mail and use is audited (migration 0043). Using a link ends the user's other sessions.
- Account mail goes only to a user about their own account. It never carries a message to a contact, so principle 1 holds for people, visitors and guardians.

### 6.13 Time travel in demo copies (WIN-04)

- The judge bar gets +14 days, +30 days and Reset. They set `clock_offset_days` on demo copies only, through the demo action, and are refused anywhere else. Today, Revival and reminders move with the clock.

### 6.14 Card batch upload (AC-R4)

- Up to 200 images per batch. The estimated AI cost is shown and confirmed first (zero in Sandbox_Mode). Each card goes to the existing card review. `card_given` is recorded only when the user confirms it. A demo action uploads 12 sample cards (migration 0044).

## 7. Data model additions

The repo is at migration 0036. Each new table has forced RLS and passes `check:migrations` and `check:append-only`. Each migration is idempotent; the gate applies all of them twice.

| File | Zone | Contents |
|---|---|---|
| `0037_reminders.sql` | ZD | `reminders` (many per person: due date, note, kind, assignee, `snoozed_until`, `done_at`) with RLS. The one-open `next_actions` index (0020) stays. |
| `0038_draft_origin_sent.sql` | ZB | `drafts.origin` (manual, expo, visitor_qr, guardian, revival, campaign, demo), `drafts.sent_confirmed_at`, `drafts.campaign_id` (nullable; the foreign key comes in 0039). |
| `0039_campaigns.sql` | ZH | `campaigns`, `campaign_members` (person, purpose, channel, eligibility reason) with RLS; foreign key from `drafts.campaign_id`. |
| `0040_workspace_go_live.sql` | ZJ | `workspaces.live_since`, go-live check rows, `workspace_own_identifiers` (phones, emails, GSTIN, SKU codes) with RLS. |
| `0041_guardian_handover.sql` | ZF | The guardian hand-over channel on `guardian_requests` (the contact used as the draft target after confirmation), if D4 is yes. |
| `0042` | — | Released to the spares by D2 (no published keys). |
| `0043_password_reset.sql` | ZA | `password_reset_tokens` (hash only, expiry, issued by), shaped by D1. |
| `0044_card_batches.sql` | ZE | `card_batches` (count, estimate, confirmed) for batch upload. |
| `0045_workspace_locks.sql` | ZL | Trigger guarding `workspaces.sandbox`, `signing_key_id` and `clock_offset_days`; ledger and 0032 locks on `hashtextextended`; `claim_job` priority. |
| `0046_retention.sql` | ZL | Retention purge bookkeeping (original task 36). |
| `0047` to `0049` | Z0 | Spare, with 0042. A zone asks Z0 for a number and never picks one. |

## 8. Build method

- **Contracts first.** Z0 writes the shared types and stub services (they throw `NotBuilt`), reserves the migration numbers and adds the CR-02 spec ids before any builder starts. Zones meet only through fixed signatures.
- **Ownership by path, not by feature.** Each zone edits only its Owns list (design, "Zones"). A change needed elsewhere goes in the zone's JSON report as a request, and Z0 applies it after that zone reports. Each page's owner moves it to the V1 shell in Wave 2, so no page is touched by two zones in one wave.
- **Zone checks and gates.** During a wave a zone runs only the tests named on its tasks. The full suite runs once at each gate, on `cr2/integration`, in GitHub CI.
- **Branches.** `cr2/integration` from `main`; zone branches `cr2/w1-za` and so on. Z0 merges zones in the order ZJ, ZA, ZB, ZD, ZF, ZC, ZE, ZG, ZI, ZH, ZK, ZL (providers of contracts first). When a gate passes, integration merges to `main` before the `submission` tag, or to `develop` after it (D9).

## 9. Decisions for the owner

Each has a recommended default; builders start on it, and a task that depends on an open decision follows the default unless the owner answers otherwise. The same analysis is in `docs/decisions.md`.

### 9.0 Owner answers (2026-12-03) and the action taken for each

| Id | Owner answer | Action |
|---|---|---|
| D1 | **B, with placeholders:** the owner arranges the email sender | W0-03 adds the account mail contract (`src/platform/account-mail/contracts.ts`) with a placeholder sender that refuses with "Email is not set up for this site yet.". W2-A6 builds "Forgot password" on `/signin` that mails a one-time link through it, a Simulator outbox for development, tests and demo copies, and keeps the owner-issued and operator-issued links as the way in until the sender is set up. When the owner has the sender, a config key and a live adapter are added; the tokens and pages do not change. |
| D2 | **No public verification:** nothing is public; judges see their workspace items and the site's features highlighted inside their own sign-in | No key is published and no public verification page or badge is built; migration slot 0042 goes back to the spares. W2-I2 builds verification inside the signed-in workspace: `/verify` (signed in) checks an export of this workspace against its own key bundle, and a "Trust" panel on `/consent` shows the chain, the checkpoints and a verify button. A judge's demo copy shows the same panel with the Judge Mode highlight. The existing public `/trust` page keeps showing Sample_Data only. |
| D3 | Builder's judgement at W2-D4 | Build A (opt-in webhook, counts and first names only, SSRF guard). If W2-D4 cannot pass its zone check in the wave, ship the calendar files (W2-D3) alone and park the webhook. |
| D4 | Builder's judgement at W2-F3 | Build A (an `admissions_updates` draft to the guardian's contact after confirmation; migration 0041). |
| D5 | Builder's judgement at W1-A2 | A: `SIGNUP_OPEN` (default false) added in W0-03 and read by `/pricing`; W1-A2 makes `/signup`, the API and `/signin` follow it. |
| D6 | Builder's judgement at W1-B1 | A: "Open" records `handed_over`; "I sent it" sets `sent_confirmed_at`, which alone counts as sent. |
| D7 | Builder's judgement at W3-G7 | A: build group chats with the user choosing the buyers. If the zone check fails, keep refusing groups with the current words and park W3-G7. |
| D8 | Builder's judgement at W3-E10 | A: build the Transcribe adapter after W3-L3, switched off by config until the owner grants the IAM role and S3 prefix; the sandbox Simulator stays the default. |
| D9 | Builder's judgement at each gate | A: a gate that passes before the `submission` tag merges to `main`; every later gate merges to `develop`. |

### D1. Password reset without an email sender (blocks W2-A6)

- **A. Owner-issued and operator-issued one-time links (recommended).**
  - Pros: matches "the App sends nothing"; no new provider, domain verification or bounce handling; works for demo and real workspaces.
  - Cons: a locked-out owner needs an operator; the link passes through a person.
  - Impact: one table (0043), two buttons (`/admin`, `/ops`), one page `/reset`; easy to extend to B later with the same tokens.
- **B. Add SES email.**
  - Pros: self-service.
  - Cons: a second outbound channel, SES sandbox exit, DKIM and domain set-up, bounce handling; breaks the "sends nothing" promise.
  - Impact: infra and IAM changes; more security review.
- **Recommendation: A.** Mitigation: the link is shown once to the issuer, expires in 30 minutes and is audited.

### D2. Publish workspace verification keys (blocks W2-I2)

- **A. The owner opts in to publish; `/verify` checks any published key (recommended).**
  - Pros: anyone can verify a real export without the owner's help; enables the trust badge.
  - Cons: the public key and the workspace name become public for workspaces that opt in.
  - Impact: table 0042, a publish and revoke action, a public verification page; reversible by revoking.
- **B. Never publish; the owner shares a key bundle with the export.**
  - Pros: nothing public.
  - Cons: no badge; verification depends on the owner sending the bundle.
- **Recommendation: A.** Mitigation: opt in only; revocation keeps old receipts verifiable with the key id; the page shows no person data.

### D3. Morning brief leaves the App (blocks W2-D4)

- **A. Opt-in webhook with counts and first names only (recommended).**
  - Pros: reaches the owner where they already are (Slack, Discord, Zapier); minimal data.
  - Cons: the one outbound call; an SSRF surface.
  - Impact: a scheduler job, a settings field, the SSRF guard.
- **B. Calendar files only, no outbound call.**
  - Pros: no outbound call.
  - Cons: no daily push; the owner must open the App or subscribe to the file.
- **Recommendation: A.** Mitigation: HTTPS only, public addresses only (checked after DNS and on redirects), 3 attempts at most, the URL never logged in full.

### D4. Guardian-approved follow-up target (blocks W2-F3)

- **A. Send to the guardian's contact once the guardian confirmed (recommended).**
  - Pros: closes parked item H/44.1 and Loop C; the guardian is who agreed.
  - Cons: the guardian's contact becomes a draft target, so it is stored on the guardian request.
  - Impact: migration 0041; `admissions_updates` purpose for guardians only.
- **B. Keep minors without any follow-up.**
  - Pros: simplest.
  - Cons: the admissions loop stays a dead end.
- **Recommendation: A.** Mitigation: the minor's own contact is never stored; revival stays blocked; withdrawal by the guardian stops every draft.

### D5. Sign-up for real businesses (blocks W1-A2)

- **A. Closed behind `SIGNUP_OPEN` until Go live (W2-J5) ships (recommended).**
  - Pros: no real business lands in a workspace that cannot leave Sandbox_Mode; pricing, sign-in and sign-up agree.
  - Cons: a prospect needs an invite.
  - Impact: one config key read in five places.
- **B. Open now, sandbox until an operator promotes.**
  - Pros: prospects can try it at once.
  - Cons: real data in sandbox workspaces before Go live and retention exist.
- **Recommendation: A.** Mitigation: `/signup` says how to ask for an invite.

### D6. What "handed over" means (blocks W1-B1)

- **A. Opened in the App; "I sent it" is a separate confirmation (recommended).**
  - Pros: counts and reminders follow what the user actually did.
  - Cons: one more tap.
  - Impact: `sent_confirmed_at` (0038); Outcomes, Today and reminders read it.
- **B. Remove the hand-over status and track only sent.**
  - Pros: one status.
  - Cons: loses the record that the consent check passed at hand-over.
- **Recommendation: A.**

### D7. WhatsApp group chats (blocks W3-G7)

- **A. Build in Wave 3 (recommended).**
  - Pros: covers persona 4 and original task 50; one person per chosen participant.
  - Cons: more parsing cases; participants who never agreed to anything.
- **B. Keep refusing groups.**
  - Pros: no new risk.
  - Cons: group-heavy users cannot import.
- **Recommendation: A.** Mitigation: the user picks the buyers; others are not created; no basis is assumed from a group.

### D8. Live voice transcription (blocks W3-E10)

- **A. Build in Wave 3 once presigned S3 uploads land (recommended).**
  - Pros: voice notes in production.
  - Cons: an IAM grant and S3 prefix the owner sets up; audio leaves the App for Amazon Transcribe.
- **B. Keep voice notes sandbox only.**
  - Pros: nothing new.
  - Cons: booth staff cannot use voice in a real workspace.
- **Recommendation: A.** Mitigation: audio deleted from S3 after the job, whatever the outcome; voice stays off for minors.

### D9. Work after the `submission` tag (schedule)

- **A. Tag what is green; everything later goes to `develop` (recommended).**
  - Pros: the judged branch stays frozen.
  - Cons: later waves are not in the judged build.
- **B. Hold the submission until all waves are done.**
  - Cons: the judged build depends on the whole plan.
- **Recommendation: A.**

## 10. CR-01 phase K (CR1-R50) coverage

CR-01 task 51 becomes checkboxes 51.1 to 51.13. Each is ticked when the CR-02 tasks named here pass their gate.

| CR-01 | Criterion | CR-02 tasks |
|---|---|---|
| 51.1 | CR1-R50.1 pending match (CR-S05) | W3-C8 |
| 51.2 | CR1-R50.5 sign-up and receipt wording (CR-S11) | W1-A2, W1-J2, W3-L8 |
| 51.3 | CR1-R50.3 scrypt limit and `Sec-Fetch-Site` (CR-S09) | W1-A5, W3-A7 |
| 51.4 | CR1-R50.4 workspace columns and lock keys (CR-S10) | W3-L6 |
| 51.5 | CR1-R50.2 "You" sender (CR-S08) | W1-G4 |
| 51.6 | CR1-R50.6 copy and secret scan roots (CR-S12) | W3-Z2 |
| 51.7 | CR1-R50.7 identity lock, scheduler, priority (CR-D07) | W3-L2 |
| 51.8 | CR1-R50.8 AI outside the job transaction (CR-D08) | W3-L1 |
| 51.9 | CR1-R50.9 time zone, one owner per sender, matched line, one receipt per channel, nameless cards (CR-D09) | W1-G1, W3-G7, W2-G5, W1-E5 |
| 51.10 | CR1-R50.11 output allowance, model ids, whole numbers (CR-A02 to CR-A04) | W3-L4, W1-B2, W1-G4 |
| 51.11 | CR1-R50.12 MCP fixes (CR-M01, CR-M02) | W3-L5 |
| 51.12 | CR1-R50.13 hygiene, sizing, steering (CR-U07, CR-O02, CR-O03, CR-Q03) | W3-L7, W2-J6, W4-01, W0-05 |
| 51.13 | CR1-R50.10 presigned S3 path (CR-D10) | W3-L3 |

## 11. Claim check against the code

Checked by reading `main` at `476408c`. "Holds, lines differ" means the problem is real but the cited line moved or the cause sits elsewhere. The plan uses the corrected locations. On 2026-12-03 these were re-checked again on the same commit: `SIGNUP_OPEN` is a constant in `src/views/pricing.ts:154` read only by `/pricing`; `next_actions_one_open_idx` is at `0020:10`; `SENT_REMINDER_DAYS` is used at `src/modules/outcomes/pg-store.ts:158`; `checkNumbers` is at `src/modules/drafts/index.ts:221`; `AUTOPSY_KICKER` is "Resurrection · Deal autopsy" at `src/views/deal-autopsy.ts:388`; the MCP key route still answers bare HTML (`app/api/settings/mcp-key/route.ts:36`).

| Claim | Result | Evidence |
|---|---|---|
| Visual split: V1 `ap-wrap` vs legacy `.app-page` | Holds | `/`, `/pipeline`, `/revival`, `/admin`, `/trust`, `/lab` use `ap-wrap`; `/approvals`, `/consent`, `/review`, `/people`, `/people/[id]`, `/events*`, `/imports*`, `/demo`, `/c/e`, `/c/g`, `/capture`, `/captures` use `.app-page`. `/c/r` mixes both. `/settings`, `/signin`, `/signup` and `/ops` use neither. |
| Stage labels differ between Pipeline and People | Holds | `board.ts:22-39` ("New or Expo capture", "Talked", "Handed over or Won"; negotiating in the Quoted column at :45); `people.ts:22` ("New", "Contacted", "Quoted", "Negotiating"). |
| Revival vs Resurrection | Holds | `nav-model.ts:17` and `today.ts:295` say Revival; `deal-autopsy.ts:388` says "Resurrection · Deal autopsy". |
| Tap count | Holds, location differs | "three-tap" is in `src/views/showcase.ts:101`; "two taps" is in `marketing.ts:86` and `:359`. |
| "Rs " instead of ₹ | Holds, lines differ | `ops-flags.ts:47`; `admin-ai-usage.ts:114-119`. |
| Loop A1: visitor QR and guardian confirm create no draft | Holds | Only capture, revival and demo call `drafts.create`; `submitVisitor` (`public-consent.ts:260`) and guardian confirmation do not. |
| Loop A2: own phone or GST number disables Approve | Holds | `checkNumbers` fails closed for any number not in sources; `number-check.tsx:101` and `:120` disable Save and Approve. |
| Loop A3: Open in WhatsApp marks handed_over before sending | Holds in substance | The hand-over POST sets `handed_over` (`drafts/index.ts:344`). The 303 redirect line was not traced. |
| Loop B1: every draft caller hard-codes follow_up | Holds | `capture/pg-store.ts:348`, `revival/index.ts:251`, `demo/actions.ts:87`; the types already allow all five purposes (`drafts/index.ts:15`). |
| Loop B2: one reminder per person | Holds, cause differs | The rule is the unique index `next_actions_one_open_idx` (0020:10); `step.ts:54` is the in-memory test store. Hence a new `reminders` table. |
| Loop B2: hard-coded "remind me in 3 days" | Holds | `outcomes/pg-store.ts:157-159` (`SENT_REMINDER_DAYS`). |
| Loop C1: blurry minor card is dropped | Holds | `processMinor` (`capture/index.ts:367`) finishes with no person when the name is missing; the same for adult cards with no name or contact (`:345`). |
| Loop C2: guardian link forwarded by hand | Holds | `c/g/[token]/page.tsx:90`. |
| Loop C3: guardian-approved minor dead-ends | Holds | `docs/parked.md` row H/44.1; `revival/checks.ts:53` blocks revival. |
| Loop D1: pricing says demo only, /signup is live | Holds, line differs | `SIGNUP_OPEN` read only by `/pricing`; `/signup` and `/api/auth/signup` never check it; "Create an account" at `signin/page.tsx:37`. |
| Loop D2: no way out of sandbox | Holds | `0001:45` default true; `settings-store.ts:44` never updates sandbox; no ops action. |
| Loop D3: palette turns 429 into 401 | Holds | `app/api/palette/route.ts` maps any non-ok gate to null. |
| Loop E1: PWA `start_url` not cached | Holds | `src/platform/expo/sw.ts` caches `/capture/*` navigations and `/_next/static` only; `start_url` is `/events`. |
| Loop E2: voice off in production, audio deleted in `finally` | Holds | `transcribe.ts` throws `SpeechNotConfigured`; `ports/index.ts` `voiceNotesAvailable`; `voice.ts` deletes in `finally`. The transaction rollback part was not traced. |
| Loop E3: /trust verifies only the sample key | Holds, by design | `app/trust/page.tsx:57-63` says so in the copy. A new capability (D2), not a bug. |
| Persona 1: empty states push to imports | Holds | `pipeline-board.ts:496` "Add your first import". |
| Persona 1: no password reset | Holds | No reset route or copy in `app/` or `src/`. |
| Persona 3: not_asked default | Holds | `expo-capture.tsx:288`. |
| Persona 3: silent stop on 401 or 503 | Holds | `expo-capture.tsx:364` breaks with only a code comment. |
| Persona 3: events/new is owner only | Holds | `app/events/new/page.tsx:1`. |
| Persona 3: visitor link copies the booth form | Holds | `events/[id]/page.tsx:107-108`. |
| Persona 4: saved-name chats get no phone | Holds | `conversation.ts:160` records a phone only if the sender label parses as one. |
| Persona 4: groups rejected, manual Check again | Holds | `import-flows.ts:13,75`; `imports/[id]/page.tsx:241-247`. |
| Persona 4: IST shift | Holds | `imports/index.ts:138` appends `Z`. |
| Persona 6: tour step 8 anchor | Holds, detail differs | `/consent#passport-wallet` is allowed (`demo-next.ts:18`); `/consent` never renders the wallet. |
| Persona 6: /features and /how-it-works deep links | Holds | `marketing.ts:439` (`/admin?tab=integrations`) and `:192` (`/trust#trust-passport-h`) are not in `DEMO_NEXT_PATHS`. |
| Persona 6: JS-off Loading…, curtain slider hidden | Holds | `app/loading.tsx` at the root; `showcase-islands.css:477, 493, 509` hide `.curtain-range`. |
| WIN-04: clock offset exists but nothing writes it | Holds | `workspaces.clock_offset_days` (0001:51) is read by many stores; task 43 is open. |
| Persona 2: event recap has 3 numbers, no leaderboard | Not re-checked | `event-recap.ts:69` starts the metric list. |
| Persona 4: 200 MB buffered upload | Not re-checked | Covered by W3-L3 either way. |

## 12. Plan review: gaps found while writing the spec, and how they are closed

| Gap | Resolution in the spec |
|---|---|
| The non-goal "No bulk marketing" contradicts campaigns | Amended (section 2.2): no bulk sending; one waiting draft per eligible person, each opened by a person. |
| W1-C3 needs W1-J3's typed refusal, and W1-J2 needs W1-A2's flag, inside one parallel wave | W0-03 adds a ninth contract, `BudgetRefusal` in `src/platform/ai-gateway/budget-contracts.ts`, and the `SIGNUP_OPEN` config key, so both sides build against them. |
| `styles/pages/*.css` (except `showcase-islands.css`) is not in any Owns list, so it falls to Z0 | Each page CSS file is owned by the zone that owns the page (design, "Zones"). Z0 keeps `styles/*.css` at the top level. |
| CR1-R50.9 "one owner per sender" and "store and quote the matched line" were in no task | Folded into W3-G7 (multi-party mail) and W2-G5 (matched line). |
| CR1-R50.12 CR-M02 (people without a basis, today's events) was in no task | Folded into W3-L5. |
| CR-U07 MCP key page, `select` targets, CR-O03 sizing, CR-A02 day and revival budget, CR-S12 compliance list and URL passwords, CR-S10 `clock_offset_days` | Folded into W2-J6, W3-L7, W4-01, W3-L4, W3-Z2 and W3-L6. |
| ZL was missing from the merge order | Added last (Wave 3 only). |
| The spec folder in the plan is `.kiro/specs/cr-02/` | Named `.kiro/specs/action-potential-cr-02/` to match the two existing specs and the `/lab` spec list. |
| The plan's "Not planned" list was not in the message | Section 13 lists what this addendum excludes. The owner can replace it. |

## 13. Not planned

- Sending any message from the App (WhatsApp Business API, SMTP, SMS). Hand-over only.
- Payment collection (OD-X = A stays: statement estimates only).
- A PDF library: print pages use the browser's Save as PDF.
- Email for password reset (unless D1 = B).
- Reading WhatsApp or a mailbox live, scraping, or buying contact data (original non-goals).
- Automatic merges of people (pending matches always go to `/review`).
- A native mobile app (Expo Mode stays a PWA).

## 14. Release rule

The judged branch is frozen at the `submission` tag (D9). A gate that passes before the tag merges `cr2/integration` into `main`; a gate that passes after it merges into `develop`.
