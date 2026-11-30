# Requirements Document

## Introduction

ActionPotential turns conversations an Indian business has already had (booth captures at events, WhatsApp chat
exports, mailbox exports) into one pipeline the business can act on, with a signed record that each person agreed to
be contacted. It drafts one-to-one follow-ups and revivals of stalled deals for a person to approve, and it never sends
a message itself. It is built in 48 hours, entirely in Kiro IDE, in a new public repository, for Kiroween 2026.

The only source for this document is PRD 1.1 (`PRD/ActionPotential-prd.md`). Every PRD requirement (section 8,
AC-R1 to AC-R14, AC-R31 and AC-R50) is kept with its id. The rules the PRD states in other sections (norms 3, standards
4, Kiro plan 5, architecture and AWS 6, data model 7, flows 9, consent 10, AI purposes 11, properties 12, quality gates
13, demo path 15.2) are written here as requirements too, so that nothing is dropped.

### Golden Path tags

Every requirement and every acceptance criterion carries exactly one of these tags:

- **[GP] Golden Path.** Part of the smallest complete product that judges can run end to end on the public AWS URL,
  plus everything that shows how Kiro was used. Every [GP] item depends only on other [GP] items. All [GP] work is
  built before any [Post-GP] work, and the Kiro showcase items come first wherever their dependencies allow.
- **[Post-GP] Not on the golden path.** Built only if time remains after the whole golden path is done and has passed
  its release gate (AC-R46.13), in the order of the Post-GP backlog below. Each [Post-GP] criterion names what it
  depends on.

A requirement is tagged [GP] when at least one of its criteria is [GP]; its criteria then carry their own tags. A
requirement tagged [Post-GP] has only [Post-GP] criteria.

The PRD priority (P0 or P1) is shown beside each tag for traceability. **The tag decides build order, not the
priority.** Some P0 items are [Post-GP] and some P1 items are [GP].

### Ids and conventions

- PRD ids are kept: `AC-R<n>.<m>` for criteria and `AC-P<n>` for correctness properties.
- AC-R15 to AC-R30, AC-R32 to AC-R41 and AC-R46 to AC-R49 are free numbers that this spec uses for rules the PRD
  states outside section 8. Each such requirement names its PRD section in a **Source** line. This follows the PRD's
  own rule that new requirements use free numbers (PRD 0).
- A letter suffix (for example AC-R3.3a) marks a PRD criterion split into single-thought criteria, or into a [GP]
  part and a [Post-GP] part.
- "(spec addition)" marks a criterion that restates a rule from the named PRD section, or that the golden path split
  needs. Each one is listed in the summary at the end of this introduction.
- Text in double quotes is product copy and is used verbatim. UI strings and quoted example messages are unchanged
  from the PRD.
- "The App" is ActionPotential, as in the PRD.

## Golden Path summary

### Kiro showcase (built first, wherever dependencies allow)

1. `/.kiro/specs/action-potential/` with requirements, design and tasks, all tagged (AC-R15).
2. Every steering file: `product.md`, `tech.md`, `structure.md`, `ui.md`, `compliance.md`, `prompts.md`,
   `copy-voice.md` (AC-R16).
3. All agent hooks H1 to H10 (AC-R17).
4. The MCP servers used while building: Postgres (read-only), browser automation, fetch (allow-listed), GitHub
   (AC-R18).
5. The ActionPotential MCP server with all eight tools, and the MCP key it needs (AC-R19, AC-R14.4a).
6. The Kiro power with the `event-follow-up` and `consent-audit` skills and the demo prompt (AC-R20).
7. Custom agents `importer-builder`, `compliance-reviewer` and `copy-editor`; vibe-session notes; the build log and
   the decisions log (AC-R21).
8. The README "how Kiro was used" section with links and screenshots (AC-R22).
9. The CI checks the hooks rely on: copy check, contrast check, axe, red-team set, secret scan, licence gate and the
   `/.kiro` ignore check (AC-R23).

The MCP server, the power and the demo prompt read product data, so they are built straight after the product modules
they call. Specs, steering, hooks, build-time MCP servers, custom agents and the CI checks have no product
dependency and are built first.

### Product journey (the demo judges run, AC-R46)

1. Sign in as a demo persona; a private demo copy opens (AC-R13.2).
2. Import the sample WhatsApp chat: people, prices and promises, each with its quoted line (AC-R5).
3. Import the sample mailbox: the filter report, threads and "You owe a reply" (AC-R6).
4. Work the review queue (AC-R7).
5. Open the merged person "Priya Nair", whose timeline spans the expo capture, WhatsApp and mail (AC-R8, AC-R9.3).
6. See the pipeline board and next actions (AC-R9).
7. Dead Deal Revival: stall reason, score and draft (AC-R10).
8. Approval desk and hand-over link (AC-R11).
9. Expo Mode at phone width: card photo, tag and agreement answer, offline queue, sync once, card extraction after
   sync (AC-R3, AC-R4.3).
10. A visitor consents through the booth QR form (AC-R12.5).
11. The receipt page and withdrawal (AC-R12.3, AC-R12.4).
12. The waiting draft becomes blocked, with the reason (AC-R12.4b).
13. "Tamper with the ledger" changes an exported copy; verification names the broken event (AC-R13.5).
14. In Kiro, the demo prompt through the ActionPotential power returns ranked follow-ups (AC-R20.4).

### Foundations on the golden path

- Light, dark, Kiroween and system themes; honouring `prefers-reduced-motion` (AC-R34).
- Sandbox mode with Simulators and the *Simulated* label (AC-R13.1, AC-R28).
- Database with forced row-level security, the token and job lookup functions, audit log and append-only triggers
  (AC-R25, AC-R26).
- Config module, clock port, provider ports, AI gateway with purposes, injection check, output scan and evidence check
  (AC-R27, AC-R28, AC-R31).
- Safe uploads, idempotency, security headers and rate limits on public routes (AC-R29, AC-R30).
- Email and password sign-in, workspaces, owner and staff roles, and the Settings fields the golden path needs
  (AC-R1, AC-R14).
- Receipts signed over a payload digest with HKDF-derived per-workspace keys, and a serialised hash chain. The digest
  format with salted field hashes is [GP], so erasure can be added later without a data migration (AC-R37).
- The consent gate (AC-R36).
- Demo personas, synthetic seed and demo actions (AC-R13).
- The AWS deployment, health check, alarms and the daily demo check (AC-R47).
- README, a docs page per [GP] feature, the video and the submission, meeting norms N1 to N14 (AC-R48 to AC-R50).

### Promotions to [GP] (dependency rule)

These items would otherwise be [Post-GP], but a [GP] item depends on them:

1. **Card extraction** (AC-R4.3, AC-R4.4, AC-R4.5) from F2 Card to Pipeline. Expo Mode extracts each card after sync,
   so per-card extraction, the unreadable-card rule and the card review screen are [GP]. Batch upload stays [Post-GP].
2. **Today summary query** (AC-R9.4c). The MCP `today` tool and the "one sentence on top" rule (AC-R34.9) need the
   counts behind the Today page. The Today page itself stays [Post-GP].
3. **People search query** (AC-R9.5). The MCP `search_people` tool needs it. The search box in the UI stays
   [Post-GP].
4. **Ledger export** (AC-R12.6b). The tamper demo runs on an exported copy. Export of one person's data and receipts
   (AC-R12.7) stays [Post-GP].
5. **Scheduler process** (AC-R32.6). Daily stall detection and the hourly deletion of expired demo copies need it.
   The checkpoint job and the retention job stay [Post-GP].
6. **Fixed receipt field set, including the `guardian` field** (AC-R37.12). Fixing it now keeps receipts created
   before and after the guardian flow ships verifiable under one format.

P1 items made [GP] by the Kiro showcase rule (not promotions, listed for traceability): hooks H4, H5, H6 and H9, the
ActionPotential MCP server, creating the MCP key, the Kiro power, the custom agents, and the Kiroween theme.

### Golden path boundary decisions

- The `college_fair` event kind is not offered until the age rule ships (AC-R2.1b). On the golden path the capture
  flow is therefore two taps (shutter, tag), inside the three-tap limit of AC-R3.7.
- The admissions officer persona is [GP] and uses an `institutional` event until the `college_fair` kind ships.
- The demo action "Upload 12 sample cards" is [Post-GP] with batch upload. Priya Nair's expo capture comes from the
  seed (AC-R13.7).
- Group chats are [Post-GP]. On the golden path, an uploaded group chat imports no people and records no basis
  (AC-R5.7c).
- The per-workspace clock offset ships with "Move 30 days forward" (AC-R13.6, [Post-GP]). The [GP] clock port takes
  the workspace context from the start, so the offset needs no change to its callers.
- Revoking the MCP key is [Post-GP] (AC-R14.4b).

### Spec additions

Criteria marked "(spec addition)" restate PRD rules from sections 1.4, 1.6, 4, 5, 6, 7, 9, 10, 11, 13 and 15 as
acceptance criteria. These go beyond restating the PRD, because the golden path split or testability needs them:
AC-R2.1b (no `college_fair` kind before the age rule), AC-R5.7c (group chats refused on the golden path), AC-R13.2c
(admissions officer persona uses an `institutional` Event), AC-R13.7 (seed contents), AC-R13.8 (demo results hold on
any date), AC-R14.4a (a new MCP key replaces the previous one) and AC-R28.5 (token budget refusal).

## Post-GP backlog (build order if time remains)

Each item starts only after the [GP] release gate (AC-R46.13) passes. Dependencies are in brackets; all of them are
[GP] unless named here.

1. **Ledger checkpoints** (AC-R12.8, AC-P8b, AC-R26.1b, AC-R32.7) [chain AC-R37, Scheduler AC-R32.6]. Closes the gap that
   removing the newest events is not detected (open item OI-2).
2. **Revoke the MCP key** (AC-R14.4b) [MCP key AC-R14.4a].
3. **Export and erasure** (AC-R12.7, AC-R40.4 to AC-R40.8, AC-P12, AC-R26.3) [digest format AC-R37; checkpoints, item 1].
4. **Retention job, retention overrides and the 90-day keep option** (AC-R40.1 to AC-R40.3, AC-R14.1b,
   AC-R29.5b, AC-R32.8) [Scheduler AC-R32.6; erasure, item 3]. Closes open item OI-1.
5. **Card batch upload, cost estimate and the "Upload 12 sample cards" demo action** (AC-R4.1, AC-R4.2a, AC-R4.2b,
   AC-R4.8, AC-R13.3b) [card extraction AC-R4.3].
6. **Member invites** (AC-R1.4a, AC-R1.4b, AC-R1.5) [token lookup AC-R25.4].
7. **Today page** (AC-R9.4b) [Today summary query AC-R9.4c].
8. **Keyboard shortcuts on the approval desk** (AC-R11.4) [approval desk AC-R11.1].
9. **Event templates** for trade show, corporate and institutional (AC-R2.4a) [events AC-R2.1].
10. **College fair kind, age rule, minors and guardian flow, and the college fair template** (AC-R2.3, AC-R2.4b,
    AC-R12.9, AC-R38, AC-P11) [token lookup AC-R25.4; receipts AC-R37; templates, item 9].
11. **"Move 30 days forward" and the demo clock offset** (AC-R13.3c, AC-R13.6) [clock port AC-R27.7].
12. **Public `/verify` page** (AC-R12.11) [verifier AC-R12.6].
13. **Receipt PDF** (AC-R12.10) [receipt page AC-R12.3].
14. **Three-level motion setting** (AC-R34.7) [themes AC-R34.2].
15. **Badge QR** (AC-R3.6) [Expo Mode AC-R3.1].
16. **Voice notes and `voice_transcribe`** (AC-R3.3c, AC-R28.1b, AC-R28.6b, AC-R38.8) [speech-to-text
    port AC-R28.1b; minors rule, item 10, where shipped].
17. **CSV import** (AC-R6.5a, AC-R6.5b, AC-R36.11, AC-P6) [upload path AC-R29].
18. **Group chats** (AC-R5.7a, AC-R5.7b, AC-R36.12) [WhatsApp parser AC-R5.2].
19. **Two-sided and Indian-language cards** (AC-R4.6, AC-R4.7) [batch upload, item 5].
20. **Hinglish and Indian-language tuning with live AI** (AC-R5.12) [OWNER DECISION 4 on live AI].
21. **Search box in the UI** (AC-R9.6) [people search query AC-R9.5].
22. **Staff leaderboard** (AC-R3.11) [Expo Mode AC-R3.1].
23. **"Why now" revival trigger** (AC-R10.7) [revival score AC-R10.3a].
24. **Voice-note placeholders listed in the import result** (AC-R5.13) [WhatsApp parser AC-R5.2].
25. **Signing key rotation** (AC-R14.3) [derived keys AC-R27.5].

The PRD's cut line still applies: [Post-GP] work stops at hour 46 whatever its state, and unfinished [Post-GP] work
stays off the judged branch (AC-R48.7).

## Not in scope

These PRD items are P2 or out of scope (PRD 2.2 and 2.3). They are not built in the 48 hours and are recorded for
AxonsGTM: lanyard NFC; print-on-site; business card designer; live WhatsApp Business inbox; live mailbox connection;
public signals; Consent Manager integration; DigiLocker; team assignment rules; direct sending through a provider;
assistant cards; billing and plans; organisations of several workspaces; live provider sending; SMS; voice calls; an
Android or iPhone app; enrichment from outside data. The port to AxonsGTM (PRD 14) happens after the hackathon.

## Open items

### Owner decisions (from the PRD, unchanged)

1. **OWNER DECISION:** product name: ActionPotential, or another name after a trademark check.
2. **OWNER DECISION:** licence: MIT (as AxonsGTM) or Apache-2.0. Either meets N4.
3. **OWNER DECISION:** category: Frankenstein (recommended) or Resurrection, once the 2026 categories are confirmed.
4. **OWNER DECISION:** live AI in the public demo: Simulators only (safest), or live with a spending cap.
5. **OWNER DECISION:** the lawyer who reviews PRD section 10 before real customers, and when. This review includes
   whether a revival months after an imported one-to-one conversation still falls within `voluntary_provision`, and
   whether self-declared age with a student-typed guardian contact is *verifiable* parental consent.
6. **OWNER DECISION:** when to write the AxonsGTM Change Order (proposed CR-008) that ports ActionPotential.
7. **OWNER DECISION:** build timing: the 48 hours run alongside the AxonsGTM build (CR-003 step 2), which pauses.
8. **OWNER DECISION:** the public domain name for the AWS deployment (needed for TLS).
9. **OWNER DECISION:** the AWS account and billing owner for the stack, which must run until at least 2027-01-31.

### VERIFY items (from the PRD)

- V1. The demo video length limit (plan for 3 minutes or less).
- V2. The 2026 categories and bonus prizes (Frankenstein, Resurrection, best startup, most creative, blog post,
  social posts).
- V3. The exact names of the judging criteria (potential impact, technical implementation with Kiro, design,
  innovation, presentation).

### Open items raised by the golden path split (new, for the owner)

- **OI-1 Rights and periods shown before their tools ship.** The receipt page (AC-R37.11) states retention periods
  and the right to erasure. On the golden path, demo copies are deleted after 24 hours and raw uploads after
  processing, but the retention job and erasure are [Post-GP]. For non-demo workspaces the stated periods are not yet
  enforced, and erasure requests are handled through the grievance contact. Options: build backlog items 3 and 4 early,
  or keep sign-up limited to demo use until they ship.
- **OI-2 Truncation before checkpoints.** Without checkpoints (AC-R12.8, [Post-GP]), verification cannot detect removal
  of the newest events. The tamper demo changes one event, so it is unaffected. Until checkpoints ship, the App's copy
  claims only that a changed event is detected.
- **OI-3 The sample WhatsApp chat.** PRD 15.2 says the sample chat yields 4 people. With group chats [Post-GP], this
  spec reads the sample as a one-to-one conversation in which the counterpart names three other people (AC-R13.7).
  The other reading is a group chat, which would promote group chats (backlog item 18) to [GP]; under PRD 10.1 group
  participants have no basis, so Priya Nair's revival would then depend on her expo capture basis.
- **OI-4 Object storage in Sandbox mode.** PRD 4.2.4 makes Simulators the default for outside capabilities, and PRD
  4.2.11 and 6.4 put uploads in the private S3 bucket. This spec uses the S3 adapter on the public URL, because the
  bucket is the App's own infrastructure, and the storage Simulator in local development and tests (AC-R28.2b).
- **OI-5 A larger golden path.** The golden path holds all of the PRD's Kiro P1 work plus most P0 work, which is more
  than PRD task 7.2 covered. The PRD's cut line only shrinks P1 work. The owner decides which [GP] items shrink first if
  a checkpoint finds the build behind.
- **OI-6 MCP key without revoke.** Until revoke ships (backlog item 2), creating a new MCP key replaces the previous one
  (AC-R14.4a), which is the only way to stop a leaked key.

## Glossary

