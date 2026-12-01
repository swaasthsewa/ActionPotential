// Postgres NextActionStore (task 23.1). Facts come from loadPersonFacts, the same reader the Today, People and Pipeline pages
// use, so the stored next action and the one shown agree. One open row per Person is held by the partial unique index
// next_actions_one_open_idx (migration 0020); the upsert replaces it.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { loadPersonFacts } from "../../views/today-store.ts";
import type { NextActionStore } from "./step.ts";

export function createPgNextActionStore(client: TxClient): NextActionStore {
  return {
    facts: async (ws, personId) => (await loadPersonFacts(client, ws, personId)).facts[0]?.facts ?? null,
    saveOpen: (ws, row) =>
      withWorkspace(client, ws, async (tx) => {
        await tx.query(
          `INSERT INTO next_actions (workspace_id, person_id, kind, due_on, reason, status) VALUES ($1::uuid, $2::uuid, $3, $4::date, $5, 'open')
           ON CONFLICT (workspace_id, person_id) WHERE status = 'open'
           DO UPDATE SET kind = EXCLUDED.kind, due_on = EXCLUDED.due_on, reason = EXCLUDED.reason`,
          [ws, row.personId, row.kind, row.dueOn, row.reason],
        );
      }),
  };
}
