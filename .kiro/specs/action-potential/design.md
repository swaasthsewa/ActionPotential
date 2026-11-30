# Design Document

## Overview

ActionPotential turns conversations an Indian business has already had (expo captures, WhatsApp
chat exports, mailbox exports) into one consented pipeline, and proves with signed, chained
records that each person agreed to be contacted. It drafts one-to-one follow-ups and revivals for
a person to approve and never sends a message itself. It is built in 48 hours, entirely in Kiro, in
a new public repository, for Kiroween 2026.

This design is the single source for how the App is built. It takes its scope, ids and tags from
`requirements.md` in this folder, and its standards from PRD 1.1
(`PRD/ActionPotential-prd.md`, sections 4, 5, 6, 7, 9, 10, 11, 12 and 13). No other PRD copy is
used.

### Golden Path tags on the design

Every design element below carries exactly one tag, matching the requirement it serves
(AC-R15.4):

- **[GP] Golden Path.** Part of the smallest complete product judges run end to end on the public
  AWS URL, plus everything that shows how Kiro was used. **Every [GP] element depends only on other
  [GP] elements.**
- **[Post-GP].** Built only after the whole golden path passes its release gate (AC-R46.13), in the
  Post-GP backlog order of `requirements.md`. Each [Post-GP] element names its [GP] dependencies.

Where a [GP] choice exists so that a [Post-GP] feature can be added later **without a data
migration or a change to [GP] callers**, this is called out as a **seam**. The four seams are:

1. **Receipt digest seam** (§Data Models, §Consent). The receipt digest is computed over salted
   per-field hashes from the start, so erasure (AC-R40, [Post-GP]) can null personal columns later
   and every receipt and the chain still verify. No digest-format migration.
2. **Clock-offset seam** (§Components, Clock). The Clock takes the Workspace as context on the
   golden path and returns `system_time + workspace.clock_offset_days`. On the golden path the
   offset is always 0; "Move 30 days forward" (AC-R13.6, [Post-GP]) only starts writing a non-zero
   offset. No change to any Clock caller.
3. **Checkpoint seam** (§Data Models). The `ledger_checkpoints` table and the `seq`/`prev_hash`
   chain shape exist on the golden path; the hourly checkpoint job and the append-only trigger on
   `ledger_checkpoints` (AC-R12.8, [Post-GP]) are added later with no schema change to
   `consent_events`.
4. **Fixed receipt field set seam** (§Data Models). The receipt column set, including `guardian`,
   `field_hashes` and `field_salts`, is fixed on the golden path (AC-R37.12), so the guardian flow
   (AC-R38, [Post-GP]) and erasure write into existing columns.

### Design goals

- One shared pipeline behind every importer (PRD 6.1): parse to source items, extract with
  evidence, review, resolve identities, basis check, score and next action, draft, hand over.
- Consent is a first-class signed object, not a column.
- Secure and tenant-isolated by default: forced row-level security, append-only consent and audit,
  outside text treated as data.
- Runs with Simulators so the public demo contacts no real person.
- Structured so the Kiro showcase work and every [GP] component sequence before any [Post-GP] task.

## Architecture

### Processes (AC-R32.3) [GP]

```
                             ┌──────────────────────────────────────────────┐
         Browser  ──HTTPS──▶ │ Caddy (TLS, HTTP→HTTPS, security headers pass) │
  (Expo Mode PWA,            └───────────────┬──────────────────────────────┘
   public consent pages)                     │
                         ┌───────────────────┼───────────────────┬───────────────────┐
                         ▼                    ▼                   ▼                   ▼
                   ┌───────────┐       ┌───────────┐       ┌────────────┐      ┌────────────┐
                   │   Web     │       │  Worker   │       │ Scheduler  │      │ MCP_Server │
                   │ (Next.js) │       │ (jobs)    │       │ (enqueues) │      │  (P1 [GP]) │
                   └─────┬─────┘       └─────┬─────┘       └─────┬──────┘      └─────┬──────┘
                         │   app role (RLS, no BYPASSRLS)        │                   │
                         └───────────────┬──────────────────────┴───────────────────┘
                                         ▼
                    ┌────────────────────────────┐        ┌─────────────────────┐
                    │ Amazon RDS PostgreSQL 16    │        │ Private S3 bucket    │
                    │ forced RLS, append-only     │        │ presigned URLs only  │
                    │ triggers, job queue         │        │ 7-day lifecycle      │
                    └────────────────────────────┘        └─────────────────────┘
```

| Process | Runs | Tag | Notes |
|---|---|---|---|
| **Web** | Next.js App Router: signed-in pages, API routes, public consent/receipt pages | [GP] | Stateless; one transaction per request sets `app.workspace_id` |
| **Worker** | Import parsing, extraction, resolution, scoring, drafting, (retention [Post-GP]) | [GP] | Postgres job queue; idempotent jobs; retry with backoff |
| **Scheduler** | Daily stall detection + revival scoring; hourly demo-copy deletion; (hourly checkpoint, daily retention [Post-GP]) | [GP] | Own container; enqueues jobs only |
| **MCP_Server** | ActionPotential's own MCP tools | [GP] (P1) | Calls the same module actions as the UI, never the DB directly |

All four connect to Postgres as the **app role** (no `BYPASSRLS`, owns no table). The Scheduler
never touches rows directly; it only enqueues jobs the Worker runs (AC-R32.6).

### Shared pipeline (AC-R32.5) [GP]

```
 Source            Importer              Shared pipeline (Worker jobs)
 ─────────────     ────────────────      ──────────────────────────────────────────────────────
 Expo capture  ─┐
 Card photos   ─┤  parse → source items → extract (AI purpose, evidence, confidence)
 WhatsApp .txt ─┤                       → review queue (low confidence, conflicts, flagged)
 Mailbox .mbox ─┤                       → resolve identities (merge people and organisations)
 CRM .csv [PGP] ┘                       → basis check (Consent Passport)
                                        → score + next action (follow_up, revive, nurture, no_contact)
                                        → draft (for approval) → hand over (user's own app)
```

Each importer is the only source-specific step; everything after `source_items` is shared. This is
why **card extraction is promoted to [GP]** (AC-R4.3): Expo Mode runs the same extract step after a
capture syncs.

### Request and job tenancy flow (AC-R25) [GP]

1. **Signed-in request.** Auth resolves `user → member → workspace_id`. The request opens a
   transaction, `SET LOCAL app.workspace_id = $wsid`, and runs under RLS.
