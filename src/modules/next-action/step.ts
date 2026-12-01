// The next-action step of the shared pipeline (task 23.1, AC-R9.2): for each person who passed the basis check, read the facts,
// run the Next_Action_Engine at the Clock's time and keep exactly one open next action per Person (an upsert, so running the
// step again replaces the open action and never adds a second one).
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { identityUuid } from "../identity/pg-store.ts";
import { nextAction, type NextAction, type NextActionFacts } from "./index.ts";

export interface NextActionRow {
  personId: string;
  kind: NextAction["kind"];
  reason: string;
  /** Local calendar date the action is due, or null. */
  dueOn: string | null;
}

export interface NextActionStore {
  /** Facts for one Person (uuid), or null when the Person is not there. */
  facts(workspaceId: string, personId: string): Promise<NextActionFacts | null>;
  /** Replaces the Person's open next action, or adds it when there is none. */
  saveOpen(workspaceId: string, row: NextActionRow): Promise<void>;
}

/** Workspace offset from UTC in minutes; India (+05:30) by default, matching workspaces.timezone. */
export const DEFAULT_UTC_OFFSET_MINUTES = 330;

/** Pure: the row the step stores for one Person. */
export function nextActionRow(personId: string, f: NextActionFacts, at: Date, offsetMinutes = DEFAULT_UTC_OFFSET_MINUTES): NextActionRow {
  const a = nextAction({ ...f, utcOffsetMinutes: f.utcOffsetMinutes ?? offsetMinutes }, at);
  const dueOn = a.dueAt ? new Date(new Date(a.dueAt).getTime() + offsetMinutes * 60_000).toISOString().slice(0, 10) : null;
  return { personId, kind: a.kind, reason: a.reason, dueOn };
}

/** The pipeline `nextAction` hook. Pipeline person ids (p_<item>) map to people.id with identityUuid. */
export function createNextActionStep(deps: { store: NextActionStore; offsetMinutes?: number; system?: () => Date }) {
  return async function step(ready: { personId: string }[], ctx: WorkspaceContext): Promise<NextActionRow[]> {
    const at = now(ctx, deps.system);
    const out: NextActionRow[] = [];
    for (const r of ready) {
      const personId = identityUuid(ctx.workspaceId, r.personId);
      const f = await deps.store.facts(ctx.workspaceId, personId);
      if (!f) continue;
      const row = nextActionRow(personId, f, at, deps.offsetMinutes);
      await deps.store.saveOpen(ctx.workspaceId, row);
      out.push(row);
    }
    return out;
  };
}

export function createInMemoryNextActionStore(facts: Map<string, NextActionFacts>): NextActionStore & { open(ws: string): NextActionRow[] } {
  const rows = new Map<string, NextActionRow>();
  return {
    facts: async (_ws, id) => (facts.has(id) ? structuredClone(facts.get(id)!) : null),
    saveOpen: async (ws, row) => void rows.set(`${ws}|${row.personId}`, { ...row }),
    open: (ws) => [...rows.entries()].filter(([k]) => k.startsWith(`${ws}|`)).map(([, v]) => ({ ...v })),
  };
}
