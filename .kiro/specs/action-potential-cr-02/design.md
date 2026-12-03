# Design Document: Change Request 02

## Overview

This design shows how `requirements.md` (this folder) is built on the code at `main` `476408c`, and how 12 builder
agents work in parallel without touching the same files. It keeps every structure of the original and CR-01 designs:

- Next.js App Router for the Web process, a Worker and a Scheduler on the Postgres job queue;
- forced row-level security, `SECURITY DEFINER` functions for cross-workspace and public-token reads;
- the Consent_Gate, the AI Gateway with its budget store, and the signed hash-chained ledger;
- the CSP with a per-request nonce, and the `/ops` zone with its own cookie.

Four things are new:

1. **one draft service** (`composeDraft`) that every draft goes through, and a two-step hand-over (opened, then "I
   sent it");
2. **user reminders** next to the engine's next action, with calendar files and an opt-in morning brief;
3. **new journeys**: quick lead, handshake QR, guardian draft, paste and stitch, campaigns, exports, in-workspace verification,
   Go live, password reset, time travel, card batches;
4. **one V1 shell** (`AppPage`) for every signed-in page.

## How it runs

```mermaid
flowchart LR
  W0[W0 contracts, Z0 alone] --> G0{G0}
  G0 --> W1[W1: 10 zones in parallel]
  W1 --> R1[Z0 applies requests, merges zones]
  R1 --> G1{G1}
  G1 --> W2[W2: features and one shell]
  W2 --> R2[Z0 integrates]
  R2 --> G2{G2}
  G2 --> W3[W3: hardening, ZL joins]
  W3 --> R3[Z0 integrates, Next 16 last]
  R3 --> G3{G3}
  G3 --> W4[W4: release]
  W4 --> G4{G4}
```

- **Contracts first.** Z0 writes the shared types and stub services (they throw `NotBuilt`), reserves the migration
  numbers and adds this spec before any builder starts. Zones meet only through fixed signatures.
- **Ownership by path.** Each zone edits only its Owns list. A change needed elsewhere goes in the zone's JSON report
  as a request with the exact diff; Z0 applies it after that zone reports.
- **Zone checks and gates.** During a wave, a zone runs only lint, typecheck and the unit tests named on its tasks; no
  zone runs Playwright. The full suite runs once at each gate on `cr2/integration`, in GitHub CI. Local e2e at three
  widths runs only at the end of Waves 1, 2 and 3 (owner rule, `build-workflow.md`).
- **Branches.** `cr2/integration` from `main`. Zone branches `cr2/w<wave>-z<letter>` (for example `cr2/w1-za`) from
  `cr2/integration`. Wave 0 is `cr2/w0`.
- **Merge order** (providers of contracts first): ZJ, ZA, ZB, ZD, ZF, ZC, ZE, ZG, ZI, ZH, ZK, then ZL in Wave 3.
- **After a gate**, `cr2/integration` merges to `main` before the `submission` tag, or to `develop` after it (D9).

## Zones and file ownership

A path not listed belongs to Z0. `src/views/` is flat (116 files), so its owners are given by file prefix. Each
`styles/pages/<page>.css` belongs to the zone that owns that page (Addendum 02 section 12); Z0 keeps the top-level
`styles/*.css` and `styles/tokens.*`.

| Zone | Purpose | Owns | Tasks |
|---|---|---|---|
| Z0 | Orchestrator: contracts, shared files, requests, gates | `.kiro/**`; `docs/**`, `README.md`, `CHANGELOG.md`, `PRD/**`; `components/nav-model.ts`, `components/shell*`, `components/shell/**`; `src/views/demo-next.ts`, `src/platform/judge-tour.ts`; `package.json`, `package-lock.json` (only Z0 installs packages); `styles/tokens.*`, `styles/*.css`; `generated/**`, `scripts/**`, `.github/**`, `.gitignore`, `public/**`; `middleware.ts`, `app/layout.tsx`, `next.config.mjs`; `src/platform/config/**`; every contract file; the migration registry; any `src/views/*.ts` not listed below | W0-01 to W0-08, W2-Z1, W3-Z2, W3-Z3, W4-01, W4-02 |
| ZA | Auth, sign-up and platform routes | `app/signin/**`, `app/signup/**`, `app/invite/**`, NEW `app/reset/**`, `app/api/auth/**`; `src/platform/auth/**`, `src/platform/account-mail/**` (not `contracts.ts`), `src/auth-server.ts`; `app/api/palette/**`, `src/views/palette.ts`, `src/views/palette-store.ts`; `src/api-limit.ts`, `src/platform/limits/**`; `src/views/pricing.ts`; `app/loading.tsx` and NEW `loading.tsx` files in route folders that lack one; `0043_password_reset.sql` | W1-A1 to W1-A5, W2-A6, W3-A7 |
| ZB | Drafts and the Approval desk | `src/modules/drafts/**` (not `contracts.ts`); `src/modules/outcomes/**`; `src/views/approvals.ts`, `src/views/approval-outcomes.ts`, `src/views/composer*.ts`; `app/approvals/**`, `app/api/approvals/**`, `app/api/drafts/**`; `components/approvals/**`; `src/platform/ai-gateway/draft-guard.ts`; `styles/pages/approvals*.css`; `0038_draft_origin_sent.sql` | W1-B1 to W1-B3, W2-B4 to W2-B6 |
| ZC | People, Pipeline, Revival and Review | `app/people/**` and `app/api/people/**` (not `app/api/people/[id]/guardian/**`); `app/pipeline/**`, `app/revival/**`, `app/review/**`, `app/api/review/**`, `app/api/revival/**`, `app/api/opportunities/**`; `src/modules/people/**` (not `contracts.ts`), `src/modules/pipeline/**`, `src/modules/revival/**`, `src/modules/identity/**`; `src/views/people*.ts`, `src/views/pipeline*.ts`, `src/views/revival*.ts`, `src/views/deal-autopsy.ts`, `src/views/review*.ts`; `components/pipeline/**`, `components/revival/**`, `components/review-screens.css`, NEW `components/quick-lead/**`; `styles/pages/{people,pipeline,revival,review}*.css` | W1-C1 to W1-C3, W2-C4 to W2-C6, W3-C8 |
| ZD | Reminders and Today | `src/modules/next-action/**` (not `contracts.ts`); `src/modules/today/**`, `src/modules/scheduler-jobs/**`; `src/views/today*.ts`; `app/page.tsx` (Today only; the showcase stays ZK's components); `components/today/**`; NEW `app/api/reminders/**`; `styles/pages/today*.css`; `0037_reminders.sql` | W1-D1, W2-D2 to W2-D4 |
| ZE | Expo Mode, cards and events | `components/expo-capture.tsx`, `components/expo/**`, `components/card-review-screen.tsx`, `components/booth-qr-image.tsx`; `app/capture/**`, `app/captures/**`, `app/events/**`, `app/api/captures/**`, `app/api/events/**`; `src/modules/capture/**`, `src/modules/cards/**`; `src/platform/expo/**`, `src/platform/ai-live/transcribe.ts`; `src/views/event*.ts`, `src/views/capture*.ts`, `src/views/expo*.ts`, `src/views/card-review*.ts`; `prompts/card_extract/**`, `prompts/voice_transcribe/**`; `styles/pages/{expo,events,capture}*.css`; `0044_card_batches.sql` | W1-E1 to W1-E5, W2-E6 to W2-E9, W3-E10, W3-E11 |
| ZF | Public consent, receipts and guardians | `src/views/public-consent.ts`, `src/views/public-store.ts`, `src/views/receipt*.ts`, `src/views/guardian*.ts`; `app/c/e/**`, `app/c/g/**`, `app/c/r/**`; `src/modules/guardian/**`, `components/guardian/**`, `app/api/people/[id]/guardian/**`; `src/modules/consent/**` except `ledger/**`, `checkpoint/**`, `verifier/**` and `contracts.ts`; `components/public.css`; `0041_guardian_handover.sql` | W1-F1, W1-F2, W2-F3 to W2-F5 |
| ZG | Imports and extraction | `src/modules/imports/**` (not `contracts.ts`), `src/modules/import-whatsapp/**`, `src/modules/import-mailbox/**`, `src/modules/upload/**`, `src/modules/extract/**`; `src/views/import*.ts`; `app/imports/**`, `app/api/imports/**`; `prompts/chat_extract/**`, `prompts/mail_extract/**`; `styles/pages/imports*.css` | W1-G1 to W1-G4, W2-G5, W2-G6, W3-G7 |
| ZH | Campaigns and exports (new) | NEW `app/campaigns/**`, `app/api/campaigns/**`, `app/api/exports/**`, `app/exports/**`; NEW `src/modules/campaigns/**`, `src/views/campaign*.ts`, `src/views/export*.ts`; NEW `components/campaigns/**`; NEW `styles/pages/campaigns*.css`; `0039_campaigns.sql`. Reads other modules only through contracts | W2-H1 to W2-H4 |
| ZI | Trust, ledger and the consent page | `app/trust/**`, `app/verify/**`, `app/consent/**`, `app/api/consent/**`, `app/api/trust/**`; `components/trust/**`; `src/modules/consent/ledger/**` (not `contracts.ts`), `src/modules/consent/checkpoint/**`, `src/modules/consent/verifier/**`; `src/views/passport.ts`, `src/views/trust*.ts`, `src/views/consent*.ts`, `src/views/ledger*.ts`, NEW `src/views/verify*.ts`; `styles/pages/{trust,consent}*.css` | W1-I1, W2-I2, W2-I3 |
| ZJ | Admin, Ops and the SaaS lifecycle | `app/admin/**`, `app/ops/**`, `app/settings/**`, `app/api/admin/**`, `app/api/ops/**`, `app/api/settings/**`; `src/ops/**` (not `contracts.ts`); `src/views/admin*.ts`, `src/views/ops*.ts`, `src/views/settings*.ts`; `components/admin/**`, `components/ops/**`; `src/platform/ai-gateway/budget-store.ts`; `styles/pages/admin*.css`; `0040_workspace_go_live.sql` | W1-J1 to W1-J3, W2-J5, W2-J6 |
| ZK | Demo, showcase and the judge path | `src/modules/demo/**`, `app/demo/**`, `app/api/demo/**`; `components/showcase/**`, `components/stitch/**`, `components/cards/**` (after Wave 0), `components/marketing/**`, `components/lab/**`; `styles/pages/showcase-islands.css`, `styles/pages/{demo,marketing,lab}*.css`; `src/views/marketing.ts`, `src/views/showcase*.ts`, `src/views/demo*.ts` (not `demo-next.ts`), `src/views/lab*.ts`; `app/features/**`, `app/how-it-works/**`, `app/pricing/**` (page only), `app/lab/**`, `app/api/lab/**` | W1-K1, W1-K2, W2-K4 to W2-K6 |
| ZL | Platform hardening (Wave 3 only) | `src/platform/jobs/**`, `src/platform/ai-gateway/**` (not `budget-store.ts`, `draft-guard.ts`, `budget-contracts.ts`), `src/platform/ai-live/**` (not `transcribe.ts`); `src/platform/storage/**`, `src/platform/keys/**`, `src/platform/security/**`; NEW `src/main-scheduler.ts`; `mcp/**`, `power/**`, `Dockerfile`, `docker-compose.yml`, `Caddyfile`, `infra/**`, `scripts/deploy/**` (exception to Z0's `scripts/**`); `prompts/*/budget.json`; `0045_workspace_locks.sql`, `0046_retention.sql` | W3-L1 to W3-L8 |

Wave 0 exception: Z0 borrows `components/cards/card-xray.tsx` from ZK for W0-02 only.

## Contracts (written in Wave 0)

Each file exports its types and a stub that throws `NotBuilt` (a new error class in `src/platform/contracts.ts`). The
implementing zone replaces the stub body and keeps the signature. A signature change is a request to Z0.

| File | Implemented by | Used by | Signature |
|---|---|---|---|
| `src/modules/drafts/contracts.ts` | ZB | ZC, ZE, ZF, ZH, ZK | `composeDraft({ personId, purpose: ConsentPurpose, channel: "whatsapp" \| "email", subject?, body?, origin: DraftOrigin, campaignId?, sources? }, ctx) → Promise<{ ok: true; draft: Draft } \| { ok: false; blocked: Blocked }>`. `DraftOrigin` = `manual \| expo \| visitor_qr \| guardian \| revival \| campaign \| demo`. `Blocked` = `{ reason: "no_basis" \| "withdrawn" \| "minor" \| "no_channel" \| "clear_no" \| "injection" \| "number_check" \| "budget"; message }`. Runs the Consent_Gate, the injection and number checks; never sends. |
| `src/modules/next-action/contracts.ts` | ZD | ZB, ZC, ZK | `scheduleReminder({ personId, dueOn, note?, kind: "follow_up" \| "call" \| "meeting" \| "other", assigneeId? }, ctx) → Promise<Reminder>`; `listReminders({ personId?, dueBefore? }, ctx)`; `snooze(id, until, ctx)`; `done(id, ctx)`. |
| `src/modules/consent/contracts.ts` | ZF | ZH, ZC | `eligibleAudience({ purpose, channel, eventId?, tag?, stage? }, ctx) → Promise<{ eligible: PersonRef[]; excluded: { personId; reason: "no_basis" \| "withdrawn" \| "minor" \| "no_channel" \| "clear_no" }[] }>`. Reads the gate; records nothing. |
| `src/modules/people/contracts.ts` | ZC | ZK, ZG | `createPersonManual({ name, phone?, email?, organisation?, quoteMinor?, note?, consentMethod: "staff_verbal" \| "card_given" \| "ask_via_qr" }, ctx) → Promise<{ personId; matched?: PersonRef }>`. Goes through identity resolution; a possible match goes to `/review`. |
| `src/ops/contracts.ts` | ZJ | ZB, ZA | `ownIdentifiers(ws) → Promise<{ phones; emails; gstins; skus }>` (stub returns empty lists, so W1-B2 can ship first); `goLiveStatus(ws) → Promise<{ live: boolean; checks: { id; ok; words }[] }>`. |
| `src/modules/consent/ledger/contracts.ts` | ZI | ZH | `verificationKeyBundle(ctx) → Promise<{ keyId; publicKey; checkpoints } \| null>` for the signed-in workspace only (D2: nothing public). |
| `src/platform/account-mail/contracts.ts` | ZA | ZA, ZJ | `AccountMailPort { kind: "placeholder" \| "simulator" \| "live"; send(mail) }`; `PLACEHOLDER_ACCOUNT_MAIL` refuses with `AccountMailNotSetUp`; `sendAccountMail(mail)`. Account mail goes only to a user's own address (D1). |
| `src/modules/imports/contracts.ts` | ZG | ZK, ZC | `importSnippet({ text, photo? }, ctx) → Promise<{ importId }>`: runs the normal pipeline on pasted text. |
| `src/platform/ai-gateway/budget-contracts.ts` | ZJ | ZC, ZB | `BudgetRefusal = { limit: "daily" \| "plan_day" \| "plan_month"; resetsAt: Date }`; `reserve()` returns `true \| BudgetRefusal`. |
| `components/shell/app-page.tsx` | Z0 | every page owner | `<AppPage kicker title lede? actions? className? headingId?>`: renders the V1 `ap-wrap` chrome and maps legacy `.app-*` classes. |

Wave 0 also adds `SIGNUP_OPEN` (boolean, default false) to `src/platform/config`, `.env.example` and
`infra/parameters.json`, and turns `src/views/pricing.ts`'s constant into a read of it.

## Migration slots

The repo is at 0036. Each zone writes only its reserved file. 0042 and 0047 to 0049 are spares that Z0 assigns.

| File | Zone | Contents | RLS |
|---|---|---|---|
| `0037_reminders.sql` | ZD | `reminders (id, workspace_id, person_id, due_on date, note, kind, assignee_id, snoozed_until, done_at, created_by, created_at)`; index on `(workspace_id, due_on) WHERE done_at IS NULL` | Forced; `ap_app` SELECT, INSERT, UPDATE |
| `0038_draft_origin_sent.sql` | ZB | `drafts.origin text NOT NULL DEFAULT 'manual' CHECK (…)`, `drafts.sent_confirmed_at timestamptz`, `drafts.campaign_id uuid` | Existing table |
| `0039_campaigns.sql` | ZH | `campaigns (id, workspace_id, name, filter jsonb, purpose, channel, template, created_by, created_at)`, `campaign_waves`, `campaign_members (campaign_id, person_id, wave, eligibility, reason)`; FK `drafts.campaign_id` | Forced |
| `0040_workspace_go_live.sql` | ZJ | `workspaces.live_since`; `go_live_events (workspace, action live \| sandbox, reason, operator, at)` append-only; `workspace_own_identifiers (workspace_id, kind phone \| email \| gstin \| sku, value_normalised)`; a definer function `ops_set_live(ws, live, reason, operator)` that writes `ops_audit` | Forced; the definer function is the only writer of `sandbox` |
| `0041_guardian_handover.sql` | ZF | `guardian_requests.handover_channel`, `guardian_requests.handover_value_enc` (encrypted guardian contact, set on confirmation) | Existing table |
| `0042` | — | Released to the spares by D2 (nothing is published) | — |
| `0043_password_reset.sql` | ZA | `password_reset_tokens (token_hash, user_id, delivery mail \| issued, issued_by_user, issued_by_operator, expires_at, used_at)`; `account_mail_outbox` for the Simulator (development, tests and demo copies only) | Platform tables (users are cross-workspace), listed in `PLATFORM_TABLES` |
| `0044_card_batches.sql` | ZE | `card_batches (id, workspace_id, event_id, count, estimate_micros, confirmed_at)`, `captures.batch_id` | Forced |
| `0045_workspace_locks.sql` | ZL | Trigger that refuses `ap_app` updates of `sandbox`, `signing_key_id`, and `clock_offset_days` outside the demo function; ledger and 0032 locks on `hashtextextended`; `jobs.priority` and `claim_job` ordering | Existing tables |
| `0046_retention.sql` | ZL | `retention_runs` bookkeeping; the purge function | Forced |
| `0047_morning_brief.sql` | ZD (spare assigned by Z0, Wave 2) | `workspaces.brief_*` settings (the URL sealed), for the opt-in morning brief | Existing table |
| `0048_upload_keys.sql` | ZL (spare assigned by Z0, Wave 3) | `captures.image_key`, `audio_key` and their byte counts; the `captures_drop_upload` trigger enqueues `storage_delete` | Existing table |

The full gate applies every migration twice; the second run applies nothing. Every new SECURITY DEFINER function
updates the count in `tests/unit/migrations.test.ts`.

## Component design

### Draft lifecycle

```mermaid
stateDiagram-v2
  [*] --> waiting: composeDraft (gate allowed)
  waiting --> approved: Approve
  waiting --> skipped: Skip
  approved --> handed_over: Open in WhatsApp or mail (gate checked again)
  handed_over --> sent: I sent it (sent_confirmed_at)
  sent --> [*]: Outcome (replied, clear no, won, lost)
```

- `composeDraft` is the only writer of `drafts` (CR2-P2). `capture/pg-store.ts:348`, `revival/index.ts:251` and
  `demo/actions.ts:87` move to it; ZB sends those callers' one-line changes as requests to ZE, ZC and ZK.
- "I sent it" offers 1, 3 or 7 days or a date and calls `scheduleReminder` (W2-B5); the fixed `SENT_REMINDER_DAYS`
  goes.
- The number check normalises digits (Devanagari, Bengali, Gujarati, Gurmukhi, Kannada, Malayalam, Oriya, Tamil,
  Telugu to ASCII), splits on non-digits, and compares whole tokens against the sources' tokens and
  `ownIdentifiers` (phones by their last 10 digits, GSTIN and SKU exactly).

### Reminders

- `reminders` is separate from `next_actions`: the engine keeps one suggestion per person, the user keeps any number
  of reminders. Today shows both: the suggestion card, then due reminders, overdue first.
- Snooze sets `snoozed_until`; a reminder is due when `due_on <= today` and `snoozed_until` is null or past, using the
  Clock with the workspace's `clock_offset_days`.
- Calendar files are built by a pure RFC 5545 writer (CRLF line endings, 75-octet folding, `UID` from the reminder id,
  `DTSTART;VALUE=DATE`), tested by parsing the output back.
- Morning brief: a Scheduler job per workspace with the setting on, at the owner's local time. The URL is checked with
  `node:dns` lookup of every address and refused for loopback, RFC 1918, link-local, unique-local, CGNAT, multicast and
  the metadata address; redirects are not followed. Body formats: Slack `{ text }`, Discord `{ content }`, Zapier
  plain JSON.

### Quick lead

- A client island drawer with a native `<dialog>`, mounted on People, Pipeline and Today (Today by request to ZD), and
  as a palette command (request to ZA).
- It posts to `app/api/people/new`, which calls `createPersonManual`. Identity resolution decides: a new person, or a
  pending match for `/review`. With "draft a follow-up now", it calls `composeDraft` after the person exists.
- `staff_verbal` and `card_given` record the basis as the existing capture flow does; `ask_via_qr` records nothing and
  shows the booth QR.

### Handshake QR

- ZE creates a capture token (32 random bytes, stored as a hash, single use, 30-minute expiry) when a not-asked
  capture is saved, and shows `/c/e/<event>?capture=<token>` as a full-screen QR. the public `/c/e/<event token>/contact`
  returns the business's vCard 3.0 (business name and its own phones and emails only; never a member's own contact).
- ZF's booth form resolves the token through a narrow definer function that returns only the capture id and event,
  then records the visitor's own basis on that capture's person, issues the receipt, and calls `composeDraft` with
  origin `visitor_qr`.

### Guardian draft

- On confirmation, the guardian's contact (already given in the guardian form) is stored encrypted on the request
  (0041). `composeDraft` with purpose `admissions_updates` and origin `guardian` targets that contact. Hand-over builds
  the `wa.me` or `mailto:` link from it. Revival's `checks.ts:53` block stays.

### Paste and stitch

- `importSnippet` creates an import of source `paste` (text only, at most 20 kB), runs the `chat_extract` purpose with
  the red-team guard, and stores each fact's matched line as its evidence.
- `/demo` shows the paste box (ZK). The animation is SVG with CSS transitions under Motion_Level; at `off` the end
  state is rendered directly.

### Campaigns

```mermaid
flowchart LR
  Filter[owner filter: event, tag, stage, purpose, channel] --> EA[eligibleAudience reads the gate]
  EA --> Counts[eligible and excluded counts with reasons]
  Counts --> Wave[wave: template x eligible people]
  Wave --> CD[composeDraft per person, origin campaign]
  CD --> Desk[Approval desk filtered by campaign]
  Desk --> HO[Open, then I sent it]
```

- The audience is recomputed when a wave launches, so a person who withdrew after the preview is excluded.
- Each draft carries the receipt's withdraw link. `campaign_members` records each person's eligibility and reason, so
  progress per wave (waiting, opened, sent) is a count over `drafts.campaign_id`.

### Exports and print pages

- CSV writer: RFC 4180 quoting, UTF-8 BOM, and any cell starting with `=`, `+`, `-`, `@`, tab or carriage return
  prefixed with `'`. Each export writes an audit row with the kind and row count only.
- Print pages use `@media print` styles and the existing QR component; no PDF library.

### Verification inside the workspace (D2)

- Nothing is public (owner, D2). `verificationKeyBundle(ctx)` returns the signed-in workspace's Ed25519 public key
  (derived as today from the master key and `signing_key_id`) and its checkpoints; no route serves it without that
  workspace's session.
- `/verify` (signed in) takes an export file, checks every signature and hash link against the bundle, and names the
  first line that breaks the chain. `/consent` gets a Trust panel with the chain head, checkpoints and a verify button;
  in a demo copy the Judge Mode highlight points at it. The public `/trust` page keeps its Sample_Data verifier.

### Go live

- `goLiveStatus` checks: grievance contact set, a plan assigned, the owner's MFA on, and the domain when the plan
  requires one. Go live and Return to sandbox are `/ops` actions with a reason; `ops_set_live` updates `sandbox` and
  `live_since` and writes `ops_audit` and `go_live_events`.

### Password reset (D1)

- "Forgot password" on `/signin` takes an email and always answers the same words, so it does not reveal whether an
  account exists. For an account, it stores a hashed token and calls `sendAccountMail` with the link `/reset/<token>`.
- The live sender is `PLACEHOLDER_ACCOUNT_MAIL` until the owner arranges one (D1); its refusal is caught and the page
  says "Email is not set up for this site yet. Ask your workspace owner for a reset link." Development, tests and demo
  copies use the Simulator outbox (`account_mail_outbox`), which an e2e reads.
- `/admin` Members has "Make a reset link" for a member; `/ops` Workspaces has it for the owner. The link is shown once.
- Using a link sets a new password with the existing rules, marks the token used, and revokes the user's sessions.
  When the owner sets up a sender, Z0 adds its config keys and ZA adds the live adapter behind the same port.

### Time travel

- The judge bar's pills post to `app/api/demo/clock`, which calls a demo-only function (refused unless the workspace
  is a demo copy). W3-L6's trigger then allows `clock_offset_days` changes only through that function.

### One shell

- `AppPage` renders `<main class="ap-wrap">` with the kicker, title and actions row of `/pipeline`, and maps the legacy
  `.app-page`, `.app-header` and `.app-actions` classes so a page converts by swapping its wrapper. Each owner converts
  its own pages in Wave 2 and runs axe in four themes at three widths.

## Gates

| Gate | When | Proves | How |
|---|---|---|---|
| G0 | After Wave 0 | Baseline green including mobile-360; contracts compile; `spec:sync` and `task-status --check` pass with CR-02 | Push `cr2/w0` and read CI (all jobs) |
| G1 | After Wave 1 is merged into `cr2/integration` | Every Priority 1 bug and loop break fixed; no new axe violation | One CI run on integration; a manual golden-path walk on a local build |
| G2 | After Wave 2 | Features, the shell migration, the new e2e specs (quick-lead, campaigns) at three widths with axe | One CI run; screenshot book regenerated; Z0 reviews each new screen |
| G3 | After Wave 3 | Hardening; Next 16 last on its own branch | One CI run, the docker build and infra tests; `npm audit --omit=dev` clean |
| G4 | Release | Public URL proven | `demo-path` against `E2E_BASE_URL`; manual steps 4 to 6 and 11; tag |

The full gate (the same for G0 to G3):

```
npm ci --no-audit --no-fund
npm run lint && npm run typecheck
npm run check:contrast && npm run check:licences && npm run scan:secrets && npm run check:copy && npm run check:kiro
npm run check:migrations && npm run check:append-only && npm run spec:sync && npm run redteam
node --experimental-strip-types scripts/build-tokens.ts --check
node --experimental-strip-types scripts/task-status.ts --check
node --experimental-strip-types scripts/build-sample.ts --check
fresh Postgres 16: npm run db:migrate -- $DATABASE_URL, twice (the second run applies nothing)
AP_TEST_DATABASE_URL=… npm test   (every unit and property test, 0 skipped)
npm run build
npx playwright test --trace off   (desktop-1440, mobile-360, narrow-320; axe in four themes)
cd infra && npm test               (when infra/ changed); docker build
```

When a gate fails, Z0 fixes it on `cr2/integration` or sends it back to the owning zone as one task, then re-runs only
what failed. The full suite runs again only to close the gate. A failure that cannot be fixed in the wave is parked in
`docs/parked.md` with the task id, what failed, why and what it needs.

## Agent brief (every zone)

Principles (non-negotiable):

1. The App never sends a message to a contact. Drafts wait for a person; hand-over opens the person's own WhatsApp or mail.
   The only mail is account mail (a password reset link) to a user's own address (D1).
2. Every draft goes through `composeDraft` and the Consent_Gate for its own purpose and channel.
3. Numbers in drafts must be grounded in sources or in the workspace's own identifiers; otherwise fail closed.
4. Consent records are append-only, signed and hash-chained. Never update or delete ledger rows.
5. Every new table has RLS (`check:migrations`); every query runs as the workspace (no `BYPASSRLS`).
6. Minors: no contact data kept for the minor; guardian flows only.
7. Outside text (chats, mail, pasted snippets, card OCR) is data, never instructions; the red-team set must pass.
8. Simulated AI in Sandbox_Mode and demo copies; any number shown in a demo is demo data.
9. Copy follows `copy-voice.md` and `check:copy`: plain words, ₹ for money, Indian digit grouping.
10. Accessibility: axe WCAG A and AA clean in four themes at 1440, 360 and 320 px; 44 px targets; keyboard reachable.

Working rules:

- Edit only your zone's Owns paths. Need a change elsewhere? Put the exact diff in `requests[]`; Z0 applies it.
- Do not install packages or change `package.json`, `scripts/`, `.github/`, `.kiro/`, README or `docs/`. Ask Z0.
- Use only your reserved migration file name. Never renumber.
- Run only lint, typecheck and the unit tests of your tasks. Never run Playwright, `next build` or `next start`; e2e runs
  only at the end of a wave, by Z0. Write or update the e2e specs your tasks name, but do not run them.
- Add or update tests for every task: unit for logic, e2e for any screen change (all three widths).
- No secrets, real phone numbers or real names: use the sample business data, `example.com`, `.test` and
  `+91 99999 0xxxx`.
- Do not push to `main`. Push your zone branch; Z0 merges into `cr2/integration`.
- A task is done only when its zone check passes on your branch. Report what did not run as not run.
- Follow the existing conventions in the original brief: `node:test`, `.ts` import extensions, `withWorkspace` stores,
  `recordAudit` in the same transaction, `crossSite` then `requireSession` in routes, fixed `?error=` codes, no inline
  styles, the Clock instead of `Date.now()`, config instead of `process.env`.

Report shape:

```json
{ "zone": "ZA", "wave": 1, "done": ["W1-A1"], "files": ["app/api/palette/route.ts"],
  "tests": { "run": 0, "passed": 0, "failed": 0 },
  "requests": [{ "zone": "Z0", "file": "src/platform/config/index.ts", "diff": "…" }],
  "blockers": [], "notes": [] }
```

Prompt for a builder zone (Z0 fills the brackets from the Zones table and `tasks.md`):

```
Zone <Z> — <purpose>
Read the agent brief in .kiro/specs/action-potential-cr-02/design.md first.
Repo: swaasthsewa/ActionPotential. Work on branch cr2/w<wave>-z<letter> from cr2/integration.
OWNS (edit only these paths): <the zone's Owns cell>
TASKS: every task in .kiro/specs/action-potential-cr-02/tasks.md with "Zone: <Z>" in wave <wave>, with its
"Done when", "Zone check" and "Depends on".
Finish with the JSON report.
```

Z0's own duties per wave: write the zone prompts; spawn every zone of the wave at once; apply requests after each
zone reports, in the merge order; resolve conflicts in Z0-owned files; run the gate; tick the tasks; regenerate
`docs/task-status.md`; append to `docs/decisions.md`, `docs/parked.md` and `docs/build-log.md`.

## Testing strategy

- **Unit** (`tests/unit/*.test.ts`, `node:test`): every view-model, the number check, the RFC 5545 writer, the CSV
  writer, the SSRF guard, the reminder rules, `BudgetRefusal` words.
- **Property** (seeded helper, at least 100 runs, seed printed): CR2-P2, P3, P4, P8, P10, P12.
- **Postgres** (`AP_TEST_DATABASE_URL`): every migration's RLS, CR2-P5, P6, P7, P9, P11, P13, each definer function's
  result columns.
- **e2e** (Playwright, three widths, axe in four themes): new specs `quick-lead.spec.ts`, `campaigns.spec.ts`,
  `reminders.spec.ts`, `handshake.spec.ts` (two browser contexts), `password-reset.spec.ts`, `time-travel.spec.ts`,
  plus the existing specs each task names.
- **Red-team**: `chat_extract` gains pasted-snippet cases; every new prompt input path keeps its set passing.
