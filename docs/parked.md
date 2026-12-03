# Parked items

Work that could not be finished in its phase, with what it needs. Each item is retried at the next phase gate
(`.kiro/steering/build-workflow.md`).

| Phase | Task | What is parked | Why | Needs |
|---|---|---|---|---|
| A | 7.1 | An e2e showing the organisation of an imported and a captured person on People and Person | The Postgres tests cover all three write paths; the People and Person pages are rebuilt in phase C and D | Add the assertion to the new People and Stitch Board e2e specs |
| A | 2.1 | A specific refusal message when the AI Gateway refuses a revival draft after drafting (injection or digits) | The Gateway enforces both before anything is stored; the page shows the generic "A draft was not made" | The preflight strip (task 28.3) shows the check that failed |
| A | 41 | Redeploy with `DEMO_ENABLED=true`; Kiro MCP servers and hooks on Windows | Owner actions | The owner |
| D | 25.1 | WhatsApp line numbers exist only for imports made after this change; card-derived facts have no stored AI model | No backfill | Re-import, or add the model to captures |
| F | 37 | With JavaScript fully off, streamed pages (including the public showcase and pricing) show only the root "Loading…" state, because React swaps the streamed content in with inline scripts | CR1-R13.2 asks for a root loading state, which wraps every route | Move the signed-in pages into an `app/(app)` route group that holds `loading.tsx`, so public pages render without the loading boundary |
| F | 54.4 | Some seeded plan limits (AI budgets, MCP and API rates, storage) are proposals; the Addendum gives no numbers | No owner numbers | Resolved in phase M: an operator sets them on the `/ops` Limits tab before publishing a plan |
| H | 44.1 | A guardian-approved follow-up to a minor cannot be handed over: the minor has no contact of their own, and sending to the guardian's contact was not specified | Owner decision on the hand-over target for minors | Decide whether a guardian-approved follow-up goes to the guardian's contact, then add it to the hand-over link |
| J | 50.3 | The live Amazon Transcribe adapter refuses with "not set up", so voice notes work only in Sandbox_Mode (Simulator) | Transcribe batch needs an S3 PUT, a job poller, an S3 delete and an IAM grant, none testable in the sandbox | Owner IAM grant for Transcribe and the S3 prefix, then build the adapter in `src/platform/ai-live/transcribe.ts` |
| L | 56.2 | The ops e2e specs use one operator per test and viewport, so a CI retry (retries: 1) of a failed ops test can be refused by the TOTP replay guard or the per-email limit | Real TOTP and limits are kept on in e2e on purpose | Give each retry its own operator email (testInfo.retry in the email), or wait one TOTP step before a retry |
| L | 59.1 | Health uptime counts the time before a process's first heartbeat in the window as down, so a fresh deploy reads a low percentage for 24 hours | Heartbeats start with the deploy | Start the window at the first heartbeat ever recorded, or label the figure "since <time>" |
| M | 64.1 | The `/admin` AI usage tab writes costs as "Rs 0.42" while the console writes "₹0.42" | Two formatters from different phases | Switch `src/views/admin-ai-usage.ts` to `formatRupeesPaise` from `src/ops/costing.ts` and update its tests |
| M | 62.1 | A retired plan version cannot be edited into a new draft from the UI, and nothing un-retires a plan | The store allows the first; the second was not asked for | Add "Edit as a new draft" on retired versions if operators need it |
| M | 63.2 | When a month AI token limit refuses a call, the user sees the Gateway's general "budget" wording, not the limit's reason and reset date | The Gateway has no user-facing route for it | Map the Gateway's budget refusal to `refusalText` where AI results are shown |
| CR-02 W1 | W1-D1 | A person's export (`exportPerson`) does not include their reminders, and a merged person's reminders stay on the merged-away id | Not in the task's scope | Add reminders to the export and move them on merge (ZD, Wave 2) |
| CR-02 W1 | W1-E4 | If the Worker process crashes on every attempt of a voice job, the recording stays with `voice_status` waiting | `claim_job` marks the job failed without running the handler | The W3 retention purge (W3-L8) deletes such recordings |
| CR-02 W1 | W1-E5 | The nameless-card path has no e2e: the Vision Simulator always reads a name | Unit and Postgres tests cover it | A Simulator fixture that reads no name |
| CR-02 W1 | W1-F2 | Staff see only Copy on the person page's guardian card; the share button and QR are on the student's view only | Outside W1-F2 | Reuse `GuardianShare` on the person page (ZC, Wave 2) |
| CR-02 W1 | W1-J3 | In a demo copy with a clock offset, the shown AI budget reset time can differ from when the day row actually resets (the row is keyed on Postgres UTC `now()`) | The budget table predates the clock offset | Key the day row on the workspace clock (ZL, W3-L4) |