2. **Public token route** (visitor form, receipt, withdrawal, guardian [Post-GP], invite
   [Post-GP]). The route hashes the token and calls one narrow `SECURITY DEFINER` function
   `resolve_public_token(token_hash, kind)` that returns only `{workspace_id, target_id}` (or
   nothing). The route then sets `app.workspace_id` and continues under RLS.
3. **Worker job.** The Worker claims a job through `SECURITY DEFINER` `claim_job()` that returns the
   job with its `workspace_id`; the Worker sets `app.workspace_id` for the job transaction and runs
   under RLS.

The `SECURITY DEFINER` functions are the only code that reads across the tenant boundary, and each
returns the minimum needed. This keeps AC-P1 (tenant isolation) provable while still serving public
links and background jobs.

## Components and Interfaces

All signatures are TypeScript. Every input boundary is parsed by a Zod schema (AC-R33.3); schemas
live beside the module. "Port" means a typed interface with a live adapter and a Simulator
(AC-R28.1a).

### Platform: Config, Clock, secrets, keys

```ts
// src/platform/config  [GP] — the only reader of process.env (lint-enforced, AC-R27.1)
interface Config {
  get<K extends keyof EnvShape>(key: K): EnvShape[K];
}

// src/platform/clock  [GP] — the one time source (AC-R27.7, AC-R27.8). CLOCK-OFFSET SEAM.
interface Clock {
  // Returns system time plus the workspace's clock_offset_days (0 on the golden path).
  now(ctx: WorkspaceContext): Date;
}
```

The Clock takes `WorkspaceContext` from day one. Production returns `systemNow()` plus
`workspace.clock_offset_days`, which is 0 for every non-demo workspace and every demo copy until
"Move 30 days forward" (AC-R13.6, [Post-GP]) sets it. A lint rule blocks `Date.now()` / `new Date()`
outside the clock module, so no caller changes when time travel ships.

```ts
// src/platform/keys  [GP] — HKDF key derivation + Ed25519 (AC-R27.5)
interface KeyService {
  // Ed25519 private key derived from the consent master key (env only) and the workspace key id.
  signingKey(workspaceId: string, signingKeyId: string): Ed25519PrivateKey;
  publicKey(workspaceId: string, signingKeyId: string): Ed25519PublicKey;
}
```

Derivation (Node `crypto`): `seed = hkdfSync('sha256', masterKey, salt=workspaceId,
info=signingKeyId, 32)`; the 32-byte seed becomes an Ed25519 key via a PKCS#8 wrapper passed to
`crypto.createPrivateKey`. The master key lives only in the environment (AC-R27.3); a demo copy gets
its own `signing_key_id`, so it has its own derived key with no new secret (AC-R27.6). Signing-key
rotation (AC-R14.3, [Post-GP]) adds a new `signing_key_id`; verification still derives the old key,
so earlier receipts verify.

### Platform: provider ports and Simulators (AC-R28.1) [GP]

```ts
interface AiTextPort   { complete(req: AiTextRequest): Promise<AiTextResult>; }      // [GP]
interface AiVisionPort { extract(req: AiVisionRequest): Promise<AiVisionResult>; }   // [GP]
interface StoragePort  { presignPut(k): Promise<Url>; getObject(k): Promise<Bytes>; delete(k): Promise<void>; } // [GP]
interface SpeechPort   { transcribe(req: AudioRequest): Promise<Transcript>; }       // [Post-GP] (AC-R28.1b)
```

Each port has a live adapter and a **Simulator** that returns realistic fixtures. In Sandbox mode
every AI port resolves to its Simulator (AC-R28.2a). The storage port uses the **S3 adapter on the
public URL and the Simulator in local/test** (OI-4 resolved, AC-R28.2b): the bucket is the App's own
infrastructure, so using it on the demo URL does not contact a third party.

### Platform: AI gateway (AC-R28.3) [GP]

```ts
type AiPurpose =
  | 'card_extract' | 'chat_extract' | 'email_extract' | 'signature_parse'
  | 'stall_reason' | 'revival_draft' | 'follow_up_draft' | 'note_summarise'
  | 'voice_transcribe'; // [Post-GP]

interface AiGateway {
  run<P extends AiPurpose>(purpose: P, input: PurposeInput<P>, ctx: WorkspaceContext)
    : Promise<PurposeOutput<P>>; // parses output with the purpose's Zod schema; applies the guard
}
```

Every model call passes through `run`. Per purpose it: enforces the token budget (refuse + record
reason if exceeded, AC-R28.5); wraps untrusted text in a delimited data block **after** the
injection check (AC-R31.1); validates output against the Zod schema and rejects on failure
(AC-R31.3a); rejects any fact whose evidence quote is not found verbatim in its source item
(AC-R31.3b / AC-P10); scans output for secrets and prompt fragments (AC-R31.4); records purpose,
cost and latency (AC-R28.8). Prompts live in `prompts/<purpose>/prompt.md` with `schema.ts`,
`fixtures/` and `redteam/`.

```ts
// src/platform/injection-check  [GP]
interface InjectionCheck { score(text: string): { score: number; withhold: boolean }; }
```

Above threshold, the gateway withholds the text, flags the source item, and the Review Queue shows
why (AC-R31.2, AC-R7.1).

### Consent gate (AC-R36.8) [GP]

```ts
// src/modules/consent  — one module, no off switch (AC-R36.9)
interface ConsentGate {
  // The sole authority on whether a person may receive a draft for a purpose on a channel, now.
  allow(args: { personId: string; purpose: ConsentPurpose; channel: Channel },
        ctx: WorkspaceContext): ConsentDecision; // { allowed: true } | { allowed: false; reason: string }
}
```

Drafting, approval and hand-over all call it (AC-R36.10). It reads valid receipts, withdrawals and
the minor flag (AC-R38.7, [Post-GP]). AC-P5 and AC-P9 are stated against this one function.

### Consent ledger: signer and verifier (AC-R37) [GP]

```ts
interface ReceiptSigner {
  // Canonical JSON (sorted keys, UTF-8, no insignificant whitespace), per-field salted hashes,
  // payload_digest = SHA-256 over non-personal fields + salted field hashes, Ed25519 over digest.
  buildAndSign(receipt: ReceiptInput, ctx: WorkspaceContext): SignedReceipt;
}

interface ConsentLedger {
  // Serialised append: per-workspace advisory lock, read head, write next gap-free seq,
  // hash = SHA-256(prev_hash || canonical event). Never forks (AC-P13).
  append(event: ConsentEventInput, ctx: WorkspaceContext): ConsentEvent;
}

interface LedgerVerifier {
  // Same code for a stored ledger and an uploaded export (AC-R37.9).
  verify(source: StoredLedger | LedgerExport): VerifyResult; // { ok: true } | { ok:false, firstBreakSeq, reason }
}

interface LedgerExporter { export(ctx: WorkspaceContext): LedgerExport; } // [GP] (AC-R12.6b)
```

