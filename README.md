# ActionPotential

ActionPotential turns past conversations (business cards, WhatsApp chats, email) into one consented pipeline. It is
built for Indian businesses whose buyer conversations happen at trade shows, expos, school and college events, on
WhatsApp and by email, where no CRM reads them.

- **Category:** Kiroween 2026, Frankenstein (stitching cards, chats, mail and consent records into one pipeline).
  Dead Deal Revival also fits Resurrection. `OWNER TODO: confirm the category against the live rules page.`
- **Public URL:** <https://13-234-126-183.sslip.io> (provisional). The stack was deployed once and answered its health
  check on the host. Public HTTPS from outside, sign-in on the public site and the golden path there are not confirmed yet.
- **Licence:** MIT ([LICENSE](LICENSE)).

Not legal advice. ActionPotential helps a business keep its own consent records. It is not a registered consent manager
under DPDP.

## What it does

- **Expo Mode:** photograph business cards at a booth, also offline, tag them hot, warm or cold, and record how each person
  agreed. Visitors can also scan the booth poster's QR code and sign up themselves.
- **Imports:** read a WhatsApp chat export or a mailbox file. Every person, organisation, price and promise is extracted
  with the words it came from.
- **Review queue:** uncertain details and possible duplicates wait for a person to decide.
- **People and pipeline:** one person per human, one timeline across sources, a next action with its reason.
- **Revival:** stalled deals ranked by why they stalled, with a short revival draft.
- **Approval desk:** every draft waits for approval and is handed over to your own WhatsApp or email app. The App sends
  nothing itself.
- **Consent records:** every basis becomes a signed, hash-chained receipt. The person can see it and withdraw at any time,
  and the owner can check the whole ledger.
- **Reminders:** any number of reminders per person, on Today with Done and Snooze, as calendar files, and an opt-in
  morning brief to your own Slack, Discord or Zapier.
- **Campaigns:** one waiting draft per person who agreed to that kind of message, each approved and opened by a person,
  plus CSV exports and printable receipts and event packets.
- **MCP server and Kiro Power:** ask Kiro who to follow up first and get drafts for approval.

It does not send in bulk, read WhatsApp or mailboxes live (export files only), scrape, or use bought data.

Feature docs, one page per feature (what it does, its limits, troubleshooting), are in [`docs/`](docs) and are served by
the App at `/docs`:
[Imports](docs/imports.md), [Events and Expo Mode](docs/expo-mode.md), [Consent](docs/consent.md),
[Review queue](docs/review-queue.md), [Approval desk](docs/approvals.md), [Revival](docs/revival.md),
[Adding people](docs/people.md), [Reminders](docs/reminders.md), [Campaigns and exports](docs/campaigns.md),
[Your account](docs/account.md), [Demo](docs/demo.md), [MCP server and Kiro Power](docs/mcp-and-power.md),
[Security and privacy](docs/security-and-privacy.md), [Build log](docs/build-log.md).

## Demo access and judge guide