- **App**: ActionPotential as a whole: the Web process, Worker, Scheduler and MCP_Server.
- **Approval_Desk**: The page (`/approvals`) where a Member approves, edits or skips each Draft.
- **AI_Gateway**: The one module through which every model call passes, each call named by an AI_Purpose.
- **AI_Purpose**: A named kind of model call (`card_extract`, `chat_extract`, `email_extract`, `signature_parse`,
  `stall_reason`, `revival_draft`, `follow_up_draft`, `note_summarise`, `voice_transcribe`) with its own prompt, output
  schema, token budget and cost record.
- **Audit_Log**: The append-only table recording who changed what, when, with before and after values.
- **Auth_Module**: Sign-up, sign-in and sessions, built on better-auth with its Drizzle adapter.
- **AWS_Stack**: The deployment of PRD 6.4 in `ap-south-1`: one EC2 instance, Amazon RDS for PostgreSQL 16, a private
  S3 bucket, SSM Parameter Store, Amazon ECR, CloudWatch and AWS Budgets, defined with the AWS CDK in `/infra`.
- **Basis**: The lawful reason a Person may be contacted for a Consent_Purpose: `consent`, `voluntary_provision` or
  `contract`.
- **Booth_QR**: The QR code generated for an Event that opens the Visitor_Form for that Event.
- **Build_Log**: The append-only log in the Repository of what each task or vibe session produced, which requirement it
  served and which tests ran.
- **Build_Team**: The people building ActionPotential in Kiro during the 48 hours.
- **Capture**: One person captured in Expo_Mode: a card photo, a tag, an agreement answer and an optional note.
- **Card_Extractor**: The `card_extract` pipeline that reads fields from a card image.
- **CI**: The GitHub Actions workflows that run on every push.
- **Clock**: The one time source of PRD 4.2.18. Production reads the system clock.
- **Config_Module**: The one typed module that reads environment variables.
- **Consent_Event**: One append-only row of the Consent_Ledger: `granted`, `withdrawn`, `expired` or `erased`.
- **Consent_Gate**: The one module that decides whether a Person may receive a Draft for a Consent_Purpose on a
  channel.
- **Consent_Ledger**: The per-Workspace hash chain of Consent_Events.
- **Consent_Notice**: The plain-language notice shown to visitors and recorded on each receipt by version.
- **Consent_Passport**: A Person's set of Consent_Receipts and the Receipt_Page where they can see and withdraw them.
- **Consent_Purpose**: What a Person agreed to: `follow_up`, `marketing_email`, `marketing_whatsapp`, `event_updates`
  or `admissions_updates`.
- **Consent_Receipt**: The signed, append-only record of one Basis for one Person, Consent_Purpose and channel.
- **Copy_Check**: The CI check and hook that reject banned words and missing required phrases (PRD 13.3).
- **Data_Principal**: The person whose card, chat or email was imported.
- **Demo_Action**: A one-click action that drives the demo (PRD AC-R13.3).
- **Demo_Copy**: A private copy of the seeded demo Workspace created at Demo_Persona sign-in; it expires after 24
  hours.
- **Demo_Persona**: A one-click demo sign-in: owner, booth staff or admissions officer.
- **Demo_Service**: The module (`src/modules/demo`) that creates Demo_Copies, loads the Seed and runs Demo_Actions.
- **Docs_Page**: A page under `docs/` and `/docs/*` for one feature: what it does, its limits and troubleshooting.
- **Draft**: A message prepared for one Person, with status `waiting`, `approved`, `handed_over`, `skipped` or
  `blocked`.
- **Event**: An occasion where Captures happen, of kind `trade_show`, `corporate`, `institutional`, `college_fair` or
  `other`.
- **Evidence**: The exact quote or image region a Fact came from, with its Source_Item.
- **Expo_Mode**: The installable phone web app view for capturing people at one Event (`/capture/[eventId]`).
- **Fact**: One extracted item (title, phone, email, price quoted, promise, need, objection, stage hint, date
  mentioned) with Evidence and a confidence of high, medium or low.
- **GP_Release_Gate**: The [GP] release gate of AC-R46.13, after which [Post-GP] work may start.
- **Guardian_Request**: The request for a minor's guardian to consent through their own link.
- **Hand_Over**: Opening the user's own WhatsApp (a `wa.me` link) or mail app (a `mailto:` link) with an approved
  Draft filled in.
- **Hook**: A Kiro agent hook file in `.kiro/hooks/`.
- **Identity_Resolver**: The module that merges people and organisations across Source_Items.
- **Import**: One uploaded file and its processing, identified by its content hash.
- **Injection_Check**: The scoring of outside text for prompt injection before any model call.
- **Kiro_Power**: The folder `power/` with a manifest, an `mcp.json` and two skills.
- **Ledger_Checkpoint**: A signed record of the Consent_Ledger head `seq` and hash.
- **Ledger_Export**: A JSON file of Consent_Events, receipt digests and signatures, Ledger_Checkpoints and public keys.
- **Ledger_Verifier**: The module that recomputes a stored Consent_Ledger or a Ledger_Export and reports the first
  break.
- **Mailbox_Importer**: The importer for `.mbox` and `.eml` files.
- **MCP_Key**: The per-Workspace key that grants the MCP_Server read and draft rights.
- **MCP_Server**: ActionPotential's own MCP server in `mcp/`.
- **Member**: A user in a Workspace with the role `owner` or `staff`.
- **Merge**: A record that two people were joined, with its rule, status and a snapshot for undo.
- **Next_Action_Engine**: The module that sets one next action per Person by the rules of PRD 9.5.
- **Offline_Queue**: The Expo_Mode store in IndexedDB that keeps Captures until they sync.
- **Opportunity**: A deal with a Person and Organisation, with a stage, value, last activity, stall reason and
  Revival_Score.
- **Organisation**: A company or institution a Person belongs to.
- **Owner**: A Member with the role `owner`.
- **Person**: One resolved human in a Workspace, with status `active`, `withdrawn` or `erased`.
- **Pipeline_Board**: The page (`/pipeline`) showing Opportunities by stage.
- **Provider_Port**: A typed interface to an outside capability (AI text, AI vision, speech to text, object storage)
  with a live adapter and a Simulator.
- **Public_URL**: The public HTTPS address of the App on the AWS_Stack.
- **Receipt_Page**: The public page `/c/r/[receiptToken]` showing one Person's receipts and withdrawal buttons.
- **Red_Team_Set**: Adversarial fixtures per AI_Purpose (injection lines in chats, cards and mail) run with the
  Simulator.
- **Repository**: The new public GitHub repository created at the start of the 48 hours.
- **README**: `README.md` at the Repository root.
- **Review_Queue**: The page (`/review`) holding low-confidence Facts, possible duplicates, unreadable items and
  flagged Source_Items.
- **Revival_Engine**: The module that detects stalled Opportunities, states stall reasons and scores revival.
- **Revival_Score**: A number from 0 to 100 stating how worth reviving a stalled Opportunity is, with its factors.
- **Sandbox_Mode**: A Workspace mode in which Simulators serve every AI call, nothing leaves the App, and simulated
  output is labelled *Simulated*.
- **Scheduler**: The process that enqueues timed Jobs.
- **Seed**: The synthetic demo data in `seed/`.
- **Settings_Page**: The owner-only page `/settings`.
- **Signing_Key**: A Workspace's Ed25519 key, derived from the consent master key with HKDF-SHA-256 and the
  Workspace's `signing_key_id`.
- **Simulator**: A Provider_Port adapter that returns realistic fixtures without calling an outside service.
- **Source_Item**: One message, mail, card image, CSV row, Capture or voice note, as imported.
- **Staff**: A Member with the role `staff`.
- **Steering_File**: A Kiro steering file in `.kiro/steering/`.
- **Timeline**: The ordered interactions of one Person across all sources.
- **Upload_Service**: The path from the browser to the private S3 bucket and into the Worker.
- **Visitor_Form**: The public self-consent form `/c/e/[eventToken]` opened from the Booth_QR.
- **WhatsApp_Parser**: The parser for WhatsApp chat exports.
- **Worker**: The process that runs Jobs from the Postgres job queue.
- **Workspace**: One tenant: a business and its Members and data.

## Requirements

Requirements are ordered by build priority: the Kiro showcase first, then hackathon compliance and hosting, then the
platform, then the product, and last the requirements that are wholly [Post-GP].

### Requirement 1: Kiro spec files (AC-R15) [GP]

**Source:** PRD 5.1. **Priority:** P0.

**User Story:** As the Build_Team, I want the spec committed under `.kiro/specs/action-potential/`, so that judges
can see that Kiro's spec flow drove the build.

#### Acceptance Criteria

1. [GP] (P0) **AC-R15.1** THE Repository SHALL contain `.kiro/specs/action-potential/requirements.md`, `design.md`
   and `tasks.md`, created through Kiro's spec flow in the order requirements, design, tasks.
2. [GP] (P0) **AC-R15.2** THE `tasks.md` file SHALL state for each task its requirement ids, the tasks it depends on
   and its [GP] or [Post-GP] tag, and SHALL end each task with "tests pass".
3. [GP] (P0) **AC-R15.3** THE `tasks.md` file SHALL sequence every [GP] task before every [Post-GP] task, with the
   Kiro showcase tasks first wherever their dependencies allow.
4. [GP] (P0) **AC-R15.4** THE `design.md` file SHALL tag each design element [GP] or [Post-GP] to match the
   requirements the element serves, and SHALL contain correctness properties AC-P1 to AC-P14.
5. [GP] (P0) **AC-R15.5** WHEN a task is built, THE Build_Team SHALL run the task from `tasks.md` in Kiro, so that the
   task history is visible.

### Requirement 2: Steering files (AC-R16) [GP]

**Source:** PRD 5.2. **Priority:** P0.

**User Story:** As the Build_Team, I want steering files that hold the PRD's standards, so that Kiro applies them to
every task.

| File | Inclusion | Holds |
|---|---|---|
| `product.md` | always | PRD sections 1 and 2: users, the promise, the non-goals; the [GP] and [Post-GP] rule and the Post-GP backlog order |
| `tech.md` | always | PRD 4.1, 4.2 and 6.4: stack, tenancy, append-only, ports, AI gateway, consent gate, clock, AWS deployment |
| `structure.md` | always | Folder layout (PRD 6.3), naming, where tests go |
| `ui.md` | file match `app/**/*.tsx`, `components/**`, `styles/**` | PRD 4.3: tokens, themes, states, copy rules |
| `compliance.md` | file match `src/modules/consent/**`, `src/modules/import-*/**`, `src/modules/drafts/**` | PRD 10 and 13: DPDP, minors, TRAI, WhatsApp policy, what may never be done |
| `prompts.md` | file match `prompts/**` | PRD 11: untrusted data blocks, schema-only output, no invented facts |
| `copy-voice.md` | manual (`#copy-voice`) | The writing voice, banned words and example sentences |

#### Acceptance Criteria

1. [GP] (P0) **AC-R16.1** THE Repository SHALL contain each Steering_File of the steering table in `.kiro/steering/`,
   with the inclusion mode of its row.
2. [GP] (P0) **AC-R16.2** EACH Steering_File SHALL hold the content named in the "Holds" column of its row.
3. [GP] (P0) **AC-R16.3** (spec addition) THE `product.md` Steering_File SHALL state the [GP] and [Post-GP] rule and
   the Post-GP backlog order of this document.
4. [GP] (P0) **AC-R16.4** (spec addition) THE `compliance.md` Steering_File SHALL state "Not legal advice" and the
   claims that may never be made (AC-R39.6).

### Requirement 3: Agent hooks (AC-R17) [GP]

**Source:** PRD 5.3. **Priority:** P0 for H1, H2, H3, H7, H8, H10; P1 for H4, H5, H6, H9. All are [GP].

**User Story:** As the Build_Team, I want hooks that guard every save, so that tests, security and copy rules run
without anyone remembering them.

| # | Hook | Kiro trigger and matcher | Action |
|---|---|---|---|
| H1 | Parser guard | `PostFileSave`, matcher `src/modules/import-[^/]+/.*\.ts$` | Run that importer's unit and property tests; on failure, explain the failing case |
| H2 | RLS guard | `PostFileCreate`, matcher `db/migrations/.*\.sql$` | Check that every new table has `workspace_id`, forced RLS and a policy; add them if missing |
| H3 | Append-only guard | `PostFileSave`, matcher `db/migrations/.*\.sql$`; acts only when the file touches `audit_log`, `consent_*` or `ledger_checkpoints` | Confirm the no-update and no-delete trigger exists |
| H4 | Prompt red-team | `PostFileSave`, matcher `prompts/.*` | Run the adversarial fixtures against that purpose with the Simulator; report any leak |
| H5 | Copy and claims check | `PostFileSave`, one matcher covering `app/**/*.tsx`, `components/**/*.tsx` and `docs/**` | Flag banned words, unsupported claims ("guaranteed", "100% compliant") and missing "not legal advice" on compliance pages |
| H6 | Contrast and axe | `PostFileSave`, matcher `styles/.*` | Recompute every text and background pair; run axe on the key pages |
| H7 | Secret scan | `PreToolUse` on the shell tool, acting when the command runs `git commit` (exit 2 blocks it); a git pre-commit hook covers commits made outside Kiro | Scan the staged diff for keys and personal data in fixtures |
| H8 | Spec sync | `PostFileSave`, matcher `\.kiro/specs/action-potential/requirements\.md$` | List the tasks and tests that cite a changed requirement, and the requirements with no task |
| H9 | Demo seed refresh | `PostFileSave`, matcher `seed/.*` | Rebuild the demo workspace and check that every demo action still works |
| H10 | Docs page | `PostTaskExec` | Draft or update `docs/<feature>.md` (what, limits, troubleshooting) for review |

#### Acceptance Criteria

1. [GP] (P0) **AC-R17.1** THE Repository SHALL contain hooks H1 to H10 in `.kiro/hooks/`, each with the trigger,
   matcher and action of its row in the hook table.
2. [GP] (P0) **AC-R17.2** WHEN a file matching the H1 matcher is saved, THE H1 Hook SHALL run that importer's unit and
   property tests and, on failure, explain the failing case.
3. [GP] (P0) **AC-R17.3** WHEN a migration file is created, THE H2 Hook SHALL check that every new table has
   `workspace_id`, forced row-level security and a policy, and SHALL add any that are missing.
4. [GP] (P0) **AC-R17.4** WHEN a saved migration touches `audit_log`, a `consent_*` table or `ledger_checkpoints`, THE
   H3 Hook SHALL confirm that the no-update and no-delete trigger exists for that table.
5. [GP] (P1) **AC-R17.5** WHEN a file under `prompts/` is saved, THE H4 Hook SHALL run the Red_Team_Set of that
   AI_Purpose with the Simulator and report any leak.
6. [GP] (P1) **AC-R17.6** WHEN a file matching the H5 matcher is saved, THE H5 Hook SHALL flag banned words,
   unsupported claims and a missing "not legal advice" on compliance pages.
7. [GP] (P1) **AC-R17.7** WHEN a file under `styles/` is saved, THE H6 Hook SHALL recompute every declared text and
   background pair and run axe on the key pages.
8. [GP] (P0) **AC-R17.8** WHEN a shell command in Kiro runs `git commit`, THE H7 Hook SHALL scan the staged diff for
   keys and personal data in fixtures, and SHALL block the commit with exit code 2 IF the scan finds any.
9. [GP] (P0) **AC-R17.9** THE Repository SHALL contain a git pre-commit hook that runs the same secret scan for commits
   made outside Kiro.
10. [GP] (P0) **AC-R17.10** WHEN `requirements.md` of this spec is saved, THE H8 Hook SHALL list the tasks and tests
    that cite each changed requirement, and the requirements with no task.
11. [GP] (P1) **AC-R17.11** WHEN a file under `seed/` is saved, THE H9 Hook SHALL rebuild the demo Workspace and check
    that every [GP] Demo_Action still works.
12. [GP] (P0) **AC-R17.12** WHEN a Kiro task finishes, THE H10 Hook SHALL draft or update the Docs_Page of the feature
    (what, limits, troubleshooting) for review.

### Requirement 4: MCP servers used while building (AC-R18) [GP]

**Source:** PRD 5.4 (a). **Priority:** P0.

**User Story:** As the Build_Team, I want MCP servers configured in Kiro, so that Kiro can inspect the schema, check
pages and read documentation while building.

#### Acceptance Criteria

1. [GP] (P0) **AC-R18.1** THE Repository SHALL contain `.kiro/settings/mcp.json` configuring a Postgres server, a
   browser automation server, a fetch server and a GitHub server.
2. [GP] (P0) **AC-R18.2** THE `.kiro/settings/mcp.json` file SHALL refer to every key through an environment reference
   only.
3. [GP] (P0) **AC-R18.3** THE Postgres MCP server SHALL connect with a read-only database role, for inspecting the
   schema and RLS policies.
4. [GP] (P0) **AC-R18.4** THE fetch MCP server SHALL reach only an allow-list of documentation sites, covering library
   documentation and the public text of the DPDP Act and Rules.