The canonical event holds only the receipt's `payload_digest`, never personal fields — this is the
**receipt digest seam**: erasure later nulls personal columns and salts, the field hashes stay, the
digest still matches, and the chain still verifies (AC-P12, [Post-GP]). Checkpoints
(`ledger_checkpoints`) and truncation detection are [Post-GP] (AC-P8b); the [GP] verifier detects
any single change to a stored event (AC-P8a). OI-2 is carried forward: until checkpoints ship, the
App's copy claims only that a *changed* event is detected, not removal of the newest events.

### Importers [GP]

```ts
interface WhatsAppParser {
  // Total: never throws. Returns messages + unparsed lines for any byte string (AC-P2).
  parse(bytes: Uint8Array): { messages: ChatMessage[]; unparsed: string[]; dateOrder: DateOrderOutcome };
}
interface MailboxImporter {
  parseMbox(bytes: Uint8Array): RawEmail[];
  rebuildThreads(emails: RawEmail[]): EmailThread[];           // Message-ID/In-Reply-To/References, subject fallback
  headerFilter(emails: RawEmail[]): { kept: RawEmail[]; skipped: SkipReport[] }; // before any AI (AC-R6.4)
  splitBodyAndSignature(email: RawEmail): { body: string; signature: string };
}
interface CardExtractor { // [GP] promoted (AC-R4.3)
  extract(image: ImageRef, ctx: WorkspaceContext): CardResult; // fields with region+confidence, or unreadable
}
interface CsvImporter { /* [Post-GP] (AC-R6.5) */ }
```

Date-order rule (AC-R5.3): choose the order that makes every date valid and the sequence
non-decreasing; ask the user only if both orders remain possible. Windowing (AC-R5.9): `chat_extract`
runs in windows of ~150 messages with 20 overlap.

**Group-chat golden-path guard (AC-R5.7c) [GP]:** if a `.txt` has more than one sender besides the
user, import no people, record no basis, and tell the user group chats are not supported yet. This
resolves OI-3: the sample chat (AC-R13.7) is read as one one-to-one conversation whose counterpart
names three other people, so it imports 4 people without promoting group chats.

### Identity resolver (AC-R8) [GP]

```ts
interface IdentityResolver {
  // Deterministic, order-independent before any review decision (AC-P4).
  resolve(items: SourceItem[], ctx: WorkspaceContext): ResolutionResult; // people + merges + proposals
  undoMerge(mergeId: string, ctx: WorkspaceContext): void;               // exact restore from snapshot (AC-R8.3)
}
```

Normalise phones to E.164 and lower-case emails before matching (AC-R8.6). Auto-merge on a shared
normalised email or phone, **except** role addresses (`info@`, `sales@`, `admin@`, `office@`,
`contact@`, `hello@`, `support@`) or a phone held by people with ≥3 distinct names — those become
review proposals (AC-R8.5 / AC-P14). Order-independence (AC-P4): resolution sorts candidate pairs by
a stable key (normalised value, then source-item id) before applying, so import order cannot change
the outcome.

### Next-action engine (AC-R9.2) [GP]

One open action per person, first matching rule wins (PRD 9.5):

| Order | Condition | Action | Reason |
|---|---|---|---|
| 1 | withdrawn or erased | `no_contact` | "They withdrew on <date>" |
| 2 | no basis for `follow_up` (incl. minor awaiting guardian) | `review` | "No basis to contact yet: ask first" |
| 3 | they wrote last, awaiting reply | `follow_up` (due today) | "You owe them a reply" |
| 4 | a promise by the user is due/overdue | `follow_up` (due promise date) | the promise |
| 5 | tagged hot at an event within 3 days | `follow_up` (within 24h of event) | hot lead |
| 6 | stalled, revival score ≥ 60, not excluded by AC-R10.5 | `revive` | stall reason |
| 7 | otherwise | `nurture` (no draft) | — |

### Revival engine (AC-R10) [GP]

```ts
interface RevivalEngine {
  detectStalled(ctx: WorkspaceContext): void;                 // last interaction older than stall window (Clock)
  stallReason(opp: Opportunity): { reason: StallReason; evidence: Evidence; confidence: Confidence };
  score(opp: Opportunity): { score: number; factors: RevivalFactor[] }; // 0..100
  draftRevival(personId: string, ctx: WorkspaceContext): Draft; // via AiGateway 'revival_draft' + ConsentGate
}
```

Stall reasons are the fixed list (AC-R10.2). Score factors: conversation depth, stage reached, who
went quiet (higher if the business did), stall reason (budget/timing/our-silence higher), time since
last interaction (best 60–365 days), value quoted. Score is 0 if "chose another option" or a clear
no (AC-R10.3b). Refuse to draft for a person who said no, withdrew, has no basis, is a minor
(AC-P11), or was revived in the last 90 days (AC-R10.5). Draft ≤70 words; the stop-messages line
follows and is not counted (AC-R10.6a).

### Drafts, approval and hand-over (AC-R11) [GP]

```ts
interface DraftService {
  create(input: DraftInput, ctx): Draft;      // calls ConsentGate → waiting | blocked(reason) (AC-P5)
  approve(draftId: string, ctx): ApprovalResult; // re-checks ConsentGate (AC-R11.2a)
  handOver(draftId: string, ctx): HandOver;    // builds wa.me / mailto link, records handed_over (AC-R11.5)
}
```

Hand-over builds `https://wa.me/<E.164>?text=<encoded>` or `mailto:` and records `handed_over` with
the time; the App never sends (AC-R11.3). Every drafted message includes the receipt link
(AC-R39.3/4). WhatsApp hand-over reminds the user of WhatsApp's own policy (AC-R11.8).

### Expo Mode: offline queue and sync (AC-R3) [GP]

A service worker + IndexedDB store (`Offline_Queue`) holds captures with a client-generated
`client_capture_id`. Capture flow is ≤3 taps (shutter, age answer at college fairs only, tag);
on the golden path it is shutter + tag (AC-R3.7a). On reconnect the client POSTs each queued capture;
the server upserts on `(workspace_id, client_capture_id)` so repeated or interleaved syncs store each
capture exactly once (AC-P7). After a capture syncs, the Worker runs card extraction, resolution and
the basis check for it (AC-R3.8).

