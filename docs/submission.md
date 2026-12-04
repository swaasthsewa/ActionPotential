# For reviewers: what was checked, and how to check it yourself

ActionPotential is a Kiroween 2026 entry in the **Frankenstein** category. This page lists what was tested on the live
site and how to repeat it.

- Video (3 minutes): <https://youtu.be/SOnc8O7MAqk>
- Live site: <https://actionpotential.axontrigger.com>. Start at `/demo`; no account or payment is needed.
- Manual, gallery and process flow, hosted: <https://swaasthsewa.github.io/ActionPotential/>
- Code: this repository, MIT licence. The specs, steering, hooks, agents and MCP settings are in `.kiro/`.

## The live site

- **Golden path:** `tests/e2e/demo-path.spec.ts` runs README steps 1 to 10 in a fresh demo copy, at 1440, 360 and 320 px.
  It passed 12 of 12 against the live site after the last deploy (commit `72489b8`, 2026-12-04).
- **The wider browser suite** last ran against the live site on 2026-12-04, before the Wave 5 fixes. Everything that can
  run against a deployed site passed. Four specs cannot run there:
  - `admin-tabs.spec.ts:221`, `trust.spec.ts:248` and `trust.spec.ts:332` sign up a new account, and sign-up is closed on
    the live site, so judges use the demo roles instead.
  - `marketing.spec.ts:141` reads the database directly.

  All four pass locally and in CI.
- **The old address** `13-234-126-183.sslip.io` answers 301 to the same path on the new one, so receipt links issued
  before the move still open.

Run the golden path yourself (Node 22, from the repository root):

```
npm ci && npx playwright install chromium
E2E_BASE_URL=https://actionpotential.axontrigger.com npx playwright test tests/e2e/demo-path.spec.ts
```

## AI on the live site

The live site runs the Simulators, so judges get the same results every time and nobody's tokens are spent. Every AI
value in a demo copy is labelled *Simulated*.

The real model was checked with the same code. The `bedrock-smoke` workflow
([run 47367253895](https://github.com/swaasthsewa/ActionPotential/actions/runs/47367253895)) ran
`scripts/smoke/bedrock-live.ts` in the live web container, with the host's AWS role and synthetic data only:
- **Text:** Amazon Bedrock, Claude Haiku 4.5 through the India inference profile, read a synthetic Hinglish chat in
  2.4 seconds. Its 8 facts passed the AI Gateway's schema, quote, secret and prompt checks, and each quote was found word
  for word in the chat.
- **Vision:** the model read the repository's sample card, which has grey bars instead of words. It correctly found no
  printed text, and its answer passed the schema and scan checks.

The choice and the options weighed are in [decisions](decisions.md), under "Real AI on the public site during judging".

## Tests in the repository

- **Unit, property and Postgres tests:** 2,948, run with `npm test`. The Postgres tests need `AP_TEST_DATABASE_URL`.
- **Browser tests:** 48 files at 1440, 360 and 320 px, with axe in every theme, run with `npm run test:e2e`.
- **CI** (`.github/workflows/ci.yml`) runs the checks on every pull request: unit tests on Postgres and on Windows, the
  infra tests, the build and the Docker image.

## Where to read more

| What | Where |
|---|---|
| How each session went | [Build log](build-log.md) |
| Every design choice, with the options weighed | [Decisions](decisions.md) |
| How Kiro was used, with counts | [Kiro usage](kiro-usage.md) and the site's [Kiro Lab](https://actionpotential.axontrigger.com/lab) |
| Every task and its state | [Task status](task-status.md) |
| Known gaps, parked on purpose | [Parked](parked.md) |
| What may change after the `submission` tag | [Permitted fixes](permitted-fixes.md) |
| Running it on AWS | [AWS setup](aws-setup.md) |
