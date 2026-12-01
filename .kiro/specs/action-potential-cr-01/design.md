# Design Document: Change Request 01

## Overview

This design shows how the requirements in `requirements.md` (this folder) are built on the existing code. It keeps every
structure of `.kiro/specs/action-potential/design.md`:

- Next.js App Router for the Web process, a Worker and a Scheduler on the Postgres job queue;
- forced row-level security;
- the Consent_Gate, the AI Gateway and the signed hash-chained ledger;
- the CSP with a per-request nonce.

Three things are new:

1. a visual layer (AP Visual System v1);
2. public Showcase_Pages rendered from Sample_Data;
3. a set of dashboard and trust views with their data changes.

The visual sources are Addendum 15.2 to 15.6 and the page specifications D1 to D6 in Addendum 15.14. This document does
not repeat their values; it says where each one lives in the code.

## Architecture changes

```mermaid
flowchart LR
  subgraph Browser
    Init[init script: theme + motion before paint]
    Islands[client islands: switches, tour, toast, SVG views, curtain, playground, tamper lab]
    Rules[browser build of extract-rules]
  end
  subgraph Web[Web process]
    MW[middleware: nonce, public routes /, /trust, /lab]
    Pages[server components: D1 to D6]
    Stores[workspace stores on createPgTx client]
    API[new routes: move, outcome, unstitch, draft-check, export, erase, lab/mcp-run]
  end
  subgraph Build
    SampleJSON[Sample_Data JSON from seed/index.ts]
  end
  DB[(Postgres, RLS forced)]
  Init --> Pages
  Islands --> API
  Rules -.no network.-> Islands
  Pages --> Stores --> DB
  API --> Stores
  SampleJSON --> Pages
```

**Tenancy (CR1-R1).**
- `src/web-data.ts` replaces `dataClient()` (today a plain pool client used by `importsReader`, `settingsStore`,
  `mcpKeyStore` and the other store factories) with `workspaceTx()`, a factory over `createPgTx(dataPool).client`.
  Every store in `src/views/*-store.ts` takes that client. `dataClient()` throws "use workspaceTx".
- A unit guard (`tests/unit/web-store-tenancy.test.ts`) checks every store factory in `src/web-data.ts` and
  `src/composition.ts`.
- A Postgres property test runs 50 concurrent mixed reads on a pool of 5 (CR1-P1).

## Visual layer

### Files

| File | Content |
|---|---|
| `styles/tokens.json`, `styles/tokens.css` | All tokens of Addendum 15.2, per theme; the old names as aliases (`--color-bg: var(--bg)` and so on) |
| `styles/base.css` | Reset, body, headings, focus ring, `.ap-wrap`, grids, flex helpers |
| `styles/components.css` | Card and tints, seam card and seam line, kicker, pill, button, chip, field, legal strip, *Simulated* tag, toast, modal, StatusBadge tones |
| `styles/shell.css` (replaces `components/shell.css`) | Top bar, brand, nav, segmented switches, Judge_Tour panel |
| `styles/motion.css` | Parallax layers, vein path and pulse, spark dot, chain block, reticle, curtain, lift effects; the calm and off rules |
| `styles/pages/*.css` | One file per page D1 to D6, holding the layout classes of each page (funnel, kanban, stitch grid, seismograph, chain track, wallet, phone frame) |
| `public/fonts/` | `Baloo2-ExtraBold.woff2`, `Nunito-Regular.woff2`, `Nunito-Bold.woff2`, `Nunito-ExtraBold.woff2`, with `@font-face` in `styles/base.css` (`font-display: swap`) |

`app/auth.css`, `components/public.css` and `components/review-screens.css` move onto the tokens. Their 48 rem column
stays only for forms and the receipt page.

### Motion rules (CR1-R23)

- `styles/motion.css` holds the full-level effects.
- **Calm:** `:root[data-motion="calm"]` turns off parallax, sets `.vein-pulse.firing` to 2.8 s and opacity 0.55, and
  halves the sweep.