### Demo service (AC-R13) [GP]

```ts
interface DemoService {
  signInPersona(persona: 'owner'|'staff'|'admissions'): DemoSession; // opens a private Demo_Copy (24h)
  runAction(action: DemoAction, ctx): DemoResult;
}
```

Persona sign-in clones the seed into a private copy with its own `signing_key_id` and
`demo_expires_at` (deleted by the hourly Scheduler job, AC-R13.2b). On creation, every seeded and
sample date is set relative to the Clock so AC-R46 results hold on any day (AC-R13.8). Demo actions:
import sample WhatsApp chat, import sample mailbox, simulate visitor consent (also drafts a waiting
follow-up and opens the receipt page, AC-R13.3d), withdraw as visitor, **tamper with the ledger**,
and "Upload 12 sample cards" / "Move 30 days forward" ([Post-GP]). **Tamper** exports the copy's
ledger, changes one event in the exported file, and runs the verifier on that file, naming the first
broken event — the stored ledger is never written (AC-R13.5, AC-R26.4).

### MCP server and Kiro power [GP] (P1)

```ts
// mcp/ — authenticated by the workspace MCP key; read + draft only (AC-R19.2)
tools: today, search_people, get_timeline, import_status, explain_consent,
       revival_candidates, draft_follow_up, verify_ledger;
```

Each tool calls the same module action as the UI under the workspace RLS context (AC-R19.4). It
never approves, hands over, sends, withdraws on someone's behalf or deletes — those refuse with "the
action is a click in the App" (AC-R19.8). `search_people` returns only "withdrawn" for a withdrawn
person (AC-R19.5). `draft_follow_up` goes through the consent gate (AC-R19.7). In Sandbox mode every
simulator value is labelled *Simulated* (AC-R19.9). The **Kiro power** (`power/`) is an Agent-Plugins
package: `plugin.json` manifest, `mcp.json` pointing at the MCP server with the key from an
environment reference, and skills `event-follow-up` and `consent-audit` (AC-R20).

## Data Models

PostgreSQL 16 via Drizzle; migrations are numbered, forward-only SQL (AC-R33.4). Tenant tables have
`id` (UUID v7), `workspace_id`, `created_at`, and **forced** RLS (AC-R25.1). `workspaces`, `users`
and `sessions` have no `workspace_id`. **PD** marks personal data (retention + eraser).

### Tables

| Table | Tag | Key columns | Notes |
|---|---|---|---|
| `users`, `sessions` **PD** | [GP] | email, password_hash; session token hash, expires_at | Owned by better-auth; reached only through it |
| `workspaces` | [GP] | name, sandbox, timezone (`Asia/Kolkata`), signing_key_id, grievance_contact, stall_window_days (45), retention overrides, **clock_offset_days** (demo only), demo_expires_at | clock_offset_days default 0 = clock seam |
| `members` | [GP] | user_id, role (`owner`\|`staff`) | Staff may capture and review only |
| `invites` | [Post-GP] | email, role, token_hash, expires_at (7d), accepted_at, created_by | Single use; ships with AC-R1.4 |
| `events` | [GP] | name, kind, venue, starts_on, ends_on, consent_notice_version, qr_token | `college_fair` kind [Post-GP] (AC-R2.1b) |
| `imports` | [GP] | source, file_hash, status, counts, errors, started_by | Unique (workspace_id, source, file_hash) = idempotency (AC-P3) |
| `source_items` **PD** | [GP] | import_id, kind, occurred_at, author_label, raw_ref, text, **client_capture_id** | Raw content kept only for retention; capture dedupe key |
| `people` **PD** | [GP] | display_name, title, organisation_id, status (`active`\|`withdrawn`\|`erased`), minor_flag | minor_flag written by [Post-GP] age rule |
| `identities` **PD** | [GP] | person_id, kind, value_normalised, verified | Unique (workspace_id, kind, value_normalised); E.164 / lower-case |
| `merges` | [GP] | survivor_person_id, merged_person_id, rule, status, snapshot (JSON), decided_by | Snapshot makes undo exact (AC-R8.3) |
| `organisations` | [GP] | name, domain, city, sector | — |
| `facts` **PD** | [GP] | person/org id, kind, value (JSON), evidence (source_item_id, quote/region), confidence, status | Confirmed/high-confidence only in drafts (AC-R7.4) |
| `interactions` **PD** | [GP] | person_id, source_item_id, channel, direction, occurred_at, summary | The timeline |
| `opportunities` | [GP] | person_id, org_id, stage, value_minor, currency, last_activity_at, stall_reason, revival_score | — |
| `next_actions` | [GP] | person_id, kind, due_on, reason | One open action per person |
| `drafts` **PD** | [GP] | person_id, channel, purpose, body, evidence_refs, status, blocked_reason, approved_by, handed_over_at | Gate called on create/approve/handover |
| `consent_receipts` **PD** append-only | [GP] | person_id, purpose, channel, basis, method, notice_version, captured_by, captured_at, evidence_ref, **guardian** (JSON), **field_hashes**, **field_salts**, payload_digest, key_id, signature, public_token_hash | **Digest seam + fixed field set seam** (AC-R37.12) |
| `guardian_requests` **PD** | [Post-GP] | person_id, guardian_contact, token_hash, status, expires_at (14d) | Ships with AC-R38 |
| `consent_events` append-only | [GP] | receipt_id, seq (per-workspace, gap-free), kind, at, actor, payload_digest, prev_hash, hash | Hash chain; advisory lock per append (AC-P13) |
| `ledger_checkpoints` append-only | [GP] (table); [Post-GP] (job + append-only trigger) | seq, head_hash, at, key_id, signature | **Checkpoint seam**: table exists now, job AC-R12.8 later |
| `audit_log` append-only | [GP] | actor, action, entity, entity_id, before, after (masked), request_id | — |
| `jobs` | [GP] | queue, payload, idempotency_key, attempts, run_after, status | Claimed via SECURITY DEFINER |

Indexes: identities (workspace_id, kind, value_normalised); opportunities (workspace_id, stage,
revival_score desc); next_actions (workspace_id, due_on); consent_events (workspace_id, receipt_id,
at) and unique (workspace_id, seq).

### RLS, SECURITY DEFINER, append-only and erasure

- **Forced RLS** on every tenant table; policy `USING (workspace_id = current_setting('app.workspace_id')::uuid)`.
  The app role has no `BYPASSRLS` and owns no table (AC-R25.2). A migration hook (H2) refuses any new
  tenant table lacking `workspace_id`, forced RLS and a policy.
