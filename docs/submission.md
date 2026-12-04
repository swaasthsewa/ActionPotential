# Submission plan

The submission period ends on **2026-12-04 at 14:00 PT** (22:00 UTC; 2026-12-05 03:30 IST). The video plan is in
[`docs/video/README.md`](video/README.md). This page is the order of work to the `submission` tag, what each step needs, and
what the scans of the live site found.

## Live site scans

Public URL: <https://actionpotential.axontrigger.com> (until 2026-12-04: <https://13-234-126-183.sslip.io>, which now redirects there).

### Scan 1: the Wave 2 build (2026-12-03, about 22:15 UTC)

- **Golden demo path** (`tests/e2e/demo-path.spec.ts`, README steps 1 to 10): 12 of 12 passed, at 1440, 360 and 320 px.
  Steps 4 to 6 (Review, Priya Nair's timeline, the Pipeline), which the README listed as not yet run end to end, are part of
  this spec and passed on the live site.
- **The browser specs that need no database access**, at 1440 px: 179 passed, 8 failed, 1 did not run. None of the 8 is a
  gap in the Wave 2 build:

| Failed spec | Why | Action |
|---|---|---|
| `admin-tabs.spec.ts:203` (signing key rotation words) | Wave 3 feature (W3-L8), not live yet | Scan 2 |
| `card-review.spec.ts:105` (front and back of a card) | Wave 3 feature (W3-E11) | Scan 2 |
| `lab.spec.ts:35` (task counts "83 of 86") | The live `/lab` counts the Wave 2 tasks: 68 of 86 | Scan 2 |
| `quick-lead.spec.ts:98` ("Possible matches" wording) | Wave 3 wording (W3-C8) | Scan 2 |
| `admin-tabs.spec.ts:221`, `trust.spec.ts:248`, `trust.spec.ts:332` | They sign up a new account; sign-up is closed on the live site (`SIGNUP_OPEN` off, decision in Wave 0), so the form shows "Ask for an invite" | None: judges use the demo personas. Run these locally only |
| `marketing.spec.ts:141` (draft pricing) | Needs direct database access, which a remote run does not have | None: covered locally and in CI |

- **Video rehearsal:** all six product clips recorded from the live site (`tests/video/*.shot.ts`), in the Kiroween theme.

### Scan 2: the Wave 3 build (2026-12-04 05:00 IST, automatic)

A GitHub Actions run on the branch `ops/live-scan` (workflow `.github/workflows/live-scan.yml`, that branch only) waits
until 05:00 IST, then until the site serves the Wave 3 build (it checks `/icon-192.png`, which ships in Wave 3, every 10
minutes until 08:00 IST). Then it runs the golden demo path at all three widths and the same database-free specs at 1440 px,
and writes the results to the run's summary, with the reports as an artifact. If Wave 3 is not live by 08:00 IST, it scans
the Wave 2 build and says so in the summary.

Run: <https://github.com/swaasthsewa/ActionPotential/actions/runs/47218909457>

Expected on Wave 3: the four Wave 3 failures above pass; the three sign-up specs and the database spec still cannot run
remotely.

**Result (run 47218909457, Wave 3 build, 2026-12-03 23:30 UTC):** the golden demo path failed at step AC-R46.8 at all three
widths, and 24 of the 28 wider failures have the same cause. Expo Mode cards stay "waiting to sync" because the browser's
upload to S3 is refused:
- The page signs each upload with `If-None-Match: *` (no overwrite), so the browser asks S3 first whether it may send that
  header.
- The live bucket's CORS rule allows only `content-type` (checked with curl: a preflight with `content-type` answers 200,
  with `if-none-match` 403). The repo's stack allows both, so the bucket still has an older rule: the infra stack was not
  redeployed with Wave 3.
- **Fix (owner):** `cd infra && npx cdk deploy -c domain=13-234-126-183.sslip.io` (with the other `-c` values from
  `docs/aws-setup.md`). No code change. Then run scan 2 again.