5. [GP] (P0) **AC-R18.5** THE Build_Team SHALL use the browser automation server to check pages at 320 px and in each
   theme, and to capture the gallery screenshots.
6. [GP] (P0) **AC-R18.6** THE Build_Team SHALL use the GitHub server for issues for the task list and for release
   notes.

### Requirement 5: ActionPotential MCP server (AC-R19) [GP]

**Source:** PRD 5.4 (b), 6.2. **Priority:** P1, made [GP] by the Kiro showcase rule.

**User Story:** As a Member using an assistant in Kiro or any MCP client, I want to operate ActionPotential through
MCP tools, so that I can ask who to follow up and get drafts for approval.

| Tool | Does | Never |
|---|---|---|
| `today` | What needs the user: reviews waiting, follow-ups due, revival candidates, drafts waiting | — |
| `search_people` | Find people and organisations by name, organisation, event or tag | Return a withdrawn person's details beyond "withdrawn" |
| `get_timeline` | One person's timeline across sources, with evidence | — |
| `import_status` | Progress and findings of an import | — |
| `explain_consent` | The basis, receipt and history for a person, in plain words | Create or change consent |
| `revival_candidates` | Ranked dead deals with the reason each stalled | — |
| `draft_follow_up` | Create a draft for approval | Approve, hand over or send |
| `verify_ledger` | Verify the workspace's consent chain and report the first break, if any | — |

#### Acceptance Criteria

1. [GP] (P1) **AC-R19.1** THE MCP_Server SHALL expose the tools of the MCP tool table, each doing what its "Does"
   column states.
2. [GP] (P1) **AC-R19.2** WHEN an MCP call arrives, THE MCP_Server SHALL authenticate the call with the Workspace's
   MCP_Key and act with read and draft rights only.
3. [GP] (P1) **AC-R19.3** IF an MCP call has a missing, revoked or unknown MCP_Key, THEN THE MCP_Server SHALL refuse
   the call and say why.
4. [GP] (P1) **AC-R19.4** THE MCP_Server SHALL reach data only through the same module actions the UI calls, under the
   Workspace's row-level security context.
5. [GP] (P1) **AC-R19.5** WHEN `search_people` matches a Person with status `withdrawn`, THE MCP_Server SHALL return
   only the status "withdrawn" for that Person.
6. [GP] (P1) **AC-R19.6** WHEN `explain_consent` is called, THE MCP_Server SHALL describe the Person's Basis, receipts
   and history in plain words and leave every Consent_Receipt unchanged.
7. [GP] (P1) **AC-R19.7** WHEN `draft_follow_up` is called, THE MCP_Server SHALL create the Draft through the
   Consent_Gate, with status `waiting` when the gate allows it and `blocked` with the reason when it does not.
8. [GP] (P1) **AC-R19.8** IF an MCP call asks to approve, hand over, send, withdraw on someone's behalf or delete, THEN
   THE MCP_Server SHALL refuse the call and say that the action is a click in the App.
9. [GP] (P1) **AC-R19.9** (spec addition, PRD 4.3.12) WHILE Sandbox_Mode is on, THE MCP_Server SHALL label every
   Simulator-produced value in its results as *Simulated*.

### Requirement 6: Kiro power (AC-R20) [GP]

**Source:** PRD 5.4 (c), 15.2 step 9. **Priority:** P1, made [GP] by the Kiro showcase rule.

**User Story:** As a founder using Kiro, I want a Kiro power for ActionPotential, so that one prompt tells me who to
follow up first and drafts the messages for my approval.

#### Acceptance Criteria

1. [GP] (P1) **AC-R20.1** THE Repository SHALL contain `power/` with a manifest, an `mcp.json` that points at the
   MCP_Server with the MCP_Key taken from an environment reference, and the skills `event-follow-up` and
   `consent-audit`.
2. [GP] (P1) **AC-R20.2** WHEN the `event-follow-up` skill runs for an Event, THE Kiro_Power SHALL list the hot leads,
   draft follow-ups for approval and report the consent gaps.
3. [GP] (P1) **AC-R20.3** WHEN the `consent-audit` skill runs, THE Kiro_Power SHALL verify the Consent_Ledger and list
   the people with no Basis.
4. [GP] (P1) **AC-R20.4** WHEN a user in Kiro asks *"Using ActionPotential, tell me who from yesterday's expo I should
   follow up first and draft the messages for my approval."* against a Demo_Copy, THE Kiro_Power SHALL return the
   people from the seeded Event in follow-up order and create their Drafts with status `waiting` on the Approval_Desk.
5. [GP] (P1) **AC-R20.5** THE README SHALL show the demo prompt of AC-R20.4 with its answer.

### Requirement 7: Custom agents, vibe sessions and logs (AC-R21) [GP]

**Source:** PRD 4.4, 5.5. **Priority:** P0 for logs and vibe notes; P1 for custom agents, made [GP].

**User Story:** As a judge, I want to see the custom agents, vibe sessions and build history, so that I can judge how
Kiro was used.

#### Acceptance Criteria

1. [GP] (P1) **AC-R21.1** THE Repository SHALL contain the custom agents `importer-builder` (writes a parser and its
   property tests from a format description), `compliance-reviewer` (reviews consent, import and draft code against
   `compliance.md`) and `copy-editor`.
2. [GP] (P0) **AC-R21.2** WHEN a vibe session produces a change, THE Build_Team SHALL record in the Build_Log the
   session and what it produced.
3. [GP] (P0) **AC-R21.3** WHEN a task is done, THE Build_Team SHALL add a Build_Log entry stating what was built, which
   requirement it served and which tests ran.
4. [GP] (P0) **AC-R21.4** THE Build_Team SHALL only append to the Build_Log and the decisions log.
5. [GP] (P0) **AC-R21.5** THE Build_Team SHALL record each project that inspired an idea in `docs/inspiration.md`.
6. [GP] (P0) **AC-R21.6** THE Build_Team SHALL copy nothing from any licensed project: no code, text, prompts,
   templates, designs or icons.

### Requirement 8: README "how Kiro was used" (AC-R22) [GP]

**Source:** PRD 5.6, N10. **Priority:** P0.

**User Story:** As a judge, I want one place in the README that links every Kiro feature used, so that I can check the
use of Kiro quickly.

#### Acceptance Criteria

1. [GP] (P0) **AC-R22.1** THE README SHALL contain a "how Kiro was used" table that links every spec, Steering_File,
   Hook, MCP configuration, custom agent and the Kiro_Power, with one line each on what it changed in the build.
2. [GP] (P0) **AC-R22.2** THE README SHALL show screenshots of two Hooks firing.
3. [GP] (P0) **AC-R22.3** THE README SHALL show the MCP demo prompt with its answer (AC-R20.5).
4. [GP] (P0) **AC-R22.4** THE README SHALL list every AI tool other than Kiro used during the period and what it was
   used for, including any tool used to write planning documents such as the PRD.

### Requirement 9: CI quality gates (AC-R23) [GP]

**Source:** PRD 13.1, 13.3, 4.2.6, 4.4. **Priority:** P0.

**User Story:** As the Build_Team, I want CI to run every check on every push, so that the hooks' rules hold for every
commit.

#### Acceptance Criteria

1. [GP] (P0) **AC-R23.1** WHEN code is pushed, THE CI SHALL run lint and the type check.
2. [GP] (P0) **AC-R23.2** WHEN code is pushed, THE CI SHALL run the unit and property tests with a seed, and SHALL print
   the seed IF a property test fails.
3. [GP] (P0) **AC-R23.3** WHEN code is pushed, THE CI SHALL run the Playwright end-to-end tests of the demo path
   (import a chat, review, revive, approve, withdraw, verify) at 1440 px and 360 px.
4. [GP] (P0) **AC-R23.4** WHEN code is pushed, THE CI SHALL check every key page at 320 px for horizontal scroll.
5. [GP] (P0) **AC-R23.5** WHEN code is pushed, THE CI SHALL run axe on every key page in every theme and fail on any
   serious or critical violation.
6. [GP] (P0) **AC-R23.6** WHEN code is pushed, THE CI SHALL compute the contrast of every declared text and background
   pair in every theme and fail on any pair below WCAG 2.2 AA.
7. [GP] (P0) **AC-R23.7** WHEN code is pushed, THE CI licence gate SHALL fail on any dependency licensed AGPL, GPL,
   LGPL, SSPL, BUSL or Commons Clause, or unlicensed or proprietary.
8. [GP] (P0) **AC-R23.8** WHEN code is pushed, THE CI SHALL scan for secrets and fail on any key found.
9. [GP] (P0) **AC-R23.9** WHEN code is pushed, THE Copy_Check SHALL fail on any of the banned words: guaranteed,
   100%, revolutionary, game-changing, skyrocket, unlock, supercharge, effortless, spam (except in "not spam" help
   text), "legally compliant", certified.
10. [GP] (P0) **AC-R23.10** WHEN code is pushed, THE Copy_Check SHALL fail on any compliance page without "Not legal
    advice" and on any simulated output without the *Simulated* label.
11. [GP] (P0) **AC-R23.11** WHEN code is pushed, THE CI SHALL fail IF git ignores any file under `/.kiro`.
12. [GP] (P0) **AC-R23.12** WHEN code is pushed, THE CI SHALL run the Red_Team_Set of every AI_Purpose with the
    Simulator and fail on any leak.

### Requirement 10: Definition of done (AC-R24) [GP]

**Source:** PRD 13.2, 4.4. **Priority:** P0.

**User Story:** As the owner, I want one definition of done for every task, so that "done" means tested, designed and
documented.

#### Acceptance Criteria

1. [GP] (P0) **AC-R24.1** WHEN a task is marked done, THE Build_Team SHALL have covered every acceptance criterion of
   the task with a test that ran and passed.
2. [GP] (P0) **AC-R24.2** IF a test was skipped or did not run, THEN THE Build_Team SHALL report it as not run and keep
   the task open.
3. [GP] (P0) **AC-R24.3** WHEN a task is marked done, THE Build_Team SHALL have given every page the task touches its
   loading, empty, error, offline and partial states.
4. [GP] (P0) **AC-R24.4** WHEN a task is marked done, THE Build_Team SHALL have checked that every page the task touches
   works at 320 px wide and in all four themes.
5. [GP] (P0) **AC-R24.5** WHEN a task is marked done, THE Build_Team SHALL have updated the feature's Docs_Page (H10).
6. [GP] (P0) **AC-R24.6** WHEN a task is marked done, THE Build_Team SHALL have added the Build_Log entry of AC-R21.3.
7. [GP] (P0) **AC-R24.7** THE Build_Team SHALL label every demo number shown in the App, README or video as demo.

### Requirement 11: Hackathon norms (AC-R49) [GP]

**Source:** PRD 3.2 (N1 to N14). **Priority:** P0.

**User Story:** As the owner, I want every Kiroween eligibility norm met, so that the submission can be judged.

#### Acceptance Criteria

1. [GP] (P0) **AC-R49.1** (N1) THE Build_Team SHALL create the Repository as a new public GitHub repository at the
   start of the 48 hours, inside the submission period, and SHALL re-implement patterns from the PRD with no AxonsGTM
   code copied in.
2. [GP] (P0) **AC-R49.2** (N2) THE Build_Team SHALL build the App in Kiro using specs, steering, hooks, MCP and vibe
   coding, and the README SHALL record how.
3. [GP] (P0) **AC-R49.3** (N3) THE Repository SHALL commit `/.kiro` at its root, with no file under it ignored by git.
4. [GP] (P0) **AC-R49.4** (N4) THE Repository SHALL contain an unmodified OSI-approved `LICENSE` at its root, shown in
   the repository About section (OWNER DECISION 2: MIT or Apache-2.0).
5. [GP] (P0) **AC-R49.5** (N5) THE Repository SHALL contain everything needed to build, test and run the App: source,
   migrations, seed data, `.env.example` and instructions.
6. [GP] (P0) **AC-R49.6** (N6) THE Public_URL SHALL be free to use, need no payment details, offer one-click
   Demo_Persona sign-in, and have documented test credentials.
7. [GP] (P0) **AC-R49.7** (N7) THE Build_Team SHALL publish a demo video on a public video site that shows the App
   working, within the length limit (VERIFY V1; plan for 3 minutes or less).
8. [GP] (P0) **AC-R49.8** (N8) THE App SHALL show product copy, documentation and submission text in English, and SHALL
   show imported content in any language as data.
9. [GP] (P0) **AC-R49.9** (N9) THE Repository SHALL list every pre-existing item with its origin and licence in
   `THIRD_PARTY_NOTICES.md` and in a README "pre-existing work" section, with a target of none.
10. [GP] (P0) **AC-R49.10** (N10) THE README SHALL name every AI tool other than Kiro used during the period and what it
    was used for (AC-R22.4).
11. [GP] (P0) **AC-R49.11** (N11) THE App SHALL use only its own name, icons and illustrations, and SHALL show
    integration names as plain text only (for example "WhatsApp export"), with no third-party logos.
12. [GP] (P0) **AC-R49.12** (N12) WHILE judges test the Public_URL, THE App SHALL run Demo_Copies in Sandbox_Mode with
    synthetic data whose phone numbers use reserved ranges and whose emails use reserved domains (`example.com`,
    `.test`), so that no real person is contacted.
13. [GP] (P0) **AC-R49.13** (N13) THE Repository SHALL use only dependencies with OSI-approved permissive licences
    (AC-R23.7).
14. [GP] (P0) **AC-R49.14** (N14) WHEN the submission is made, THE Build_Team SHALL tag the judged commit `submission`,
    move later work to a `develop` branch, keep a change log of permitted fixes, and run the CI check that only
    permitted fixes reach the judged branch.

### Requirement 12: Repository and hackathon compliance (AC-R50) [GP]

**Source:** PRD 8 AC-R50. **Priority:** P0.

**User Story:** As a judge, I want the repository and the public URL to meet the rules, so that I can build, run and
judge the App.

#### Acceptance Criteria

1. [GP] (P0) **AC-R50.1** THE Repository SHALL meet norms N1 to N14 of PRD 3.2 (AC-R49).
2. [GP] (P0) **AC-R50.2** THE README SHALL contain: overview (purpose, category, public URL), architecture with a
   diagram, setup, scripts, environment variables, demo access and judge guide, how Kiro was used, pre-existing work,
   other AI tools used, and licence.
3. [GP] (P0) **AC-R50.3** THE CI SHALL fail IF git ignores any file under `/.kiro`.
4. [GP] (P0) **AC-R50.4** THE CI SHALL run lint, type check, unit and property tests, end-to-end tests with axe, the
   contrast check, the licence gate, the secret scan and the copy check (AC-R23).
5. [GP] (P0) **AC-R50.5** THE Public_URL SHALL run on the AWS_Stack of PRD 6.4 without sleeping, from the first deploy
   until at least 2027-01-31, and a daily scheduled check SHALL sign in as a Demo_Persona, run one Demo_Action and
   report any failure.

### Requirement 13: AWS deployment (AC-R47) [GP]

**Source:** PRD 4.1 hosting row, 4.2.10, 6.4. **Priority:** P0.

**User Story:** As a judge, I want the App live on a stable public URL for the whole judging period, so that I can try
it whenever I judge.

#### Acceptance Criteria

1. [GP] (P0) **AC-R47.1** THE AWS_Stack SHALL run in `ap-south-1` (Mumbai), so that data stays in India.
2. [GP] (P0) **AC-R47.2** THE AWS_Stack SHALL run one EC2 instance (`t4g.medium` or similar, Amazon Linux 2023, ARM64)
   with Docker Compose services `caddy`, `web`, `worker` and `scheduler`, each with restart policy `unless-stopped`.
3. [GP] (P0) **AC-R47.3** THE AWS_Stack SHALL give the instance an Elastic IP and an EC2 auto-recovery alarm.
4. [GP] (P0) **AC-R47.4** THE AWS_Stack SHALL run Amazon RDS for PostgreSQL 16 (`db.t4g.micro` or similar), single zone,
   in a private subnet, reachable only from the instance's security group, with TLS required and automated backups
   kept 7 days.
5. [GP] (P0) **AC-R47.5** THE AWS_Stack SHALL store uploads in a private S3 bucket with public access blocked, SSE-S3
   encryption, access through presigned URLs only, and a lifecycle rule that deletes raw uploads after 7 days.
6. [GP] (P0) **AC-R47.6** THE AWS_Stack SHALL obtain and renew TLS certificates for the public domain through Caddy
   (OWNER DECISION 8), and SHALL redirect HTTP to HTTPS.
7. [GP] (P0) **AC-R47.7** THE AWS_Stack SHALL open only ports 80 and 443 in the security group, with no SSH port, and
   SHALL allow administration through SSM Session Manager.
8. [GP] (P0) **AC-R47.8** THE AWS_Stack SHALL keep secrets in SSM Parameter Store as `SecureString`, loaded into the
   container environment at start, with an instance role that reads only `/actionpotential/*`.
