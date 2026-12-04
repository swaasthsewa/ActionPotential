# ActionPotential

**Every conversation becomes a follow-up you are allowed to send.**

Indian businesses meet their buyers at expos, school and college fairs, on WhatsApp and by email. Almost none of it
reaches a pipeline. ActionPotential reads the cards, chats and mail a business already has, joins each buyer into one
person with the exact line behind every fact, and drafts a respectful follow-up for each person who agreed to hear from
them. Every agreement is a signed receipt the buyer can withdraw in one tap, and nothing is ever sent by the app: you
approve each message and send it from your own WhatsApp or mail.

**[Watch the video](https://youtu.be/SOnc8O7MAqk)** · **[Try the live demo](https://actionpotential.axontrigger.com/demo)** · **[Manual, gallery and process flow](https://swaasthsewa.github.io/ActionPotential/)**
([manual PDF](docs/manual/ActionPotential-manual.pdf)) · **[For reviewers](docs/submission.md)** · **[Feature docs](docs/)**

Kiroween 2026, **Frankenstein** category: cards, chats, mail and consent records stitched into one pipeline. MIT licence.

![The ActionPotential feature graph: capture, understand, one person, the consent gate, act and hand over, built in Kiro](docs/video/feature-graph.png)

## Try it in two minutes

Open **<https://actionpotential.axontrigger.com/demo>** and pick a role. No account, no password and no payment: each button
builds your own private copy of a sample business, Sharma Educational Supplies, with sample data only. It is deleted after
24 hours. The AI is simulated and labelled *Simulated*, and nothing is sent to anyone.

| Role | Button on `/demo` | What you can do |
|---|---|---|
| Owner | "Sign in as owner" | Everything: imports, revival, the Approval desk, campaigns, the consent ledger, admin and the demo actions |
| Booth staff | "Sign in as booth staff" | Opens Expo Mode at the booth; sees the team's people and deals, with no settings, campaigns or consent ledger |
| Admissions officer | "Sign in as admissions officer" | A school open house and a college fair, where students under 18 need a guardian; opens Expo Mode at the fair; the same limits as booth staff |

In a demo copy, the **Judge Mode** panel at the bottom right is an 11-step tour, and the top bar links to **Kiro Lab**. The
[manual](docs/manual/README.md) walks the same ground as four people would, one screenshot per step.

### The golden path

1. Sign in as the owner. Today opens with what needs you and the demo actions.
2. **Import the sample WhatsApp chat:** 600 Hinglish messages become people, organisations, prices quoted and promises
   made, each with the line it came from.
3. **Import the sample mailbox:** 140 mails, 96 newsletters skipped with the reason, 9 threads, one where you owe a reply.
4. **Review:** confirm, edit, reject or merge what the AI was unsure of. Nothing uncertain reaches a record on its own.
5. **People:** Priya Nair met you at a book fair, then wrote on WhatsApp and by email. The Stitch board shows one person
   from three sources.
6. **Pipeline:** every deal by stage, with a next action and its reason.
7. **Revival:** Kabir Mehta "went quiet after the price", score 82. Revive, approve, and open the draft in WhatsApp.
8. **Expo Mode** on a phone: capture two cards with the network off; each syncs once when it is back.
9. **Simulate a visitor consenting at the booth:** the visitor's signed receipt. Withdraw, and their waiting draft is
   blocked.
10. **Tamper with the ledger:** the check names the first broken event; the stored ledger still passes.
11. **In Kiro**, through the ActionPotential Power: "Using ActionPotential, tell me who from yesterday's expo I should
    follow up first and draft the messages for my approval."

Steps 1 to 10 run in order as a browser test (`tests/e2e/demo-path.spec.ts`), at desktop and two phone widths, on local
builds and against the live site.

## What it does

| | |
|---|---|
| **Expo Mode** | Photograph a card in two taps, front and back, also offline. Tag it hot, warm or cold and record how the visitor agreed. A visitor can scan the booth QR and agree on their own phone. |
| **Imports** | WhatsApp chat exports (one-to-one and group chats, where you pick the buyers), mailbox files (one person per sender), pasted chats and card batches. Devanagari and Tamil names are kept as written, with a Latin form for search. |
| **One person per human** | Cards, chats and mail join into one timeline. A possible match waits on the Review queue and is never merged on its own. |
| **Revival** | Deals that stopped moving, with the reason and a score, and a short, respectful draft. Move the demo clock 30 days to watch deals go quiet. |
| **Approval desk** | Every draft waits for you, with its evidence and a number check. Keyboard: J and K move, A approves, E edits, S skips. Approved drafts open in your own app; "I sent it" sets a reminder. |
| **Reminders** | On Today with Done and Snooze, as calendar files, and an opt-in morning brief to your own Slack, Discord or Zapier. |
| **Campaigns** | One draft per person who agreed to that purpose on that channel, in waves, each approved by a person. CSV exports and printable receipts. |
| **Consent records** | Each agreement is a signed, hash-linked receipt. Buyers withdraw in one tap; students under 18 need a parent or guardian, and admissions updates go to the parent. The ledger check finds any changed record. |
| **MCP server and Kiro Power** | Ask your assistant who to follow up first, and get drafts back for approval. |

It does not send messages, send in bulk, read WhatsApp or mailboxes live (export files only), scrape, or use bought data.

| | | |
|---|---|---|
| ![Today](docs/gallery/today-kiroween-1440.png) | ![Priya Nair's Stitch board](docs/gallery/person-kiroween-1440.png) | ![Revival](docs/gallery/revival-kiroween-1440.png) |
| Today | One person from three sources | Revival |
| ![Approval desk](docs/gallery/approvals-kiroween-1440.png) | ![Consent ledger](docs/gallery/consent-kiroween-1440.png) | ![Expo Mode on a phone](docs/gallery/expo-mode-kiroween-360.png) |
| Approval desk | Consent ledger | Expo Mode on a phone |

More in the [gallery](https://swaasthsewa.github.io/ActionPotential/gallery/): every key page in the light, dark and Kiroween themes, at desktop and phone
widths.

## How Kiro was used

ActionPotential was built in Kiro from three specs: the original build and two change requests, each with requirements,
a design and tasks. The second change request was built in waves by parallel agents, each in its own worktree, with Kiro
merging and testing between waves.

| Kiro feature | Where | What it did for the build |
|---|---|---|
| Specs | [`action-potential`](.kiro/specs/action-potential), [`action-potential-cr-01`](.kiro/specs/action-potential-cr-01), [`action-potential-cr-02`](.kiro/specs/action-potential-cr-02) | Numbered requirements drive every task; tests cite the ids, and `npm run spec:sync` checks that every id exists |
| Steering | [`product.md`](.kiro/steering/product.md), [`tech.md`](.kiro/steering/tech.md), [`structure.md`](.kiro/steering/structure.md), [`compliance.md`](.kiro/steering/compliance.md), [`prompts.md`](.kiro/steering/prompts.md), [`ui.md`](.kiro/steering/ui.md), [`copy-voice.md`](.kiro/steering/copy-voice.md) | Scope and non-goals, the stack, consent and import rules, prompt layout, design tokens and plain-English copy |
| Hooks | [`.kiro/hooks/`](.kiro/hooks) (ten) | On save: parser tests, row-level security, append-only tables, prompt red-team, copy and claims, contrast and axe, spec sync, the demo seed; a secret scan before each commit; a docs page after each task |
| Custom agents | [`compliance-reviewer`](.kiro/agents/compliance-reviewer.md), [`copy-editor`](.kiro/agents/copy-editor.md), [`importer-builder`](.kiro/agents/importer-builder.md) | Consent and draft review, copy edits, importer parsers with property tests |
| MCP | [`.kiro/settings/mcp.json`](.kiro/settings/mcp.json) | Read-only Postgres, a browser, fetch and GitHub while building |
| Kiro Power | [`power/`](power) | The ActionPotential MCP server with the `event-follow-up` and `consent-audit` skills |

The site's own **[Kiro Lab](https://actionpotential.axontrigger.com/lab)** page lists the specs, hooks and agents with their
counts. Every session is in the [build log](docs/build-log.md), and every design choice, with the options weighed, is in
[decisions](docs/decisions.md).

## Built to be trusted

- **Consent first:** a draft is made only for a person with a recorded basis for that purpose and channel. Withdrawal
  blocks waiting drafts at once.
- **Signed, hash-linked ledger:** receipts and events are append-only; signing keys rotate without breaking old receipts;
  a retention job follows what each receipt promises.
- **Tenant isolation:** forced row-level security on every table, checked on every migration.
- **AI behind one gateway:** token budgets, an injection check (English, Hinglish, Devanagari and Tamil), schema and
  quote checks, and red-team cases for every prompt. The demo runs the Simulators; the same checks pass on Amazon
  Bedrock (Claude Haiku 4.5, India profile) in a [live smoke test](https://github.com/swaasthsewa/ActionPotential/actions/runs/47367253895)
  on the host.
- **Tested:** 2,948 unit, property and Postgres tests; 48 browser test files at 1440, 360 and 320 px with axe in four
  themes; the golden path on the live site.

Not legal advice. ActionPotential helps a business keep its own consent records. It is not a registered consent manager
under DPDP.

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
  B[Amazon Bedrock]
  SIM[Simulators]
  M[MCP server]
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

- **Web** (`app/`, `proxy.ts`): Next.js 16 App Router with server components; logic in pure view-models (`src/views/`).
- **Worker** (`src/main-worker.ts`) and **Scheduler** (`src/main-scheduler.ts`): a Postgres job queue with leases,
  retries, idempotency keys and priorities. No database transaction is held across an AI or network call, so a retry never
  calls the AI twice or writes twice.
- **Uploads:** with S3 configured, the browser puts files straight into the bucket through a short presigned URL.
- **AI Gateway** (`src/platform/ai-gateway/`): the only path to a model. Versioned prompts in `prompts/`; deterministic
  Simulators stand in for Amazon Bedrock in Sandbox_Mode, which is what the demo runs.
- **Infrastructure** (`infra/`): one CDK stack in ap-south-1: an ARM64 EC2 host, RDS PostgreSQL 16, a private S3 bucket,
  ECR, CloudWatch and SSM parameters. See [AWS setup](docs/aws-setup.md).

## Run it locally

You need Node 22 and PostgreSQL 16.

```sh
npm ci
createdb actionpotential
npm run db:migrate -- "postgres://postgres:<password>@127.0.0.1:5432/actionpotential"
```

The migrations create roles that cannot log in. Create two local login users that inherit them:

```sql
CREATE ROLE ap_local_app LOGIN PASSWORD '<app password>' NOSUPERUSER NOBYPASSRLS IN ROLE ap_app;
CREATE ROLE ap_local_web LOGIN PASSWORD '<web password>' NOSUPERUSER NOBYPASSRLS IN ROLE ap_web_login;
```

Copy `.env.example` to `.env` and set:

| Variable | Local value |
|---|---|
| `APP_BASE_URL` | `http://localhost:3000` |
| `DATABASE_URL` / `AUTH_DATABASE_URL` | the `ap_local_app` and `ap_local_web` URLs |
| `AUTH_SECRET`, `CONSENT_MASTER_KEY` | two different random values of 32 characters or more |
| `DEMO_ENABLED` | `true` to offer `/demo` |

`SANDBOX_MODE=true` and `AI_MODE=simulator` are the defaults; leave `AWS_REGION` and `S3_BUCKET` empty. Then:

```sh
set -a && . ./.env && set +a
npm run dev                                   # the Web process, at http://localhost:3000/demo
NODE_ENV=development npm run start:worker     # in a second terminal (also npm run start:scheduler)
```

`npm run dev` accepts requests without a proxy. With `npm run build && npm start`, put a reverse proxy in front that adds
`X-Forwarded-For`, as Caddy does in the deployed stack.

## Scripts and tests

| Command | What it does |
|---|---|
| `npm test` | Unit, property and Postgres tests (Postgres tests need `AP_TEST_DATABASE_URL`) |
| `npm run test:e2e` | Playwright at 1440, 360 and 320 px with axe; `E2E_BASE_URL` runs it against a deployed site |
| `npm run lint` / `npm run typecheck` | ESLint with the repository rules, TypeScript |
| `npm run check:copy` / `npm run scan:secrets` | Banned claims and words, "Not legal advice" on every compliance route; secrets and real personal data |
| `npm run check:migrations` / `npm run check:append-only` | Row-level security on every table; append-only tables stay append-only |
| `npm run redteam` | Prompt red-team cases through the AI Gateway |
| `npm run check:contrast` / `npm run check:licences` | Colour contrast in every theme; permissive licences only |

CI (`.github/workflows/ci.yml`) runs the checks, the unit tests on Postgres and Windows, the infra tests, the build and the
Docker image on every pull request.

## Pre-existing work and licence

No pre-existing code: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists third-party items with their origin and
licence, and `npm run check:licences` accepts only permissive licences. ActionPotential is released under the
[MIT licence](LICENSE).

## Other AI tools used

Claude Opus and Gemini were used outside the repository, for reviews and planning documents. No code came from them:
everything in the repository was built with Kiro.
