# Submission plan

The submission period ends on **2026-12-04 at 14:00 PT** (22:00 UTC; 2026-12-05 03:30 IST). The video plan is in
[`docs/video/README.md`](video/README.md). This page is the order of work to the `submission` tag, what each step needs, and
what the scans of the live site found.

## Live site scans

Public URL: <https://13-234-126-183.sslip.io>.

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