- **Off** uses two separate valid rules:

  ```css
  :root[data-motion="off"] *, :root[data-motion="off"] *::before, :root[data-motion="off"] *::after {
    animation: none !important; transition: none !important; scroll-behavior: auto !important;
  }
  @media (prefers-reduced-motion: reduce) {
    :root:not([data-motion-chosen]) *, :root:not([data-motion-chosen]) *::before, :root:not([data-motion-chosen]) *::after {
      animation: none !important; transition: none !important; scroll-behavior: auto !important;
    }
  }
  ```

  The init script sets `data-motion-chosen` only when the user has chosen a level, so a user who picks Full on a
  reduced-motion device gets full.
- `html { scroll-behavior: smooth }` applies only at full and calm.
- At off, the `.vein-pulse` paths are hidden. Active paths are solid with `marker-end="url(#ap-arrow)"`, and idle paths
  are dashed.
- Every motion state has a text twin: a status pill or a visually hidden live text.

### Theme and motion init (CR1-R20, CR1-R21)

- `src/platform/theme/init-script.ts` adds `ap-motion` next to `ap-theme`. It sets `data-theme`, `data-motion` and,
  when stored, `data-motion-chosen`. It also sets `data-sandbox` from a cookie so that the *Simulated demo* tag renders
  before paint.
- The script hash test (`tests/unit/theme.test.ts`) is updated, and the script stays under the nonce.
- Client islands:
  - `components/shell/theme-switch.tsx` and `components/shell/motion-switch.tsx` set the attribute, write
    `localStorage`, and dispatch `aptheme`;
  - `components/shell/parallax.ts` sets `--px` and `--py` with `document.documentElement.style.setProperty` from a
    passive `pointermove`, throttled with `requestAnimationFrame`. It runs only at full and at 640 px and wider.

### Shell components (CR1-R18, CR1-R19, CR1-R22, CR1-R24)

| Component | File | Notes |
|---|---|---|
| `TopBar` | `components/shell/top-bar.tsx` (server) | Brand SVG, nav from `nav-model.ts` or `showcase-nav.ts`, both switches |
| `LegalStrip` | `components/shell/legal-strip.tsx` | Sample-data sentence when `isDemo` or showcase |
| `Toast` | `components/shell/toast.tsx` (client) | `apToast(msg)` through a small event bus, not a global on `window` |
| `Modal` | `components/shell/modal.tsx` (client) | Native `<dialog>` with `showModal()`, which gives focus trapping and Esc |
| `JudgeTour` | `components/shell/judge-tour.tsx` (client) | Steps from `src/platform/judge-tour.ts` (pure, unit tested); hidden unless showcase or demo copy |
| `Simulated` | existing `<Simulated />`, restyled as `.sim-tag` | |
| `StatusBadge` | existing, plus six icons in `components/icons/` | Tones map to pill tints |

`app/layout.tsx` renders `TopBar`, `#main`, `LegalStrip`, `Toast` and, when allowed, `JudgeTour`. The decision uses
`x-ap-path` and the session's sandbox flag.

## Public Showcase_Pages (CR1-R25 to CR1-R28)

- **Routing.** `edge-guard.ts` adds `/trust` and `/lab` to the public list, and lets `/` through without a session.
  `app/page.tsx` reads the session: a member gets Today, and anyone else gets `app/(showcase)/home.tsx`.
- **Sample_Data.**
  - `scripts/build-sample.ts` runs at `prebuild`. It builds the seed (`buildSeed(fixedDate)`) and runs the Simulator
    rules, the identity resolution and the revival score in memory.
  - It writes `generated/sample-data.json`: people, facts with quotes, sources, the stalled deal, Venn counts, the
    funnel, the sample ledger with hashes and signatures from a fixed sample key, and the sample MCP answer.
  - Showcase loaders import only that file (CR1-P5).
- **Venn** (`components/showcase/venn.tsx`). An SVG with three `<g>` layers using the classes `plx-back`, `plx-mid`
  and `plx-front`. Regions are `<g role="button" tabindex="0">` with key handlers. The inspector is an `aria-live` region.
- **Curtain** (`components/showcase/xray-curtain.tsx`). Two panels. The before panel is clipped with
  `clip-path: inset(0 calc(100% - var(--xray)) 0 0)`, and `--xray` is set with `el.style.setProperty`. The handle is a
  `role="slider"` with `aria-valuenow`. At off and below 640 px the panels stack (a CSS class).