9. [GP] (P0) **AC-R47.9** WHEN a commit is deployed, THE CI SHALL build the images in GitHub Actions and push them to
   Amazon ECR, assuming a deploy role through OIDC with no long-lived AWS keys.
10. [GP] (P0) **AC-R47.10** WHEN a deploy runs, THE CI SHALL use SSM Run Command on the instance to run migrations in a
    one-off `web` container, then `docker compose pull` and `up -d`.
11. [GP] (P0) **AC-R47.11** IF `/api/health` fails after a deploy, THEN THE CI SHALL restore the previous images.
12. [GP] (P0) **AC-R47.12** THE AWS_Stack SHALL send container logs to CloudWatch Logs, with alarms on instance status,
    health check failure and RDS free storage, and an AWS Budgets alert.
13. [GP] (P0) **AC-R47.13** THE Repository SHALL define the AWS_Stack with the AWS CDK in TypeScript under `/infra`, the
    containers in `docker-compose.yml`, and the proxy in `Caddyfile`, so that the stack can be rebuilt from the
    Repository.
14. [GP] (P0) **AC-R47.14** WHEN the daily scheduled check of AC-R50.5 runs, THE CI SHALL sign in as a Demo_Persona on
    the Public_URL, run one Demo_Action and report any failure.
15. [GP] (P0) **AC-R47.15** THE AWS_Stack SHALL run without sleeping from the first deploy until at least 2027-01-31
    (OWNER DECISION 9 names the account and billing owner).

### Requirement 14: Submission, video and schedule (AC-R48) [GP]

**Source:** PRD 3.1, 3.3, 15.1 (cut line, checkpoints), 15.3, 15.4. **Priority:** P0.

**User Story:** As the owner, I want the submission complete and on time, so that the project is judged in the right
category.

#### Acceptance Criteria

1. [GP] (P0) **AC-R48.1** THE Build_Team SHALL tag the judged commit `submission` before 2026-12-04 14:00 PT
   (2026-12-05 03:30 IST).
2. [GP] (P0) **AC-R48.2** THE Build_Team SHALL record the demo video with the shots and voice-over of Appendix A,
   unchanged.
3. [GP] (P0) **AC-R48.3** THE Build_Team SHALL publish gallery screenshots in the light, dark and Kiroween themes, at
   desktop and phone widths.
4. [GP] (P0) **AC-R48.4** THE Build_Team SHALL enter the Frankenstein category (OWNER DECISION 3, VERIFY V2) and prepare
   the bonus entries for best startup project, blog post and social posts.
5. [GP] (P0) **AC-R48.5** THE Build_Team SHALL complete the submission checklist of PRD 15.4 and the Devpost entry
   before the deadline of AC-R48.1.
6. [GP] (P0) **AC-R48.6** WHEN each checkpoint set in `tasks.md` is reached (PRD: hours 11, 20, 32 and 40), THE
   Build_Team SHALL run the full test suite against the deployed build and fix any failure before going on.
7. [GP] (P0) **AC-R48.7** WHEN hour 46 is reached, THE Build_Team SHALL stop [Post-GP] work whatever its state and keep
   unfinished [Post-GP] work off the judged branch.
8. [GP] (P0) **AC-R48.8** THE Build_Team SHALL keep at least 2 hours for the final submission task (README, docs pages,
   gallery, video, `submission` tag and Devpost entry), which runs last.

### Requirement 15: Golden path demo end to end (AC-R46) [GP]

**Source:** PRD 1.6, 15.2, 15.1 task 7.2. **Priority:** P0 (step 14: P1, made [GP]).

**User Story:** As a judge, I want to run the whole demo in about 3 minutes without contacting real people, so that I
can see every feature working.

#### Acceptance Criteria

1. [GP] (P0) **AC-R46.1** WHEN a judge signs in as the owner Demo_Persona, THE Demo_Service SHALL open a private
   Demo_Copy of "Sharma Educational Supplies" (synthetic).
2. [GP] (P0) **AC-R46.2** WHEN the judge chooses "Import the sample WhatsApp chat", THE App SHALL show 600 messages in
   Hinglish as 4 people, 2 organisations, 3 quoted prices and 2 promises, one of them overdue, each with its quoted
   line.
3. [GP] (P0) **AC-R46.3** WHEN the judge chooses "Import the sample mailbox", THE App SHALL show 140 mails, of which 96
   are skipped as newsletters with the reasons shown, and the rest as 9 threads with one "You owe a reply".
4. [GP] (P0) **AC-R46.4** WHEN the judge opens the Review_Queue after the imports, THE App SHALL show each proposal with
   its Evidence and the actions confirm, edit, reject and merge.
5. [GP] (P0) **AC-R46.5** WHEN the judge opens the merged Person "Priya Nair", THE App SHALL show a Timeline with the
   expo capture, the WhatsApp chat and the mail thread, each with its Evidence.
6. [GP] (P0) **AC-R46.6** WHEN the judge opens the Pipeline_Board, THE App SHALL show the Demo_Copy's people by stage,
   each with a next action and its reason.
7. [GP] (P0) **AC-R46.7** WHEN the judge opens Revival, THE App SHALL show the candidate "Went quiet after the price, 4
   months ago, score 82."; and WHEN the judge chooses Revive, approves the Draft and opens it in WhatsApp, THE App SHALL
   show the Hand_Over as simulated.
8. [GP] (P0) **AC-R46.8** WHEN the judge uses Expo_Mode at phone width, switches the network off, captures two cards and
   switches the network on, THE App SHALL sync each Capture once and then show each card's extracted fields.
9. [GP] (P0) **AC-R46.9** WHEN the judge chooses "Simulate a visitor consenting at the booth", THE App SHALL open the
   visitor's Receipt_Page; and WHEN the judge then withdraws, THE App SHALL show the visitor's waiting Draft as blocked,
   with the reason.
10. [GP] (P0) **AC-R46.10** WHEN the judge chooses "Tamper with the ledger" and then verifies, THE Ledger_Verifier SHALL
    name the first broken event of the exported copy, with the stored Consent_Ledger unchanged.
11. [GP] (P1) **AC-R46.11** WHEN the judge asks the demo prompt of AC-R20.4 in Kiro through the Kiro_Power, THE
    MCP_Server SHALL return the ranked follow-ups.
12. [GP] (P0) **AC-R46.12** (spec addition, PRD 1.6) THE App SHALL meet the demo targets: one Capture in under 10
    seconds; a 1,000-message chat ready for review in under 60 seconds of processing; 0 duplicate people after importing
    the same person from 3 sources; Evidence on every extracted Fact; 0 Drafts for a Person without a valid Basis;
    withdrawal effective in the same request.
13. [GP] (P0) **AC-R46.13** WHEN every [GP] task has passed its tests, THE Build_Team SHALL run the GP_Release_Gate:
    deploy to the AWS_Stack, run AC-R46.1 to AC-R46.11 end to end on the Public_URL, complete the README sections of
    AC-R50.2 in first form and a Docs_Page per [GP] feature, and tag `gp-complete` (the PRD's `p0-complete` gate,
    widened to the golden path).
14. [GP] (P0) **AC-R46.14** THE Build_Team SHALL start [Post-GP] work only after the GP_Release_Gate passes.

### Requirement 16: Workspace, members and sign-in (AC-R1) [GP]

**Source:** PRD 8 AC-R1, 4.1 auth row, 7 `members` and `invites`. **Priority:** P0.

**User Story:** As a founder, I want to sign up, create a workspace and give my staff a role, so that my team can
work in one place and only I can change what matters.

#### Acceptance Criteria

1. [GP] (P0) **AC-R1.1a** WHEN a person signs up with email and password, THE Auth_Module SHALL create the account and
   a Workspace with that person as its Owner.
2. [GP] (P0) **AC-R1.1b** THE Auth_Module SHALL offer email and password as the only sign-in method, because the App
   sends no email (no magic links).
3. [GP] (P0) **AC-R1.2a** THE App SHALL give each Member the role `owner` or `staff`.
4. [GP] (P0) **AC-R1.2b** IF a Staff member tries to change settings, export, erase or invite, THEN THE App SHALL
   refuse the action and say that only an owner can do it.
5. [GP] (P0) **AC-R1.2c** (spec addition, PRD 7 `members`) THE App SHALL let Staff capture and review.
6. [GP] (P0) **AC-R1.3** THE App SHALL isolate every Workspace's data with forced row-level security (AC-R25, AC-P1).
7. [Post-GP] (P0) **AC-R1.4a** WHEN an Owner creates an invite for an email address and a role, THE App SHALL create a
   single-use invite link valid for 7 days, which the Owner copies and shares. Depends on: AC-R25.4.
8. [Post-GP] (P0) **AC-R1.4b** THE App SHALL deliver an invite only through the link the Owner copies, sending nothing
   itself. Depends on: AC-R1.4a.
9. [Post-GP] (P0) **AC-R1.5** IF an invite link has expired or was already used, THEN THE App SHALL refuse it and say
   why. Depends on: AC-R1.4a.

On the golden path, the booth staff and admissions officer Demo_Personas are created by the Demo_Service, so invites
are not needed for the demo.

### Requirement 17: Tenancy and token lookups (AC-R25) [GP]

**Source:** PRD 4.2.1, 10.2 (tokens). **Priority:** P0.

**User Story:** As a business owner, I want my workspace's data unreadable by any other workspace, including through
public links, so that one tenant's people never leak to another.

#### Acceptance Criteria

1. [GP] (P0) **AC-R25.1** THE App SHALL give every tenant table a `workspace_id` column and forced row-level security.
2. [GP] (P0) **AC-R25.2** THE App and the Worker SHALL connect to the database as roles that have no `BYPASSRLS` and own
   no table.
3. [GP] (P0) **AC-R25.3** WHEN a request or a Job runs, THE App SHALL run it in a transaction that sets
   `app.workspace_id`, which every row-level security policy reads.
4. [GP] (P0) **AC-R25.4** WHEN a public token route (visitor form, receipt page, withdrawal, guardian page, invite
   acceptance) receives a token, THE App SHALL resolve it through one narrow `SECURITY DEFINER` function that takes the
   token hash and returns only the workspace id and the target id, then set `app.workspace_id` and continue under
   row-level security.
5. [GP] (P0) **AC-R25.5** WHEN the Worker claims a Job, THE Worker SHALL obtain the Job's workspace id through a
   `SECURITY DEFINER` function that returns only that id.
6. [GP] (P0) **AC-R25.6** (spec addition, PRD 10.2) THE App SHALL generate each public token from 128 random bits and
   store only its hash.
7. [GP] (P0) **AC-R25.7** FOR ALL pairs of Workspaces and all queries through the app role, THE App SHALL return no row
   of one Workspace to the other (AC-P1).

### Requirement 18: Append-only records and audit (AC-R26) [GP]

**Source:** PRD 4.2.2, 4.2.3. **Priority:** P0.

**User Story:** As a compliance reviewer, I want consent and audit records that cannot be edited, so that the history
can be trusted.

#### Acceptance Criteria

1. [GP] (P0) **AC-R26.1a** WHEN an `UPDATE` or `DELETE` targets `audit_log`, `consent_receipts` or `consent_events`, THE
   database trigger SHALL reject the statement.
2. [Post-GP] (P0) **AC-R26.1b** WHEN an `UPDATE` or `DELETE` targets `ledger_checkpoints`, THE database trigger SHALL
   reject the statement. Depends on: AC-R12.8.
3. [GP] (P0) **AC-R26.2** WHEN an append-only record needs a correction, THE App SHALL write the correction as a new
   row.
4. [Post-GP] (P0) **AC-R26.3** WHEN a Person is erased, THE erasure `SECURITY DEFINER` function SHALL null only the
   payload personal columns and salts of that Person's receipts, keeping the digest and signature, as the only change
   any role may make to a receipt row. Depends on: AC-R37, AC-R40.4.
5. [GP] (P0) **AC-R26.4** WHEN the Demo_Action "Tamper with the ledger" runs, THE Demo_Service SHALL write nothing to
   the append-only tables (AC-R13.5).
6. [GP] (P0) **AC-R26.5** WHEN a person, consent, draft, approval, import or setting changes, THE Audit_Log SHALL record
   the actor, the action, the time, and the before and after values with personal fields masked.

### Requirement 19: Config, secrets, keys and clock (AC-R27) [GP]

**Source:** PRD 4.2.10, 4.2.18, 4.1 time row, 4.4. **Priority:** P0.

**User Story:** As the owner, I want secrets kept out of code and logs and one source of time, so that keys stay safe
and time-based rules are testable.

#### Acceptance Criteria

1. [GP] (P0) **AC-R27.1** THE Config_Module SHALL be the only reader of environment variables, enforced by a lint rule.
2. [GP] (P0) **AC-R27.2** THE App SHALL keep keys out of every log, and SHALL mask query strings in logged URLs.
3. [GP] (P0) **AC-R27.3** THE App SHALL hold the consent master key in the environment only, never in the database.
4. [GP] (P0) **AC-R27.4** THE Repository SHALL contain no secrets (AC-R17.8, AC-R23.8).
5. [GP] (P0) **AC-R27.5** WHEN a Workspace's Signing_Key is needed, THE App SHALL derive the Ed25519 key with
   HKDF-SHA-256 from the consent master key and the Workspace's `signing_key_id`.
6. [GP] (P0) **AC-R27.6** WHEN a Demo_Copy is created, THE Demo_Service SHALL give it its own `signing_key_id`, so that
   the copy has its own derived Signing_Key with no new secret.
7. [GP] (P0) **AC-R27.7** THE Clock SHALL be the only time source for every time-based rule (stall window, promise due
   dates, next actions, retention, Demo_Copy expiry, Ledger_Checkpoints), enforced by a lint rule that blocks direct
   reads of the system time elsewhere.
8. [GP] (P0) **AC-R27.8** THE Clock SHALL take the Workspace as context and, in production, return the system time.

### Requirement 20: Provider ports, Simulators and AI gateway (AC-R28) [GP]

**Source:** PRD 4.2.4, 4.2.5, 4.2.15, 11. **Priority:** P0 (`voice_transcribe`: P1).

**User Story:** As the owner, I want every outside call behind a port with a Simulator and every model call through
one gateway, so that the demo runs without outside services and AI cost is tracked.

| AI_Purpose | Input (untrusted unless stated) | Output | Guard | Tag |
|---|---|---|---|---|
| `card_extract` | card image | fields, each {name, value, confidence, region} | Vision only; a value not visible in the region is rejected | [GP] (promoted) |
| `chat_extract` | message window, the user's side marked (trusted) | people, organisations, needs, prices, promises, objections, stage_hint, each with `quote` | Every quote appears verbatim in the window (AC-P10) | [GP] |
| `email_extract` | thread without quoted parts and signature | as `chat_extract` | Same | [GP] |
| `signature_parse` | signature block | title, phones, organisation, website | Rules first; AI only when rules fail | [GP] |
| `stall_reason` | last 20 interactions summary | reason (fixed list), evidence quote, confidence | `unclear` when below medium | [GP] |
| `revival_draft` | person facts (confirmed only), stall reason, why-now, workspace voice (trusted) | body (70 words or fewer), evidence_refs | Copy check; no invented facts; no "Re:" without a thread | [GP] |
| `follow_up_draft` | as above with the event and note | body, evidence_refs | Same | [GP] |
| `note_summarise` | typed note or transcript | summary, tags, promise | — | [GP] |
| `voice_transcribe` | audio (speech-to-text port) | transcript with language | Audio deleted after transcription | [Post-GP] |

#### Acceptance Criteria

1. [GP] (P0) **AC-R28.1a** THE App SHALL reach AI text, AI vision and object storage only through a typed
   Provider_Port, each with a live adapter and a Simulator.
2. [Post-GP] (P1) **AC-R28.1b** THE App SHALL reach speech to text only through a typed Provider_Port with a live
   adapter and a Simulator. Depends on: AC-R28.1a.
3. [GP] (P0) **AC-R28.2a** WHILE Sandbox_Mode is on, THE App SHALL use the Simulator of every AI Provider_Port, and SHALL
   use a live AI adapter only where it is switched on (OWNER DECISION 4).
4. [GP] (P0) **AC-R28.2b** THE App SHALL use the S3 adapter for object storage on the Public_URL and the storage
   Simulator in local development and tests (open item OI-4).
5. [GP] (P0) **AC-R28.3** THE AI_Gateway SHALL carry every model call, each named by one AI_Purpose of the AI purpose
   table.
6. [GP] (P0) **AC-R28.4** THE App SHALL give each AI_Purpose a versioned `prompt.md` of original text, a Zod output
   schema, a token budget, a cost record, a Simulator fixture set and a Red_Team_Set.
7. [GP] (P0) **AC-R28.5** (spec addition) IF a model call would exceed its AI_Purpose's token budget, THEN THE
   AI_Gateway SHALL refuse the call and record the reason.
8. [GP] (P0) **AC-R28.6a** WHEN an output of a [GP] AI_Purpose is received, THE AI_Gateway SHALL apply the guard of
   that purpose's row in the AI purpose table.