- **`resolve_public_token(token_hash bytea, kind text)`** and **`claim_job()`**: the only
  `SECURITY DEFINER` functions, each returning the minimum (`workspace_id` + target) (AC-R25.4/5).
- **Append-only triggers** reject `UPDATE`/`DELETE` on `audit_log`, `consent_receipts`,
  `consent_events` [GP]; and on `ledger_checkpoints` [Post-GP] (AC-R26.1). Corrections are new rows.
- **`erase_person()`** [Post-GP] `SECURITY DEFINER`: the single exception, nulling only a receipt's
  personal payload columns and salts (digest + signature kept), plus deleting the person's fields,
  identities, facts and interactions (AC-R26.3, AC-R40.4/5). The digest seam keeps the chain valid.

### Data model tag rule

Tables used only by [Post-GP] features (`invites`, `guardian_requests`) are created with their
features. `ledger_checkpoints` is created as a [GP] empty table (seam) but written only by the
[Post-GP] checkpoint job. Every [GP] table and column depends only on [GP] structures.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These are the fast-check properties AC-P1 to AC-P14 (PRD 12), restated with the generators each
needs and carried tags. AC-P8 is split into AC-P8a ([GP]) and AC-P8b ([Post-GP]) because the
checkpoint clause depends on the [Post-GP] `ledger_checkpoints` job. Each [GP] property is
implemented with a single fast-check property test of at least 100 iterations, tagged
`Feature: action-potential, Property <n>: <text>`. [Post-GP] properties ship with their feature.

### Property 1: Tenant isolation (AC-P1) [GP]

*For all* pairs of distinct Workspaces A and B, each seeded with arbitrary people, receipts and
facts, and *for all* read queries issued through the app role under A's `app.workspace_id`
(including the public-token and job-claim paths), the result contains no row belonging to B.

Generator: two workspace ids; for each, a random set of people/identities/facts/receipts; a random
read endpoint and, for public routes, a token belonging to A or B.
**Validates: Requirements AC-R1.3, AC-R25.7**

### Property 2: WhatsApp parser is total and round-trips (AC-P2) [GP]

*For all* byte strings, `WhatsAppParser.parse` returns `{messages, unparsed}` and never throws; and
*for all* chats generated from the valid-chat model rendered in any supported format variant
(Android/iPhone, 12/24-hour, day/month-first, multi-line, system lines, media and deleted
placeholders, RTL and Indian-language/Hinglish text), parsing returns the original messages in
order.

Generator: (a) arbitrary `Uint8Array`, including truncated UTF-8; (b) a structured `ChatModel`
arbitrary plus a renderer per format variant.
**Validates: Requirements AC-R5.2, AC-R5.6, AC-R5.14**

### Property 3: Import idempotency (AC-P3) [GP]

*For all* valid import files, importing the file twice into a Workspace yields the same state
(people, identities, facts, interactions, source items) as importing it once.

Generator: a random valid WhatsApp or mailbox file (from the AC-P2 chat model / an email-thread
model). Compare state after one import vs two.
**Validates: Requirements AC-R29.7**

### Property 4: Identity resolution is order-independent (AC-P4) [GP]

*For all* sets of source items, automatic identity resolution before any review decision yields the
same people and identities regardless of the order the items are imported.

Generator: a set of source items with deliberately overlapping normalised emails, phones and
name+organisation pairs; a random permutation of import order. Compare resolved people up to id.
**Validates: Requirements AC-R8.4**

### Property 5: Consent gate authority over every draft (AC-P5) [GP]

*For all* persons, purposes and channels, and *for all* sequences of consent state changes, no Draft
reaches status `waiting`, `approved` or `handed_over` unless `ConsentGate.allow` returns allowed for
that person, purpose and channel at that moment.

Generator: a random consent state (receipts per purpose/channel, withdrawals, minor flag) and a
random sequence of draft create/approve/hand-over attempts. Assert every non-blocked draft had an
allowing gate decision at the time of the transition.
**Validates: Requirements AC-R10.5, AC-R11.2a, AC-R11.10, AC-R36.8**

### Property 6: CSV import creates no consent (AC-P6) [Post-GP, ships with CSV import]

*For all* CSV files, including any with columns named like consent (`opted_in`, `consent`,
`subscribed`), importing the CSV creates zero consent receipts.

Generator: a CSV arbitrary with random headers (seeded with consent-like names) and rows.
Depends on: CsvImporter (AC-R6.5a).
**Validates: Requirements AC-R6.5b, AC-R36.11**

### Property 7: Offline capture syncs exactly once (AC-P7) [GP]

*For all* sequences of offline captures (each with a `client_capture_id`) and *for all* numbers of
repeated or interleaved sync attempts, each capture is stored exactly once.

Generator: a list of captures with client ids (with duplicates) and a random sync schedule that
repeats and interleaves batches. Assert stored count equals the number of distinct client ids.
**Validates: Requirements AC-R3.5**

### Property 8: Single-change tamper detection (AC-P8a) [GP]

*For all* ledgers of N events and *for all* single changes to any one stored event (its payload
digest, its order, its hash or its signature), the Ledger_Verifier reports a break at that event;
and an untouched ledger verifies. This holds for a stored ledger and for an exported copy.

Generator: a valid ledger from the ledger model (N random receipts appended in order); a random
index and a random mutation kind applied exactly once. Assert `firstBreakSeq` equals that index, and
the unmutated ledger verifies.
**Validates: Requirements AC-R12.6a, AC-R13.5, AC-R37.9**

### Property 9: Truncation detection via checkpoints (AC-P8b) [Post-GP, ships with checkpoints]

*For all* ledgers with at least one checkpoint, removing any suffix of events covered by a checkpoint
is reported as a break, for a stored ledger and for an export.

Generator: a valid ledger with periodic checkpoints; remove a random suffix covered by the latest
checkpoint. Depends on: ledger checkpoints (AC-R12.8).
**Validates: Requirements AC-R12.8**

### Property 10: Withdrawal blocks drafts (AC-P9) [GP]

*For all* persons with any set of `waiting` or `approved` drafts across purposes, after the person
withdraws a purpose, every `waiting` or `approved` draft for that purpose is `blocked` and no new
draft for that purpose can be created.

Generator: a person with random drafts across purposes/channels; a random purpose to withdraw.
Assert the post-state and that subsequent creates for that purpose block.
**Validates: Requirements AC-R12.4b, AC-R12.4d**

### Property 11: Evidence quotes are verbatim (AC-P10) [GP]