The other 4 failures are the expected remote-only cases (three sign-up specs, one database spec). Everything that does not
upload a card or a voice note passed.

## Order of work

| # | Step | Who | Needs | Done when |
|---|---|---|---|---|
| 1 | Merge PR #54 (Wave 3) and deploy it | Owner | The three new settings (`AI_TEXT_MODEL_ID`, `AI_VISION_MODEL_ID`, `TRANSCRIBE_ENABLED` off); the infra redeploy with `-c domain=13-234-126-183.sslip.io`; web, worker and scheduler restarted together after the migrations | The deploy script prints `deploy: healthy on <tag>`, and `/ops/health` shows one commit for all three processes |
| 2 | Scan 2 | Automatic | Step 1 before 08:00 IST | The run's summary is green, apart from the four expected remote-only cases |
| 3 | Fix what scan 2 finds | Agent | The run's report | A fix on `cr2/w4-release`, then a redeploy |
| 4 | Record the product clips again on the Wave 3 build | Agent | Step 1 | `video-out/shots/*.webm`, checked frame by frame |
| 5 | Gallery screenshots (W4-02) | Agent | Step 1 | `docs/gallery/` holds every key page in three themes at 1440 px and the phone pages at 360 px, including the CR-02 pages (campaigns, reminders on Today, time travel and paste on `/demo`, the two-sided card review, `/verify`) |
| 6 | The Kiro recording: the spec, a hook firing, the demo prompt and its answer | Owner | Kiro with the ActionPotential Power | One screen recording; two hook screenshots and the prompt's answer for the README |
| 7 | Voice-over and cut | Owner | Steps 4 and 6 | The video is 3:00 or less, on a public video site |
| 8 | README owner items | Owner, agent drafts | Steps 6 and 7 | Category confirmed against the rules page, video link, hook screenshots, the demo prompt's answer, the list of other AI tools used |
| 9 | Repository public, Devpost entry | Owner | Steps 7 and 8 | The repository is public with `LICENSE` in About; the Devpost form is filled in |
| 10 | Tag `submission` on the judged commit; create `develop` | Owner (agent can prepare) | Steps 1 to 9 | Before 2026-12-04 14:00 PT. After the tag, only permitted fixes reach `main` (`docs/permitted-fixes.md`, the judged-branch workflow) |

## Checklist (PRD section 15.4)

| Item | State |
|---|---|
| Public repository created in the period; `LICENSE` (MIT) in About | Owner: make it public |
| `.kiro` committed (specs, steering, hooks, settings); CI green | Done; CI green on PR #54 |
| README: every section, how Kiro was used, other AI tools | Owner items in step 8 |
| `THIRD_PARTY_NOTICES.md` | Present |
| Public URL live; persona sign-in works; no payment needed | Done on the Wave 2 build (scan 1); scan 2 for Wave 3 |
| Demo video public and within the limit | Steps 4, 6 and 7 |
| Gallery: light, dark, Kiroween; desktop and phone | Step 5 |
| Category (Frankenstein); bonus entries | Owner: confirm against the rules page |
| `submission` tag before the deadline; `develop` branch | Step 10 |
| AWS stack runs until at least 2027-01-31; alarms, budget alert, daily demo check | Owner: the daily demo check needs the repository variable `PUBLIC_URL` |

## Owner items moved out of the README

The README is now the public face of the project, so the owner to-do lines were taken out of it. They still need doing
before the tag:

| Item | Where it goes when done |
|---|---|
| Demo video link (3:00 or less) | A "Watch the video" link next to "Try the live demo" at the top of the README, and on Devpost |
| The list of AI tools other than Kiro used in the period (including any used for the PRD) | A short "Other AI tools used" section at the end of the README; the hackathon asks for it (AC-R22.4) |
| Two hook screenshots and the demo prompt with Kiro's answer | Under "How Kiro was used" in the README (from the Kiro screen recording, `docs/video/README.md`) |
| The category, confirmed against the live rules page | The README says Frankenstein; change it there if the rules say otherwise |