- **Playground** (`components/showcase/playground.tsx`).
  - `src/platform/simulators/extract-rules.ts` has no imports, so it is bundled for the browser as is.
  - A new pure module, `src/platform/simulators/playground-rules.ts`, adds the gate outcome: withdraw and clear-no
    words, the minor cues and the basis text.
  - The output is built with React elements only (CR1-P6). The module has unit tests shared with the server rules.

## Dashboards (CR1-R29 to CR1-R32)

### Data changes (new migrations after 0020)

| Migration | Change | Requirement |
|---|---|---|
| `0021_simulated_flags.sql` | `drafts.simulated`, `facts.simulated` boolean not null default false | CR1-R14 |
| `0022_stages_won_lost.sql` | Allow `won` and `lost` on `opportunities.stage`; `opportunities.closed_value`, `lost_reason`; table `opportunity_stage_history` (workspace_id, opportunity_id, from_stage, to_stage, by_user, at) with RLS and append-only trigger | CR1-R31 |
| `0023_draft_outcomes.sql` | `drafts.outcome` (check in `sent`, `replied`, `clear_no`, `won`, `lost`), `outcome_at`, `outcome_note` | CR1-R32 |
| `0024_capture_timing.sql` | `captures.started_at`, `captures.saved_at` | CR1-R43 |
| `0025_ledger_checkpoints.sql` | Only if original task 33 needs more than the existing `ledger_checkpoints` table (migration 0003: seq, head_hash, at, key_id, signature) | CR1-R40 |
| `0025b_fact_model.sql` | `facts.ai_purpose`, `facts.ai_model` (text, nullable), set by the Gateway when a fact is stored; `ai_usage` holds only daily totals today | CR1-R35.3 |
| `0026_erasure_requests.sql` | Table `erasure_requests` (workspace_id, person_id, receipt_id, requested_at, due_at, completed_at, completed_by) with RLS | CR1-R42 |
| `0027_minors_guardian.sql` | As original task 42 | CR1-R46 |
| `0028_photo_purge.sql` | Index for the 7-day unconfirmed photo purge job | CR1-R34.4 |

`check:migration-rls` covers every new table.

### Stage model (OD-R = A)

`src/modules/revival/index.ts` keeps `STAGES` for the score (`new`, `contacted`, `quoted`, `negotiating`). A new
`src/modules/pipeline/board.ts` maps them to columns:

| Column | Rule |
|---|---|
| Captured | `new` |
| Talked | `contacted` |
| Quoted | `quoted` or `negotiating` |
| Quiet or Revival | Open and `isStalled` (from the revival engine) |
| Handed over or Won | `won` |
| Lost | `lost`, shown only with the "Show lost" filter |

The stalled rule takes priority over the stored stage, so a stalled `quoted` deal shows under Quiet. `moveStage(tx,
opportunityId, to, by)` checks the transition and the basis, then writes the stage, the history row and the audit row
in one transaction.

### Routes

| Route | Method | Purpose | Requirement |
|---|---|---|---|
| `/api/opportunities/[id]/move` | POST `{ to }` | Stage move | CR1-R31.4 |
| `/api/drafts/[id]/outcome` | POST `{ outcome, note?, value?, reason? }` | Record an Outcome | CR1-R32.3 |
| `/api/drafts/check` | POST `{ personId, body }` | Live draft guard (`src/platform/ai-gateway/draft-guard.ts`); no write | CR1-R38.2 |
| `/api/people/[id]/unstitch` | POST `{ mergeId }` | Undo merge | CR1-R34a |
| `/api/consent/verify` | POST (exists) | Accepts an edited exported copy; never writes | CR1-R39 |
| `/api/c/r/[token]/export` | GET | Receipt-holder JSON export | CR1-R42.2 |
| `/api/c/r/[token]/erase` | POST | Demo copy: owner erasure; otherwise an erasure request | CR1-R42.3, CR1-R42.4 |
| `/api/erasure/[id]/complete` | POST (owner) | Complete a request | CR1-R42.4 |
| `/api/lab/mcp-run` | POST | Runs the MCP handlers on the sample sandbox workspace | CR1-R45.2 |
| `/api/demo/gate-test` | POST (demo copy only) | Withdraw or re-consent for the Stitch_Board button | CR1-R33.5 |

