# Parked items

Work that could not be finished in its phase, with what it needs. Each item is retried at the next phase gate
(`.kiro/steering/build-workflow.md`).

| Phase | Task | What is parked | Why | Needs |
|---|---|---|---|---|
| A | 7.1 | An e2e showing the organisation of an imported and a captured person on People and Person | The Postgres tests cover all three write paths; the People and Person pages are rebuilt in phase C and D | Add the assertion to the new People and Stitch Board e2e specs |
| A | 2.1 | A specific refusal message when the AI Gateway refuses a revival draft after drafting (injection or digits) | The Gateway enforces both before anything is stored; the page shows the generic "A draft was not made" | The preflight strip (task 28.3) shows the check that failed |
| A | 41 | Redeploy with `DEMO_ENABLED=true`; Kiro MCP servers and hooks on Windows | Owner actions | The owner |
