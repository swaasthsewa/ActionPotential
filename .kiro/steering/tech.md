---
inclusion: always
---

# Technology standards

Source: PRD sections 4.1, 4.2 and 6.4; amended to the stack as built by Addendum 02 section 2.2 (CR1-R50.13, CR-Q03).
Requirements: AC-R16.1, AC-R16.2, CR2-R4.5.

## Stack

| Layer | Choice | Rule |
|---|---|---|
| Language | TypeScript, strict mode | No `any` without a comment that says why; no non-null assertions on external data |
| Web | Next.js App Router with React | Server components by default; client components only for interaction |
| Validation | Hand-written typed validators (no Zod) | Every input boundary (HTTP, form, file import, AI output, environment) is parsed by a validator in the module that owns it; AI output schemas live in `prompts/<purpose>/schema.ts` |
| Database | PostgreSQL 16 through `pg` with raw, parameterised SQL (no ORM) | Migrations are SQL files in `db/migrations/`, numbered and forward-only, applied by `npm run db:migrate` |
| Jobs | Postgres-backed queue in a separate worker process | Every job is idempotent |
| Tests | `node:test` run by Node 22 with `--experimental-strip-types`; a seeded PRNG property helper (no fast-check); Playwright with axe | Property tests for every invariant; Postgres tests run when `AP_TEST_DATABASE_URL` is set |
| Offline | Service worker and IndexedDB for Expo Mode | Captures survive no network and a browser restart |
| Auth | Own email and password auth: scrypt (`src/platform/auth/password.ts`), hashed session tokens, an HttpOnly cookie; a separate `/ops` zone with TOTP | No magic link. The only mail is a password reset link to the account's own address, through the account mail port (CR-02 D1); owner-issued and operator-issued links stay |
| Time | One clock port | Direct reads of system time outside the clock module are blocked by lint |

Packages: npm with `package-lock.json`; CI and the Docker image install with `npm ci`. Runtime dependencies are
`next`, `react`, `react-dom`, `pg`, `qrcode-generator` and `jsqr`; anything new needs a reason in `docs/decisions.md`.

Dependencies must be permissive (MIT, Apache-2.0, BSD, ISC). No AGPL, GPL, LGPL, SSPL, BUSL or Commons Clause.

## Backend rules

1. **Tenancy and RLS.** Every tenant table has `workspace_id` and forced row-level security. App and worker roles have
   no `BYPASSRLS` and do not own tables. Each request and job runs in a transaction that sets `app.workspace_id`.
   Public token routes first call one narrow `SECURITY DEFINER` function that takes the token hash and returns only the
   workspace id and target id. A test proves workspace A cannot read workspace B (AC-P1).
2. **Append-only records.** `audit_log`, consent receipts, consent events and `ledger_checkpoints` reject `UPDATE` and
   `DELETE` through a trigger. Corrections are new rows. The one exception is the erasure `SECURITY DEFINER` function,
   which may null a receipt's payload columns and nothing else.
3. **Audit.** Every change to a person, consent, draft, approval, import or setting writes an audit entry (who, what,
   when, before and after, personal fields masked).
4. **Provider ports and Simulators.** AI text, AI vision, speech to text and object storage are typed ports, each with
   a live adapter and a Simulator. The Simulator is the default in Sandbox mode. No live adapter runs in the public
   demo unless switched on.
5. **AI gateway.** Every model call goes through one gateway with a named purpose: `card_extract`, `chat_extract`,
   `email_extract`, `signature_parse`, `stall_reason`, `revival_draft`, `follow_up_draft`, `note_summarise`,
   `voice_transcribe`. Each has a versioned prompt file, a Zod output schema, a token budget and a cost record.
6. **Outside text is data.** Text from a card, chat, mail or voice note goes in a delimited data block, never in the
   instructions. An injection check scores it first; above the threshold it is withheld and flagged.
7. **Evidence for every fact.** No fact is stored without its source item, its exact quote or image region, and a
   confidence of high, medium or low. Low confidence goes to the review queue.
8. **Nothing sends without a person.** Approval hands a ready message to the user's own WhatsApp (`wa.me`) or mail app
   (`mailto:`) and records the hand-over.
9. **Consent gate.** One module decides whether a person may receive a message for a purpose on a channel. It has no
   off switch. Drafting, approval and hand-over all call it (AC-P5).
10. **Secrets.** Keys live only in environment variables, read through one typed config module (direct `process.env`
    reads are blocked by lint). Keys are never logged. The consent master key is env-only. Each workspace's Ed25519
    key is derived with HKDF-SHA-256 from the master key and the workspace's `signing_key_id`.
11. **Safe uploads.** Limits: WhatsApp `.zip` 50 MB, `.mbox` 200 MB, image 10 MB. Presigned URLs to a private bucket.
    Sniff content type, check zips for path traversal and expansion bombs, delete raw files after processing.
12. **Idempotency.** Each import has a content hash (AC-P3). Each offline capture has a client-generated id (AC-P7).
13. **Rate limits.** Public routes are rate limited per IP and per receipt. The visitor form has a honeypot and a
    proof-of-work check.
14. **Security headers.** Strict CSP, HSTS, `X-Content-Type-Options`, referrer policy, and a permissions policy that
    allows camera and microphone only on Expo Mode pages.
15. **Observability.** Structured logs with request ids and no personal data; `/api/health`; per-purpose AI cost and
    latency.
16. **One clock.** Every time-based rule reads time from the clock port, which takes the workspace context so the demo
    offset (Post-GP) needs no change to callers.

## AWS deployment (`ap-south-1`)

- One EC2 (`t4g.medium`, Amazon Linux 2023, ARM64) running Docker Compose with `caddy`, `web`, `worker`, `scheduler`
  (`restart: unless-stopped`), an Elastic IP and an auto-recovery alarm.
- Amazon RDS PostgreSQL 16 (`db.t4g.micro`), single zone, private subnet, TLS required, 7-day backups.
- Private S3 bucket: public access blocked, SSE-S3, presigned URLs only, raw uploads deleted after 7 days.
- Caddy handles TLS. Security group opens 80 and 443 only; admin through SSM Session Manager, no SSH.
- Secrets in SSM Parameter Store `SecureString`; the instance role reads only `/actionpotential/*`.
- Images built in GitHub Actions, pushed to ECR; deploy role through OIDC, no long-lived AWS keys.
- Deploy through SSM Run Command: migrate in a one-off `web` container, `docker compose pull`, `up -d`. If
  `/api/health` fails, restore the previous images.
- Infrastructure as code with the AWS CDK in `/infra`. A daily scheduled GitHub Actions check signs in as a persona and
  runs one demo action. The stack runs until at least 2027-01-31.