Every POST keeps the existing same-site and rate-limit checks. Every write route runs in `workspaceTx` and writes
its audit row.

### Today (CR1-R29)

`today-store.ts` gains:

- `quotedValue` (sum of `value_quoted` where Evidence exists and the gate is valid);
- `hotCaptures72h`;
- `blockedCount`;
- `erasureRequests` (owner only);
- `weeklyBrief()`, which builds the plain paragraph.

The review count uses the `/review` predicate (CR1-R5.1).

### Pipeline board (CR1-R30, CR1-R31)

- `app/pipeline/page.tsx` reads filters from `searchParams` (`stage`, `chip`, `q`).
- The funnel and board are server-rendered. The filter chips are links, so filtering works without script.
- Drag and drop is a client island over the same move route. Each card has a `<details>` menu "Move to".
- Columns scroll in a container with `overflow-x: auto`. At 320 px a media query stacks them.

## Category story (CR1-R33 to CR1-R38)

### Stitch_Board (`components/stitch/stitch-board.tsx`)

- **Server part.** `people-store.ts` gains `stitchView(personId)`: the sources (kind, label, raw line, receipt seq), the
  facts with source id, quote and region, the gate state, the merges, and the person's initials.
- **Client island.** It holds the active fact and source. The geometry is in SVG attributes and fixed in
  `src/views/stitch-geometry.ts` (viewBox 460 x 150, hub (230, 75) r 24, synapse (350, 75) r 14, vein paths from y 18,
  55, 95 and 132), which is unit tested for 1 to 4 sources.
- **Colours** use classes (`.syn-open`, `.syn-blocked`), not `fill` attributes, so themes apply.
- **Activation.** `pointerenter`, `focus` and `click` on a fact all activate it. The status pill is `aria-live`.

### Card X-ray

- A shared component, `components/cards/card-xray.tsx`, is used by the Person page (`#card-xray`) and by
  `/captures/[id]`.
- Regions come from the stored `card_read` regions, normalised to the 400 x 230 viewBox. The reticle is an SVG `rect`
  whose `x`, `y`, `width` and `height` change.
- The reticle's transition is in `motion.css`, so the off rule stops it.

### Lens (`?lens=sales|audit`)

Server-rendered; the segmented switch is links. The audit data comes from:

- receipts and ledger (`consent` module);
- the retention table of AC-R40 (a new constants module `src/modules/consent/retention.ts`, also used by task 36 later);
- the AI purpose and model per fact (`facts.ai_purpose`, `facts.ai_model`, migration 0025b);
- `audit_log` rows for the person.

### Deal_Autopsy (`app/revival/page.tsx`)

- **Seismograph.** `src/views/seismograph.ts` (pure) turns interaction dates into a polyline:
  - x from the first touch to now, across 680 units;
  - spikes for messages (height by direction) and meetings;
  - a flat line through the quiet period;
  - the quote marker at the interaction holding the quote.
  It is unit tested with fixed dates.
- **Why-now chips.** `src/modules/revival/why-now.ts` (task 55) builds:
  - fact chips: overdue promises, the last quote, the booth visit, an updated spec;
  - generic chips: financial-year close, festive dispatch slot.
  Only a fact chip may be preselected.
- **Preflight.** `reviveChecks(person, deal)` returns the six checks with status and reason. The same function gates
  `reviveAction` (CR1-R2), so the strip and the gate cannot disagree.
- **Protected list.** It is filtered on `status = 'active'`. The names are rendered only when the workspace is a demo
  copy, or when the viewer is the owner on the Audit lens (OD-P).

### Approval Desk

- The draft textarea posts to `/api/drafts/check`, debounced at 400 ms. The answer lists the numbers not found in any
  source.
- The status pill follows `drafts.status` and `drafts.outcome`.
- The outcome strip is a form with one button per Outcome. "They replied" opens a modal with a textarea. "Won" opens a
  modal with the value, prefilled from the quote. "Lost" asks for a reason.

## Trust (CR1-R39 to CR1-R42)

### Tamper_Lab (`components/trust/tamper-lab.tsx`)

- **Source.** `/consent` takes the workspace export from `/api/consent/export`. `/trust` takes the sample ledger in
  Sample_Data.