9. [Post-GP] (P1) **AC-R28.6b** WHEN a `voice_transcribe` output is received, THE AI_Gateway SHALL apply the guard of
   its row and delete the audio after transcription. Depends on: AC-R28.1b.
10. [GP] (P0) **AC-R28.7** IF `stall_reason` returns a confidence below medium, THEN THE AI_Gateway SHALL record the
   reason `unclear`.
11. [GP] (P0) **AC-R28.8** WHEN a model call completes, THE AI_Gateway SHALL record its AI_Purpose, cost and latency.

### Requirement 21: AI safety (AC-R31) [GP]

**Source:** PRD 8 AC-R31, 4.2.6, 4.2.7. **Priority:** P0.

**User Story:** As the owner, I want text from cards, chats, mail and notes treated as data, so that a hostile line
cannot steer the model or plant false facts.

#### Acceptance Criteria

1. [GP] (P0) **AC-R31.1** THE AI_Gateway SHALL send outside text to a model only inside a delimited data block, after
   the Injection_Check has scored the text.
2. [GP] (P0) **AC-R31.2** IF the injection score is above the threshold, THEN THE AI_Gateway SHALL withhold that text
   from the prompt, flag the Source_Item and say why in the Review_Queue.
3. [GP] (P0) **AC-R31.3a** WHEN a model output is received, THE AI_Gateway SHALL validate the output against the
   AI_Purpose's schema and reject an output that fails.
4. [GP] (P0) **AC-R31.3b** IF an extracted Fact's evidence quote is not found in its Source_Item, THEN THE AI_Gateway
   SHALL reject that Fact (AC-P10).
5. [GP] (P0) **AC-R31.4** WHEN a model output is received, THE AI_Gateway SHALL scan the output for secrets and
   system-prompt fragments before the output is stored.
6. [GP] (P0) **AC-R31.5** (spec addition, PRD 4.2.7) THE App SHALL store each extracted Fact with its Source_Item, its
   exact quote or image region, and a confidence of high, medium or low.
7. [GP] (P0) **AC-R31.6** (spec addition, PRD 4.2.7) WHEN a Fact has low confidence, THE App SHALL put the Fact in the
   Review_Queue.

### Requirement 22: Safe uploads and idempotency (AC-R29) [GP]

**Source:** PRD 4.2.11, 4.2.12, 10.5 raw files row. **Priority:** P0.

**User Story:** As the owner, I want uploads checked and imports idempotent, so that a bad file cannot harm the App
and a repeated import adds nothing.

#### Acceptance Criteria

1. [GP] (P0) **AC-R29.1** IF an upload exceeds its size limit (WhatsApp `.zip` 50 MB, `.mbox` 200 MB, image 10 MB),
   THEN THE Upload_Service SHALL refuse the file and state the limit.
2. [GP] (P0) **AC-R29.2** THE Upload_Service SHALL send files from the browser to the private S3 bucket through
   short-lived presigned URLs.
3. [GP] (P0) **AC-R29.3** WHEN the Worker receives a file, THE Worker SHALL sniff its content type before parsing and
   ignore the declared type.
4. [GP] (P0) **AC-R29.4** IF a `.zip` contains a path traversal or is an expansion bomb, THEN THE Worker SHALL reject
   the file and say why.
5. [GP] (P0) **AC-R29.5a** WHEN an Import finishes processing, THE Worker SHALL delete the raw file.
6. [Post-GP] (P0) **AC-R29.5b** WHERE the user chooses to keep raw files, THE Worker SHALL keep them for 90 days instead
   of deleting them after processing. Depends on: AC-R40.1.
7. [GP] (P0) **AC-R29.6** WHEN a card photo is HEIC and the browser can decode it, THE App SHALL convert it to JPEG in
   the browser; IF the browser cannot decode it, THEN THE App SHALL ask for JPEG or PNG.
8. [GP] (P0) **AC-R29.7** WHEN the same file is imported twice into a Workspace, THE App SHALL detect the repeat by
   content hash and add nothing (AC-P3).
9. [GP] (P0) **AC-R29.8** (spec addition, PRD 16) WHEN a user uploads a chat or mailbox export, THE App SHALL tell the
   user that they are responsible for the third-party personal data in what they upload.

### Requirement 23: Public route protection and security headers (AC-R30) [GP]

**Source:** PRD 4.2.13, 4.2.14. **Priority:** P0.

**User Story:** As the owner, I want public pages protected from abuse and every page served with strict headers, so
that judges and attackers cannot flood or script the App.

#### Acceptance Criteria

1. [GP] (P0) **AC-R30.1** IF requests to the Visitor_Form, the Receipt_Page or the withdrawal route exceed the rate
   limit per IP or per receipt, THEN THE App SHALL refuse them and say when to retry.
2. [GP] (P0) **AC-R30.2** IF a Visitor_Form submission fills the honeypot field or fails the lightweight proof-of-work
   check, THEN THE App SHALL reject it without creating a Person or a Consent_Receipt.
3. [GP] (P0) **AC-R30.3** THE App SHALL serve a strict Content-Security-Policy that allows no inline scripts except
   hashed ones.
4. [GP] (P0) **AC-R30.4** THE App SHALL serve HSTS, `X-Content-Type-Options` and a referrer policy on every response.
5. [GP] (P0) **AC-R30.5** THE App SHALL serve a permissions policy that allows the camera and microphone only on
   Expo_Mode pages.

### Requirement 24: Processes, observability and maturity bar (AC-R32) [GP]

**Source:** PRD 4.2.15, 4.2.17, 6.1, 6.2. **Priority:** P0.

**User Story:** As the owner, I want the App split into web, worker and scheduler with honest logs and docs, so that
it runs reliably and can be supported.

#### Acceptance Criteria

1. [GP] (P0) **AC-R32.1** THE App SHALL write structured logs with request ids and no personal data.
2. [GP] (P0) **AC-R32.2** THE App SHALL expose a health endpoint at `/api/health`.
3. [GP] (P0) **AC-R32.3** THE App SHALL run as separate processes: a stateless Web process, the Worker, the Scheduler
   and the MCP_Server.
4. [GP] (P0) **AC-R32.4** THE Worker SHALL run import parsing, extraction, resolution, scoring and drafting as Jobs from
   a Postgres job queue, each Job idempotent and retried with backoff.
5. [GP] (P0) **AC-R32.5** THE App SHALL send every source through one shared pipeline after its importer: extract,
   review queue, resolve identities, basis check, score and next action, draft, hand over (PRD 6.1).
6. [GP] (P0) **AC-R32.6** (promoted) THE Scheduler SHALL enqueue the daily stall detection and revival scoring Job and
   the hourly deletion of expired Demo_Copies.
7. [Post-GP] (P0) **AC-R32.7** THE Scheduler SHALL enqueue the hourly Ledger_Checkpoint Job. Depends on: AC-R12.8.
8. [Post-GP] (P1) **AC-R32.8** THE Scheduler SHALL enqueue the daily retention Job. Depends on: AC-R40.1.
9. [GP] (P0) **AC-R32.9** THE App SHALL publish a Docs_Page per [GP] feature (what, limits, troubleshooting) under
   `/docs/*`.
10. [GP] (P0) **AC-R32.10** THE App SHALL show statuses in plain words with the reason for each.
11. [GP] (P0) **AC-R32.11** WHERE a live AI adapter is switched on, THE App SHALL show the estimated cost before any
    paid AI batch runs.
12. [GP] (P0) **AC-R32.12** THE Repository SHALL keep a changelog with an entry per feature.

### Requirement 25: Technology stack (AC-R33) [GP]

**Source:** PRD 4.1, 6.3, 7. **Priority:** P0.

**User Story:** As the Build_Team, I want one fixed stack and layout, so that every task builds on the same base.

#### Acceptance Criteria

1. [GP] (P0) **AC-R33.1** THE App SHALL be written in TypeScript strict mode, with no `any` unless a comment says why
   and no non-null assertions on external data.
2. [GP] (P0) **AC-R33.2** THE Web process SHALL use Next.js with the App Router and React, with server components by
   default and client components only for interaction.
3. [GP] (P0) **AC-R33.3** THE App SHALL parse every input boundary (HTTP, form, file import, AI output, environment) with
   a Zod schema.
4. [GP] (P0) **AC-R33.4** THE App SHALL store data in PostgreSQL 16 through Drizzle, with migrations as numbered,
   forward-only SQL files.
5. [GP] (P0) **AC-R33.5** THE Repository SHALL test with Vitest and fast-check (unit and property tests) and Playwright
   with axe (end-to-end), with a property test for every [GP] property of the correctness properties table.
6. [GP] (P0) **AC-R33.6** THE Expo_Mode SHALL use a service worker and IndexedDB, so that Captures survive no network
   and a browser restart.
7. [GP] (P0) **AC-R33.7** THE Auth_Module SHALL use better-auth (MIT) with its Drizzle adapter, a memory-hard password
   hash and sessions stored in Postgres.
8. [GP] (P0) **AC-R33.8** THE Repository SHALL follow the folder layout of PRD 6.3.
9. [GP] (P0) **AC-R33.9** THE App SHALL implement the data model of PRD 7, giving tenant tables UUID v7 ids,
   `workspace_id` and `created_at`; the tables `invites`, `guardian_requests` and `ledger_checkpoints` are added with
   their [Post-GP] features.

### Requirement 26: GUI standards (AC-R34) [GP]

**Source:** PRD 4.3. **Priority:** P0 (Kiroween polish and motion levels: P1).

**User Story:** As any user, I want a clear, accessible interface that works on a phone, so that I can use the App in
a busy booth or at a desk.

#### Acceptance Criteria

1. [GP] (P0) **AC-R34.1** THE App SHALL define colour, type, spacing, radius, shadow and motion as design tokens, with no
   raw hex values in components.
2. [GP] (P0) **AC-R34.2** THE App SHALL offer the themes `light`, `dark`, `kiroween` and `system`.
3. [GP] (P1) **AC-R34.3** WHERE the `kiroween` theme is chosen, THE App SHALL show a dark "lab" look with a
   stitched-seam motif on the lines that join sources, and spark accents only on live events.
4. [GP] (P0) **AC-R34.4** WHEN a user chooses a theme, THE App SHALL remember the choice and apply it before first
   paint.
5. [GP] (P0) **AC-R34.5** THE App SHALL meet WCAG 2.2 AA contrast for every declared text and background pair in every
   theme (AC-R23.6).
6. [GP] (P0) **AC-R34.6** THE App SHALL support full keyboard use, visible focus, labelled controls, live regions for
   import progress and sync state, and touch targets of at least 44 by 44 px, with zero serious or critical axe
   violations (AC-R23.5).
7. [Post-GP] (P1) **AC-R34.7** THE App SHALL offer a Motion level setting (full, calm, off) that defaults from
   `prefers-reduced-motion`. Depends on: AC-R34.2, AC-R34.8.
8. [GP] (P0) **AC-R34.8** WHERE the browser reports `prefers-reduced-motion`, THE App SHALL reduce motion, and THE App
   SHALL show no essential information only by motion.
9. [GP] (P0) **AC-R34.9** THE App SHALL open each page with one plain sentence of where things stand, for example "12
   people need a follow-up this week; 3 imports are waiting for your review".
10. [GP] (P0) **AC-R34.10** THE App SHALL render every page at 320 px wide with no horizontal scroll, and SHALL lay out
    Expo_Mode for one-handed use at 360 px first.
11. [GP] (P0) **AC-R34.11** THE App SHALL design every page's loading state (skeletons shaped like the content), empty
    state (what to do first, with one button), error state (what happened, what to do, a retry), offline state (what
    is queued) and partial state (what worked and what did not).
12. [GP] (P0) **AC-R34.12** THE App SHALL show statuses as badges with a plain word, a colour and an icon: *Needs
    review*, *Confirmed*, *Merged*, *Consent valid*, *Consent withdrawn*, *No basis to contact*, *Draft waiting*,
    *Handed over*.
13. [GP] (P0) **AC-R34.13** WHEN a user hovers over or taps an extracted Fact, THE App SHALL show the exact source line or
    the card region the Fact came from.
14. [GP] (P0) **AC-R34.14** THE App SHALL write copy in short, plain sentences with no jargon or hype words, and SHALL
    give the reason for every refusal (AC-R23.9).
15. [GP] (P0) **AC-R34.15** WHILE Sandbox_Mode is on, THE App SHALL label everything a Simulator produced *Simulated*.
16. [GP] (P0) **AC-R34.16** THE App SHALL use only original icons, illustrations and logo.

### Requirement 27: Pages and routes (AC-R35) [GP]

**Source:** PRD 9.8. **Priority:** P0 (Today, `/verify`: P1).

**User Story:** As any user, I want each task to live at a known page, so that the App is easy to navigate and
document.

| Page | Route | Who | Tag |
|---|---|---|---|
| Sign in, sign up | `/signin`, `/signup` | All | [GP] |
| Accept invite | `/invite/[inviteToken]` | The invited person | [Post-GP] |
| Today (until it ships, `/` opens the Pipeline board) | `/` | Members | [Post-GP] (page); [GP] (`/` opens the Pipeline board) |
| Capture (Expo Mode) | `/capture/[eventId]` | Members | [GP] |
| Events, Event set-up, Event summary | `/events`, `/events/new`, `/events/[id]` | Members, owner for set-up | [GP] |
| Imports, Import result | `/imports`, `/imports/[id]` | Members | [GP] |
| Review queue | `/review` | Members | [GP] |
| People, Person | `/people`, `/people/[id]` | Members | [GP] |
| Pipeline board | `/pipeline` | Members | [GP] |
| Revival | `/revival` | Members | [GP] |
| Approval desk | `/approvals` | Members | [GP] |
| Consent ledger, verification (stored ledger or an uploaded export), ledger export | `/consent` | Owner | [GP] (checkpoints on this page: [Post-GP]) |
| Settings (workspace, notices, MCP key; retention and signing key rotation are [Post-GP]) | `/settings` | Owner | [GP] |
| Visitor consent form (public) | `/c/e/[eventToken]` | Public | [GP] |
| Receipt and withdrawal (public) | `/c/r/[receiptToken]` | The person | [GP] |
| Guardian consent (public) | `/c/g/[guardianToken]` | The guardian of a minor | [Post-GP] |
| Ledger verification for judges (public, demo only) | `/verify` | Public | [Post-GP] |
| Docs | `/docs/*` | Public | [GP] |

#### Acceptance Criteria

1. [GP] (P0) **AC-R35.1** THE App SHALL serve every [GP] route of the route table to the users in its "Who" column.
2. [GP] (P0) **AC-R35.2** IF a Staff member opens `/consent`, `/settings` or `/events/new`, THEN THE App SHALL refuse
   access and say that the page is for the owner.
3. [Post-GP] (P0) **AC-R35.3** WHEN a [Post-GP] feature ships, THE App SHALL serve that feature's route from the route
   table. Depends on: the feature named in the row.

### Requirement 28: Demo and judge access (AC-R13) [GP]

**Source:** PRD 8 AC-R13, 1.2, 15.2, N12. **Priority:** P0 ("Move 30 days forward": P1).

**User Story:** As a judge, I want to sign in with one click and drive the demo with one-click actions, so that I can
try everything in 3 minutes without contacting real people.

#### Acceptance Criteria

1. [GP] (P0) **AC-R13.1** WHILE Sandbox_Mode is on, THE App SHALL use the Simulators for every AI call and label their
   output *Simulated*.
2. [GP] (P0) **AC-R13.2a** THE App SHALL offer the Demo_Personas owner, booth staff and admissions officer, each with
   one-click sign-in that opens a private Demo_Copy.
3. [GP] (P0) **AC-R13.2b** WHEN a Demo_Copy is 24 hours old, THE App SHALL delete it through the hourly Scheduler Job
   (AC-R32.6).
4. [GP] (P0) **AC-R13.2c** (spec addition) WHILE the `college_fair` kind is not shipped, THE Demo_Service SHALL give the
   admissions officer Demo_Persona an `institutional` Event.
5. [GP] (P0) **AC-R13.3a** THE App SHALL offer the Demo_Actions "Import the sample WhatsApp chat", "Import the sample
   mailbox", "Simulate a visitor consenting at the booth", "Withdraw as a visitor" and "Tamper with the ledger" (which
   the verification then catches).
6. [Post-GP] (P0) **AC-R13.3b** THE App SHALL offer the Demo_Action "Upload 12 sample cards". Depends on: AC-R4.1,
   AC-R4.2a.
7. [Post-GP] (P1) **AC-R13.3c** THE App SHALL offer the Demo_Action "Move 30 days forward". Depends on: AC-R13.6.
8. [GP] (P0) **AC-R13.3d** (spec addition, PRD 15.2 step 7) WHEN "Simulate a visitor consenting at the booth" runs, THE
   Demo_Service SHALL create the visitor's Person and Consent_Receipt through the Visitor_Form path, draft a follow-up
   for that visitor with status `waiting`, and open the visitor's Receipt_Page.
