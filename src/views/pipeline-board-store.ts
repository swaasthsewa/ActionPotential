// Postgres reader for the /pipeline board (CR-01 tasks 22.1 and 22.2: CR1-R30.4, CR1-R31.2, CR1-R31.3). Reads only; every
// query runs in withWorkspace on the client it is given (build it on workspaceClient(), CR1-R1).
// The deals come from listDeals (src/modules/pipeline/pg-store.ts); each person's next-action facts, basis and minor flag
// from loadPersonFacts (the Today and People reader, so the pages never disagree); the stalled set from the Revival_Engine's
// own rule (stalledIds over the open Opportunities); and the evidence, organisation, Event and tag from one query below.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import { listDeals } from "../modules/pipeline/pg-store.ts";
import { stalledIds } from "../modules/pipeline/board.ts";
import { loadPersonFacts, PRICE_EVIDENCE_SQL } from "./today-store.ts";
import type { BoardDealInput, BoardEvidence, BoardLoad, BoardMinorInput, CaptureTag } from "./pipeline-board.ts";
import { guardianStatusFor } from "../modules/guardian/pg-store.ts";
import type { GuardianStatus } from "../modules/guardian/index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const textOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const TAGS: readonly CaptureTag[] = ["hot", "warm", "cold"];

/** The price Facts of PRICE_EVIDENCE_SQL, each with its quote and Simulated flag. Anything malformed is dropped. */
export function evidenceList(v: unknown): BoardEvidence[] {
  return (Array.isArray(v) ? v : []).flatMap((e: unknown) => {
    const o = (e ?? {}) as Record<string, unknown>;
    if (typeof o.quote !== "string" || o.quote.trim() === "") return [];
    return [{ value: typeof o.value === "string" ? o.value : "", quote: o.quote, simulated: o.simulated === true }];
  });
}

export interface DealExtras {
  organisation: string | null;
  event: string | null;
  tag: CaptureTag | null;
  inr: boolean;
  evidence: BoardEvidence[];
}

/**
 * Per deal: the person's organisation (or the deal's), the Event and tag of the person's latest capture, whether the deal is
 * in rupees, and its price Evidence (the Today rule, PRICE_EVIDENCE_SQL). One query for all the deals.
 */
export async function dealExtras(client: TxClient, ws: string, dealIds: readonly string[]): Promise<Map<string, DealExtras>> {
  const out = new Map<string, DealExtras>();
  if (dealIds.length === 0) return out;
  const rows = await withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT o.id, o.currency, coalesce(po.name, oo.name) AS org, lc.tag, lc.event, " +
          `${PRICE_EVIDENCE_SQL} AS evidence ` +
          "FROM opportunities o JOIN people p ON p.id = o.person_id AND p.workspace_id = o.workspace_id " +
          "LEFT JOIN organisations po ON po.id = p.organisation_id AND po.workspace_id = p.workspace_id " +
          "LEFT JOIN organisations oo ON oo.id = o.organisation_id AND oo.workspace_id = o.workspace_id " +
          "LEFT JOIN LATERAL (SELECT c.tag, e.name AS event FROM captures c JOIN events e ON e.id = c.event_id AND e.workspace_id = c.workspace_id " +
          "WHERE c.workspace_id = o.workspace_id AND c.person_id = o.person_id ORDER BY c.captured_at DESC, c.id DESC LIMIT 1) lc ON true " +
          "WHERE o.workspace_id = $1::uuid AND o.id = ANY($2::uuid[])",
        [ws, [...dealIds]],
      ),
    ),
  );
  for (const r of rows) {
    out.set(String(r.id), {
      organisation: textOrNull(r.org),
      event: textOrNull(r.event),
      tag: (TAGS as readonly unknown[]).includes(r.tag) ? (r.tag as CaptureTag) : null,
      inr: r.currency == null || r.currency === "INR",
      evidence: evidenceList(r.evidence),
    });
  }
  return out;
}

/**
 * The listed people marked as under 18 (CR1-R46.2), with their names and the status of their newest Guardian_Request, for the
 * "Minor protected" chip.
 */
export async function boardMinors(client: TxClient, ws: string, personIds: readonly string[], ctx: { workspaceId: string; clockOffsetDays: number }): Promise<{ minors: BoardMinorInput[]; guardian: Map<string, GuardianStatus> }> {
  if (personIds.length === 0) return { minors: [], guardian: new Map() };
  const rows = await withWorkspace(client, ws, async (tx) =>
    rowsOf(await tx.query("SELECT id, display_name, status FROM people WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[]) ORDER BY display_name, id", [ws, [...personIds]])),
  );
  const guardian = await guardianStatusFor(client, ws, rows.map((r) => String(r.id)), ctx);
  const minors = rows.map((r): BoardMinorInput => {
    const id = String(r.id);
    const status = r.status === "withdrawn" || r.status === "erased" ? r.status : "active";
    return { personId: id, name: typeof r.display_name === "string" ? r.display_name : "", status, guardian: guardian.get(id) ?? null };
  });
  return { minors, guardian };
}

/**
 * Everything the board shows. A deal is listed when its person is listed (not merged away, not only named in someone else's
 * message, within loadPersonFacts's TODAY_PEOPLE_LIMIT), as on /people.
 */
export async function loadBoard(client: TxClient, ws: string, system?: () => Date): Promise<Extract<BoardLoad, { ok: true }>> {
  const ctx = await loadWorkspaceContext(client, ws);
  const loaded = await loadPersonFacts(client, ws);
  const deals = await listDeals(client, ws);
  const extras = await dealExtras(client, ws, deals.map((d) => d.id));
  const minors = await boardMinors(client, ws, loaded.raw.filter((p) => p.minor).map((p) => p.personId), ctx);
  const raw = new Map(loaded.raw.map((p) => [p.personId, p]));
  const facts = new Map(loaded.facts.map((f) => [f.personId, f.facts]));
  const out: BoardDealInput[] = [];
  for (const d of deals) {
    const p = raw.get(d.personId);
    const f = facts.get(d.personId);
    if (!p || !f) continue;
    const x = extras.get(d.id) ?? { organisation: null, event: null, tag: null, inr: true, evidence: [] };
    out.push({
      id: d.id,
      personId: d.personId,
      name: d.personName,
      status: d.personStatus,
      minor: p.minor,
      stage: d.stage,
      valueMinor: d.valueMinor,
      closedValueMinor: d.closedValueMinor,
      inr: x.inr,
      organisation: x.organisation,
      event: x.event,
      tag: x.tag,
      basisValid: d.personStatus === "active" && p.hasFollowUpBasis,
      guardian: p.minor ? (minors.guardian.get(d.personId) ?? null) : null,
      facts: f,
      evidence: x.evidence,
    });
  }
  return { ok: true, ctx: { workspaceId: ctx.workspaceId, clockOffsetDays: ctx.clockOffsetDays }, deals: out, stalled: stalledIds(loaded.opportunities, ctx, system), minors: minors.minors };
}