- **Editing.** The island keeps the copy in memory, edits one field or removes one event, and posts the copy to
  `/api/consent/verify`. The response gives `{ ok, brokenAt, reason }`, which the banner and block classes show.
- **Sweep.** Block by block, timed by Motion_Level. At off the result shows at once.
- **Safety.** Text is shown as text only. The route is read-only, and a test asserts that the ledger row count and
  head hash are unchanged (CR1-P8).

### Passport (`app/c/r/[receiptToken]/page.tsx`)

- **Layout.** The wallet card and the live record card of D5 are server-rendered from the receipt. The holder fields
  come from the person, or "[erased]".
- **Actions.**
  - "Withdraw this purpose" posts with that receipt id (OD-B = A).
  - "Withdraw everything" keeps the existing per-person action.
  - "Download my data (JSON)" calls the export route.
  - "Erase my personal details" calls the erase route: in a demo copy it runs `erase_person()` and returns the new
    state; otherwise it inserts an `erasure_requests` row, and Today lists it for the owner (OD-K = A).
- **Checkpoints and `/verify`** follow original tasks 33 and 44. `/verify` redirects to `/trust#verify`.

## Expo and Kiro (CR1-R43 to CR1-R45)

- **Expo Mode** (`components/expo-capture.tsx`):
  - restyled to D6;
  - mode chips (Badge QR and Voice note disabled with "Coming soon" until tasks 47 and 48);
  - 48 px tag buttons;
  - `started_at` set when the screen opens or after the last save, and `saved_at` on save, both synced with the
    capture;
  - the network pill follows `online` and `offline` events; in a demo copy a tap toggles a simulated-offline flag that
    routes saves to the IndexedDB queue.
- **Recap** (`src/views/event-recap.ts`): the median capture seconds, the count, and the self-consent share (receipts
  with `method = 'self_qr'` over people captured at the event). Each returns `null` when there is no data, which shows
  "Not measured yet".
- **Kiro Lab** (`app/lab/page.tsx`):
  - static content from a new `docs/kiro-usage.md` (drawn from the README "how Kiro was used" section and
    `docs/mcp-and-power.md`), through the existing docs renderer;
  - the phone frame wrapping a read-only Expo preview on Sample_Data;
  - the MCP card posting to `/api/lab/mcp-run`. That route creates, or reuses for 24 hours, a sandbox workspace from
    the seed (like a demo copy, with no person), calls `tools.today` and `tools.search_people` through `mcp/server.ts`
    handlers in process, and returns their JSON with the logged token counts.
  - Rate limited per IP like `/demo`.

## Minors (CR1-R46)

As in original task 42 and AC-R38. The playground's minor cues and the board's "Minor protected" chip read
`people.minor_flag` and the guardian request state.

## Error handling

| Case | Behaviour |
|---|---|
| Move refused (no basis, not allowed) | 409 with the reason; the card stays; toast with the reason |
| Outcome on a draft not handed over | 409 "Hand the draft over first" |
| Draft check fails | Approve stays disabled; the reason is listed |
| Tamper verify fails | Banner in coral with the seq and the reason; never an error page |
| Erase request on a withdrawn or erased person | 200 with the current state; nothing new |
| Lab MCP run over limit | 429 "Try again in a minute" |
| Fonts missing | System fallbacks; no layout shift beyond `font-display: swap` |

## Testing strategy

| Layer | What |
|---|---|
| Unit (`tests/unit`) | Tokens equal `tokens.json` and Addendum 15.2; contrast for every pair; init script (theme, motion, chosen flag); `judge-tour.ts`; `board.ts` column mapping; `seismograph.ts`; `why-now.ts`; `reviveChecks`; `playground-rules.ts` (including HTML in input); stitch geometry; recap stats; weekly brief |
| Postgres | CR1-P1 (concurrency, 100 runs); CR1-P2; CR1-P3 for every new write route; CR1-P7 erasure; CR1-P8 tamper; migrations 0021 to 0028 with RLS |
| e2e (`tests/e2e`, desktop-1440, mobile-360, narrow-320) | One spec per page D1 to D6; theme persistence before paint; CR1-P4 (`getAnimations()` empty at off and under emulated reduced motion); Judge_Tour flow in a demo copy; showcase with the database stopped (CR1-P5); demo-path unchanged plus CR1-R16.2 |
| a11y | axe on every key page in light, dark, Kiroween and system, zero serious or critical findings; keyboard paths for the Venn, curtain, fact pills, Kanban move and Tamper_Lab |
| Gallery | Three themes for every key page (CR1-R48) |