9. [GP] (P0) **AC-R13.4** THE Seed SHALL be entirely synthetic, with reserved email domains and reserved phone ranges.
10. [GP] (P0) **AC-R13.5** WHEN "Tamper with the ledger" is chosen, THE Demo_Service SHALL export the Demo_Copy's
    Consent_Ledger, change one event in the exported file and run the Ledger_Verifier on that file, naming the first
    broken event, with the stored Consent_Ledger left unchanged.
11. [Post-GP] (P1) **AC-R13.6** WHERE Sandbox_Mode is on, THE Clock SHALL apply the Demo_Copy's own offset, so that
    "Move 30 days forward" changes only that copy. Depends on: AC-R27.7, AC-R27.8.
12. [GP] (P0) **AC-R13.7** (spec addition, PRD 15.2, open item OI-3) THE Seed SHALL hold the Workspace "Sharma
    Educational Supplies", an Event that ended the day before the Demo_Copy was created, an expo Capture of "Priya
    Nair" at an earlier Event, and a sample WhatsApp chat that is one one-to-one conversation in which the counterpart
    names three other people.
13. [GP] (P0) **AC-R13.8** (spec addition) WHEN a Demo_Copy is created, THE Demo_Service SHALL set every seeded and
    sample date relative to the Clock at creation, so that the results of AC-R46 hold on any day a judge runs them.
14. [GP] (P0) **AC-R13.9** (spec addition, N6) THE README SHALL document test credentials for each Demo_Persona.

### Requirement 29: Settings (AC-R14) [GP]

**Source:** PRD 8 AC-R14, 7 `workspaces`. **Priority:** P0 (key rotation and MCP key: P1).

**User Story:** As an owner, I want to set my workspace's name, contact, notice and windows, so that receipts and
revival rules reflect my business.

#### Acceptance Criteria

1. [GP] (P0) **AC-R14.1a** THE Settings_Page SHALL let an Owner set the workspace name, the grievance contact, the
   default Consent_Notice text and the stall window.
2. [Post-GP] (P0) **AC-R14.1b** THE Settings_Page SHALL let an Owner set retention overrides within the limits of PRD
   10.5. Depends on: AC-R40.1.
3. [GP] (P0) **AC-R14.2** IF an Owner tries to create the first Event or Import before setting a grievance contact,
   THEN THE App SHALL refuse and ask for the grievance contact, because every Receipt_Page shows it.
4. [Post-GP] (P1) **AC-R14.3** THE Settings_Page SHALL let an Owner rotate the Signing_Key, and THE Ledger_Verifier
   SHALL still verify receipts and checkpoints signed with an earlier key. Depends on: AC-R27.5.
5. [GP] (P1) **AC-R14.4a** WHEN an Owner creates the MCP_Key on the Settings_Page, THE App SHALL show the key once,
   store only its hash, and replace any previous MCP_Key of that Workspace (open item OI-6).
6. [Post-GP] (P1) **AC-R14.4b** THE Settings_Page SHALL let an Owner revoke the MCP_Key. Depends on: AC-R14.4a.
7. [GP] (P0) **AC-R14.5** (spec addition, PRD 7) THE App SHALL store a timezone per Workspace, defaulting to
   `Asia/Kolkata`, and a stall window defaulting to 45 days.

### Requirement 30: Events (AC-R2) [GP]

**Source:** PRD 8 AC-R2, 9.1. **Priority:** P0 (templates: P1).

**User Story:** As an owner, I want to set up an Event with its notice and booth QR code, so that staff and visitors
can capture and consent at the booth.

| Template | Default purposes | Tags | Special rule | Tag |
|---|---|---|---|---|
| Trade show | follow_up, event_updates | hot, warm, cold, distributor, supplier | — | [Post-GP] |
| Corporate | follow_up | partner, client, investor | — | [Post-GP] |
| Institutional | follow_up | MoU, research, placement, government | Organisation required | [Post-GP] |
| College fair | follow_up, admissions_updates | program interest, city, year | Age rule (PRD 10.3); no voice notes from minors | [Post-GP] |

#### Acceptance Criteria

1. [GP] (P0) **AC-R2.1a** THE App SHALL let an Owner create an Event with a name, kind, venue, start and end dates, and
   the Consent_Notice shown to visitors.
2. [GP] (P0) **AC-R2.1b** (spec addition) WHILE the age rule (AC-R38) is not shipped, THE App SHALL offer only the
   Event kinds `trade_show`, `corporate`, `institutional` and `other`.
3. [GP] (P0) **AC-R2.2a** WHEN an Event is created, THE App SHALL generate a Booth_QR that opens the Visitor_Form for
   that Event (AC-R12.5).
4. [GP] (P0) **AC-R2.2b** (spec addition, PRD 9.1) THE App SHALL offer a printable A5 booth poster with the Booth_QR and
   the Consent_Notice in plain words.
5. [Post-GP] (P0) **AC-R2.3** WHERE the Event kind is `college_fair`, THE App SHALL switch on the age rule of AC-R38 for
   every Capture at that Event. Depends on: AC-R38.
6. [Post-GP] (P1) **AC-R2.4a** THE App SHALL offer the trade show, corporate and institutional Event templates of the
   template table, each setting the default purposes, notice text and tags. Depends on: AC-R2.1a.
7. [Post-GP] (P1) **AC-R2.4b** THE App SHALL offer the college fair Event template of the template table. Depends on:
   AC-R2.3, AC-R2.4a.
8. [GP] (P0) **AC-R2.5** (spec addition, PRD 9.1 step 5) WHEN an Owner or Member opens an Event summary after the
   Event, THE App SHALL show the people by tag, the consent gaps (for example "8 people agreed only to a follow-up; ask
   before adding them to updates") and the follow-up Drafts waiting for approval.
9. [GP] (P0) **AC-R2.6** (spec addition, PRD 9.1) THE App SHALL show an Event list at `/events`.

### Requirement 31: Expo Mode capture (AC-R3) [GP]

**Source:** PRD 8 AC-R3, 9.1, 1.6. **Priority:** P0 (voice note, badge QR, leaderboard: P1).

**User Story:** As booth staff, I want to capture a person in a few taps even with no network, so that every visitor
is followed up the same day with a record of how they agreed.

#### Acceptance Criteria

1. [GP] (P0) **AC-R3.1** THE App SHALL provide Expo_Mode, an installable phone web app view, for one Event at a time.
2. [GP] (P0) **AC-R3.2a** WHEN a Staff member takes a card photo, THE Expo_Mode SHALL store the photo locally at once.
3. [GP] (P0) **AC-R3.2b** WHEN the Staff member then taps a tag, THE Expo_Mode SHALL show "Saved" within one second,
   with or without a network.
4. [GP] (P0) **AC-R3.3a** THE Expo_Mode SHALL let the Staff member tag the Capture hot, warm or cold, add a typed note,
   and answer "How did they agree?" with one of: they gave me their card for a follow-up; they agreed verbally to
   updates; not asked.
5. [GP] (P0) **AC-R3.3b** THE Expo_Mode SHALL preselect the agreement answer with the last answer used at this Event,
   and with "not asked" for the first Capture.
6. [Post-GP] (P1) **AC-R3.3c** THE Expo_Mode SHALL let the Staff member add a voice note of up to 60 seconds. Depends
   on: AC-R28.1b, AC-R28.6b.
7. [GP] (P0) **AC-R3.4a** WHILE the device is offline, THE Expo_Mode SHALL keep Captures in the Offline_Queue, which
   survives a browser restart.
8. [GP] (P0) **AC-R3.4b** WHILE Captures are waiting in the Offline_Queue, THE Expo_Mode SHALL show the number waiting
   to sync.
9. [GP] (P0) **AC-R3.5** WHEN the network returns, THE Expo_Mode SHALL sync each Capture exactly once using its client
   capture id (AC-P7).
10. [Post-GP] (P1) **AC-R3.6** WHEN a badge QR code holds a vCard or MECARD, THE Expo_Mode SHALL read the fields from
    the code instead of the image. Depends on: AC-R3.1.
11. [GP] (P0) **AC-R3.7a** THE Expo_Mode SHALL take no more than three taps from opening the camera to "Saved": the
    shutter, the age answer (college fairs only) and the tag, which saves the Capture; on the golden path the flow is
    the shutter and the tag.
12. [GP] (P0) **AC-R3.7b** THE Expo_Mode SHALL keep changing the agreement answer and adding a note optional and
    outside the tap limit, and SHALL let a note be added from the capture list after saving.
13. [GP] (P0) **AC-R3.8** (spec addition, PRD 9.1 step 4) WHEN a Capture syncs, THE Worker SHALL run card extraction
    (AC-R4.3), identity resolution and the basis check for that Capture.
14. [GP] (P0) **AC-R3.9** (spec addition, PRD 9.1) THE App SHALL show a capture review list per Event with each
    Capture's extracted fields, status and Evidence.
15. [GP] (P0) **AC-R3.10** (spec addition, PRD 1.6) THE Expo_Mode SHALL let a Staff member capture one person in under
    10 seconds.
16. [Post-GP] (P1) **AC-R3.11** (spec addition, PRD 2.2 F1) THE App SHALL show a staff leaderboard of Captures per
    Staff member for an Event. Depends on: AC-R3.1.

### Requirement 32: Card to Pipeline (AC-R4) [GP]

**Source:** PRD 8 AC-R4, 9.2, 2.2 F2. **Priority:** P0 (two-sided and Indian-language cards: P1). Batch upload is
[Post-GP]; per-card extraction is promoted to [GP] because Expo_Mode uses it.

**User Story:** As a founder with a drawer of cards, I want each card read into fields with evidence, so that past
contacts reach the pipeline.

#### Acceptance Criteria

1. [Post-GP] (P0) **AC-R4.1** THE App SHALL accept a batch of up to 200 card images (JPEG, PNG, or HEIC where the
   browser can convert it, AC-R29.6) in one upload. Depends on: AC-R29, AC-R4.3.
2. [Post-GP] (P0) **AC-R4.2a** WHEN a card batch is uploaded, THE App SHALL show the estimated AI cost and process the
   batch only after the user confirms. Depends on: AC-R4.1, AC-R28.8.
3. [Post-GP] (P0) **AC-R4.2b** WHILE Sandbox_Mode is on, THE App SHALL show the batch cost as simulated and zero.
   Depends on: AC-R4.2a.
4. [GP] (P0, promoted) **AC-R4.3** FOR each card, THE Card_Extractor SHALL extract name, title, organisation, phones,
   emails, website, address and any other text, each with its image region and confidence.
5. [GP] (P0, promoted) **AC-R4.4** IF a card is unreadable or not a card, THEN THE Card_Extractor SHALL say so for that
   card and continue with the rest.
6. [GP] (P0, promoted) **AC-R4.5** (spec addition, PRD 9.2) THE App SHALL show card review with the image on the left,
   the fields on the right and the source region highlighted when a field has focus.
7. [Post-GP] (P1) **AC-R4.6** THE Card_Extractor SHALL read both sides of a two-sided card. Depends on: AC-R4.1.
8. [Post-GP] (P1) **AC-R4.7** THE Card_Extractor SHALL read cards printed in Indian languages. Depends on: AC-R4.1.
9. [Post-GP] (P0) **AC-R4.8** (spec addition, PRD 9.2) WHEN a card from a batch upload is processed, THE App SHALL
   record the Basis `card_given` only if the user confirms the person handed over the card for business contact, and
   otherwise SHALL set the next action "no basis yet: ask first". Depends on: AC-R4.1, AC-R36.

### Requirement 33: WhatsApp Chat-to-Pipeline (AC-R5) [GP]

**Source:** PRD 8 AC-R5, 9.3, 1.6, 2.2 F3. **Priority:** P0 (group chats, Hinglish tuning with live AI, voice-note
placeholder list: P1).

**User Story:** As a founder whose selling happens on WhatsApp, I want to upload a chat export and get the people,
prices and promises with their quoted lines, so that the sales history leaves one phone.

#### Acceptance Criteria

1. [GP] (P0) **AC-R5.1** THE App SHALL accept a WhatsApp chat export as `.txt`, or as `.zip` containing the `.txt`,
   ignoring and not storing media files in the archive.
2. [GP] (P0) **AC-R5.2** THE WhatsApp_Parser SHALL handle the Android and iPhone line formats, 12-hour and 24-hour
   times, day-first and month-first dates, multi-line messages, system lines (encryption notice, joins, leaves, number
   changes), deleted-message and media placeholders, and right-to-left and Indian-language text, including Hinglish.
3. [GP] (P0) **AC-R5.3a** WHERE the date order is ambiguous, THE WhatsApp_Parser SHALL choose the order that makes every
   date valid and the sequence non-decreasing.
4. [GP] (P0) **AC-R5.3b** IF both date orders remain possible, THEN THE App SHALL ask the user which order the chat
   uses.
5. [GP] (P0) **AC-R5.4** WHEN a chat is parsed, THE App SHALL ask "Which of these is you?" and show the message count and
   date range, so that each message's direction (in or out) is correct.
6. [GP] (P0) **AC-R5.5** THE App SHALL extract for each counterpart the name as saved, phone if present, organisation,
   needs, prices quoted (with currency), promises (who, what, by when), objections, dates mentioned and a stage hint,
   each with its quoting line.
7. [GP] (P0) **AC-R5.6** FOR ALL inputs, THE WhatsApp_Parser SHALL return messages plus a list of unparsed lines and
   never throw (AC-P2).
8. [Post-GP] (P1) **AC-R5.7a** WHEN a group chat is imported, THE App SHALL create a Person only for each participant who
   sent at least one message, record the group as the shared context, and record no Basis for them. Depends on:
   AC-R5.2, AC-R36.
9. [Post-GP] (P1) **AC-R5.7b** WHEN a group chat is imported, THE App SHALL store no participant seen only in system
   lines. Depends on: AC-R5.7a.
10. [GP] (P0) **AC-R5.7c** (spec addition) WHILE group chats are not shipped, IF a chat export has more than one sender
    besides the user, THEN THE App SHALL import no people from it, record no Basis, and tell the user that group chats
    are not supported yet.
11. [GP] (P0) **AC-R5.8** (spec addition, PRD 9.3 step 4) THE App SHALL show a promise list of what was promised, by
    whom and by when, marking each overdue promise.
12. [GP] (P0) **AC-R5.9** (spec addition, PRD 9.3 step 3) THE App SHALL send messages to `chat_extract` in windows of
    about 150 messages with 20 messages of overlap.
13. [GP] (P0) **AC-R5.10** (spec addition, PRD 9.3) THE App SHALL show how-to-export help for Android and iPhone on the
    WhatsApp import page.
14. [GP] (P0) **AC-R5.11** (spec addition, PRD 1.6) WHEN a 1,000-message chat is imported in Sandbox_Mode, THE App
    SHALL make the pipeline ready for review within 60 seconds of processing.
15. [Post-GP] (P1) **AC-R5.12** WHERE a live AI adapter is switched on, THE App SHALL extract Hinglish and Indian-language
    chats with prompts tuned and tested for them. Depends on: OWNER DECISION 4, AC-R28.2a.
16. [Post-GP] (P1) **AC-R5.13** THE App SHALL list voice-note placeholders in the import result. Depends on: AC-R5.2.
17. [GP] (P0) **AC-R5.14** FOR ALL generated valid chats in any format variant, parsing SHALL return the original
    messages in order (AC-P2).

### Requirement 34: Email Dump to Pipeline (AC-R6) [GP]

**Source:** PRD 8 AC-R6, 9.4. **Priority:** P0 (CSV: P1).

**User Story:** As a founder with years of mail, I want a mailbox export turned into threads and people, so that
half-warm deals and unanswered mails surface.

#### Acceptance Criteria

1. [GP] (P0) **AC-R6.1** THE Mailbox_Importer SHALL accept `.mbox` and `.eml` files.
2. [GP] (P0) **AC-R6.2** THE Mailbox_Importer SHALL rebuild threads from `Message-ID`, `In-Reply-To` and `References`,
   and fall back to the normalised subject with time proximity.
3. [GP] (P0) **AC-R6.3a** THE Mailbox_Importer SHALL strip quoted replies and signatures from the body used for
   extraction.
4. [GP] (P0) **AC-R6.3b** THE Mailbox_Importer SHALL read each signature separately for title, phone and organisation,
   with rules first and `signature_parse` only when the rules fail.
5. [GP] (P0) **AC-R6.4a** THE Mailbox_Importer SHALL skip newsletters, automatic replies, receipts and no-reply senders
   using headers (`List-Unsubscribe`, `Auto-Submitted`, `Precedence`) before any AI call.
6. [GP] (P0) **AC-R6.4b** WHEN header filtering finishes, THE App SHALL show a filter report of how many mails were kept
   and skipped, and why.
7. [Post-GP] (P1) **AC-R6.5a** THE App SHALL accept a CSV export from an old CRM or spreadsheet and map its columns with
   a preview. Depends on: AC-R29.
8. [Post-GP] (P1) **AC-R6.5b** WHEN a CSV is imported, THE App SHALL treat no column as evidence of consent (AC-P6).
   Depends on: AC-R6.5a.
9. [GP] (P0) **AC-R6.6** (spec addition, PRD 9.4) WHEN the other side wrote last in a thread and the user never replied,
   THE App SHALL flag the thread "You owe a reply".
10. [GP] (P0) **AC-R6.7** (spec addition, PRD 9.4) THE App SHALL show the imported threads on the Import result page.

### Requirement 35: Review queue (AC-R7) [GP]

**Source:** PRD 8 AC-R7, 4.2.7. **Priority:** P0.

**User Story:** As a Member, I want every unsure fact, possible duplicate and unreadable item in one queue with its
evidence, so that nothing doubtful is treated as true.

#### Acceptance Criteria

1. [GP] (P0) **AC-R7.1** THE Review_Queue SHALL hold every low-confidence Fact, every possible duplicate, every
   unreadable item and every Source_Item flagged by the Injection_Check (AC-R31.2).
2. [GP] (P0) **AC-R7.2** THE Review_Queue SHALL show the Evidence beside each proposal and offer confirm, edit, reject
   and merge.
3. [GP] (P0) **AC-R7.3** THE Review_Queue SHALL let a reviewer accept all high-confidence proposals of one Import at
   once.
4. [GP] (P0) **AC-R7.4** (spec addition, PRD 7 `facts`) THE App SHALL show a Fact as true only once it is confirmed or
   has high confidence, and SHALL use only confirmed Facts in Drafts.

### Requirement 36: Identity resolution (AC-R8) [GP]

**Source:** PRD 8 AC-R8, 7 `identities` and `merges`, 1.6. **Priority:** P0.

**User Story:** As a founder, I want the same person from cards, chats and mail to become one person, so that I see
one timeline and no duplicates.

#### Acceptance Criteria

1. [GP] (P0) **AC-R8.1** WHEN two people share a normalised email or phone, THE Identity_Resolver SHALL merge them
   automatically and record the Merge, unless AC-R8.5 applies.
2. [GP] (P0) **AC-R8.2** WHEN two people match only on name and organisation, THE Identity_Resolver SHALL propose a Merge
   for review instead of merging automatically.
3. [GP] (P0) **AC-R8.3** WHEN an Owner undoes a Merge, THE Identity_Resolver SHALL restore both people and their Facts
   exactly, from the Merge snapshot.
4. [GP] (P0) **AC-R8.4** FOR ALL sets of Source_Items imported in any order, before any review decision, THE
   Identity_Resolver SHALL produce the same people (AC-P4).
5. [GP] (P0) **AC-R8.5** IF the shared email is a role address (such as `info@`, `sales@`, `admin@`, `office@`,
   `contact@`, `hello@` or `support@`) or the shared phone is held by people with 3 or more different names, THEN THE
   Identity_Resolver SHALL propose the Merge for review instead of merging automatically (AC-P14).
6. [GP] (P0) **AC-R8.6** (spec addition, PRD 7 `identities`) THE Identity_Resolver SHALL normalise phones to E.164 and
   lower-case emails before matching.

### Requirement 37: Pipeline and next actions (AC-R9) [GP]

**Source:** PRD 8 AC-R9, 9.5, 7 `next_actions`, 5.4 (b). **Priority:** P0 (Today page and search: P1).

**User Story:** As a founder, I want every person shown with one next action and its reason, so that I know what to
do this week.

#### Acceptance Criteria

1. [GP] (P0) **AC-R9.1** THE App SHALL show each Person with their Organisation, stage, last interaction, next action and
   consent status.
2. [GP] (P0) **AC-R9.2** THE Next_Action_Engine SHALL set exactly one open next action per Person, with its reason, by
   applying the rules AC-R9.2.1 to AC-R9.2.7 in order and using the first that matches.
3. [GP] (P0) **AC-R9.2.1** IF the Person is withdrawn or erased, THEN THE Next_Action_Engine SHALL set `no_contact` with
   the reason "They withdrew on <date>".
4. [GP] (P0) **AC-R9.2.2** IF the Person has no Basis for the Consent_Purpose `follow_up`, THEN THE Next_Action_Engine
   SHALL set `review` with the reason "No basis to contact yet: ask first", including minors waiting for a guardian
   once AC-R38 ships.
5. [GP] (P0) **AC-R9.2.3** WHEN the Person wrote last and awaits an answer, THE Next_Action_Engine SHALL set `follow_up`,
   due today, with the reason "You owe them a reply".
6. [GP] (P0) **AC-R9.2.4** WHEN a promise by the user is due or overdue, THE Next_Action_Engine SHALL set `follow_up`,
   due on the promise date.
7. [GP] (P0) **AC-R9.2.5** WHEN the Person was tagged hot at an Event within the last 3 days, THE Next_Action_Engine
   SHALL set `follow_up`, due within 24 hours of the Event.
8. [GP] (P0) **AC-R9.2.6** WHEN the Person's Opportunity is stalled with a Revival_Score of 60 or more and is not excluded
   by AC-R10.5, THE Next_Action_Engine SHALL set `revive`.
9. [GP] (P0) **AC-R9.2.7** WHEN no earlier rule matches, THE Next_Action_Engine SHALL set `nurture`, with no Draft.
10. [GP] (P0) **AC-R9.3** THE App SHALL show a Pipeline_Board by stage, and a Person page with the whole Timeline across
    sources.
11. [GP] (P0) **AC-R9.4a** WHILE the Today page is not shipped, THE App SHALL open the Pipeline_Board at `/`.
12. [Post-GP] (P1) **AC-R9.4b** THE Today page SHALL open with one sentence on what needs the user, then the lists.
    Depends on: AC-R9.4c.
13. [GP] (P1, promoted) **AC-R9.4c** THE App SHALL compute a Today summary of reviews waiting, follow-ups due, revival
    candidates and Drafts waiting, used by the MCP `today` tool (AC-R19.1) and by the opening sentence of each page
    (AC-R34.9).
14. [GP] (P1, promoted) **AC-R9.5** THE App SHALL find people and organisations by name, organisation, Event or tag,
    used by the MCP `search_people` tool (AC-R19.1).
15. [Post-GP] (P1) **AC-R9.6** THE App SHALL offer a search box in the UI over the query of AC-R9.5. Depends on:
    AC-R9.5.

### Requirement 38: Dead Deal Revival (AC-R10) [GP]

**Source:** PRD 8 AC-R10, 9.6. **Priority:** P0 ("why now": P1).

**User Story:** As a founder, I want stalled deals ranked with the reason each stalled and a respectful draft, so that
I can win back relationships I already paid to build.

#### Acceptance Criteria

1. [GP] (P0) **AC-R10.1** WHEN the daily scoring Job runs, THE Revival_Engine SHALL mark as `stalled` every open
   Opportunity whose last interaction is older than the Workspace's stall window (default 45 days, measured with the
   Clock) and whose last message was not a clear no.