Open `/demo` on the site and pick a role. Each click builds a private copy of a sample business ("Sharma Educational
Supplies") with sample data only, deleted after 24 hours. The AI is simulated and nothing is sent to anyone. Every number
in a demo copy is demo data.

Test credentials for each Demo_Persona: **there is no password**. Each role signs in with its button on `/demo` only.

| Demo_Persona | Role | Button on `/demo` | Sees |
|---|---|---|---|
| Owner | owner | "Sign in as owner" | Everything, including Consent, Settings and the demo actions |
| Booth staff | staff | "Sign in as booth staff" | Delhi Stationery Expo and Pune Book Fair; no owner pages |
| Admissions officer | staff | "Sign in as admissions officer" | Greenfield School Open House only; no owner pages |

### The golden path

These are the steps of requirement 15 (AC-R46.1 to AC-R46.11):

1. Sign in as the owner: a private demo copy of Sharma Educational Supplies opens.
2. "Import the sample WhatsApp chat": 600 Hinglish messages give people, organisations, quoted prices and promises, each
   with its quoted line (demo data).
3. "Import the sample mailbox": 140 mails, 96 skipped as newsletters with the reasons shown, 9 threads, one marked
   "You owe a reply" (demo data).
4. Review: each proposal with its evidence and the actions confirm, edit, reject and merge.
5. People: Priya Nair has one timeline with the expo capture, the chat and the mail thread.
6. Pipeline: people by stage, each with a next action and its reason.
7. Revival: "Went quiet after the price, 4 months ago, score 82." Revive, approve the draft, open it in WhatsApp.
8. Expo Mode at phone width: capture two cards with the network off, switch it on, and each syncs once.
9. "Simulate a visitor consenting at the booth" opens the receipt page; withdrawing blocks the visitor's waiting draft.
10. "Tamper with the ledger": the check names the first broken event of the exported copy; the stored ledger is unchanged.
11. In Kiro, through the Kiro Power: "Using ActionPotential, tell me who from yesterday's expo I should follow up first and
    draft the messages for my approval."

Steps 1 to 3, 9 and 10, and step 7 up to the draft on the Approval desk, are covered by `tests/e2e/demo.spec.ts`; step 8
by `tests/e2e/expo.spec.ts`. These browser tests passed on a local build. The full path, including steps 4 to 6 and 11,
has not been run end to end, and nothing has been run on the public site yet.

`OWNER TODO: demo video link (3 minutes or less).`

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Pages and Expo Mode<br/>offline queue]
    V[Visitor form and<br/>receipt page]
  end
  subgraph Host[EC2 host, Docker Compose]
    C[Caddy<br/>HTTPS]
    W[Web: Next.js 16<br/>pages and API routes]
    K[Worker: job loop]
    SC[Scheduler]
  end
  P[(PostgreSQL 16<br/>forced row-level security,<br/>job queue, consent ledger)]
  S[(S3 bucket)]
  G[AI Gateway]
  B[Amazon Bedrock<br/>not run live]
  SIM[Simulators]
  M[MCP server<br/>mcp/main.ts]
  KI[Kiro + Kiro Power]
  UI --> C --> W
  V --> C
  W --> P
  K --> P
  SC --> P
  K --> G
  W --> G
  G --> SIM
  G -.-> B
  K --> S
  UI -.-> S
  KI --> M --> P
```

- **Web process** (`app/`, `proxy.ts`): Next.js 16 App Router. Pages are server components; logic lives in pure
  view-models in `src/views/`, and Postgres stores wrap every query in a workspace transaction (`withWorkspace`).
- **Worker** (`src/main-worker.ts`): runs the job loop (`src/worker.ts`). Jobs live in a Postgres queue with leases,
  retries, idempotency keys and a priority (captures first, housekeeping last). A job that calls the AI, S3 or the network
  holds no database transaction across the call: it reads and writes in short transactions and keeps each finished step on
  the job row, so a retry neither calls the AI again nor writes twice.
- **Scheduler** (`src/main-scheduler.ts`, its own process since CR-02): enqueues the scheduled jobs (daily revival scoring,
  the retention purge, the morning brief, the hourly demo clean-up), purges expired sessions and writes its heartbeat. It runs
  no jobs itself.
- **Uploads:** with S3 configured, the browser puts import files, card photos and voice notes straight into the bucket's
  `raw/` prefix through a short presigned URL, so the Web process never holds a large file; without S3 (local, tests,
  Sandbox) the page posts the file as before.
- **Pipeline:** every source goes through the same steps after its importer: extract, review queue, resolve people, check
  the basis, score and next action, draft, hand over.
- **AI Gateway** (`src/platform/ai-gateway/`): the only path to a model. It applies the token budgets, the injection
  check, data wrapping, schema and quote checks, leak checks and the draft guard. Prompts are versioned in `prompts/`.
  Deterministic Simulators (`src/platform/simulators/`) stand in when the site is in Sandbox_Mode.
- **Modules** (`src/modules/`): capture, cards, consent (gate, ledger, receipts, verifier), demo, drafts, extract,
  identity, import-mailbox, import-whatsapp, imports, mcp-key, next-action, people, revival, scheduler-jobs, today, upload.
- **MCP server** (`mcp/`): read and draft tools over stdio; **Kiro Power** in `power/`.
- **Infrastructure** (`infra/`, `scripts/deploy/`): a CDK stack with one EC2 host (Caddy, web, worker under Docker
  Compose), RDS PostgreSQL 16 (private, encrypted, TLS required), a private S3 bucket, ECR, CloudWatch and SSM parameters,
  in ap-south-1. See [docs/aws-setup.md](docs/aws-setup.md).

What is simulated or not verified: the AI runs on the Simulators everywhere so far (`AI_MODE=simulator`); no Amazon
Bedrock call has been made. Simulated output is labelled *Simulated* in the App. The AWS deploy was checked on the host
only.

## Run it locally

You need Node 22 and PostgreSQL 16.

1. Install the dependencies:

   ```sh
   npm ci
   ```

2. Create a database and apply the migrations as a superuser (the first migration creates the roles `ap_migrator`,
   `ap_app`, `ap_definer` and `ap_web_login`). The URL is an argument, not an environment variable:

   ```sh
   createdb actionpotential
   npm run db:migrate -- "postgres://postgres:<password>@127.0.0.1:5432/actionpotential"
   ```

   Running it again prints `0 applied`.

3. The roles cannot log in. Create two login users that inherit them (local values, pick your own passwords):

   ```sql
   CREATE ROLE ap_local_app LOGIN PASSWORD '<app password>' NOSUPERUSER NOBYPASSRLS IN ROLE ap_app;
   CREATE ROLE ap_local_web LOGIN PASSWORD '<web password>' NOSUPERUSER NOBYPASSRLS IN ROLE ap_web_login;
   ```

4. Copy `.env.example` to `.env` and fill it in. For a local run:

   | Variable | Local value |
   |---|---|
   | `NODE_ENV` | `production` for `npm start`, `development` for `npm run dev` |
   | `APP_BASE_URL` | `http://localhost:3000` |
   | `DATABASE_URL` | the `ap_local_app` user's URL |
   | `AUTH_DATABASE_URL` | the `ap_local_web` user's URL (Web process only) |
   | `AUTH_SECRET`, `CONSENT_MASTER_KEY` | two different random values of 32 characters or more |
   | `SANDBOX_MODE` | `true` (the default) |
   | `AI_MODE` | `simulator` (the default) |
   | `DEMO_ENABLED` | `true` to offer the demo at `/demo` (off by default) |
   | `PUBLIC_CONTACT_EMAIL` | optional: the sales contact `/pricing` shows, for example `sales@example.com` |

   Leave `AWS_REGION` and `S3_BUCKET` empty locally. `AI_DAILY_TOKEN_BUDGET` defaults to 100000.