## Faster deploys

The Wave 2 deploy took about an hour, and almost all of it was the image build: `npm run build` ran for 1,809 seconds on
the laptop, because the images are built for the ARM64 (Graviton) host and Docker Desktop emulates ARM64 on an x86
machine. The host part (migrations, pull, restart, health check) took a few minutes.

| Option | How | Time | Notes |
|---|---|---|---|
| A. The deploy workflow (recommended) | Actions tab, "deploy", Run workflow on `main` | About 10 minutes: a native ARM64 runner builds in a few minutes | Already in the repo (`.github/workflows/deploy.yml`). Needs two repository variables once: `AWS_DEPLOY_ROLE_ARN` (stack output `GitHubDeployRoleArn`) and `AP_INSTANCE_ID` (stack output `InstanceId`); optional `PUBLIC_URL`. No AWS keys are stored: it signs in through GitHub OIDC |
| B. Redeploy an image already in ECR | `SKIP_BUILD=1 scripts/deploy/push-and-deploy.sh <instance-id> <tag>`, or the workflow's `image_tag` input | A few minutes | For a rollback or a config-only change; no build |
| C. Laptop build | `scripts/deploy/push-and-deploy.sh <instance-id>` | About an hour on x86, minutes on an ARM64 Mac | What was used so far |

What goes to AWS: the Docker build context is trimmed by `.dockerignore`. `.env`, `.git`, tests, the PRD and `infra/`
(except `parameters.json`) never leave the machine. Since this change the screenshots, the manual, the video stills and any
local recordings (`docs/gallery`, `docs/manual`, `docs/video`, `video-out`, `*.webm`, `*.pdf`) are left out too: about
20 MB that was going into the image and up to ECR three times. A test (`tests/unit/lab.test.ts`) keeps them out.

### Scan 3: after the infra and app deploys (2026-12-04, about 10:10 to 11:00 UTC)

- The deploy workflow ran in 4 minutes (build on a native ARM64 runner, push, migrate, restart, health over HTTPS).
- Card photo uploads work on the live site: the browser's PUT to S3 answers 200 and the card syncs.
- Three test-only problems were fixed: on a remote run the tests no longer add an `X-Forwarded-For` header (the browser
  also sent it to S3, which refused it); two card batch checks expect the S3 site's answer; the WhatsApp hand-over wait ends
  when the navigation commits.
- Golden demo path and card review: 36 passed, 3 skipped (the no-script batch, parked) at 1440, 360 and 320 px.

## Moving to actionpotential.axontrigger.com (owner decision, 2026-12-04)

- The plan first named `axonstreak.com`; it moved to `axontrigger.com` the same day. `axontrigger.com` is registered with
  Namecheap name servers.
- Done in code: the old address redirects to the new one once `PREVIOUS_SITE` is set (PR #60); every link in the README,
  the manual and the video docs points at the new address (PR #61, merged).
- Still to do: the `actionpotential` A record, then the stack, the three parameters, a deploy and `PUBLIC_URL`. Until the
  A record exists, links to the new address do not open; the old address keeps serving the site.
- Steps: `docs/aws-setup.md`, "Moving to a new domain".

### Switch done and scan 4 (2026-12-04, 11:20 to 12:30 UTC)

- `https://actionpotential.axontrigger.com` serves the site; HTTP redirects to HTTPS; `13-234-126-183.sslip.io` answers
  301 to the same path on the new address (an old receipt link keeps its path and query). The upload pages allow the
  bucket in `connect-src`, and the bucket's CORS rule now names the new address.
- Golden demo path: 12 of 12 passed at 1440, 360 and 320 px.
- The specs that need no database, at 1440 px: everything passes apart from the four that cannot run against a deployed
  site (three sign up a new account, closed on the live site; one reads the database). One test waited for WhatsApp's own
  page to finish loading and was fixed to end when the navigation commits.
