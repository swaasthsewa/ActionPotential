---
inclusion: always
---

# Build workflow for the CR-01 spec (owner standing instruction, 2026-12-01)

The spec is `.kiro/specs/action-potential-cr-01/`. Build its phases in order, starting with phase A.

1. **No interruptions.** Stop to ask the owner only for a genuine blocker: something that cannot be built or decided from the PRD Addendum, the spec and `docs/decisions.md`. Otherwise use the recommended option and record it.
2. **A whole phase at once.** Build every task of a phase in one go. While building, run unit tests only (`npm test`, with Postgres when the task needs it).
3. **The gate comes only at the end of a phase.** It covers unit tests with Postgres, e2e on the three viewports, `npm run build`, lint, typecheck and every check script.
4. **Park and continue.** When a test fails or a step cannot go on:
   - park it in `docs/parked.md` (task id, what failed, why, what it needs);
   - move on to the next task or phase that does not depend on it;
   - retry the parked items at the next gate.
5. **No git or hosting waits.** Do not wait for a push or pull, and do not handle local or AWS hosting; the owner does both. Commit locally per phase so work is not lost.
6. **Report once per phase.** Say what was built, the gate result and the parked items.