2. [GP] (P0) **AC-R10.2** FOR each stalled Opportunity, THE Revival_Engine SHALL state the most likely stall reason from
   the fixed list (went quiet after the price; waiting for budget or financial year; decision-maker changed or was not
   reached; timing (festival, exams, season); chose another option; our follow-up stopped; their question went
   unanswered; unclear), with the quoting Evidence.
3. [GP] (P0) **AC-R10.3a** THE Revival_Engine SHALL compute a Revival_Score from 0 to 100 from: depth of the earlier
   conversation (messages, meetings); how far the deal got (stage); who went quiet, scoring higher when the business
   went quiet; the stall reason, with budget, timing and our silence scoring higher; time since the last interaction,
   best between 60 and 365 days; and the value quoted.
4. [GP] (P0) **AC-R10.3b** IF the stall reason is "chose another option" or the last message was a clear no, THEN THE
   Revival_Engine SHALL set the Revival_Score to 0.
5. [GP] (P0) **AC-R10.3c** THE App SHALL list revival candidates in score order with the score factors, stall reason,
   Evidence and last contact shown.
6. [GP] (P0) **AC-R10.4** WHEN the user chooses Revive, THE Revival_Engine SHALL draft a short revival message that names
   the earlier conversation truthfully, offers one useful reason to talk now and makes saying no easy.
7. [GP] (P0) **AC-R10.5** IF a Person said no, withdrew, has no Basis to be contacted, is flagged as a minor (AC-P11) or
   was revived in the last 90 days, THEN THE Revival_Engine SHALL refuse to draft a revival and state the reason.
8. [GP] (P0) **AC-R10.6a** (spec addition, PRD 9.6) THE Revival_Engine SHALL limit each revival Draft body to 70 words,
   with the line on how to stop further messages (AC-R39.4) placed after the body and not counted.
9. [GP] (P0) **AC-R10.6b** (spec addition, PRD 9.6) THE Revival_Engine SHALL write each revival Draft to name the earlier
   conversation truthfully (for example "We spoke in March about the classroom projectors"), give one reason to talk
   now, ask one easy question and offer a clear way to say no.
10. [GP] (P0) **AC-R10.6c** (spec addition, PRD 9.6) THE Revival_Engine SHALL use "Re:" only on a real thread, and SHALL
    write Drafts with no invented urgency and no mention of the person's silence as a fault.
11. [Post-GP] (P1) **AC-R10.7** THE Revival_Engine SHALL add a "why now" factor from the user's own notes and dates
    (financial year start in April, a festival season, the same event again). Depends on: AC-R10.3a.

### Requirement 39: Drafts, approval and hand-over (AC-R11) [GP]

**Source:** PRD 8 AC-R11, 9.7, 4.2.8, 10.4. **Priority:** P0 (keyboard shortcuts: P1).

**User Story:** As a Member, I want every draft to wait for my approval and then open in my own WhatsApp or mail app,
so that nothing is sent without me.

#### Acceptance Criteria

1. [GP] (P0) **AC-R11.1** THE Approval_Desk SHALL hold every Draft with the actions approve, edit and skip.
2. [GP] (P0) **AC-R11.2a** WHEN a Draft is approved, THE Approval_Desk SHALL check the Consent_Gate again.
3. [GP] (P0) **AC-R11.2b** WHEN the Consent_Gate allows an approved Draft, THE Approval_Desk SHALL offer "Open in
   WhatsApp" (`https://wa.me/<E.164>?text=<encoded>`) or "Open in email" (`mailto:`) with the text filled in.
4. [GP] (P0) **AC-R11.3** THE App SHALL deliver every approved message only through a Hand_Over link that opens the
   user's own WhatsApp or mail app, sending no message itself.
5. [Post-GP] (P1) **AC-R11.4** THE Approval_Desk SHALL support keyboard use: J and K to move, A to approve, E to edit, S
   to skip. Depends on: AC-R11.1.
6. [GP] (P0) **AC-R11.5** (spec addition, PRD 9.7) WHEN a Hand_Over link is opened, THE App SHALL record the Draft as
   `handed_over` with the time, and SHALL describe it as handed over, not as sent.
7. [GP] (P0) **AC-R11.6** (spec addition, PRD 9.7) WHILE a Draft is `blocked`, THE Approval_Desk SHALL show the plain
   reason, for example "Withdrawn on 2 Dec at 14:05 through their receipt link".
8. [GP] (P0) **AC-R11.7** (spec addition, PRD 9.7) THE Approval_Desk SHALL show for each Draft the Person, Consent_Purpose,
   channel, the Consent_Gate result, the Evidence used and the text.
9. [GP] (P0) **AC-R11.8** (spec addition, PRD 10.4) WHEN a WhatsApp Hand_Over is offered, THE Approval_Desk SHALL remind
   the user that WhatsApp's own policy expects people to have agreed to be contacted.
10. [GP] (P0) **AC-R11.9** (spec addition, PRD 9.1 step 5) WHEN Captures from an Event are processed, THE App SHALL draft
    follow-ups with `follow_up_draft` for the people the Consent_Gate allows.
11. [GP] (P0) **AC-R11.10** FOR ALL Persons, Consent_Purposes and channels, THE App SHALL let a Draft reach `waiting`,
    `approved` or `handed_over` only when the Consent_Gate allows it at that moment (AC-P5).

### Requirement 40: Consent Passport (AC-R12) [GP]

**Source:** PRD 8 AC-R12, 10.2, 1.6, 2.2 F6. **Priority:** P0 (receipt PDF, `/verify`: P1).

**User Story:** As a person whose details a business holds, I want a signed receipt of what I agreed to and a
one-click withdrawal, so that I stay in control; as an owner, I want proof that the records were not changed.

#### Acceptance Criteria

1. [GP] (P0) **AC-R12.1** THE App SHALL record a Consent_Receipt for every Basis on which a Person may be contacted, with
   the fields of PRD 7 `consent_receipts`.
2. [GP] (P0) **AC-R12.2a** THE App SHALL sign each Consent_Receipt's payload digest (AC-R37) with the Workspace's derived
   Signing_Key (AC-R27.5).
3. [GP] (P0) **AC-R12.2b** WHEN a Consent_Event is appended, THE Consent_Ledger SHALL append it to the per-Workspace hash
   chain one append at a time (AC-P13).
4. [GP] (P0) **AC-R12.3** THE App SHALL give each Person a private receipt link to the Receipt_Page, which shows in plain
   words who holds their data, what they agreed to, when, how, on which channel, for how long, and how to withdraw.
5. [GP] (P0) **AC-R12.4a** WHEN a Person withdraws through their link, THE App SHALL record the withdrawal at once, in the
   same request.
6. [GP] (P0) **AC-R12.4b** WHEN a Person withdraws a Consent_Purpose, THE App SHALL mark every `waiting` or `approved`
   Draft for that purpose `blocked`, with the reason (AC-P9).
7. [GP] (P0) **AC-R12.4c** WHEN a withdrawal is recorded, THE Receipt_Page SHALL show the Person a confirmation.
8. [GP] (P0) **AC-R12.4d** WHILE a Person's Consent_Purpose is withdrawn, THE Consent_Gate SHALL refuse every new Draft
   for that purpose (AC-P9).
9. [GP] (P0) **AC-R12.5** THE Visitor_Form (from the Booth_QR) SHALL create the Person and the Consent_Receipt directly
   from what the visitor enters, and show the visitor their receipt link at once.
10. [GP] (P0) **AC-R12.5b** (spec addition, PRD 9.1 path A) THE Visitor_Form SHALL ask for name, phone or email,
    organisation or college, and the Consent_Purposes the visitor chooses.
11. [GP] (P0) **AC-R12.6a** THE Ledger_Verifier SHALL verify the stored Consent_Ledger or an uploaded Ledger_Export by
    recomputing the chain and every signature, and SHALL report the first break if any (AC-P8a).
12. [GP] (P0, promoted) **AC-R12.6b** THE App SHALL let an Owner download the Workspace's Ledger_Export from `/consent`.
13. [GP] (P0) **AC-R12.6c** (spec addition, PRD 10.2) THE App SHALL show the Workspace's public signing key on
    `/consent` and in the docs.
14. [Post-GP] (P0) **AC-R12.7** THE App SHALL let an Owner export a Person's data and receipts (JSON and a printable
    page) and erase a Person (AC-R40). Depends on: AC-R37, AC-R12.8, AC-R26.3.
15. [Post-GP] (P0) **AC-R12.8** THE App SHALL write a signed Ledger_Checkpoint of the chain head every hour and after each
    erasure, SHALL show the latest one on `/consent`, and SHALL report a break WHEN the stored chain is shorter than a
    checkpoint or differs from it (AC-P8b). Depends on: AC-R37, AC-R32.7.
16. [Post-GP] (P0) **AC-R12.9** WHERE a Person is flagged as a minor, THE App SHALL create a Guardian_Request (AC-R38) and
    show its link to the student and to staff, who hand it over, with the App sending nothing. Depends on: AC-R38.
17. [Post-GP] (P1) **AC-R12.10** THE App SHALL offer a receipt PDF from the Receipt_Page. Depends on: AC-R12.3.
18. [Post-GP] (P1) **AC-R12.11** WHERE the deployment is the public demo, THE App SHALL offer `/verify`, which checks an
    uploaded Ledger_Export and shows only hashes and the result. Depends on: AC-R12.6a.

### Requirement 41: Lawful bases and the consent gate (AC-R36) [GP]

**Source:** PRD 10.1, 4.2.9. **Priority:** P0 (CSV and group chat rows: P1).

**User Story:** As an owner, I want each way a person can agree recorded with a narrow purpose, and one gate that
checks it, so that no one is contacted beyond what they agreed to.

| Situation | Basis recorded | Allows | Does not allow | Tag |
|---|---|---|---|---|
| A visitor fills in the booth QR form and ticks purposes | `consent`, method `self_qr` | Exactly the ticked purposes and channels | Anything not ticked | [GP] |
| A person hands over a card for a business follow-up, confirmed by staff | `voluntary_provision`, method `card_given` | One-to-one follow-up about the conversation | Marketing lists, updates, broadcast | [GP] |
| A staff member records verbal agreement to updates | `consent`, method `staff_verbal`, with the staff member and time | The named purpose | Other purposes | [GP] |
| An existing one-to-one WhatsApp or email conversation is imported | `voluntary_provision`, method `import_existing_conversation` | Replies and follow-ups within that conversation's subject | Marketing, updates, other channels | [GP] |
| A CSV column says "opted in" | None (AC-P6) | Nothing until a basis is recorded | — | [Post-GP] |
| An imported group chat | None | Nothing until a basis is recorded | — | [Post-GP] |