*For all* source items and model outputs, every stored Fact's evidence quote occurs verbatim in its
source item; any output whose evidence quote is not found verbatim is rejected and stored as no
fact.

Generator: random source items (chat windows / email bodies) and model outputs, some with quotes
copied verbatim and some with fabricated quotes. Assert stored facts all pass, fabricated rejected.
**Validates: Requirements AC-R31.3b**

### Property 12: No draft to a minor without a guardian receipt (AC-P11) [Post-GP, ships with minors]

*For all* persons flagged as a minor, no marketing or revival Draft is created unless a guardian
Consent_Receipt exists for the person.

Generator: minor persons with and without guardian receipts, and random draft attempts.
Depends on: minors and guardian flow (AC-R38), consent gate (AC-P5).
**Validates: Requirements AC-R38.7, AC-R10.5**

### Property 13: Erasure leaves the ledger verifiable (AC-P12) [Post-GP, ships with erasure]

*For all* ledgers with receipts for a random set of people, erasing any subset of those people
(nulling their receipt personal columns and salts) leaves the Ledger_Verifier reporting ok.

Generator: a valid ledger with receipts; a random subset of people to erase.
Depends on: erasure function (AC-R40.4/5), digest seam (AC-R37).
**Validates: Requirements AC-R40.7**

### Property 14: Concurrent appends form one gap-free chain (AC-P13) [GP]

*For all* sets of N consent appends issued concurrently in one Workspace, the stored events form one
chain: `seq` is 1..N gap-free, and each event's `prev_hash` equals the hash of the event with the
preceding `seq`.

Generator: N append requests run in parallel against the database (the per-workspace advisory lock
serialises them). Assert the chain invariant.
**Validates: Requirements AC-R12.2b, AC-R37.7**

### Property 15: No auto-merge on role email or shared phone (AC-P14) [GP]

*For all* sets of source items, no automatic merge joins two people on a role email address
(`info@`, `sales@`, `admin@`, `office@`, `contact@`, `hello@`, `support@`) or on a phone held by
people with 3 or more distinct names; such matches become review proposals instead.

Generator: source items seeded with role addresses and phones shared across many names, mixed with
genuinely shared personal emails/phones. Assert role/shared-phone joins are proposals, not applied
merges; genuine ones auto-merge.
**Validates: Requirements AC-R8.5**

### Coverage and tags

[GP] properties (built before any [Post-GP] task): AC-P1, AC-P2, AC-P3, AC-P4, AC-P5, AC-P7,
AC-P8a, AC-P9, AC-P10, AC-P13, AC-P14. [Post-GP] properties (ship with their feature): AC-P6 (CSV),
AC-P8b (checkpoints), AC-P11 (minors), AC-P12 (erasure). Each [GP] property validates only [GP]
behaviour, so the test can run at the [GP] release gate.

## Error Handling

The App has three error audiences — the person using it, the model/worker pipeline, and the
operator — and a rule for each.

### User-facing errors (AC-R32.10, AC-R34.11, AC-R34.14) [GP]

Every page designs its loading, empty, error, offline and partial states. Errors say what happened,
what to do, and offer a retry, in plain English with the reason for any refusal. Examples held as
product copy:

- Draft blocked: "Withdrawn on 2 Dec at 14:05 through their receipt link" (AC-R11.6).
- No basis: "No basis to contact yet: ask first" (AC-R9.2.2).
- Group chat on the golden path: tell the user group chats are not supported yet (AC-R5.7c).
- Expired invite / guardian link: refuse and say why (AC-R1.5 [Post-GP], AC-R38.9 [Post-GP]).

### Pipeline and validation errors [GP]

- **Parsers are total.** The WhatsApp parser never throws; unparsed lines are listed, never lost
  (AC-P2). Unreadable cards and non-cards are reported per item and the batch continues (AC-R4.4).
- **Zod at every boundary** (AC-R33.3). HTTP, form, file import, AI output and environment are
  parsed; a failure is a typed error, not a crash.
- **AI gateway rejections** (AC-R31): schema failure, a fabricated evidence quote, an over-budget
  call, or a detected secret/prompt fragment each reject the output and record the reason. Flagged
  source items and low-confidence facts go to the Review Queue (AC-R7.1), never silently dropped.
- **Upload safety** (AC-R29): oversize files, wrong sniffed content type, zip path traversal and
  zip bombs are refused with the reason stated.
- **Jobs are idempotent and retried with backoff** (AC-R32.4). A repeated import adds nothing
  (AC-P3); a repeated capture sync stores once (AC-P7).

### Consent and ledger errors [GP]

- The consent gate **fails closed**: any error resolving consent denies the draft with a reason.
- Ledger append holds the per-workspace advisory lock; a conflicting append waits, so the chain
  never forks (AC-P13).
- The verifier reports the **first** break with its `seq` and reason and never repairs data.
- The tamper demo operates on an exported copy only; the stored ledger is never written (AC-R13.5).

### Operator errors [GP]

- Structured logs with request ids and no personal data; masked query strings (AC-R32.1, AC-R27.2).
- `/api/health` drives the deploy gate: if it fails after a deploy, CI restores the previous images
  (AC-R47.11).
- CloudWatch alarms on instance status, health-check failure and RDS free storage; an AWS Budgets
  alert; the daily demo check signs in as a persona and runs one action, reporting any failure
  (AC-R47.12/14).

## Security

Security follows PRD 4.2 and is [GP] throughout.

- **Tenancy.** Forced RLS; app role without `BYPASSRLS` and owning no table; one transaction per
  request/job sets `app.workspace_id`; the two `SECURITY DEFINER` functions are the only
  cross-tenant readers and return the minimum (AC-R25). Proven by AC-P1.
- **Append-only + erasure.** Triggers reject update/delete on audit and consent tables; the single
  erasure function is the only exception and the digest seam keeps signatures valid (AC-R26, §Data
  Models).
- **Secrets and keys.** One typed config module reads env (lint-enforced); the consent master key is
  env-only; per-workspace Ed25519 keys are HKDF-derived; demo copies derive their own keys; keys
  never logged (AC-R27). SSM Parameter Store `SecureString` on AWS; the instance role reads only
  `/actionpotential/*`.
- **Outside text is data.** Delimited data blocks after an injection score; output scanned for
  secrets and prompt fragments; facts need verbatim evidence (AC-R31). Proven by AC-P10.
- **Uploads.** Size/type limits, content sniffing, zip-bomb and traversal checks, presigned S3 URLs,
  7-day lifecycle delete (AC-R29). The user is told they are responsible for third-party data they
  upload (AC-R29.8).