## Sequence and dependencies on the original spec

The original files are not edited, apart from ticking a box when its CR task passes.

| CR1 phase | Needs from the original spec | Ticks reopened (Addendum section 9) or tasks pulled in |
|---|---|---|
| A | Tasks 7 to 29 as built | 8.4, 9.3, 11.3, 20.1, 23.1 to 23.4, 25.2 |
| B | 10.1, 10.2 (tokens, theme script) | 10.1, 10.2, 11.2; task 46 |
| C | 23.x pipeline and revival, 8.x drafts, 39 Today, 53 search | — |
| D | 17.1 identity, 9.3 card read | 17.1; task 55 |
| E | 14.x ledger | tasks 33, 35, 44 |
| F | 25.x demo | — |
| G | 21.x Expo, 26.x MCP | 21.2 |
| H | 15.x events | task 42 |
| I | 30, 32 | 32.2 |
| J | 21.x Expo | tasks 47, 48 |
| E2 | 11.x roles, 26.x MCP keys | tasks 34, 38 |
| L | 12.x deploy (SSM for `ops:add-operator`), 7.x security headers | — |
| M | 9.x AI Gateway budget, 19.x and 21.x upload and capture routes | — |
| K | — | task 36 (CR1-R50.5) |

## Admin, operations console, marketing and pricing (Addendum 16)

### Workspace admin `/admin` (CR1-R51)

- **Routes.** `app/admin/page.tsx` with tabs as `?tab=` (server-rendered links). `/settings` redirects to
  `/admin?tab=workspace`.
- **Members** reuse `members` and the invite flow of original task 38 (invite token, accept page, role). "Remove" and
  "change role" refuse to leave a workspace with no owner.
- **Audit log tab.** `audit-store.ts` reads masked `audit_log` rows with filters, paged at 50.
- **Plan and usage tab** (CR1-R59) reads `workspace_plans`, `plan_limits`, `usage_counters` and `workspace_charges`
  through the workspace transaction.

### Operator console `/ops` (CR1-R53, CR1-R54)

```mermaid
flowchart LR
  OpBrowser[Operator browser] -->|ap_ops cookie, TOTP| OpsRoutes[/ops pages and /api/ops/*/]
  OpsRoutes --> OpsPool[(pool as ap_ops)]
  OpsPool -->|EXECUTE only| Fns[SECURITY DEFINER aggregate functions]
  Fns --> Tables[(workspace tables, RLS forced)]
  OpsPool -->|direct| Platform[(plans, plan_limits, unit_costs, service_charges, operators, ops_audit, process_heartbeats)]
```

- **Separate process boundary inside Web.**
  - `src/ops/` holds the operator auth, routes helpers and stores.
  - `middleware.ts` treats `/ops` and `/api/ops` as a separate zone: workspace sessions are ignored there, and
    `ap_ops` is ignored elsewhere.
  - The zone has its own CSP with `frame-ancestors 'none'`, `noindex` headers and the rate limiter.
- **Pool.** A second pool, `OPS_DATABASE_URL`, connects as `ap_ops`:
  - no `BYPASSRLS`;
  - `USAGE` on the schema;
  - `SELECT`, `INSERT` and `UPDATE` on the platform tables;
  - `INSERT` only on `ops_audit`;
  - `EXECUTE` on the definer functions;
  - no grant on any workspace table.
  `check:migration-rls` is extended to fail if `ap_ops` gains a grant on a workspace table.