5. Build and start the Web process, and the Worker in a second terminal. The Worker is plain Node and does not read
   `.env` by itself, so load it into the shell first:

   ```sh
   set -a && . ./.env && set +a
   npm run build && npm start
   ```

   ```sh
   set -a && . ./.env && set +a
   NODE_ENV=development npm run start:worker
   ```

   The Worker refuses to run with simulated storage when `NODE_ENV=production` and no S3 bucket is set, so run it with
   `NODE_ENV=development` locally (as the browser tests do).

6. Open <http://localhost:3000/demo>, or sign up at `/signup`.

Sign-in and the public pages need the client address from an `X-Forwarded-For` header, which a proxy adds (Caddy in the
deployed stack). `npm run dev` falls back to `127.0.0.1`. With `npm start` and no proxy in front, sign-in is refused;
put a local reverse proxy in front, or use `npm run dev` to click through.

## Scripts and tests

| Command | What it does |
|---|---|
| `npm run dev` / `npm run build` / `npm start` | Next.js development server, production build, production server |
| `npm run start:worker` / `npm run start:scheduler` | The Worker (the job loop) and the Scheduler (schedules and the session purge) |
| `npm run db:migrate -- <admin-url>` | Applies `db/migrations/` in order |
| `npm test` | Unit and property tests (`node:test`, `tests/unit/`) |
| `npm run test:e2e` | Playwright tests in `tests/e2e/` at 1440, 360 and 320 px, with axe |
| `npm run lint` / `npm run typecheck` | ESLint with the repository rules, TypeScript |
| `npm run check:copy` | Banned words and claims in `app/`, `components/`, `docs/`, `src/views/`, `prompts/`, `power/` and this README, and "Not legal advice" on every compliance route |
| `npm run check:licences` | Only permissive licences in `package-lock.json` |
| `npm run scan:secrets` | Secret patterns in the tree or in staged files |
| `npm run check:contrast` | Colour contrast of the design tokens in every theme |
| `npm run check:migrations` / `npm run check:append-only` | Row-level security on every table; append-only tables stay append-only |
| `npm run check:kiro` | Nothing under `.kiro/` is ignored by git |
| `npm run spec:sync` | Requirement ids cited in tasks and tests exist |
| `npm run redteam` | Prompt red-team cases through the AI Gateway (Simulator) |
| `npm run demo:refresh` | Rebuilds the demo seed and checks the sample files' counts |

Tests that need Postgres skip unless `AP_TEST_DATABASE_URL` points at a disposable, migrated database (append-only tables
keep their rows). The browser tests need `npm run build` first, a migrated database, the variables above with
`DEMO_ENABLED=true`, and `npx playwright install chromium`; they start the Web process and the Worker themselves.