- **Public routes.** Rate limited per IP and per receipt; the visitor form has a honeypot and a
  lightweight proof-of-work; tokens are 128 random bits stored only as a hash (AC-R30, AC-R25.6).
- **Headers.** Strict CSP (no inline scripts except hashed), HSTS, `X-Content-Type-Options`,
  referrer policy, and a permissions policy allowing camera/microphone only on Expo Mode pages
  (AC-R30.3/4/5).
- **Network.** Security group opens 80/443 only, no SSH; administration via SSM Session Manager;
  GitHub Actions deploys via OIDC with no long-lived AWS keys (AC-R47.7/9).
- **No sending.** The App only hands a message to the user's own WhatsApp or mail app and records the
  hand-over; it never sends (AC-R11.3, AC-R39.1).
- **Honest claims.** The copy check rejects "DPDP certified", "100% compliant", "legally verified",
  "Consent Manager"; compliance pages carry "Not legal advice" (AC-R39.5/6, AC-R23.9/10).

## Deployment (AWS, AC-R47) [GP]

Region `ap-south-1` (Mumbai). Defined with the AWS CDK in TypeScript under `/infra`; containers in
`docker-compose.yml`; proxy in `Caddyfile`, so the whole stack rebuilds from the repository
(AC-R47.13).

| Part | Choice |
|---|---|
| Compute | One EC2 (`t4g.medium`, Amazon Linux 2023, ARM64) running Docker Compose: `caddy`, `web`, `worker`, `scheduler`, each `restart: unless-stopped`; Elastic IP; EC2 auto-recovery alarm |
| Database | Amazon RDS PostgreSQL 16 (`db.t4g.micro`), single zone, private subnet, reachable only from the instance SG, TLS required, 7-day automated backups |
| Files | Private S3 bucket: public access blocked, SSE-S3, presigned URLs only, lifecycle deletes raw uploads after 7 days |
| TLS | Caddy obtains/renews certs for the public domain (OWNER DECISION 8); HTTP→HTTPS; app sets the security headers |
| Network | SG opens 80/443 only, no SSH; admin via SSM Session Manager |
| Secrets | SSM Parameter Store `SecureString`, loaded into the container env at start; instance role reads only `/actionpotential/*` |
| Images | Built in GitHub Actions, pushed to Amazon ECR; Actions assumes a deploy role via OIDC |
| Deploy | GitHub Actions → SSM Run Command: run migrations in a one-off `web` container, then `docker compose pull` and `up -d`; if `/api/health` fails, restore previous images |
| Monitoring | Container logs to CloudWatch; alarms on instance status, health failure, RDS free storage; AWS Budgets alert |
| Availability | Runs without sleeping from first deploy until at least 2027-01-31; a daily scheduled GitHub Actions check signs in as a persona and runs one demo action |

## Folder layout (PRD 6.3, AC-R33.8) [GP]

```
/.kiro/            specs, steering, hooks, settings, agents (committed, never ignored)
/app/              (app) signed-in pages, (public) consent/receipt pages, api/
/components/       shared UI
/styles/           design tokens and the four themes
/src/modules/      capture, import-whatsapp, import-email, import-cards, import-csv [PGP],
                   extract, resolve, consent, revival, drafts, today, demo
/src/platform/     db, tenancy, audit, config, ai-gateway, ports, simulators, jobs, storage,
                   security, clock, keys, injection-check
/prompts/          one folder per AI purpose: prompt.md, schema.ts, fixtures/, redteam/
/db/migrations/    numbered, forward-only SQL
/tests/            unit/, property/, e2e/, fixtures/ (synthetic only)
/mcp/  /power/  /docs/  /seed/  /infra/ (AWS CDK)  docker-compose.yml  Caddyfile
```

## Kiro showcase artefacts [GP]

These have no product dependency and are built first (AC-R15.3).

### Steering files `.kiro/steering/` (AC-R16)

| File | Front-matter inclusion | Holds |
|---|---|---|
| `product.md` | `inclusion: always` | PRD 1–2: users, promise, non-goals; the [GP]/[Post-GP] rule and backlog order (AC-R16.3) |
| `tech.md` | `inclusion: always` | PRD 4.1/4.2/6.4: stack, tenancy, append-only, ports, AI gateway, consent gate, clock, AWS |
| `structure.md` | `inclusion: always` | Folder layout, naming, where tests go |
| `ui.md` | `fileMatch` `["app/**/*.tsx","components/**","styles/**"]` | PRD 4.3: tokens, themes, states, copy |
| `compliance.md` | `fileMatch` `["src/modules/consent/**","src/modules/import-*/**","src/modules/drafts/**"]` | PRD 10/13; "Not legal advice" and the never-claims (AC-R16.4) |
| `prompts.md` | `fileMatch` `["prompts/**"]` | PRD 11: data blocks, schema-only output, no invented facts |
| `copy-voice.md` | `inclusion: manual` (`#copy-voice`) | Writing voice, banned words, example sentences |

### Agent hooks `.kiro/hooks/*.json` — v1 schema (AC-R17)

Each hook is a `{"version":"v1","hooks":[{name,trigger,matcher,action}]}` file. Triggers are the v1
PascalCase names; the matcher is a regex against the event subject (file path for `PostFileSave`/
`PostFileCreate`/`PostTaskExec`, tool name for `PreToolUse`). Where a hook must act only on part of
the match (H3), the match narrows the file set and the hook **command** inspects the file content to
decide.