- **Definer functions** (in `db/migrations/0031_ops_functions.sql`). Each has a fixed result-column allow-list,
  checked by CR1-P9:
  - `ops_workspace_summary()`: id, name, plan code, member count, created_at, sandbox flag;
  - `ops_usage(month)`: workspace id, key, value;
  - `ops_ai_usage(from, to)`: workspace id, day, purpose, model, input and output tokens;
  - `ops_storage_bytes()`: workspace id, bytes;
  - `ops_job_stats()`: kind, state, count, oldest_age, failures_24h by error code;
  - `ops_demo_stats()`: count, oldest_age, bytes;
  - `ops_assign_plan(workspace, plan, operator)`;
  - `ops_add_charge(workspace, code, qty, note, operator)`;
  - `ops_close_plan_request(id, status, note, operator)`.
  The writing functions insert their own `ops_audit` row.
- **TOTP.** `src/ops/totp.ts` implements RFC 6238 (HMAC-SHA1, 6 digits, 30 seconds, ±1 step) with Node `crypto`, and
  is tested against the RFC test vectors.
  - Secrets are encrypted with AES-256-GCM under `OPS_TOTP_KEY` from SSM.
  - A used code is rejected again within its step, which stops replay.
- **Heartbeats.** Each process upserts `process_heartbeats (process, instance, at, commit)` every 30 seconds.
  `/api/health` reports each process `up` when its heartbeat is under 90 seconds old.
- **Flags view** reads `src/platform/config` values and the SSM parameter names from `infra/parameters.json`. No
  write path exists.

### Marketing pages (CR1-R52)

- **Routes.** `app/(showcase)/how-it-works/page.tsx`, `features/page.tsx` and `pricing/page.tsx`. They are public in
  `edge-guard.ts`.
- **Data.** How it works and Features read only Sample_Data. Pricing reads the views `published_plans` and
  `published_service_charges` through a read-only public pool role that has `SELECT` on those two views only.
- **Diagrams** are SVG components in the design's style (seam lines, numbered steps). At off motion they are static.

### Pricing, limits and costing (CR1-R55 to CR1-R59)

**Migrations**

| Migration | Change |
|---|---|
| `0029_ops_platform.sql` | `operators`, `ops_sessions`, `ops_audit` (append-only trigger), `process_heartbeats`, role `ap_ops` |
| `0030_plans_billing.sql` | `plans` (with `version`, `state`), `plan_limits`, `unit_costs`, `service_charges`, views `published_plans` and `published_service_charges`; workspace tables with RLS: `workspace_plans`, `workspace_charges`, `usage_counters`, `plan_requests`; `ai_usage` gains purpose, model, input and output tokens; seed draft plans and charges |
| `0031_ops_functions.sql` | The definer functions above |

**Limits module** (`src/platform/limits/`)

- `limitFor(tx, key)` reads the workspace's plan version limit.
- `count(tx, key, n)` upserts `usage_counters` in the caller's transaction.
- `check(tx, key, n)` returns `{ ok, mode, used, limit, resetsOn }`.
- The never-limited list is a constant (`NEVER_LIMITED_ROUTES`). A unit test checks that no route on it calls
  `check`.
- The Gateway's budget check takes `min(planDaily, AI_DAILY_TOKEN_BUDGET)`.
- The per-workspace API limiter is a token bucket per workspace in the Web process, sized from `api_calls_minute`. It is
  per process, like the existing limiter (AC-R32.3).

**Costing** (`src/ops/costing.ts`, pure, unit tested)

- AI cost = Σ (input tokens / 1000 × input rate + output tokens / 1000 × output rate) per model, at the rate effective
  on each day.
- Storage cost = bytes / 2³⁰ × GB-month rate.
- The fixed cost is shared evenly per active workspace, or by usage share.
- Margin = plan price + charges − cost.

**Statement estimate.** The plan price for the month plus the month's charges, excluding GST, labelled "Estimate".

### Tests for Addendum 16

| Layer | What |
|---|---|
| Unit | TOTP against the RFC 6238 vectors and replay; costing; limit checks per mode; never-limited list; plan versioning rules; statement estimate |
| Postgres | CR1-P9 (result-column allow-list and grants); CR1-P10 with every limit at 0; CR1-P11 rollback; CR1-P12; definer functions refuse a non-operator caller |
| e2e | Operator sign-in with TOTP (a fixed test secret), each `/ops` tab, assign plan and add charge, then the owner sees them on `/admin`; a workspace session refused on `/ops` and an operator session refused on workspace pages; `/pricing` with and without a published plan; a hard limit refusal message and a soft overage |
