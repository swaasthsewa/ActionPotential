# Parked items

Work that could not be finished in its phase, with what it needs. Each item is retried at the next phase gate
(`.kiro/steering/build-workflow.md`).

| Phase | Task | What is parked | Why | Needs |
|---|---|---|---|---|
| A | 7.1 | An e2e showing the organisation of an imported and a captured person on People and Person | The Postgres tests cover all three write paths; the People and Person pages are rebuilt in phase C and D | Add the assertion to the new People and Stitch Board e2e specs |
| A | 2.1 | A specific refusal message when the AI Gateway refuses a revival draft after drafting (injection or digits) | The Gateway enforces both before anything is stored; the page shows the generic "A draft was not made" | The preflight strip (task 28.3) shows the check that failed |
| A | 41 | Redeploy with `DEMO_ENABLED=true`; Kiro MCP servers and hooks on Windows | Owner actions | The owner |
| C | 21.1 | Kabir Mehta's seeded deal (₹2,00,000) has no price fact with a quote, so the Quoted value KPI and his board column count ₹0 while his card shows the amount | The Evidence rule counts only quoted values backed by a price fact | Add a confirmed price fact from his "Quoted Rs 2,00,000" interaction in the demo seed |
| D | 28.3 | The daily revival job in `job-deps.ts` still scores deals of withdrawn people | Out of the agent's file scope | Filter on `people.status = 'active'` in the job's open-deal read |
| D | 25.1 | WhatsApp line numbers exist only for imports made after this change; card-derived facts have no stored AI model | No backfill | Re-import, or add the model to captures |
| F | 37 | With JavaScript fully off, streamed pages (including the public showcase and pricing) show only the root "Loading…" state, because React swaps the streamed content in with inline scripts | CR1-R13.2 asks for a root loading state, which wraps every route | Move the signed-in pages into an `app/(app)` route group that holds `loading.tsx`, so public pages render without the loading boundary |
| F | 54.4 | Some seeded plan limits (AI budgets, MCP and API rates, storage) are proposals; the Addendum gives no numbers | No owner numbers | The operator sets them in `/ops` (phase M) |
| H | 44.1 | A guardian-approved follow-up to a minor cannot be handed over: the minor has no contact of their own, and sending to the guardian's contact was not specified | Owner decision on the hand-over target for minors | Decide whether a guardian-approved follow-up goes to the guardian's contact, then add it to the hand-over link |
| H | 44.2 | The Stitch Board says "no follow-up may be drafted" for every minor, even after a guardian confirms (stricter than the gate) | Out of scope for the phase | Read the guardian receipt in `stitchView` |