| # | Name | trigger | matcher | action.type | Priority |
|---|---|---|---|---|---|
| H1 | Parser guard | `PostFileSave` | `src/modules/import-[^/]+/.*\.ts$` | command (run that importer's unit+property tests; explain failure) | P0 |
| H2 | RLS guard | `PostFileCreate` | `db/migrations/.*\.sql$` | command (assert workspace_id + forced RLS + policy; add if missing) | P0 |
| H3 | Append-only guard | `PostFileSave` | `db/migrations/.*\.sql$` | command (if file touches `audit_log`/`consent_*`/`ledger_checkpoints`, confirm no-update/no-delete trigger) | P0 |
| H4 | Prompt red-team | `PostFileSave` | `prompts/.*` | command (run that purpose's red-team fixtures with the Simulator; report leaks) | P1 |
| H5 | Copy and claims | `PostFileSave` | `(app/.*\.tsx|components/.*\.tsx|docs/.*)$` | command (banned words, unsupported claims, missing "not legal advice") | P1 |
| H6 | Contrast and axe | `PostFileSave` | `styles/.*` | command (recompute every text/bg pair; axe on key pages) | P1 |
| H7 | Secret scan | `PreToolUse` | `shell` (command then checked for `git commit`; exit 2 blocks) | command | P0 |
| H8 | Spec sync | `PostFileSave` | `\.kiro/specs/action-potential/requirements\.md$` | command (list tasks/tests per changed requirement; requirements with no task) | P0 |
| H9 | Demo seed refresh | `PostFileSave` | `seed/.*` | command (rebuild demo workspace; check every [GP] demo action) | P1 |
| H10 | Docs page | `PostTaskExec` | — | command (draft/update `docs/<feature>.md`) | P0 |

A git pre-commit hook runs the same secret scan for commits made outside Kiro (AC-R17.9). All hooks
are [GP]; H4/H5/H6/H9 are P1 (made [GP] by the Kiro-showcase rule); until they exist, CI runs the
same checks (AC-R23).

### Custom agents `.kiro/agents/*.md` (AC-R21.1)

Markdown-with-front-matter agents: `importer-builder` (writes a parser and its property tests from a
format description), `compliance-reviewer` (reviews consent/import/draft code against
`compliance.md`; `resources: ["file://.kiro/steering/compliance.md"]`), and `copy-editor`.

### MCP configuration `.kiro/settings/mcp.json` (AC-R18)

Build-time servers, keys by environment reference only: Postgres (read-only role), browser
automation, fetch (allow-listed documentation + the DPDP Act/Rules), GitHub. ActionPotential's own
MCP server lives in `mcp/` and is wired into the Kiro power's `mcp.json` with the key from an env
reference.

## Testing Strategy

PBT **is** appropriate here: the core is pure/total functions (parser, resolver, ledger signer and
verifier, consent gate, capture dedupe) with universal properties over large input spaces. The
strategy is dual — property tests for universal behaviour, unit/integration/snapshot tests for
specifics, infra and UI.

### Property tests (fast-check, AC-R33.5) [GP]

- One fast-check property per correctness property above, ≥100 iterations, seeded (the seed is
  printed on failure, AC-R23.2), tagged `Feature: action-potential, Property <n>: <text>`.
- [GP] properties (AC-P1, P2, P3, P4, P5, P7, P8a, P9, P10, P13, P14) run in CI from the start.
  [Post-GP] properties (P6, P8b, P11, P12) are added with their feature.
- Generators: the valid-chat model + per-variant renderer (P2/P3); overlapping-identity source-item
  sets (P4/P14); consent-state + draft-attempt sequences (P5/P9); capture lists + sync schedules
  (P7); the ledger model + single-mutation / suffix-removal / erase operators (P8a/P8b/P12);
  source-item + model-output pairs with fabricated quotes (P10); N parallel append requests (P13);
  CSV with consent-like headers (P6). Property tests that touch the database run against a real
  Postgres with RLS (P1, P13) so the tenancy and concurrency guarantees are exercised, not mocked.

### Unit tests (Vitest) [GP]

Specific examples and edge cases that are not universal: the next-action rule table (one case per
rule, AC-R9.2); header-filter classification of newsletters/auto-replies/no-reply (AC-R6.4);
signature parsing rules-before-AI (AC-R6.3b); hand-over link construction (`wa.me`/`mailto`);
MCP tool refusals (AC-R19.3/5/8); demo action outcomes.

### Integration and end-to-end [GP]

- **Playwright** for the demo path (AC-R23.3): import a chat, review, revive, approve, withdraw,
  verify, at 1440 px and 360 px; a no-horizontal-scroll check of every key page at 320 px
  (AC-R23.4). These run 1–2 times, not 100 — they exercise UI and external wiring, not input space.
- **axe** on every key page in every theme, zero serious/critical (AC-R23.5); the contrast check on
  every declared text/background pair (AC-R23.6) — computed checks, not PBT.
- **Infra/smoke**: `/api/health`, the daily demo check, the `/.kiro` ignore check, the licence gate,
  the secret scan, the red-team set (AC-R23).

### AI purpose testing [GP]

Every purpose has Simulator fixtures (default in Sandbox) and a red-team set (injection lines in
chats, cards and mail; fake system messages; cards printed with instructions). CI and hook H4 run
the red-team set with the Simulator and fail on any leak (AC-R23.12, AC-R17.5). Property AC-P10
guards against fabricated evidence across random outputs.

### Definition of done (AC-R24) [GP]

A task is done only when: its acceptance criteria are covered by tests that ran and passed (skipped
or not-run tests keep it open, AC-R24.2); every page it touches has all five states and works at
320 px in four themes; its docs page is updated (H10); and the build-log entry is added. Demo
numbers are labelled as demo (AC-R24.7).

## Open items

Resolved in this design:

- **OI-3 (sample chat reading).** Resolved: the sample WhatsApp chat is one one-to-one conversation
  whose counterpart names three other people (AC-R13.7), so it yields 4 people with group chats kept
  [Post-GP] (§Importers group-chat guard).
- **OI-4 (object storage in Sandbox).** Resolved: S3 adapter on the public URL, storage Simulator in
  local/test (§Provider ports, AC-R28.2b).

Carried forward (design records the handling; the owner closes them):

- **OI-1 (rights/periods shown before their tools ship).** The receipt page states retention and the
  right to erasure, but the retention job and erasure are [Post-GP]. On the demo, copies are deleted
  after 24 hours and raw uploads after processing; for non-demo workspaces the stated periods are not
  yet enforced and erasure is handled through the grievance contact. Option: build backlog items 3–4
  early, or keep sign-up demo-only until they ship.
- **OI-2 (truncation before checkpoints).** Without checkpoints, the verifier cannot detect removal
  of the newest events; the tamper demo changes one event, so it is unaffected. Until checkpoints
  ship, the App's copy claims only that a changed event is detected (AC-P8a vs AC-P8b).
- **OI-5 (a larger golden path).** The golden path holds all Kiro P1 work plus most P0 work. If a
  checkpoint finds the build behind, the owner decides which [GP] items shrink first.
- **OI-6 (MCP key without revoke).** Until revoke ships ([Post-GP]), creating a new MCP key replaces
  the previous one (AC-R14.4a), the only way to stop a leaked key.

OWNER DECISIONS 1–9 and VERIFY items V1–V3 from `requirements.md` stay open; this design does not
close them. Notably: the product name (1), licence MIT/Apache-2.0 (2), category (3), live AI vs
Simulators in the demo (4), the lawyer review of consent (5), the AxonsGTM Change Order (6), build
timing (7), the public domain for TLS (8) and the AWS billing owner (9).
