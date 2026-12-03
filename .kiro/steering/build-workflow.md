---
inclusion: always
---

# Build workflow (owner standing instruction, 2026-12-01; CR-02 waves added 2026-12-03)

The active spec is `.kiro/specs/action-potential-cr-02/` (source: `PRD/ActionPotential-prd-addendum-02.md`). CR-01
(`.kiro/specs/action-potential-cr-01/`) is built; its last open task, 51, is delivered by CR-02.

## Standing rules (every spec)

1. **No interruptions.** Stop to ask the owner only for a genuine blocker: something that cannot be built or decided from the PRD addenda, the spec and `docs/decisions.md`. Otherwise use the recommended option and record it.
2. **A whole wave at once.** Build every task of a wave in one go. While building, run only lint, typecheck and unit tests (with Postgres when the task needs it). Never run Playwright locally during a wave, not even for one spec file (owner rule, 2026-12-03).
3. **The gate comes only at the end of a wave.** It covers lint, typecheck, every check script, migrations applied twice, unit tests with Postgres, `npm run build`, the infra tests when `infra/` changed, and the docker build (design, "Gates").
4. **Local e2e runs exactly three times:** at the end of Wave 1, the end of Wave 2 and the end of Wave 3, on desktop-1440, mobile-360 and narrow-320 with axe. Never at any other time. A failure found then is fixed with lint and unit tests, and the e2e is rerun only for the failed specs before the gate closes. CI's own e2e job (pushes to `main` and manual runs) is unaffected.
5. **Park and continue.** When a test fails or a step cannot go on:
   - park it in `docs/parked.md` (task id, what failed, why, what it needs);
   - move on to the next task that does not depend on it;
   - retry the parked items at the next gate.
6. **No git or hosting waits.** Do not wait for a push or pull, and do not handle local or AWS hosting; the owner does both.
7. **Report once per wave.** Say what was built, the gate result and the parked items.
8. **Decisions.** When a decision is needed, give each option with pros, cons and impact, and a recommendation; record it in `docs/decisions.md`.

## CR-02 waves, zones and branches

- **Waves:** W0 contracts (Z0 alone), W1 bugs and loop breaks, W2 features and one shell, W3 hardening, W4 release; gates G0 to G4.
- **Zones:** Z0 (orchestrator) and builders ZA to ZL, each with a disjoint Owns list in the CR-02 design. A zone edits only its own paths; any other change is a request in its JSON report, applied by Z0.
- **Contracts first:** zones meet only through the contract files Z0 writes in Wave 0. A signature change is a request to Z0.
- **Migrations:** each zone writes only its reserved file (0037 to 0046); spares 0047 to 0049 are assigned by Z0.
- **Branches:** `cr2/integration` from `main`; one branch per zone per wave, `cr2/w<wave>-z<letter>`; Z0 merges zones in the order ZJ, ZA, ZB, ZD, ZF, ZC, ZE, ZG, ZI, ZH, ZK, ZL.
- **After a gate:** integration merges to `main` before the `submission` tag and to `develop` after it (D9).
- **Status:** tick the task boxes, then run `npm run status`; never edit `docs/task-status.md` by hand.
