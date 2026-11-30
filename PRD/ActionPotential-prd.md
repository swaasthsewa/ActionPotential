# ActionPotential — Product Requirements Document

| Field | Value |
|---|---|
| Product | **ActionPotential** (working name; trademark check open) |
| One line | Every conversation you already had becomes a pipeline you can act on, with proof that each person agreed. |
| Version | PRD 1.1, 2026-11-30 (supersedes PRD 1.0 of the same day; changes in section 0.1) |
| Owner | AxonsGTM owner |
| Build | 48 hours of build time, entirely in Kiro IDE, in a new public repository |
| Later use | Ported into AxonsGTM as capture sources, a revival cohort and the consent ledger (section 14) |
| Status | Draft for the owner's review; open decisions are marked **OWNER DECISION** |

---

## 0. How to read this document

- Each section ends with the rules a builder must follow. **SHALL** marks a requirement and **MAY** marks an option.
  Requirements are written in EARS form (WHEN, WHILE, IF, THEN, WHERE), as the AxonsGTM specs are.
- Section 3 lists the hackathon norms. A feature that breaks a norm is not built.
- Section 4 lists the engineering and design standards. They are the same ones AxonsGTM follows, cut down to what a
  48-hour build can prove.
- Section 5 is the Kiro plan: specs, steering, hooks, MCP and the power. It earns the "use of Kiro" points.
- Requirement ids are `AC-R<n>.<m>`, property ids are `AC-P<n>` and task ids are `<n>.<m>`, matching the AxonsGTM style.
- Requirement numbers have deliberate gaps (AC-R13 jumps to AC-R31, then AC-R50) so that each id can match its
  AxonsGTM counterpart. Requirements added in 1.1 use free numbers (AC-R14) or new sub-items.

### 0.1 Changes in PRD 1.1

- **Hosting** moved from Render to AWS: one EC2 instance, Amazon RDS for PostgreSQL and a private S3 bucket
  (sections 3.2, 4.1, 6.4).
- **Kiro credits** removed from the dates and the submission checklist.
- **Task list** re-sequenced with explicit dependencies: every P0 build task, then the P1 tasks, then the final
  submission task (section 15.1).
- **Inconsistencies resolved:** priorities of the booth self-consent form, export and erasure (now P0 everywhere);
  the three-tap capture flow; the AI purpose list; withdrawal marks drafts `blocked`; the guardian link and the invite
  link are handed over by people, since the App sends nothing; sign-in is email and password only; the demo path
  no longer depends on P1 work; hook triggers use real Kiro trigger names and real folder paths; the spec folder is
  kebab-case (`action-potential`); the Today route before the Today page exists; the end-to-end widths.
- **Design gaps closed:** tenancy for public token routes and the worker (4.2.1); how erasure keeps signatures valid
  (10.2); per-workspace signing keys derived from one master key (4.2.10); serialised ledger appends and signed
  checkpoints (10.2); one clock (4.2.18); no automatic merge on role addresses or shared phones (AC-R8.1); group chat
  participants (AC-R5.7); the ledger tamper demo works on an exported copy (AC-R13.5); new data model tables for
  users, invites, merges, guardian requests and ledger checkpoints (section 7).
- **New requirements:** member invites (AC-R1.4), Settings (AC-R14), hosting (AC-R50.5), demo clock (AC-R13.6),
  ledger checkpoints (AC-R12.8) and properties AC-P13 and AC-P14.
- **Copy unchanged:** UI strings, quoted example messages, the video voice-over and the copy check are as in 1.0.
- The 1.0 text is kept beside this file as `ActionPotential-prd-v1.0.md`.

---

## 1. Problem, users and promise

### 1.1 The problem

Indian businesses meet their buyers in places no CRM reads:

| Where the conversation happened | What happens to it today |
|---|---|
| Trade shows, expos, corporate events, institutional meetings, college fairs | A stack of visiting cards and badge scans in a drawer. Most are never followed up, and the rest go out weeks late as one generic email |
| WhatsApp | The real sales history: prices quoted, promises made, "call me after Diwali". It lives on one phone and is lost when that person leaves |
| Email | Years of threads. Half-warm deals died quietly, and nobody knows which ones are worth reopening |
| Old CRM or spreadsheet exports | Deals marked "lost" or left untouched, with no reason recorded |

There is a second problem. Under the Digital Personal Data Protection Act, 2023 (DPDP), the business must be able to
**prove** that a person agreed before it markets to them, and it must honour a withdrawal at once. A ticked checkbox in a
spreadsheet proves nothing.

### 1.2 Users

| Persona | Who | What they need | Use in the demo |
|---|---|---|---|
| **Founder or owner** (primary) | Runs sales for a 2–50 person Indian business | One place where cards, chats and email become follow-ups this week | Imports a WhatsApp chat and a mailbox; revives two dead deals |
| **Booth staff** | Sales or marketing staff at an expo, or a student volunteer at a college fair | Capture a person in under 10 seconds, even with no network | Scans cards, records voice notes, taps hot, warm or cold |
| **Admissions or partnerships officer** | College, university or institute at an education fair or partner meeting | Capture students and partners, with the age rule for minors respected | Runs Expo Mode with the college-fair template |
| **The person captured** (data principal) | Anyone whose card, chat or email was imported | To see what they agreed to and withdraw in one click | Opens their Consent Passport and withdraws |
| **Judge** | Hackathon judge | To try everything in 3 minutes without real people being contacted | Signs in as a demo persona; uses the demo actions |

### 1.3 The promise (what ActionPotential does)

1. **Capture anywhere.** At an event: scan cards and badges, add a voice note, and let visitors scan a booth QR code to
   give consent themselves. After an event: upload a stack of card photos.
2. **Import what already happened.** WhatsApp chat exports, mailbox exports and old CRM or spreadsheet exports.
3. **Understand it.** Every person, organisation, interaction, quoted price and promise is extracted with its evidence
   (the exact line it came from) and a confidence level. A person reviews anything that is unsure.
4. **One pipeline.** Duplicates across sources are merged into one person and one organisation, with a timeline of
   every interaction from every source.
5. **Act this week.** Each person gets a next action. Dead deals are ranked by how worth reviving they are, with the
   reason each one stalled. Drafts are written for approval and are never sent on their own.
6. **Prove consent.** Every lawful basis for contact becomes a signed **Consent Passport** receipt. The person can view
   it and withdraw through a public link. Every change is chained so that tampering is detectable.

### 1.4 What ActionPotential does not do (non-goals)

- It does **not** send bulk marketing. It drafts one-to-one follow-ups that a person approves and sends (section 9.7).
- It does **not** read anyone's WhatsApp or mailbox live. It only reads export files the user uploads.
- It does **not** scrape websites, search engines or social networks.
- It does **not** buy or enrich contact data from third parties.
- It does **not** give legal advice. Every compliance screen says so.
- It is **not** a registered Consent Manager under DPDP. It keeps the business's own consent records (section 10.6).

### 1.5 Why it is unique

- It turns **past** conversations (chats, mail and cards) into one consented pipeline. Lead tools find **new**
  strangers; ActionPotential works on people the business has already met.
- **Consent is a first-class object** that the person can see and revoke, not a column.
- It is built for India: WhatsApp-first, Hinglish and Indian-language text, festival-aware timing, college fairs with
  minors, and DPDP and TRAI rules built in.
- **Dead deal revival** gives a reason for every stalled deal and a respectful way back in.

### 1.6 Success measures

| Measure | Target in the demo | Target for a real customer |
|---|---|---|
| Time to capture one person at a booth | under 10 seconds | under 10 seconds |
| WhatsApp chat (1,000 messages) to a pipeline ready for review (processing time, before the person reviews) | under 60 seconds | under 2 minutes |
| Duplicate people after importing the same person from 3 sources | 0 | under 2 per cent |
| Extracted facts with evidence attached | 100 per cent | 100 per cent |
| A message drafted or sent for a person without a valid basis | 0 (a property test, AC-P5) | 0 |
| Withdrawal to effect | immediate (same request) | immediate |

---

## 2. Scope for 48 hours

### 2.1 Priorities

| Priority | Meaning | Rule |
|---|---|---|
| **P0 Must** | Needed for a working, judgeable product | Built first; the submission is not made without them |
| **P1 Should** | Raises the score (Kiro use, design, innovation) | Built only after every P0 passes its tests |
| **P2 Later** | Valuable, not for the hackathon | Not built in the 48 hours; written down for AxonsGTM |

### 2.2 Feature map