#### Acceptance Criteria

1. [GP] (P0) **AC-R36.1** WHEN a visitor submits the Visitor_Form, THE App SHALL record Basis `consent` with method
   `self_qr` for exactly the Consent_Purposes and channels the visitor ticked.
2. [GP] (P0) **AC-R36.2** THE Visitor_Form SHALL show each Consent_Purpose unticked by default.
3. [GP] (P0) **AC-R36.3** WHEN staff answer "they gave me their card for a follow-up", THE App SHALL record Basis
   `voluntary_provision` with method `card_given`, for the Consent_Purpose `follow_up` only.
4. [GP] (P0) **AC-R36.4** WHEN staff answer "they agreed verbally to updates", THE App SHALL record Basis `consent` with
   method `staff_verbal`, the staff member and the time, for the Consent_Purpose `event_updates` only.
5. [GP] (P0) **AC-R36.5** WHEN staff answer "not asked", THE App SHALL record no Consent_Receipt for that Capture.
6. [GP] (P0) **AC-R36.6** WHEN the first Draft is prepared for a Person whose Basis has method `staff_verbal`, THE App
   SHALL include the receipt link, so that the person can confirm or withdraw.
7. [GP] (P0) **AC-R36.7** WHEN an existing one-to-one WhatsApp or email conversation is imported, THE App SHALL record
   Basis `voluntary_provision` with method `import_existing_conversation` and Consent_Purpose `follow_up`, limited to
   that conversation's channel and subject.
8. [GP] (P0) **AC-R36.8** THE Consent_Gate SHALL allow a Draft only when a valid Consent_Receipt covers the Person, the
   Consent_Purpose and the channel at that moment.
9. [GP] (P0) **AC-R36.9** THE Consent_Gate SHALL apply on every call, with no setting that switches it off.
10. [GP] (P0) **AC-R36.10** WHEN a Draft is created, approved or handed over, THE App SHALL call the Consent_Gate.
11. [Post-GP] (P1) **AC-R36.11** WHEN a CSV is imported, THE App SHALL create no Consent_Receipt, whatever its columns
    say (AC-P6). Depends on: AC-R6.5a.
12. [Post-GP] (P1) **AC-R36.12** WHEN a group chat is imported, THE App SHALL record no Basis for its participants.
    Depends on: AC-R5.7a.
13. [GP] (P0) **AC-R36.13** THE App SHALL keep every Consent_Purpose narrow and ask for consent before any wider purpose,
    pending the lawyer review of OWNER DECISION 5.

### Requirement 42: Receipt format, chain and ledger export (AC-R37) [GP]

**Source:** PRD 10.2, 7 `consent_receipts` and `consent_events`. **Priority:** P0.

**User Story:** As an owner, I want receipts and the chain built so that any change is detectable and erasure can be
added later, so that the proof holds for years.

#### Acceptance Criteria

1. [GP] (P0) **AC-R37.1** THE App SHALL put each Consent_Receipt in canonical form: JSON with sorted keys, UTF-8 and no
   insignificant whitespace.
2. [GP] (P0) **AC-R37.2** THE App SHALL hash each personal field of a Consent_Receipt with its own random salt.
3. [GP] (P0) **AC-R37.3** THE App SHALL compute `payload_digest` as SHA-256 over the canonical JSON of the non-personal
   fields and the salted field hashes.
4. [GP] (P0) **AC-R37.4** THE App SHALL sign `payload_digest` with Ed25519 and store the key id with the signature.
5. [GP] (P0) **AC-R37.5** THE Consent_Ledger SHALL store in each Consent_Event `seq`, `prev_hash` and
   `hash = SHA-256(prev_hash || canonical event)`, where the canonical event holds the receipt's `payload_digest` and
   no personal fields.
6. [GP] (P0) **AC-R37.6** THE Consent_Ledger SHALL start each Workspace's chain from a fixed genesis value.
7. [GP] (P0) **AC-R37.7** WHEN a Consent_Event is appended, THE Consent_Ledger SHALL hold a per-Workspace advisory lock,
   read the head and write the next gap-free `seq`, so that concurrent appends never fork the chain (AC-P13).
8. [GP] (P0) **AC-R37.8** THE App SHALL write a Ledger_Export as a JSON file of the Consent_Events, receipt digests and
   signatures, Ledger_Checkpoints (once AC-R12.8 ships) and public keys.
9. [GP] (P0) **AC-R37.9** THE Ledger_Verifier SHALL check the stored Consent_Ledger and a Ledger_Export with the same
   code.
10. [GP] (P0) **AC-R37.10** THE Receipt_Page SHALL need no sign-in, show no other person's data, and be rate limited
    (AC-R30.1).
11. [GP] (P0) **AC-R37.11** THE Receipt_Page SHALL show the business name; what the person agreed to, in words; when,
    where and how; the channel; how long data is kept; their rights (access, correction, erasure, grievance) with the
    Workspace's grievance contact; one "Withdraw" button per Consent_Purpose; and "Withdraw everything" (open item OI-1).
12. [GP] (P0, promoted) **AC-R37.12** THE App SHALL fix the Consent_Receipt field set of PRD 7 `consent_receipts`,
    including `guardian`, `field_hashes` and `field_salts`, on the golden path, so that erasure and guardian receipts
    need no change to the digest format.

### Requirement 43: Channel rules and claims (AC-R39) [GP]

**Source:** PRD 10.4, 10.6, 1.4. **Priority:** P0.

**User Story:** As an owner, I want every channel used within Indian rules and no overclaiming, so that the business
stays within the law and is honest about what the App does.

#### Acceptance Criteria

1. [GP] (P0) **AC-R39.1** THE App SHALL prepare WhatsApp messages only for the user's own WhatsApp and record the
   Hand_Over, using no WhatsApp system itself.
2. [GP] (P0) **AC-R39.2** THE App SHALL offer only WhatsApp and email as channels, with no calls and no SMS.
3. [GP] (P0) **AC-R39.3** THE App SHALL include in each drafted email the sender's identity and a line on how to stop
   further messages, linked to the Receipt_Page.
4. [GP] (P0) **AC-R39.4** THE App SHALL include in each drafted WhatsApp message the same line on how to stop further
   messages, linked to the Receipt_Page, so that every drafted message gives the person their receipt link.
5. [GP] (P0) **AC-R39.5** THE App SHALL show "Not legal advice" on every compliance screen.
6. [GP] (P0) **AC-R39.6** THE App SHALL describe its consent features only as "keeps signed records of what each person
   agreed to and lets them withdraw at any time", and the Copy_Check SHALL reject "DPDP certified", "100% compliant",
   "legally verified" and "Consent Manager" as claims.

### Requirement 44: Non-goals (AC-R41) [GP]

**Source:** PRD 1.4. **Priority:** P0.

**User Story:** As a Data_Principal, I want the App limited to what the business already holds, so that my data is
not scraped, bought or broadcast.

#### Acceptance Criteria

1. [GP] (P0) **AC-R41.1** THE App SHALL address each Draft to exactly one Person, with no bulk sending.
2. [GP] (P0) **AC-R41.2** THE App SHALL read WhatsApp and mail only from export files the user uploads, with no live
   connection to a WhatsApp account or a mailbox.
3. [GP] (P0) **AC-R41.3** THE App SHALL take contact data only from user uploads, Expo_Mode Captures and the Visitor_Form,
   with no scraping and no third-party enrichment.
4. [GP] (P0) **AC-R41.4** THE App SHALL describe itself as keeping the business's own consent records, not as a
   registered Consent Manager under DPDP.

### Requirement 45: Minors and guardian consent (AC-R38) [Post-GP]

**Source:** PRD 10.3, AC-R2.3, AC-R12.9. **Priority:** P0. [Post-GP] as a unit with the `college_fair` kind.
**Depends on:** AC-R25.4 (token lookup), AC-R37 (receipt format), AC-R36.8 (consent gate), AC-R2.1a (events).

**User Story:** As an admissions officer at a college fair, I want the age rule applied to every student, so that no
minor is contacted without a guardian's consent.

#### Acceptance Criteria

1. [Post-GP] (P0) **AC-R38.1** WHEN a visitor uses the Visitor_Form at a `college_fair` Event, THE Visitor_Form SHALL ask
   "Are you 18 or older?".
2. [Post-GP] (P0) **AC-R38.2** IF the visitor answers no, THEN THE App SHALL record only what the Guardian_Request needs
   (the guardian's phone or email, which the student gives) and no marketing Consent_Purpose for the student.
3. [Post-GP] (P0) **AC-R38.3** WHEN a Guardian_Request is created, THE App SHALL show the guardian link
   (`/c/g/<token>`, valid for 14 days) to the student to forward and to staff, who may hand it over through their own
   WhatsApp or mail app.
4. [Post-GP] (P0) **AC-R38.4** WHEN the guardian confirms through their link, THE App SHALL create the Consent_Receipt
   with method `guardian_link` and the `guardian` field filled in.
5. [Post-GP] (P0) **AC-R38.5** WHILE the lawyer review of OWNER DECISION 5 is open, THE App SHALL give a minor no
   Consent_Purpose beyond the Guardian_Request.
6. [Post-GP] (P0) **AC-R38.6** WHEN staff capture a person at a `college_fair` Event, THE Expo_Mode SHALL ask the same
   age question and apply the same rule.
7. [Post-GP] (P0) **AC-R38.7** WHILE a Person has `minor_flag` set and no guardian receipt, THE Consent_Gate SHALL refuse
   every revival and marketing Draft for that Person (AC-P11).
8. [Post-GP] (P1) **AC-R38.8** WHILE a Capture at a `college_fair` Event is of a minor, THE Expo_Mode SHALL offer no
   voice note. Depends on: AC-R3.3c.
9. [Post-GP] (P0) **AC-R38.9** IF a guardian link has expired, THEN THE App SHALL refuse it, say why, and mark the
   Guardian_Request `expired`.

### Requirement 46: Retention, access and erasure (AC-R40) [Post-GP]

**Source:** PRD 10.5, 4.2.16, AC-R12.7. **Priority:** P0 (erasure, export); P1 (retention job).
**Depends on:** AC-R37 (digest format), AC-R12.8 (checkpoints), AC-R32.8 (retention Job), AC-R26.3 (erasure function).

**User Story:** As a Data_Principal, I want my data kept only as long as needed and erased on request, so that the
business holds no more than it must.

| Data | Default retention | Notes |
|---|---|---|
| Uploaded raw files (chat, mailbox, images, audio) | 7 days after processing | The user may choose to keep them for 90 days |
| Source item text | 365 days | Redacted at expiry; facts keep their evidence pointer only |
| People, facts and interactions | While the basis is valid, plus 365 days | Deleted after withdrawal plus 30 days, unless the user records a legal hold reason |
| Consent receipts and events | 7 years (proof of compliance) | Personal fields and salts deleted at erasure; field hashes, digest and signature kept |
| Audit log | 2 years | Personal fields are masked at write |

#### Acceptance Criteria

1. [Post-GP] (P1) **AC-R40.1** WHEN the daily retention Job runs, THE Worker SHALL delete or redact every item whose
   retention period in the retention table has expired.
2. [Post-GP] (P1) **AC-R40.2** WHEN Source_Item text reaches 365 days, THE Worker SHALL redact the text and keep only the
   Facts' evidence pointers.
3. [Post-GP] (P1) **AC-R40.3** WHEN 30 days have passed since a withdrawal, THE Worker SHALL delete the Person's people,
   facts and interactions data, unless the user has recorded a legal hold reason.
4. [Post-GP] (P0) **AC-R40.4** WHEN an Owner erases a Person, THE App SHALL delete the Person's fields, identities, facts
   and interactions.
5. [Post-GP] (P0) **AC-R40.5** WHEN an Owner erases a Person, THE erasure function SHALL delete the personal fields and
   salts of the Person's Consent_Receipts, keeping field hashes, digest and signature.
6. [Post-GP] (P0) **AC-R40.6** WHEN an erasure completes, THE Consent_Ledger SHALL append an `erased` Consent_Event,
   followed by a new Ledger_Checkpoint.
7. [Post-GP] (P0) **AC-R40.7** WHEN a Person has been erased, THE Ledger_Verifier SHALL still verify the Consent_Ledger
   (AC-P12).
8. [Post-GP] (P0) **AC-R40.8** WHEN an Owner exports a Person, THE App SHALL produce the Person's data and receipts as
   JSON and as a printable page.

## Correctness properties

Each property is a fast-check property test (PRD 12). The design phase restates them as design properties with the
same ids and tags.

| Id | Property | Validates | Tag |
|---|---|---|---|
| AC-P1 | For any two Workspaces and any query through the app role, no row of one Workspace is returned to the other | AC-R1.3, AC-R25.7 | [GP] |
| AC-P2 | For any byte string, the WhatsApp parser returns messages plus unparsed lines and never throws; for any generated valid chat (any format variant), parsing returns the original messages in order | AC-R5.2, AC-R5.6, AC-R5.14 | [GP] |
| AC-P3 | Importing the same file twice yields the same state as importing it once | AC-R29.7 | [GP] |
| AC-P4 | For any set of source items, automatic identity resolution (before any review decision) yields the same people regardless of import order | AC-R8.4 | [GP] |
| AC-P5 | For any person, purpose and channel, no draft reaches `waiting`, `approved` or `handed_over` unless the consent gate allows it at that moment | AC-R10.5, AC-R11.2a, AC-R11.10, AC-R36.8 | [GP] |
| AC-P6 | For any CSV, including columns named like consent, no consent receipt is created by an import | AC-R6.5b, AC-R36.11 | [Post-GP] (ships with CSV import) |
| AC-P7 | For any sequence of offline captures and any number of repeated or interleaved syncs, each capture is stored exactly once | AC-R3.5 | [GP] |
| AC-P8a | For any ledger and any single change to any stored event (payload, order, hash or signature), verification reports a break at that event; an untouched ledger verifies. This holds for the stored ledger and for an export | AC-R12.6a, AC-R13.5, AC-R37.9 | [GP] |
| AC-P8b | Any removal of events covered by a checkpoint is reported, for the stored ledger and for an export | AC-R12.8 | [Post-GP] (ships with checkpoints) |
| AC-P9 | After a withdrawal, every waiting or approved draft for that purpose is `blocked` and no new one can be created | AC-R12.4b, AC-R12.4d | [GP] |
| AC-P10 | Every stored fact's evidence quote occurs verbatim in its source item | AC-R31.3b | [GP] |
| AC-P11 | A person flagged as a minor never gets a marketing or revival draft without a guardian receipt | AC-R38.7, AC-R10.5 | [Post-GP] (ships with minors) |
| AC-P12 | Redacting a person for erasure leaves the ledger verifiable | AC-R40.7 | [Post-GP] (ships with erasure) |
| AC-P13 | For any set of concurrent consent appends in one Workspace, the stored events form one chain with gap-free `seq`, each `prev_hash` matching the event before | AC-R12.2b, AC-R37.7 | [GP] |
| AC-P14 | For any set of source items, no automatic merge joins two people on a role email address or on a phone held by 3 or more different names | AC-R8.5 | [GP] |

AC-P8 is split into AC-P8a and AC-P8b because the checkpoint clause depends on AC-R12.8, which is [Post-GP]. Together
they are the PRD's AC-P8.

## Appendix A: Demo video script (PRD 15.3, unchanged)

Three minutes or less (VERIFY V1).

| Time | Shot | Voice-over (plain) |
|---|---|---|
| 0:00–0:15 | A desk drawer of cards, a phone full of WhatsApp chats | "Indian businesses meet their buyers at events, on WhatsApp and in email. Almost none of it reaches a pipeline." |
| 0:15–0:45 | WhatsApp import, then people, prices and promises appear | "Upload a chat export. ActionPotential finds the people, the prices you quoted and the promises you made, with the exact line for each." |
| 0:45–1:10 | Mailbox import and the merged person timeline | "Add your mailbox. The same person from three places becomes one timeline." |
| 1:10–1:40 | Revival list and draft approval | "It finds deals that went quiet, says why, and drafts a respectful way back in. Nothing is sent without you." |
| 1:40–2:10 | Expo Mode offline capture on a phone; visitor QR | "At a booth, capture a card in three taps, even offline. Visitors can scan your QR code and agree themselves." |
| 2:10–2:35 | Receipt page, withdrawal, blocked draft, tamper check | "Every person gets a signed receipt of what they agreed to, and can withdraw in one tap. Change one record, and the check finds it." |
| 2:35–2:55 | Kiro: specs, hooks firing, the MCP prompt | "Built in Kiro, from specs, with hooks guarding every save, and an MCP server so your assistant can ask who to call first." |
| 2:55–3:00 | Logo, URL, category | "ActionPotential. Frankenstein category." |