CI (`.github/workflows/ci.yml`) runs the checks, the unit tests on Postgres, the infra tests and the build on every pull request to `main` and on every push to `main`. The browser tests run on push to `main` and when started by hand.

## How Kiro was used

| Kiro feature | Files | What it changed in the build |
|---|---|---|
| Spec | [`.kiro/specs/action-potential/`](.kiro/specs/action-potential) (`requirements.md`, `design.md`, `tasks.md`) | EARS requirements with AC-R ids drive every task; tests cite the ids, and `spec:sync` checks them |
| Steering | [`product.md`](.kiro/steering/product.md), [`tech.md`](.kiro/steering/tech.md), [`structure.md`](.kiro/steering/structure.md) | Product scope and non-goals, the stack, folder layout and test rules, always included |
| Steering | [`compliance.md`](.kiro/steering/compliance.md), [`prompts.md`](.kiro/steering/prompts.md), [`ui.md`](.kiro/steering/ui.md), [`copy-voice.md`](.kiro/steering/copy-voice.md) | Consent and import rules, prompt layout, design tokens and themes, plain-English copy, included by file match or by hand |
| Hook H1 | [`h1-parser-guard.json`](.kiro/hooks/h1-parser-guard.json) | Runs the importer tests when a parser file is saved |
| Hook H2 | [`h2-rls-guard.json`](.kiro/hooks/h2-rls-guard.json) | Checks row-level security on every new migration |
| Hook H3 | [`h3-append-only-guard.json`](.kiro/hooks/h3-append-only-guard.json) | Keeps the audit and consent tables append-only |
| Hook H4 | [`h4-prompt-red-team.json`](.kiro/hooks/h4-prompt-red-team.json) | Runs the red-team cases of a prompt when it is saved |
| Hook H5 | [`h5-copy-and-claims.json`](.kiro/hooks/h5-copy-and-claims.json) | Runs the copy check on pages and docs |
| Hook H6 | [`h6-contrast-and-axe.json`](.kiro/hooks/h6-contrast-and-axe.json) | Runs the contrast check and axe when styles change |
| Hook H7 | [`h7-secret-scan.json`](.kiro/hooks/h7-secret-scan.json) | Blocks a `git commit` with a secret in the staged files |
| Hook H8 | [`h8-spec-sync.json`](.kiro/hooks/h8-spec-sync.json) | Runs `spec:sync` when the requirements change |
| Hook H9 | [`h9-demo-seed-refresh.json`](.kiro/hooks/h9-demo-seed-refresh.json) | Rebuilds and checks the demo seed when it changes |
| Hook H10 | [`h10-docs-page.json`](.kiro/hooks/h10-docs-page.json) | Asks for the feature's Docs_Page and a build log entry after each task |
| Custom agents | [`compliance-reviewer`](.kiro/agents/compliance-reviewer.md), [`copy-editor`](.kiro/agents/copy-editor.md), [`importer-builder`](.kiro/agents/importer-builder.md) | Review of consent, import and draft code; copy edits; importer parsers with property tests |
| MCP configuration | [`.kiro/settings/mcp.json`](.kiro/settings/mcp.json) | Build-time servers: read-only Postgres, a browser, fetch and GitHub |
| Kiro Power | [`power/`](power) | The ActionPotential MCP server with the `event-follow-up` and `consent-audit` skills |

`OWNER TODO: screenshots of two Hooks firing in Kiro (AC-R22.2), for example docs/gallery/hook-h5.png and
docs/gallery/hook-h7.png.`

`OWNER TODO: the demo prompt above with Kiro's answer (AC-R20.5, AC-R22.3).`

The build log of every task and session is in [docs/build-log.md](docs/build-log.md) (also at `/docs/build-log` in the
App), and design choices are in [docs/decisions.md](docs/decisions.md).

## Gallery

`OWNER TODO: screenshots of the key pages in the light, dark and Kiroween themes at desktop and phone widths, under
docs/gallery/ (task 32.2).`

## Pre-existing work

None. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists every pre-existing item with its origin and licence; the
target is none. Dependencies are listed in `package.json` and checked by `npm run check:licences`, which accepts only
permissive licences.

## Other AI tools used

`OWNER TODO: list every AI tool other than Kiro used during the period and what it was used for, including any tool used
to write planning documents such as the PRD (AC-R22.4, AC-R49.10).`

## Licence

MIT. See [LICENSE](LICENSE).