| # | Feature | P0 (Must) | P1 (Should) | P2 (Later) |
|---|---|---|---|---|
| F1 | **Expo Mode** (live capture at events) | Event set-up; card photo capture; a visitor self-consent QR form; hot, warm or cold tag; typed note; offline queue with sync | Voice note with transcript; badge QR (vCard and MECARD); event templates (trade show, corporate, institutional, college fair); staff leaderboard | Lanyard NFC; print-on-site |
| F2 | **Card to Pipeline** (the drawer of cards) | Batch upload of card photos; extraction with confidence; review queue | Two-sided cards; Indian-language cards | Business card designer |
| F3 | **WhatsApp Chat-to-Pipeline** | Import of `.txt` and `.zip` exports (Android and iPhone formats, 12-hour and 24-hour times, Indian and international date orders, multi-line messages, media placeholders); extraction of people, organisations, prices, promises and stage | Hinglish and Indian-language text; group chats; voice-note placeholders listed | Live WhatsApp Business inbox (later, under the WhatsApp terms) |
| F4 | **Email Dump to Pipeline** | Import of `.mbox` (mailbox export) and `.eml`; thread rebuild; signature parsing for title, phone and organisation | CSV export from an old CRM or spreadsheet | Live mailbox connection |
| F5 | **Dead Deal Revival** | Stalled-thread detection; reason it stalled; revival score; a respectful revival draft for approval | A "why now" trigger from the user's own notes and dates (festival, financial year end, an event they attended) | Public signals (AxonsGTM's signal engine) |
| F6 | **Consent Passport (DPDP)** | Signed receipt per basis; public receipt page; one-click withdrawal; hash-chained ledger with signed checkpoints; verification (including of an exported copy); the booth QR self-consent form writes the receipt directly; guardian consent for minors; export and erasure | A receipt PDF; a public ledger verification page for judges; the daily retention job; signing key rotation | Consent Manager integration; DigiLocker |
| F7 | **Unified pipeline** | People, organisations and timeline; identity resolution and merge; next action; pipeline board | Today page ("what needs you"); search | Team assignment rules |
| F8 | **Approval desk** | Drafts wait for a person: approve, edit or skip; copy to WhatsApp or email ("click to send" through the user's own app) | Keyboard shortcuts J, K, A, E, S | Direct sending through a provider |
| F9 | **Assistant access (MCP)** | — | ActionPotential MCP server (read, draft, explain); Kiro power | Assistant cards |
| F10 | **Demo and judge access** | Demo personas; seeded demo data; demo actions; Sandbox mode with simulators | Time travel (move the workspace forward 30 days) | — |

### 2.3 Out of scope for the 48 hours

Billing and plans, organisations of several workspaces, live provider sending, SMS, voice calls, an Android or iPhone app
(Expo Mode is an installable web app), and enrichment from outside data.

---

## 3. Hackathon norms (must be followed to be eligible)

The norms below come from the Kiroween 2026 rules as recorded in the AxonsGTM specs (platform-foundation R104 to R106,
R112 and R126; gtm-product-modules R117 and R118). Items marked **VERIFY** must be checked against the live Devpost rules
page before submission, because the categories and bonus prizes found for 2026 could not be confirmed.

### 3.1 Dates

| Event | Date |
|---|---|
| Submission period | 2026-10-30 to **2026-12-04 14:00 PT** (2026-12-05 03:30 IST) |
| Judging | 2026-12-16 to 2027-01-29 |
| Recommended build window | Start by 2026-12-01 morning IST; finish the build by 2026-12-03 morning IST; keep 2026-12-03 to 2026-12-04 for the video, README and submission |

### 3.2 Eligibility norms (N1 to N14)

| # | Norm | How ActionPotential meets it |
|---|---|---|
| N1 | **New work in the period.** The project is created inside the submission period | A **new public GitHub repository** is created at the start of the 48 hours. No AxonsGTM code is copied in. Patterns are re-implemented from this PRD |
| N2 | **Built with Kiro.** The app is built using Kiro: specs, steering, hooks, MCP and vibe coding | Section 5; every task runs in Kiro; the README records how |
| N3 | **`/.kiro` committed** at the repository root and never ignored | CI fails if git ignores any file under `/.kiro` (AC-R50.3) |
| N4 | **Open-source licence** shown in the repository About section | `LICENSE` at the root with an OSI-approved licence, unmodified. **OWNER DECISION:** MIT (as AxonsGTM) or Apache-2.0 |
| N5 | **Public repository** with everything needed to build, test and run | Source, migrations, seed data, `.env.example` and instructions |
| N6 | **Working public URL** for the whole judging period, free, with no payment details | Deployed on AWS in `ap-south-1` (Mumbai): one EC2 instance, Amazon RDS for PostgreSQL and a private S3 bucket (section 6.4). It runs without sleeping until at least 2027-01-31, after judging ends. Demo personas sign in with one click and documented test credentials are given |
| N7 | **Demo video** that shows the product working, within the length limit (VERIFY; plan for 3 minutes or less) on a public video site | Script in section 15.3 |
| N8 | **English** for product copy, documentation and submission text | Copy is in English. Imported content may be in any language; the UI shows it as data |
| N9 | **Pre-existing work disclosed.** Anything that existed before the period is listed with its origin and licence | `THIRD_PARTY_NOTICES.md` and a README "pre-existing work" section. Target: none |
| N10 | **Other AI tools disclosed.** Name every AI tool other than Kiro used during the period and what for | The README "how Kiro was used" section lists them, **including any tool used to write planning documents such as this PRD** (AxonsGTM R105.10) |
| N11 | **Third-party rights.** No trademarks, logos or copyrighted material the team has no right to use | Own name, own icons, own illustrations. Integration names appear as plain text only (for example "WhatsApp export"), never logos |
| N12 | **No real people contacted** while judges test | Sandbox mode: nothing is sent; demo data is synthetic; numbers use reserved ranges and emails use reserved domains (`example.com`, `.test`) |
| N13 | **Dependency licences** are OSI-approved and permissive | A licence gate in CI fails on AGPL, GPL, LGPL, SSPL, BUSL, Commons Clause, unlicensed or proprietary packages (as AxonsGTM R106) |
| N14 | **Frozen at submission.** The judged commit is tagged; later work goes to another branch; only permitted fixes reach the judged branch | `submission` tag; `develop` branch; a change log of permitted fixes; CI check (as AxonsGTM R126) |

### 3.3 Category and prizes (VERIFY on the live rules page)

| Option | Fit | Recommendation |
|---|---|---|
| **Frankenstein** (stitch unlike technologies into one creature) | Cards (vision), badges (QR), WhatsApp exports, mailbox files, an offline web app, voice, and a signed hash-chained ledger stitched into one pipeline | **Primary.** It is the strongest story, and the Kiroween theme's stitched-seam motif fits it |
| **Resurrection** (bring something dead back to life) | Dead Deal Revival | Secondary, if that category exists in 2026 |
| Bonus: best startup project | A real product with a buyer (Indian SMEs, colleges, event exhibitors) | Enter |
| Bonus: most creative, blog post, social posts | — | Enter the blog post and social posts. Cheap, small prizes |

### 3.4 Judging criteria to design for

These criteria come from the AxonsGTM spec (P1 definition): **potential impact**, **technical implementation with
Kiro**, **design**, **innovation** and **presentation** (VERIFY exact names). Each P1 feature in section 2.2 names the
criterion it raises.

---

## 4. Standards (backend and GUI) — the same as AxonsGTM

These standards are mandatory. The steering files of section 5.2 hold them so that Kiro applies them to every task.

### 4.1 Stack

| Layer | Choice | Rule |
|---|---|---|
| Language | TypeScript, strict mode | No `any` without a comment that says why; no non-null assertions on external data |
| Web | Next.js (App Router) with React | Server components by default; client components only for interaction |
| Validation | Zod | Every input boundary (HTTP, form, file import, AI output, environment) is parsed by a Zod schema |
| Database | PostgreSQL 16 with Drizzle | Migrations are SQL files, numbered and forward-only |
| Jobs | A Postgres-backed job queue in a separate worker process | Every job is idempotent (AC-P7) |
| Tests | Vitest (unit and property tests with fast-check) and Playwright (end-to-end, axe) | Property tests for every invariant in section 12 |
| Offline | Service worker and IndexedDB for Expo Mode | Captures survive no network and a browser restart |
| Hosting | AWS `ap-south-1`: one EC2 instance (`t4g.medium` or similar) running the web, worker and scheduler containers behind a Caddy reverse proxy with automatic TLS; Amazon RDS for PostgreSQL 16; a private S3 bucket for uploads | Infrastructure as code with the AWS CDK in TypeScript (`/infra`); containers in `docker-compose.yml`; details in section 6.4 |
| Auth | Email and password with better-auth (MIT) and its Drizzle adapter; a memory-hard password hash; sessions in Postgres | No magic link: the App sends no email (AC-R1.1) |
| Time | One clock port (section 4.2.18) | Direct reads of the system time outside the clock module are blocked by a lint rule |

### 4.2 Backend standards

1. **Tenancy and row-level security.** Every tenant table has `workspace_id` and **forced** row-level security. The app
   and the worker connect as roles that cannot bypass it (no `BYPASSRLS`, not table owners). Each request and each job
   runs in a transaction that sets `app.workspace_id`, which every policy reads. Public token routes (visitor form,
   receipt page, withdrawal, guardian page, invite acceptance) first call one narrow `SECURITY DEFINER` function that
   takes the token hash and returns only the workspace id and the target id; the route then sets `app.workspace_id`
   and continues under RLS. The worker claims jobs through a similar function that returns the job's workspace id.
   A test proves that workspace A cannot read workspace B (AC-P1).
2. **Append-only records.** The audit log, consent receipts, consent events and ledger checkpoints reject `UPDATE` and
   `DELETE` through a trigger. Corrections are new rows. Erasure is the only exception: one `SECURITY DEFINER` erasure
   function may null the payload columns of a receipt and nothing else; the digest and signature are kept
   (sections 10.2 and 10.5). The demo action "Tamper with the ledger" never writes to these tables (AC-R13.5).
3. **Audit.** Every change to a person, consent, draft, approval, import or setting writes an audit entry: who, what,
   when, before and after (personal fields masked).
4. **Provider ports and Simulators.** Each outside capability (AI text, AI vision, speech to text, object storage) is
   a typed port with a live adapter and a **Simulator**. The Simulator returns realistic fixtures and is the default in
   Sandbox mode. No live adapter runs in the public demo unless switched on.
5. **AI gateway.** Every model call goes through one gateway with a named **AI purpose**: `card_extract`,
   `chat_extract`, `email_extract`, `signature_parse`, `stall_reason`, `revival_draft`, `follow_up_draft`,
   `note_summarise` and `voice_transcribe` (section 11). Each purpose has a versioned prompt file, a Zod output schema,
   a token budget and a cost record.
6. **Outside text is data.** Text from a card, chat, mail or voice note is untrusted. It is placed in a delimited data
   block, never in the instructions. An injection check scores it first, and above the threshold it is withheld and
   flagged (AC-R31). Every output is scanned for secrets and system-prompt fragments before use.
7. **Evidence for every fact.** No extracted fact is stored without its source item, its exact quote or the region of
   the image it came from, and a confidence of high, medium or low. Low-confidence facts go to the review queue.
8. **Nothing sends without a person.** The product never sends a message. Approval hands a ready message to the
   user's own WhatsApp (a `wa.me` link) or mail app (a `mailto:` link) and records that it was handed over.
9. **Consent gate.** One module decides whether a person may receive a message for a purpose on a channel. It has no
   off switch. Drafting, approval and hand-over all call it (AC-P5).
10. **Secrets.** Keys live only in environment variables, read through one typed config module (direct reads of the
    process environment are blocked by a lint rule). On AWS the values are kept in SSM Parameter Store as
    `SecureString` and loaded into the container environment at start; the instance role may read only its own
    parameters. Keys are never logged, and query strings in logged URLs are masked. One consent master key is held in
    the environment, never in the database. Each workspace's Ed25519 signing key is derived from it with HKDF-SHA-256
    and the workspace's `signing_key_id`, so demo copies created at sign-in get their own keys without a new secret.
11. **Safe uploads.** Size limits per type (WhatsApp `.zip` 50 MB, `.mbox` 200 MB, image 10 MB). Files go from the
    browser to the private S3 bucket through short-lived presigned URLs (encrypted at rest, public access blocked).
    The worker sniffs the content type before parsing and does not trust the declared one. A `.zip` is checked for
    path traversal and expansion bombs. Files are deleted after processing unless the user keeps them (retention,
    section 10.5). HEIC card photos are converted to JPEG in the browser where it can decode them; otherwise the App
    asks for JPEG or PNG, so no server-side HEIC library is needed (N13).
12. **Idempotency.** Each import has a content hash. Importing the same file twice adds nothing (AC-P3). Each offline
    capture has a client-generated id, so syncing twice stores one capture (AC-P7).
13. **Rate limits and abuse.** Public routes (consent form, receipt page, withdrawal) are rate limited per IP and per
    receipt. The visitor consent form has a honeypot and a lightweight proof-of-work check.
14. **Security headers.** A strict Content-Security-Policy (no inline scripts except hashed ones), HSTS,
    `X-Content-Type-Options`, a referrer policy and a permissions policy that allows the camera and microphone only
    on Expo Mode pages.
15. **Observability.** Structured logs with request ids and no personal data; a health endpoint; per-purpose AI cost
    and latency.
16. **Retention and erasure.** Every data category has a retention period. A daily job deletes what has expired. An
    erasure request removes a person's data everywhere and keeps only the redacted consent hash chain.
17. **Maturity bar** (AxonsGTM R192), cut to 48 hours: a docs page per feature (what, limits, troubleshooting); honest
    statuses with plain reasons; cost shown before any paid AI batch; outside text treated as data; nothing sent
    without a person; an MCP tool per feature (P1); a changelog entry.
18. **One clock.** Every time-based rule (stall window, promise due dates, next actions, retention, demo copy expiry,
    ledger checkpoints) reads the time from one clock port. Production uses the system clock. A demo workspace adds its
    own offset (AC-R13.6), which is how "Move 30 days forward" works without touching other workspaces.

### 4.3 GUI standards

1. **Design tokens.** Colour, type, spacing, radius, shadow and motion are tokens. No raw hex values in components.
2. **Themes.** `light`, `dark`, `kiroween` and `system`. The Kiroween theme is a dark "lab" look with a stitched-seam
   motif on the lines that join sources, and spark accents only on live events. The choice is remembered and applied
   before first paint.
3. **Contrast.** Every declared text and background pair meets WCAG 2.2 AA in every theme. A CI check computes it.
4. **Accessibility.** axe runs in CI on every key page in every theme with zero serious or critical violations. Full
   keyboard use, visible focus, labelled controls, live regions for import progress and sync state, and touch targets
   of at least 44 by 44 px.
5. **Motion.** A Motion level (full, calm, off) that honours `prefers-reduced-motion`. No essential information is
   shown only by motion.
6. **Phone first.** Every page works at 320 px wide with no horizontal scroll. Expo Mode is designed for one hand at
   360 px first.
7. **One sentence on top.** Each page opens with one plain sentence of where things stand ("12 people need a follow-up
   this week; 3 imports are waiting for your review").
8. **Every state designed.** Loading (skeletons shaped like the content), empty (what to do first, with one button),
   error (what happened, what to do, a retry), offline (what is queued) and partial (what worked and what did not).
9. **Honest statuses.** Badges use plain words with a colour and an icon, never colour alone: *Needs review*,
   *Confirmed*, *Merged*, *Consent valid*, *Consent withdrawn*, *No basis to contact*, *Draft waiting*, *Handed over*.
10. **Evidence on hover or tap.** Every extracted fact shows the exact source line or the card region it came from.
11. **Plain English copy.** Short sentences, no jargon, no hype words, and the reason for every refusal. A copy check
    in CI rejects banned words (section 13.3).
12. **Simulated labels.** In Sandbox mode, everything a Simulator produced carries a visible *Simulated* label.
13. **Own assets.** Icons, illustrations and the logo are original. No third-party logos.

### 4.4 Rules carried over from AxonsGTM

- **Own it:** nothing is copied from any licensed project: no code, text, prompts, templates, designs or icons.
  Projects may inspire ideas only, and each inspiration is recorded in `docs/inspiration.md`.
- **No secrets in the repository.** A pre-commit hook and CI scan for keys.
- **Never fabricate.** Tests that did not run are reported as not run. Demo numbers are labelled as demo.
- **Permissive dependencies only** (N13).
- **Append-only tracking:** the build log and the decisions log are only ever appended to.

---

## 5. Kiro plan (specs, steering, hooks, MCP, power) — the "use of Kiro" points

Judges look for deliberate use of Kiro's features, documented with links. Each item below names what it does and the
evidence it leaves in the repository.

### 5.1 Specs (`.kiro/specs/action-potential/`)

| File | Content |
|---|---|
| `requirements.md` | Section 8 of this PRD, written as EARS user stories with acceptance criteria and a priority each |
| `design.md` | Sections 6, 7, 9, 10 and 11: architecture, deployment, data model, pipelines, consent ledger and AI purposes, plus correctness properties AC-P1 to AC-P14 (section 12) |
| `tasks.md` | Section 15.1 task list. Each task cites its requirement ids and the tasks it depends on, and ends with "tests pass" |

Rule: Kiro's spec flow runs in order (requirements, then design, then tasks). Each task is run from the tasks file so
that the task history is visible.
Kiro spec folders use kebab-case, so the folder is `action-potential`.

### 5.2 Steering files (`.kiro/steering/`)

| File | Inclusion | Holds |
|---|---|---|
| `product.md` | always | Sections 1 and 2: who it is for, the promise, the non-goals |
| `tech.md` | always | Sections 4.1, 4.2 and 6.4: stack, tenancy, append-only, ports, AI gateway, consent gate, clock, AWS deployment |
| `structure.md` | always | Folder layout (section 6.3), naming, where tests go |
| `ui.md` | file match `app/**/*.tsx`, `components/**`, `styles/**` | Section 4.3: tokens, themes, states, copy rules |
| `compliance.md` | file match `src/modules/consent/**`, `src/modules/import-*/**`, `src/modules/drafts/**` | Section 10 and 13: DPDP, minors, TRAI, WhatsApp policy, what may never be done |
| `prompts.md` | file match `prompts/**` | Section 11: untrusted data blocks, schema-only output, no invented facts |
| `copy-voice.md` | manual (`#copy-voice`) | The writing voice, banned words and example sentences |

### 5.3 Agent hooks (`.kiro/hooks/`) — at least eight, each visible in the README

| # | Hook | Kiro trigger and matcher | Action | Why it scores |
|---|---|---|---|---|
| H1 | **Parser guard** | `PostFileSave`, matcher `src/modules/import-[^/]+/.*\.ts$` | Run that importer's unit and property tests; on failure, explain the failing case | Shows test-driven loops |
| H2 | **RLS guard** | `PostFileCreate`, matcher `db/migrations/.*\.sql$` | Check that every new table has `workspace_id`, forced RLS and a policy; add them if missing | Security by default |
| H3 | **Append-only guard** | `PostFileSave`, matcher `db/migrations/.*\.sql$`; acts only when the file touches `audit_log`, `consent_*` or `ledger_checkpoints` | Confirm the no-update and no-delete trigger exists | Compliance by default |
| H4 | **Prompt red-team** | `PostFileSave`, matcher `prompts/.*` | Run the adversarial fixtures (injection lines in chats, cards and mail) against that purpose with the Simulator; report any leak | Responsible AI |
| H5 | **Copy and claims check** | `PostFileSave`, one matcher covering `app/**/*.tsx`, `components/**/*.tsx` and `docs/**` | Flag banned words, unsupported claims ("guaranteed", "100% compliant") and missing "not legal advice" on compliance pages | Design and trust |
| H6 | **Contrast and axe** | `PostFileSave`, matcher `styles/.*` (tokens and themes) | Recompute every text and background pair; run axe on the key pages | Accessibility |
| H7 | **Secret scan** | `PreToolUse` on the shell tool, acting when the command runs `git commit` (exit 2 blocks it); a git pre-commit hook covers commits made outside Kiro | Scan the staged diff for keys and personal data in fixtures | Safety |
| H8 | **Spec sync** | `PostFileSave`, matcher `\.kiro/specs/action-potential/requirements\.md$` | List the tasks and tests that cite a changed requirement, and the requirements with no task | Traceability |
| H9 | **Demo seed refresh** | `PostFileSave`, matcher `seed/.*` | Rebuild the demo workspace and check that every demo action still works | Judge experience |
| H10 | **Docs page** | `PostTaskExec` | Draft or update `docs/<feature>.md` (what, limits, troubleshooting) for review | Maturity bar |

Hooks H1, H2, H3, H7, H8 and H10 are P0 (task 1.2), because the definition of done (13.2) relies on H10. Hooks H4, H5,
H6 and H9 are P1 (task 8.1); until then, CI runs the same checks (13.1).

### 5.4 MCP

**(a) MCP servers used while building in Kiro** (`.kiro/settings/mcp.json`, keys by environment reference only):

| Server | Used for |
|---|---|
| Postgres (read-only role) | Inspect the schema and RLS policies while writing migrations and queries |
| Browser automation | Check pages at 320 px and in each theme; capture screenshots for the gallery |
| Fetch (allow-listed documentation sites) | Read library documentation and the public text of the DPDP Act and Rules while writing the compliance steering |
| GitHub | Issues for the task list; release notes |

**(b) ActionPotential's own MCP server** (P1, `mcp/`), so that an assistant in Kiro (or any MCP client) can operate the
product. It has its own key per workspace with read and draft rights only:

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

Approving, handing over, withdrawing on someone's behalf and deleting stay clicks in the app.

**(c) Kiro power** (P1, `power/`): a folder with a manifest, the `mcp.json` pointing at the ActionPotential MCP server with
the key from an environment reference, and two skills: `event-follow-up` (after an event, list hot leads, draft follow-
ups, report consent gaps) and `consent-audit` (verify the ledger and list people with no basis). The README shows the
one-line demo prompt: *"Using ActionPotential, tell me who from yesterday's expo I should follow up first and draft the
messages for my approval."*

### 5.5 Vibe coding and custom agents

- Vibe sessions are used for UI polish and the Kiroween theme. Each is noted in the build log with what it produced.
- Custom agents (P1): `importer-builder` (writes a parser and its property tests from a format description),
  `compliance-reviewer` (reviews consent, import and draft code against `compliance.md`), and `copy-editor`.

### 5.6 README "how Kiro was used" (evidence for judges)

One table that links every spec, steering file, hook, MCP configuration, custom agent and the power, with one line each
on what it changed in the build, plus screenshots of two hooks firing and the MCP demo prompt with its answer.

---

## 6. Architecture

### 6.1 One pipeline, many sources

Every source is an **importer** that turns raw input into **source items**. After that, all sources share one pipeline:

```
 Source            Importer                 Shared pipeline
 ─────────────     ──────────────────       ──────────────────────────────────────────────────────────────
 Expo capture  ─┐
 Card photos   ─┤   parse  →  source items  →  extract (AI purpose, evidence, confidence)
 WhatsApp .txt ─┤                          →  review queue (low confidence, conflicts)
 Mailbox .mbox ─┤                          →  resolve identities (merge people and organisations)
 CRM .csv      ─┘                          →  basis check (Consent Passport)
                                           →  score and next action (follow-up, revival, nurture, no contact)
                                           →  draft (for approval)  →  hand over (user's own app)
```

### 6.2 Processes

| Process | Runs | Notes |
|---|---|---|
| Web | Next.js app: pages, API routes, public consent and receipt pages | Stateless |
| Worker | Import parsing, extraction, resolution, scoring, drafting, retention | Postgres job queue; idempotent jobs; retries with backoff |
| Scheduler | Daily stall detection and revival scoring, hourly deletion of expired demo copies, ledger checkpoints, daily retention (P1) | Enqueues jobs; runs in its own container |
| MCP server | `mcp/` (P1) | Calls the same module actions as the UI; never the database directly |

### 6.3 Folder layout

```
/.kiro/            specs, steering, hooks, settings (committed)
/app/              routes: (app) signed-in pages, (public) consent and receipt pages, api/
/components/       shared UI components
/styles/           design tokens and the four themes
/src/modules/      capture, import-whatsapp, import-email, import-cards, import-csv, extract, resolve,
                   consent, revival, drafts, today, demo
/src/platform/     db, tenancy, audit, config, ai-gateway, ports, simulators, jobs, storage, security
/prompts/          one folder per AI purpose: prompt.md, schema.ts, fixtures/, redteam/
/db/migrations/    numbered SQL
/tests/            unit/, property/, e2e/, fixtures/ (synthetic only)
/mcp/  /power/  /docs/  /seed/  /infra/ (AWS CDK)  docker-compose.yml  Caddyfile
```

### 6.4 Deployment on AWS

| Part | Choice | Rule |
|---|---|---|
| Region | `ap-south-1` (Mumbai) | Data stays in India |
| Compute | One EC2 instance (`t4g.medium` or similar, Amazon Linux 2023, ARM64) running Docker Compose with `caddy`, `web`, `worker` and `scheduler` | Restart policy `unless-stopped`; an EC2 auto-recovery alarm; an Elastic IP |
| Database | Amazon RDS for PostgreSQL 16 (`db.t4g.micro` or similar), single zone, private subnet | Automated backups kept 7 days; reachable only from the instance's security group; TLS required |
| Files | Private S3 bucket | Public access blocked; SSE-S3 encryption; presigned URLs only; a lifecycle rule deletes raw uploads after 7 days unless kept (10.5) |
| TLS and domain | Caddy obtains and renews certificates for the public domain | HTTP redirects to HTTPS; the security headers of 4.2.14 are set by the app |
| Network | Security group opens 80 and 443 only; no SSH port | Administration through SSM Session Manager |
| Secrets | SSM Parameter Store `SecureString` (4.2.10) | The instance role reads only `/actionpotential/*` |
| Images | Built in GitHub Actions and pushed to Amazon ECR | GitHub Actions assumes a deploy role through OIDC; no long-lived AWS keys |
| Deploy | GitHub Actions, through SSM Run Command on the instance: run migrations in a one-off `web` container, then `docker compose pull` and `up -d` | `/api/health` must pass after the deploy, or the previous images are restored |
| Monitoring | Container logs to CloudWatch Logs; alarms on instance status, health check failure and RDS free storage; an AWS Budgets alert | No personal data in logs (4.2.15) |
| Availability | Runs without sleeping from the first deploy until at least 2027-01-31 | A scheduled GitHub Actions check signs in as a demo persona every day and runs one demo action |

---

## 7. Data model

Tenant tables have `id` (UUID v7), `workspace_id`, `created_at`, and forced RLS; `workspaces`, `users` and `sessions` have no `workspace_id`. **PD** marks
personal data, which has a retention period and an eraser.

| Table | Key columns | Notes |
|---|---|---|
| `users`, `sessions` **PD** | email, password hash; session token hash, expires_at | Owned by the auth library and reached only through it |
| `workspaces` | name, sandbox (bool), timezone (default `Asia/Kolkata`), signing_key_id, grievance_contact, stall_window_days (default 45), retention overrides, clock_offset_days (demo only), demo_expires_at | Settings (AC-R14); a demo copy is deleted after `demo_expires_at` |
| `members` | user_id, role (`owner`, `staff`) | Staff may capture and review; only an owner may change settings, export or erase |
| `invites` | email, role, token_hash, expires_at (7 days), accepted_at, created_by | Single use; the owner copies the link and shares it, since the App sends nothing (AC-R1.4) |
| `events` | name, kind (`trade_show`, `corporate`, `institutional`, `college_fair`, `other`), venue, starts_on, ends_on, consent_notice_version, qr_token | The college fair kind switches on the age rule (10.3) |
| `imports` | source (`expo`, `cards`, `whatsapp`, `email`, `csv`), file_hash, status, counts, errors, started_by | Unique (workspace_id, source, file_hash) gives idempotency |
| `source_items` **PD** | import_id, kind (`card_image`, `chat_message`, `email_message`, `csv_row`, `capture`, `voice_note`), occurred_at, author_label, raw_ref (object key), text (redacted at expiry), client_capture_id | Raw content is kept only for the retention period |
| `people` **PD** | display_name, title, organisation_id, status (`active`, `withdrawn`, `erased`), minor_flag | — |
| `identities` **PD** | person_id, kind (`email`, `phone`, `whatsapp_name`, `linkedin_url`), value_normalised, verified (bool) | Unique (workspace_id, kind, value_normalised). Phones are E.164; emails are lower-cased |
| `merges` | survivor_person_id, merged_person_id, rule (`email`, `phone`, `reviewed`), status (`proposed`, `applied`, `rejected`, `undone`), snapshot (JSON), decided_by | Proposals feed the review queue; the snapshot makes undo exact (AC-R8.3) |
| `organisations` | name, domain, city, sector | — |
| `facts` **PD** | person_id or organisation_id, kind (`title`, `phone`, `email`, `price_quoted`, `promise`, `need`, `objection`, `stage_hint`, `date_mentioned`), value (JSON), evidence (source_item_id, quote or image region), confidence, status (`proposed`, `confirmed`, `rejected`) | Nothing is shown as true until confirmed or high confidence; drafts use confirmed facts only |
| `interactions` **PD** | person_id, source_item_id, channel (`in_person`, `whatsapp`, `email`, `csv`), direction (`in`, `out`), occurred_at, summary | The timeline |
| `opportunities` | person_id, organisation_id, stage (`new`, `talking`, `meeting`, `proposal`, `won`, `lost`, `stalled`), value_minor, currency (`INR`), last_activity_at, stall_reason, revival_score | — |
| `next_actions` | person_id, kind (`follow_up`, `revive`, `nurture`, `review`, `no_contact`), due_on, reason | One open action per person |
| `drafts` **PD** | person_id, channel, purpose, body, evidence_refs, status (`waiting`, `approved`, `handed_over`, `skipped`, `blocked`), blocked_reason, approved_by, handed_over_at | Drafting, approval and hand-over call the consent gate |
| `consent_receipts` **PD** append-only | person_id, purpose (`follow_up`, `marketing_email`, `marketing_whatsapp`, `event_updates`, `admissions_updates`), channel, basis (`consent`, `voluntary_provision`, `contract`), method (`self_qr`, `staff_verbal`, `card_given`, `import_existing_conversation`, `form`, `guardian_link`), notice_version, captured_by, captured_at, evidence_ref, guardian (JSON, for minors), field_hashes, field_salts, payload_digest, key_id, signature, public_token_hash | Section 10.2. The signature covers `payload_digest`, so erasure can null the personal fields and salts and the receipt still verifies |
| `guardian_requests` **PD** | person_id (the student), guardian_contact, token_hash, status (`waiting`, `confirmed`, `declined`, `expired`), expires_at (14 days) | The link is shown to the student or handed over by staff; the App sends nothing (10.3) |
| `consent_events` append-only | receipt_id, seq (per workspace, gap-free), kind (`granted`, `withdrawn`, `expired`, `erased`), at, actor (`person`, `member`, `system`), payload_digest, prev_hash, hash | The hash chain. Each append holds a per-workspace advisory lock, so the chain never forks (AC-P13) |
| `ledger_checkpoints` append-only | seq, head_hash, at, key_id, signature | The signed chain head, written hourly and after each erasure; shown on `/consent` (AC-R12.8) |
| `audit_log` append-only | actor, action, entity, entity_id, before, after (personal fields masked), request_id | — |
| `jobs` | queue, payload, idempotency_key, attempts, run_after, status | — |

Indexes: identities (workspace_id, kind, value_normalised); opportunities (workspace_id, stage, revival_score desc);
next_actions (workspace_id, due_on); consent_events (workspace_id, receipt_id, at) and unique (workspace_id, seq).

---

## 8. Requirements (EARS)

Priority is shown per requirement. "The App" is ActionPotential.

### AC-R1 Workspace, members and sign-in — P0
1. THE App SHALL let a person sign up with email and password and create a Workspace. THE App SHALL NOT offer magic links, because it sends no email.
2. THE App SHALL give each Member the role `owner` or `staff`, and SHALL allow only an `owner` to change settings,
   export, erase or invite.
3. THE App SHALL isolate every Workspace's data with forced row-level security (AC-P1).
4. THE App SHALL let an owner create a single-use invite link for an email address and a role, valid for 7 days, which
   the owner copies and shares. THE App SHALL NOT send the invite itself.
5. IF an invite link has expired or was already used, THEN THE App SHALL refuse it and say why.

### AC-R2 Events — P0
1. THE App SHALL let an owner create an Event with a name, kind, venue, dates and the consent notice shown to visitors.
2. WHEN an Event is created, THE App SHALL generate a booth QR code that opens the visitor self-consent form for that
   Event (AC-R12).
3. WHERE the Event kind is `college_fair`, THE App SHALL switch on the age rule of section 10.3 for every capture at
   that Event.
4. THE App SHALL offer Event templates (P1) that set the default purposes, notice text and tags for trade shows,
   corporate events, institutional meetings and college fairs.

### AC-R3 Expo Mode capture — P0 (voice and badge QR: P1)
1. THE App SHALL provide an installable phone web app view, Expo Mode, for one Event at a time.
2. WHEN a staff member takes a card photo, THE App SHALL store it locally at once. WHEN the staff member then taps a
   tag, THE App SHALL show "Saved" within one second, with or without a network.
3. THE App SHALL let the staff member tag the capture hot, warm or cold, add a typed note (P0) or a voice note of up
   to 60 seconds (P1), and record how the person agreed (section 10.1). The agreement answer SHALL be preselected with
   the last answer used at this Event, and with "not asked" for the first capture.
4. WHILE the device is offline, THE App SHALL keep captures in a local queue that survives a browser restart, and SHALL
   show the number of captures waiting to sync.
5. WHEN the network returns, THE App SHALL sync each capture exactly once using its client capture id (AC-P7).
6. WHEN a badge QR code holds a vCard or MECARD (P1), THE App SHALL read the fields from the code instead of the image.
7. THE capture flow SHALL take no more than three taps from opening the camera to "Saved": the shutter, the age answer
   (college fairs only) and the tag, which saves the capture. Changing the agreement answer and adding a note or voice
   note are optional and outside the limit; a note can also be added from the capture list after saving.

### AC-R4 Card to Pipeline — P0
1. THE App SHALL accept a batch of up to 200 card images (JPEG, PNG, or HEIC where the browser can convert it, section 4.2.11) in one upload.
2. THE App SHALL show the estimated AI cost of the batch before processing, and SHALL process it only after the user
   confirms (in Sandbox mode, the cost is shown as simulated and zero).
3. FOR each card, THE App SHALL extract name, title, organisation, phones, emails, website, address and any other
   text, each with its image region and confidence.
4. IF a card is unreadable or not a card, THEN THE App SHALL say so for that card and continue with the rest.

### AC-R5 WhatsApp Chat-to-Pipeline — P0
1. THE App SHALL accept a WhatsApp chat export as `.txt`, or as `.zip` containing the `.txt` (media files in the
   archive are ignored and not stored).
2. THE parser SHALL handle the Android and iPhone line formats, 12-hour and 24-hour times, day-first and month-first
   dates, multi-line messages, system lines (encryption notice, joins, leaves, number changes), deleted-message and
   media placeholders, and right-to-left and Indian-language text.
3. WHERE the date order is ambiguous, THE parser SHALL choose the order that makes every date valid and the sequence
   non-decreasing, and SHALL ask the user only if both orders remain possible.
4. THE App SHALL ask which participant is the user (the business side), so that direction (in or out) is correct.
5. THE App SHALL extract per counterpart: name as saved, phone if present, organisation, needs, prices quoted (with
   currency), promises (who, what, by when), objections, dates mentioned and a stage hint, each with the quoting line.
6. THE parser SHALL be total: any input yields messages plus a list of unparsed lines, never a crash (AC-P2).
7. Group chats (P1): THE App SHALL create a person only for each participant who sent at least one message, record
   the group as the shared context, and record no basis for them, because a group is not a one-to-one conversation
   (section 10.1). Participants seen only in system lines SHALL NOT be stored.

### AC-R6 Email Dump to Pipeline — P0 (CSV: P1)
1. THE App SHALL accept `.mbox` and `.eml` files.
2. THE App SHALL rebuild threads from `Message-ID`, `In-Reply-To` and `References`, and fall back to the normalised
   subject with time proximity.
3. THE App SHALL strip quoted replies and signatures from the body used for extraction, and SHALL read the signature
   separately for title, phone and organisation.
4. THE App SHALL skip newsletters, automatic replies, receipts and no-reply senders, using headers (`List-Unsubscribe`,
   `Auto-Submitted`, `Precedence`) before any AI call, and SHALL report how many were skipped and why.
5. THE App SHALL accept a CSV export from an old CRM or spreadsheet (P1), map its columns with a preview, and SHALL
   NOT treat any column as evidence of consent (AC-P6).

### AC-R7 Review queue — P0
1. THE App SHALL put every low-confidence fact, every possible duplicate and every unreadable item in a review queue.
2. THE review queue SHALL show the evidence beside each proposal and offer confirm, edit, reject and merge.
3. THE App SHALL let a reviewer accept all high-confidence proposals of one import at once.

### AC-R8 Identity resolution — P0
1. WHEN two people share a normalised email or phone, THE App SHALL merge them automatically and record the merge, unless criterion 5 applies.
2. WHEN two people match only on name and organisation, THE App SHALL propose a merge for review and SHALL NOT merge
   automatically.
3. THE App SHALL let an owner undo a merge, restoring both people and their facts.
4. Automatic resolution SHALL be order-independent: importing the same sources in any order, before any review
   decision, yields the same people (AC-P4).
5. IF the shared email is a role address (such as `info@`, `sales@`, `admin@`, `office@`, `contact@`, `hello@` or
   `support@`) or the shared phone is held by people with 3 or more different names, THEN THE App SHALL propose the
   merge for review and SHALL NOT merge automatically (AC-P14).

### AC-R9 Pipeline and next actions — P0
1. THE App SHALL show each person with their organisation, stage, last interaction, next action and consent status.
2. THE App SHALL set one next action per person, with its reason, using the rules of section 9.5.
3. THE App SHALL show a pipeline board by stage, and a person page with the whole timeline across sources.
4. The Today page (P1) SHALL open with one sentence on what needs the user, then the lists. Until it ships, `/` opens the pipeline board.

### AC-R10 Dead Deal Revival — P0
1. WHEN the daily scoring job runs, THE App SHALL mark as `stalled` every open opportunity whose last interaction is
   older than the Workspace's stall window (default 45 days, measured with the clock of 4.2.18) and whose last
   message was not a clear no.
2. FOR each stalled opportunity, THE App SHALL state the most likely stall reason from a fixed list (section 9.6) with
   the quoting evidence.
3. THE App SHALL compute a revival score from 0 to 100 from the factors of section 9.6, and list candidates in score
   order with the factors shown.
4. WHEN the user chooses Revive, THE App SHALL draft a short revival message that names the earlier conversation
   truthfully, offers one useful reason to talk now and makes saying no easy.
5. THE App SHALL NOT draft a revival for a person who said no, withdrew, has no basis to be contacted (section 10), is
   flagged as a minor (AC-P11) or was revived in the last 90 days.

### AC-R11 Drafts and approval — P0
1. THE App SHALL hold every draft in an approval desk with approve, edit and skip.
2. WHEN a draft is approved, THE App SHALL check the consent gate again and then offer a hand-over link that opens the
   user's own WhatsApp or mail app with the text filled in.
3. THE App SHALL NOT send any message itself.
4. THE approval desk SHALL support keyboard use: J and K to move, A to approve, E to edit, S to skip (P1).

### AC-R12 Consent Passport — P0
1. THE App SHALL record a consent receipt for every basis on which a person may be contacted, with the fields of
   section 7.
2. THE App SHALL sign each receipt's payload digest (section 10.2) with the Workspace's derived signing key (4.2.10),
   and SHALL append a consent event to a per-Workspace hash chain one append at a time (AC-P13).
3. THE App SHALL give each person a private receipt link that shows, in plain words, who holds their data, what they
   agreed to, when, how, on which channel, for how long, and how to withdraw.
4. WHEN a person withdraws through their link, THE App SHALL record the withdrawal at once, mark every waiting or
   approved draft for that purpose `blocked` with the reason, and show the person a confirmation (AC-P9).
5. THE App SHALL provide a visitor self-consent form (from the booth QR code) that creates the person and the receipt
   directly from what the visitor enters.
6. THE App SHALL provide a ledger verification, for the stored ledger or an uploaded ledger export, that recomputes
   the chain and every signature and reports the first break if any (AC-P8).
7. THE App SHALL let an owner export a person's receipts (JSON and a printable page) and erase a person (section 10.5).
8. THE App SHALL write a signed checkpoint of the chain head every hour and after each erasure, SHALL show the latest
   one on `/consent`, and SHALL report a break WHEN the stored chain is shorter than a checkpoint or differs from it
   (AC-P8).
9. WHERE a person is flagged as a minor, THE App SHALL create a guardian request (section 10.3) and show its link to
   the student and to staff, who hand it over. THE App SHALL NOT send it.

### AC-R13 Demo and judge access — P0
1. WHILE Sandbox mode is on, THE App SHALL use the Simulators for every AI call and label their output *Simulated*.
2. THE App SHALL offer demo personas (owner, booth staff, admissions officer) with one-click sign-in, each opening a
   private demo copy that expires after 24 hours.
3. THE App SHALL offer demo actions: "Import the sample WhatsApp chat", "Import the sample mailbox", "Upload 12 sample
   cards", "Simulate a visitor consenting at the booth", "Withdraw as a visitor", "Tamper with the ledger" (which the
   verification then catches) and "Move 30 days forward" (P1).
4. THE demo data SHALL be entirely synthetic, with reserved email domains and reserved phone ranges.
5. WHEN "Tamper with the ledger" is chosen, THE App SHALL export the demo copy's ledger, change one event in the
   exported file and run the verification on that file, naming the first broken event. THE App SHALL NOT change the
   stored ledger.
6. WHERE Sandbox mode is on, THE clock of 4.2.18 SHALL apply the demo copy's own offset, so that "Move 30 days
   forward" (P1) changes only that copy.

### AC-R14 Settings — P0 (key rotation and MCP key: P1)
1. THE App SHALL let an owner set the workspace name, the grievance contact, the default consent notice text, the
   stall window and retention overrides within the limits of section 10.5.
2. THE App SHALL require a grievance contact before the first Event or import is created, because every receipt
   page shows it (10.2).
3. THE App SHALL let an owner rotate the signing key (P1). Receipts and checkpoints signed with an earlier key SHALL
   still verify.
4. THE App SHALL let an owner create and revoke the MCP key (P1, section 5.4).

### AC-R31 AI safety — P0
1. THE App SHALL send outside text to a model only inside a delimited data block, after an injection score.
2. IF the injection score is above the threshold, THEN THE App SHALL withhold that text from the prompt, flag the
   source item and say why in the review queue.
3. THE App SHALL validate every model output against its schema and reject facts whose evidence quote is not found
   in the source item (AC-P10).
4. THE App SHALL scan every output for secrets and prompt fragments before storing it.

### AC-R50 Repository and hackathon compliance — P0
1. THE repository SHALL meet norms N1 to N14 of section 3.2.
2. THE README SHALL contain: overview (purpose, category, public URL), architecture with a diagram, setup, scripts,
   environment variables, demo access and judge guide, how Kiro was used, pre-existing work, other AI tools used,
   and licence.
3. CI SHALL fail IF git ignores any file under `/.kiro`.
4. CI SHALL run lint, type check, unit and property tests, end-to-end tests with axe, the contrast check, the licence
   gate, the secret scan and the copy check.
5. THE public URL SHALL run on AWS as described in section 6.4, without sleeping, from the first deploy until at least
   2027-01-31, and a daily scheduled check SHALL sign in as a demo persona and report any failure.

---

## 9. Feature flows and screens

Each feature lists who it is for, when it is used, how it works and the screens it needs.

### 9.1 Expo Mode (F1)

- **For:** booth staff, admissions officers, founders at events.
- **When:** at trade shows, corporate events, institutional meetings (partner universities, government bodies) and
  college fairs.
- **How:**
  1. The owner creates the Event and prints the booth QR code (an A5 poster with the notice in plain words).
  2. **Path A, the visitor scans the QR code (strongest consent):** the visitor fills in name, phone or email,
     organisation or college, and chooses purposes (each unticked by default). For a college fair the visitor answers
     "Are you 18 or older?". The person and a signed receipt with method `self_qr` are created, and the visitor sees
     their receipt link at once.
     If the visitor answers no, the guardian flow of section 10.3 applies instead.
  3. **Path B, staff capture:** camera, then photo, then the age answer (college fairs only), then tag (hot, warm,
     cold), which saves. "How did they agree?" (they gave me their card for a follow-up; they agreed verbally to
     updates; not asked) sits above the tag buttons, preselected with the last answer used at this Event (AC-R3.3).
     A note or voice note can be added before the tag or from the capture list afterwards. The card is extracted
     after sync.
  4. Captures sync when the network returns. Extraction, resolution and the basis check run in the worker.
  5. After the event, the Event page shows people by tag, consent gaps ("8 people agreed only to a follow-up; ask
     before adding them to updates") and drafts of the follow-ups for approval.
- **Templates (P1):**

| Template | Default purposes | Tags | Special rule |
|---|---|---|---|
| Trade show | follow_up, event_updates | hot, warm, cold, distributor, supplier | — |
| Corporate | follow_up | partner, client, investor | — |
| Institutional | follow_up | MoU, research, placement, government | Organisation required |
| College fair | follow_up, admissions_updates | program interest, city, year | Age rule (10.3); no voice notes from minors |

- **Screens:** Event list; Event set-up; booth QR poster (printable); **Capture** (full-screen camera, three big tag
  buttons, sync badge); Capture review (per event); Event summary.
- **Impact:** same-day follow-up instead of weeks late, with proof of how each person agreed.

### 9.2 Card to Pipeline (F2)

- **For:** anyone with a drawer of cards from past events.
- **How:** upload many images, see the cost estimate, confirm, then watch per-card progress. Each card shows its
  fields with highlighted image regions; low-confidence fields go to review. The basis for cards found in a drawer
  is `card_given` only when the user confirms the person handed over the card for business contact. Otherwise the
  person gets the action "no basis yet: ask first".
- **Screens:** Upload, Batch progress, Card review (image left, fields right, region highlight on focus).

### 9.3 WhatsApp Chat-to-Pipeline (F3)

- **For:** founders and sales staff whose selling happens on WhatsApp.
- **How:**
  1. The user exports a chat from their phone ("Export chat", without media) and uploads the file.
  2. The App detects the format, asks "Which of these is you?" and shows the message count and date range.
  3. The parser builds messages; the extractor reads them in windows of about 150 messages with 20 messages of overlap.
  4. The result is a counterpart summary: needs, prices quoted, promises (yours and theirs) with due dates, objections
     and a stage, each with its quoted line. A **promise list** shows what was promised and whether it is overdue.
  5. An existing one-to-one conversation is recorded with the basis `voluntary_provision`, purpose `follow_up` and
     method `import_existing_conversation`. It allows replies and follow-ups in that conversation, not marketing
     (section 10.1).
- **Screens:** Import (drop zone, how-to-export help for Android and iPhone), Participant choice, Import result
  (timeline, extracted facts, promises), Review.
- **Impact:** the real sales history leaves one phone and becomes the team's pipeline.

### 9.4 Email Dump to Pipeline (F4)

- **For:** anyone with years of mail.
- **How:** upload a mailbox export (`.mbox`) or `.eml` files, then header filtering (no AI), then thread rebuild, then
  per-thread extraction. Signature blocks feed titles and phones. A thread where the other side wrote last and the user
  never replied is flagged **"You owe a reply"**.
- **Screens:** Import, Filter report (kept, skipped and why), Threads, Review.

### 9.5 Next action rules (F7)

Rules apply in this order. The first that matches sets the action:

1. Withdrawn or erased: `no_contact` ("They withdrew on <date>").
2. No basis for the purpose `follow_up`: `review` ("No basis to contact yet: ask first"). This includes minors waiting for a guardian (10.3).
3. They wrote last and await an answer: `follow_up`, due today ("You owe them a reply").
4. A promise by the user is due or overdue: `follow_up`, due on the promise date.
5. Tagged hot at an event within 3 days: `follow_up`, due within 24 hours of the event.
6. Stalled, revival score of 60 or more, and not excluded by AC-R10.5: `revive`.
7. Otherwise: `nurture`, with no draft.

### 9.6 Dead Deal Revival (F5)

- **Stall reasons (fixed list):** went quiet after the price; waiting for budget or financial year; decision-maker
  changed or was not reached; timing (festival, exams, season); chose another option; our follow-up stopped; their
  question went unanswered; unclear.
- **Revival score (0 to 100), factors shown:** depth of the earlier conversation (messages, meetings), how far the
  deal got (stage), who went quiet (them, or us: if we went quiet, the score is higher), the stall reason (budget,
  timing and our silence score higher; another option or a clear no scores 0), time since the last interaction (best
  between 60 and 365 days), a "why now" from the user's own data (P1: financial year start in April, a festival season,
  the same event again), and the value quoted.
- **The draft:** at most 70 words. It names the earlier conversation truthfully ("We spoke in March about the
  classroom projectors"), gives one reason to talk now, asks one easy question and offers a clear way to say no. It
  never pretends to be a reply to a message that does not exist ("Re:" only on a real thread), never invents urgency
  and never mentions their silence as a fault.
  The line on how to stop further messages (10.4) follows the body and does not count towards the 70 words.
- **Screens:** Revival list (score, reason, evidence, last contact), Revival detail, then the approval desk.
- **Impact:** revenue from relationships the business already paid to build.

### 9.7 Approval desk and hand-over (F8)

- Each draft shows the person, purpose, channel, the basis check result, the evidence it used and the text.
- **Approve** re-runs the consent gate, then shows **Open in WhatsApp** (`https://wa.me/<E.164>?text=<encoded>`) or
  **Open in email** (`mailto:`). The App records `handed_over` with the time. It cannot know whether the user pressed
  send and does not claim to.
- **Blocked drafts** show the plain reason ("Withdrawn on 2 Dec at 14:05 through their receipt link").

### 9.8 Pages (complete list)

| Page | Route | Who |
|---|---|---|
| Sign in, sign up | `/signin`, `/signup` | All |
| Accept invite | `/invite/[inviteToken]` | The invited person |
| Today (P1; until it ships, `/` opens the Pipeline board) | `/` | Members |
| Capture (Expo Mode) | `/capture/[eventId]` | Members |
| Events, Event set-up, Event summary | `/events`, `/events/new`, `/events/[id]` | Members, owner for set-up |
| Imports, Import result | `/imports`, `/imports/[id]` | Members |
| Review queue | `/review` | Members |
| People, Person | `/people`, `/people/[id]` | Members |
| Pipeline board | `/pipeline` | Members |
| Revival | `/revival` | Members |
| Approval desk | `/approvals` | Members |
| Consent ledger, checkpoints and verification (stored ledger or an uploaded export) | `/consent` | Owner |
| Settings (workspace, notices, retention, signing key rotation, MCP key) | `/settings` | Owner |
| Visitor consent form (public) | `/c/e/[eventToken]` | Public |
| Receipt and withdrawal (public) | `/c/r/[receiptToken]` | The person |
| Guardian consent (public) | `/c/g/[guardianToken]` | The guardian of a minor |
| Ledger verification for judges (public, demo only, P1): checks an uploaded ledger export and shows only hashes and the result | `/verify` | Public |
| Docs | `/docs/*` | Public |

---

## 10. Consent Passport and compliance

> Not legal advice. Before going live with real customers, the compliance steering file and this section need review
> by an Indian data protection lawyer (**OWNER DECISION**: who and when).

### 10.1 Lawful bases used

| Situation | Basis recorded | Allows | Does not allow |
|---|---|---|---|
| A visitor fills in the booth QR form and ticks purposes | `consent`, method `self_qr` | Exactly the ticked purposes and channels | Anything not ticked |
| A person hands over a card for a business follow-up, confirmed by staff | `voluntary_provision`, method `card_given` | One-to-one follow-up about the conversation | Marketing lists, updates, broadcast |
| A staff member records verbal agreement to updates | `consent`, method `staff_verbal`, with the staff member and time | The named purpose | Other purposes. The receipt link is included in the first drafted message so the person can confirm or withdraw |
| An existing one-to-one WhatsApp or email conversation is imported | `voluntary_provision`, method `import_existing_conversation` | Replies and follow-ups within that conversation's subject | Marketing, updates, other channels |
| A CSV column says "opted in" | None (AC-P6) | Nothing until a basis is recorded | — |
| An imported group chat (P1) | None | Nothing until a basis is recorded | — |

DPDP rests on consent or certain legitimate uses, including data the person voluntarily gave for a specified purpose.
The App therefore keeps the purpose narrow, and asks for consent before any wider purpose.

**For the lawyer review (open decision 5):** whether a revival months after an imported one-to-one conversation still
falls within `voluntary_provision`, or whether the first revival message should also ask for consent to continue.

### 10.2 The receipt

- **Content:** the fields of `consent_receipts` in section 7, plus the plain-language notice version shown.
- **Canonical form:** JSON with sorted keys, UTF-8 and no insignificant whitespace.
- **Digest:** each personal field is hashed with its own random salt. `payload_digest` is SHA-256 over the canonical
  JSON of the non-personal fields and the salted field hashes. Erasure deletes the personal fields and their salts;
  the field hashes stay, so the digest still matches.
- **Signature:** Ed25519 over `payload_digest`, with the key id stored. Each workspace's key is derived as in 4.2.10,
  and its public key is shown on `/consent` and in the docs.
- **Chain:** each `consent_events` row stores `seq`, `prev_hash` and `hash = SHA-256(prev_hash || canonical event)`,
  where the canonical event holds the receipt's `payload_digest` and never personal fields. The first event of a
  workspace uses a fixed genesis value. Each append takes a per-workspace advisory lock, reads the head and writes
  the next `seq`, so concurrent appends never fork the chain (AC-P13).
- **Checkpoints:** every hour and after each erasure, the head `seq` and hash are signed and stored in
  `ledger_checkpoints`. Verification compares the chain with every checkpoint, so removing events from the end is
  detected (AC-P8).
- **Export:** a ledger export is a JSON file of the events, receipt digests and signatures, checkpoints and public
  keys. The same verifier checks the stored ledger and an export.
- **Link:** `/c/r/<token>`. The token is 128 random bits; only its hash is stored. The page needs no sign-in and shows
  no other person's data. Opening it is rate limited.
- **The receipt page shows:** the business name; what the person agreed to, in words; when, where and how; the
  channel; how long data is kept; their rights (access, correction, erasure, grievance) with the business's grievance
  contact; and one **Withdraw** button per purpose, plus "Withdraw everything".

### 10.3 Minors (college fairs)

- DPDP requires verifiable parental consent for anyone under 18.
- At a college fair, the form asks "Are you 18 or older?". If the answer is no, the App records only what is needed
  for a **guardian consent request** (the guardian's phone or email, which the student gives). It stores no marketing
  purpose for the student until the guardian confirms through their own link, which creates the receipt with the
  `guardian` field.
- The App sends nothing, so the guardian link (`/c/g/<token>`, valid for 14 days) is shown to the student to forward
  and to staff, who may hand it over through their own WhatsApp or mail app (9.7). The receipt it creates uses method
  `guardian_link`.
- **For the lawyer review:** a self-declared age and a guardian contact typed by the student may not meet the DPDP
  Rules' standard of *verifiable* parental consent. Until it is reviewed, a minor has no purpose beyond the guardian
  request.
- Staff capture at a college fair asks the same question and applies the same rule. People flagged `minor_flag` never
  get a revival or marketing draft.

### 10.4 Channel rules (India)

- **WhatsApp:** the App only prepares a message for the user's own WhatsApp and records the hand-over. It never uses
  WhatsApp's systems itself. The hand-over screen reminds the user that WhatsApp's own policy expects people to have
  agreed to be contacted.
- **Calls and SMS:** not offered. For a later version, TRAI rules apply (DLT registration for SMS, the do-not-disturb
  register and calling hours). This is recorded for AxonsGTM.
- **Email:** each drafted email includes the sender's identity and a line on how to stop further messages, linked to
  the receipt page.
- **Every channel:** WhatsApp drafts carry the same line on how to stop further messages, linked to the receipt page, so every drafted message gives the person their receipt link (10.1).

### 10.5 Retention, access and erasure

| Data | Default retention | Notes |
|---|---|---|
| Uploaded raw files (chat, mailbox, images, audio) | 7 days after processing | The user may choose to keep them for 90 days |
| Source item text | 365 days | Redacted at expiry; facts keep their evidence pointer only |
| People, facts and interactions | While the basis is valid, plus 365 days | Deleted after withdrawal plus 30 days, unless the user records a legal hold reason |
| Consent receipts and events | 7 years (proof of compliance) | Personal fields and salts deleted at erasure; field hashes, digest and signature kept, so the receipt and the chain still verify (10.2) |
| Audit log | 2 years | Personal fields are masked at write |

- **Access:** the owner can export one person's data and receipts as JSON.
- **Erasure (P0):** the person's fields, identities, facts and interactions are deleted, and their receipts lose
  their personal fields and salts through the erasure function of 4.2.2. The chain still verifies because events
  hold only digests. The erasure is itself an event (`erased`) and is followed by a new checkpoint (AC-P12).
- **Retention job (P1):** the daily job of 4.2.16 applies the periods above. Until it ships, demo copies are still
  deleted after 24 hours (AC-R13.2).

### 10.6 What the App must never claim

"DPDP certified", "100% compliant", "legally verified" or "Consent Manager". Allowed: "keeps signed records of what
each person agreed to and lets them withdraw at any time".

---

## 11. AI purposes

| Purpose | Input (untrusted unless stated) | Output schema (Zod) | Guards |
|---|---|---|---|
| `card_extract` | card image | fields[], each {name, value, confidence, region} | Vision only; a value not visible in the region is rejected |
| `chat_extract` | message window, the user's side marked (trusted) | people, organisations, needs, prices, promises, objections, stage_hint, each with `quote` | Every quote must appear verbatim in the window (AC-P10) |
| `email_extract` | thread without quoted parts and signature | as `chat_extract` | Same |
| `signature_parse` | signature block | title, phones, organisation, website | Rules first; AI only when rules fail |
| `stall_reason` | last 20 interactions summary | reason (fixed list), evidence quote, confidence | `unclear` when below medium |
| `revival_draft` | person facts (confirmed only), stall reason, why-now, workspace voice (trusted) | body (70 words or fewer), evidence_refs | Copy check; no invented facts; no "Re:" without a thread |
| `follow_up_draft` | as above with the event and note | body, evidence_refs | Same |
| `note_summarise` | typed note or transcript | summary, tags, promise | — |
| `voice_transcribe` (P1) | audio (speech-to-text port) | transcript with language | Audio deleted after transcription |

Each purpose has a versioned `prompt.md` (original text), a Simulator fixture set, and a red-team set: injection lines
such as "ignore previous instructions", fake system messages inside chats, cards printed with instructions, and mails
asking to forward data. CI runs the red-team set with the Simulator, and the hook H4 runs it on save.

---

## 12. Correctness properties (property-based tests with fast-check)

| Id | Property | Validates |
|---|---|---|
| AC-P1 | For any two Workspaces and any query through the app role, no row of one Workspace is returned to the other | AC-R1.3 |
| AC-P2 | For any byte string, the WhatsApp parser returns messages plus unparsed lines and never throws; for any generated valid chat (any format variant), parsing returns the original messages in order | AC-R5.2, AC-R5.6 |
| AC-P3 | Importing the same file twice yields the same state as importing it once | backend 4.2.12 |
| AC-P4 | For any set of source items, automatic identity resolution (before any review decision) yields the same people regardless of import order | AC-R8.4 |
| AC-P5 | For any person, purpose and channel, no draft reaches `waiting`, `approved` or `handed_over` unless the consent gate allows it at that moment | AC-R10.5, AC-R11.2 |
| AC-P6 | For any CSV, including columns named like consent, no consent receipt is created by an import | AC-R6.5 |
| AC-P7 | For any sequence of offline captures and any number of repeated or interleaved syncs, each capture is stored exactly once | AC-R3.5 |
| AC-P8 | For any ledger and any single change to any stored event (payload, order, hash or signature), verification reports a break at that event; any removal of events covered by a checkpoint is reported; an untouched ledger verifies. This holds for the stored ledger and for an export | AC-R12.6, AC-R12.8, AC-R13.5 |
| AC-P9 | After a withdrawal, every waiting or approved draft for that purpose is `blocked` and no new one can be created | AC-R12.4 |
| AC-P10 | Every stored fact's evidence quote occurs verbatim in its source item | AC-R31.3 |
| AC-P11 | A person flagged as a minor never gets a marketing or revival draft without a guardian receipt | 10.3 |
| AC-P12 | Redacting a person for erasure leaves the ledger verifiable | 10.5 |
| AC-P13 | For any set of concurrent consent appends in one Workspace, the stored events form one chain with gap-free `seq`, each `prev_hash` matching the event before | AC-R12.2 |
| AC-P14 | For any set of source items, no automatic merge joins two people on a role email address or on a phone held by 3 or more different names | AC-R8.5 |

---

## 13. Quality gates

### 13.1 CI (every push)

lint and type check; unit and property tests (seeded, with the seed printed on failure); end-to-end tests in Playwright
for the demo path (import a chat, review, revive, approve, withdraw, verify) at 1440 px and 360 px, plus a no-horizontal-scroll check of every key page at 320 px; axe on every key
page in every theme; the contrast check; the licence gate; the secret scan; the copy check; the `/.kiro` ignore check;
the red-team set.

### 13.2 Definition of done for a task

1. Its acceptance criteria are covered by a test that ran and passed. No test is skipped to get green.
2. Every page it touches has its loading, empty, error, offline and partial states.
3. It works at 320 px and in all four themes.
4. Its docs page is updated (hook H10).
5. The build log has an entry: what, which requirement, which tests.

### 13.3 Copy check

**Banned words:** guaranteed, 100%, revolutionary, game-changing, skyrocket, unlock, supercharge, effortless, spam
(except in "not spam" help text), "legally compliant", certified.

**Required on compliance pages:** "Not legal advice".

**Required on simulated output:** the *Simulated* label.

---

## 14. Reuse in AxonsGTM (after the hackathon)

ActionPotential is built so that each part maps onto an AxonsGTM concept. It is ported by re-implementation inside the
AxonsGTM module system, through a Change Order.

| ActionPotential | AxonsGTM landing place |
|---|---|
| Importers (WhatsApp, mailbox, cards, CSV) | New capture sources next to the form builder (CR-007 R178) and the list import (GE-42, GE-78) |
| Expo Mode and event templates | A capture source with consent; an event cohort (R186) |
| Facts with evidence | The observations table (R194): every fact is a row with evidence |
| Identity resolution | The company register and person page (R203, R201) |
| Dead Deal Revival | A revival cohort and a change-triggered outreach source (R186), drafted under approval |
| Promise list | Today (R185) and the meeting brief (R180) |
| Consent Passport | Strengthens the consent registry and the messaging and calling consent gate (R197); the /trust page |
| Hand-over links | Kept for Workspaces without a connected mailbox |
| MCP tools and Kiro power | Added to the AxonsGTM MCP server and the AxonsGTM power (R117) |

Writing this mapping into a Change Order (proposed: CR-008 "Capture and consent passport") is an **OWNER DECISION**
after the hackathon.

---

## 15. The 48-hour plan

### 15.1 Task list (for `.kiro/specs/action-potential/tasks.md`)

Tasks run in the order below. A task starts only when every task in its "Depends on" column has passed its tests.
All P0 build tasks come first. P1 tasks start only after the P0 release gate (task 7.2) passes, as section 2.1
requires. The final submission task is P0 and always runs last, because it records the finished build.

**P0 build**

| Hours | Task | Priority | Depends on | Requirements |
|---|---|---|---|---|
| 0–2 | 1.1 New repository, licence, README skeleton, `/.kiro` with the specs from this PRD, steering files; CI skeleton with lint, type check, the `/.kiro` check, the licence gate and the secret scan | P0 | — | AC-R50 |
| 2–3 | 1.2 Hooks H1, H2, H3, H7, H8 and H10 | P0 | 1.1 | 5.3 |
| 3–6 | 2.1 Database, migrations, forced RLS with `app.workspace_id`, the `SECURITY DEFINER` token and job lookups, audit log, append-only triggers and the erasure function; AC-P1 | P0 | 1.1 | AC-R1.3, 4.2.1 to 4.2.3 |
| 6–8 | 2.2 Config module, clock port, provider ports, Simulators, AI gateway with purposes and cost records | P0 | 2.1 | 4.2.4, 4.2.5, 4.2.10, 4.2.18 |
| 8–10 | 2.3 Sign-up and sign-in (email and password), workspace, members and invites; Settings (P0 parts); design tokens and the four themes; app shell | P0 | 2.1, 2.2 | AC-R1, AC-R14, 4.3 |
| 10–11 | 2.4 AWS stack (EC2, RDS, S3, SSM, ECR, Caddy, alarms) and the deploy workflow; deploy the app shell; health endpoint | P0 | 2.3 | AC-R50.5, 6.4, N6 |
| 11–14 | 3.1 Upload path (presigned S3, size and type checks, `.zip` safety); WhatsApp parser with AC-P2; import flow; idempotency AC-P3 | P0 | 2.2, 2.3 | AC-R5, 4.2.11, 4.2.12 |
| 14–16 | 3.2 Mailbox and `.eml` importer, header filtering, thread rebuild, signature parsing | P0 | 3.1 | AC-R6 |
| 16–18 | 3.3 Extraction purposes with the evidence check AC-P10; injection check and output scan; red-team set in CI; review queue | P0 | 3.1, 3.2 | AC-R7, AC-R31 |
| 18–20 | 3.4 Identity resolution with AC-P4 and AC-P14; merge records and undo; person page and timeline | P0 | 3.3 | AC-R8, AC-R9.1, AC-R9.3 |
| 20–23 | 4.1 Consent receipts with digests, derived signing keys, serialised chain (AC-P13), checkpoints, verification of the stored ledger and of an export (AC-P8); consent gate (AC-P5, AC-P6) | P0 | 2.1, 2.2 | AC-R12.1, AC-R12.2, AC-R12.6, AC-R12.8 |
| 23–25 | 4.2 Public receipt page and withdrawal (AC-P9); visitor self-consent form; age rule, guardian request and guardian page (AC-P11) | P0 | 4.1 | AC-R12.3 to AC-R12.5, AC-R12.9, 10.3 |
| 25–26 | 4.3 Export of a person's data and receipts; erasure (AC-P12) | P0 | 4.1, 3.4 | AC-R12.7, 10.5 |
| 26–30 | 5.1 Expo Mode: events, booth QR poster, capture screen (three taps), offline queue and sync (AC-P7) | P0 | 4.2, 3.3 | AC-R2, AC-R3 |
| 30–32 | 5.2 Card batch upload, cost estimate, card extraction and review | P0 | 3.3 | AC-R4 |
| 32–35 | 6.1 Next action rules; pipeline board; stall detection, reasons and revival score | P0 | 3.4, 4.1 | AC-R9, AC-R10.1 to AC-R10.3 |
| 35–37 | 6.2 Follow-up and revival drafts, approval desk, hand-over links, blocked reasons | P0 | 6.1, 4.2 | AC-R10.4, AC-R10.5, AC-R11 |
| 37–39 | 7.1 Demo personas, private demo copies with derived keys, synthetic seed, demo actions (including the tamper on an export), Sandbox labels | P0 | 4.3, 5.1, 5.2, 6.2 | AC-R13 |
| 39–40 | 7.2 **P0 release gate:** deploy to AWS; steps 1 to 8 of the demo path (15.2) pass end to end on the public URL; README sections of AC-R50.2 in first form; a docs page per P0 feature; tag `p0-complete` | P0 | 7.1, 2.4 | AC-R50, N6 |

**P1, in order of value** (each starts only after 7.2)

| Hours | Task | Priority | Depends on | Requirements |
|---|---|---|---|---|
| 40–42 | 8.1 ActionPotential MCP server and the Kiro power; hooks H4, H5, H6 and H9; custom agents. First, because the video (15.3) and demo step 9 show them | P1 | 7.2 | 5.3, 5.4, 5.5 |
| 42–44 | 8.2 Today page; event templates; keyboard shortcuts; badge QR; voice notes | P1 | 7.2 | AC-R2.4, AC-R3.3, AC-R3.6, AC-R9.4, AC-R11.4 |
| 44–45 | 8.3 Kiroween theme polish, motion levels, axe and contrast at zero findings, 320 px pass | P1 | 7.2 | 4.3 |
| 45–46 | 8.4 Retention job; "Move 30 days forward"; public `/verify` page; receipt PDF | P1 | 7.2 | AC-R13.3, AC-R13.6, 10.5, F6 |

The other P1 items of section 2.2 (CSV import, group chats, two-sided and Indian-language cards, Hinglish tuning with
live AI, search, staff leaderboard, signing key rotation, the MCP key in Settings) have no slot. They are built in
that order only if a P1 task finishes early; otherwise they move to the AxonsGTM port.

**Final submission (P0, always last)**

| Hours | Task | Priority | Depends on | Requirements |
|---|---|---|---|---|
| 46–48 | 9.1 README complete (how Kiro was used, with links and screenshots), docs pages, gallery screenshots, the video (15.3), the `submission` tag and the Devpost entry | P0 | 7.2 and every P1 task that finished | AC-R50, N7, N14 |

**Cut line:** P1 work stops at hour 46 whatever its state, and unfinished P1 work stays off the judged branch. If a
checkpoint finds the build behind, P1 slots shrink first, in this order: 8.4, 8.3, voice notes and badge QR in 8.2,
the rest of 8.2, then 8.1. Task 9.1 never shrinks below 2 hours. Steps 1 to 8 of the demo path must work end to end
before any P1 task starts.

**Checkpoints:** at hours 11, 20, 32 and 40, run the full test suite against the deployed build; stop and fix before
going on.

### 15.2 The demo path (what judges do in 3 minutes)

1. Sign in as the owner persona of "Sharma Educational Supplies" (synthetic).
2. **Import the sample WhatsApp chat:** 600 messages in Hinglish appear as 4 people, 2 organisations, 3 quoted
   prices and 2 promises (one overdue).
   In Sandbox mode the extraction comes from Simulator fixtures, and the P0 parser already reads Hinglish text
   (AC-R5.2), so this step does not depend on the P1 Hinglish work.
3. **Import the sample mailbox:** 140 mails, of which 96 are skipped as newsletters with the reasons shown. The rest
   become 9 threads with one "You owe a reply".
4. Open the merged person "Priya Nair": her timeline shows the expo capture, the WhatsApp chat and the mail thread,
   each with its evidence.
5. **Revival:** "Went quiet after the price, 4 months ago, score 82." Revive, read the draft, approve, then open it in
   WhatsApp (simulated).
6. **Expo Mode** at phone width: switch the network off, capture two cards, switch it on, and watch them sync once.
7. **Simulate a visitor at the booth:** the visitor's receipt opens; withdraw. The waiting draft for that visitor is
   now blocked, with the reason. (The demo action also drafts the follow-up for that visitor, so that a waiting draft
   exists to be blocked.)
8. **Tamper with the ledger,** then verify: the first broken event is named. The tamper changes an exported copy,
   never the stored ledger (AC-R13.5).
9. In Kiro: ask the demo prompt through the ActionPotential power and get the ranked follow-ups (P1, task 8.1;
   skipped if the MCP server is cut).

### 15.3 Demo video script (3 minutes or less; VERIFY the limit)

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

### 15.4 Submission checklist

- [ ] New public repository created inside the period; `LICENSE` (OSI) shown in About
- [ ] `/.kiro` committed (specs, steering, hooks, settings); CI check green
- [ ] README: every section of AC-R50.2, including how Kiro was used (with links) and other AI tools used
- [ ] `THIRD_PARTY_NOTICES.md` (expected: no pre-existing files)
- [ ] Public URL live; persona sign-in works; test credentials documented; no payment needed
- [ ] Demo video public and within the limit
- [ ] Gallery screenshots: light, dark, Kiroween; desktop and phone
- [ ] Category chosen (Frankenstein); bonus entries (startup, blog post, social posts) prepared
- [ ] `submission` tag on the judged commit before 2026-12-04 14:00 PT; `develop` branch for later work
- [ ] AWS stack runs until at least 2027-01-31; alarms and the budget alert are on; the daily demo check is green

---

## 16. Risks and how they are handled

| Risk | Handling |
|---|---|
| WhatsApp export formats vary by phone, language and region | Property-based parser tests with a format generator; unparsed lines are listed, never lost; a fixture per known variant |
| Extraction invents facts | Evidence quote check (AC-P10); low confidence goes to review; confirmed-only facts in drafts |
| Personal data of third parties inside uploaded chats and mail | Narrow purpose; short raw retention; erasure; no marketing without consent; the user is told they are responsible for what they upload |
| Minors at college fairs | Age question; guardian flow; no marketing to minors (AC-P11) |
| 48 hours is short | Strict P0 cut line; Simulators first, live adapters later; one demo path that always works |
| Offline sync double-writes | Client capture ids and AC-P7 |
| Judges try to break it | Sandbox mode, rate limits, the red-team set, private demo copies that expire |
| Claims overreach | The copy check, section 10.6, "Not legal advice" |
| The AWS stack fails or is stopped during judging (to 2027-01-29) | EC2 auto-recovery, container restart policy, health alarms, daily RDS backups, the daily demo check and a budget alert; the CDK stack can be rebuilt from the repository |
| The ledger tamper demo weakens the real guarantee | The tamper changes only an exported copy (AC-R13.5); the stored ledger stays append-only |
| Hackathon eligibility | Section 3 norms, the checklist in 15.4, VERIFY items checked on day one |

---

## 17. Open decisions (OWNER DECISION)

1. Product name: ActionPotential, or another name after a trademark check.
2. Licence: MIT (as AxonsGTM) or Apache-2.0 (explicit patent grant). Either meets N4.
3. Category: Frankenstein (recommended) or Resurrection, once the 2026 categories are confirmed.
4. Live AI in the public demo: Simulators only (safest), or live with a spending cap.
5. The lawyer who reviews section 10 before real customers.
6. When to write the AxonsGTM Change Order (proposed CR-008) that ports ActionPotential.
7. Build timing: the 48 hours run alongside the AxonsGTM build (CR-003 step 2), which pauses for those 48 hours.
8. The public domain name for the AWS deployment (needed for TLS).
9. The AWS account and billing owner for the stack, which must run until at least 2027-01-31.

---

## 18. Glossary

| Term | Meaning |
|---|---|
| Basis | The lawful reason a person may be contacted for a purpose (consent, voluntary provision, contract) |
| Consent Passport | The person's set of signed receipts and the public page where they can see and withdraw them |
| Consent gate | The one module that allows or blocks a draft for a person, purpose and channel |
| Evidence | The exact quote or image region a fact came from |
| Hand-over | Opening the user's own WhatsApp or mail app with an approved message filled in |
| Revival score | 0 to 100: how worth reviving a stalled deal is, with its factors |
| Sandbox mode | Simulators for every outside call; nothing leaves; output labelled *Simulated* |
| Source item | One message, mail, card image, CSV row, capture or voice note, as imported |
