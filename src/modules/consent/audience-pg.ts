// The Postgres source behind eligibleAudience (CR2-R2.3, CR2-R27.1, CR2-P4). Reads only, as ap_app inside the workspace's scope
// (withWorkspace, forced RLS). A person matches when every given filter holds:
//   * eventId: a capture of theirs at the event, a booth receipt of the event (evidence `event:<id>` or `event:<id>;...`), or a
//     guardian request made at it;
//   * tag: a capture of theirs with that tag (at the event, when eventId is given too);
//   * stage: an opportunity of theirs at that stage.
// A person merged into another (an applied merge) is left out: the survivor stands for them. Erased and withdrawn people are
// returned, so the reader can count them as excluded.
import { withWorkspace, type TxClient, type TxRunner } from "../../platform/tenancy/index.ts";
import { createConsentGate } from "./gate/index.ts";
import { createPgConsentStore } from "./ledger/pg-store.ts";
import { createAudienceReader, type AudienceCandidate, type AudienceReader, type AudienceSource } from "./audience.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

const identity = (kind: "phone" | "email"): string =>
  `(SELECT i.value_normalised FROM identities i WHERE i.person_id = p.id AND i.workspace_id = p.workspace_id AND i.kind = '${kind}' ORDER BY i.created_at, i.id LIMIT 1)`;

const SQL =
  `SELECT p.id, p.display_name, p.status, p.minor_flag, ${identity("phone")} AS phone, ${identity("email")} AS email, ` +
  "coalesce((SELECT x.clear_no FROM interactions x WHERE x.workspace_id = p.workspace_id AND x.person_id = p.id AND x.direction = 'inbound' " +
  "ORDER BY x.occurred_at DESC, x.id DESC LIMIT 1), false) AS said_no " +
  "FROM people p WHERE p.workspace_id = $1::uuid " +
  "AND NOT EXISTS (SELECT 1 FROM merges m WHERE m.workspace_id = p.workspace_id AND m.merged_person_id = p.id AND m.status = 'applied') " +
  "AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM captures c WHERE c.workspace_id = p.workspace_id AND c.person_id = p.id AND c.event_id = $2::uuid) " +
  "  OR EXISTS (SELECT 1 FROM consent_receipts r WHERE r.workspace_id = p.workspace_id AND r.person_id = p.id " +
  "    AND (r.evidence_ref = 'event:' || $2::text OR starts_with(r.evidence_ref, 'event:' || $2::text || ';'))) " +
  "  OR EXISTS (SELECT 1 FROM guardian_requests g WHERE g.workspace_id = p.workspace_id AND g.person_id = p.id AND g.event_id = $2::uuid)) " +
  "AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM captures c WHERE c.workspace_id = p.workspace_id AND c.person_id = p.id AND c.tag = $3::text " +
  "  AND ($2::uuid IS NULL OR c.event_id = $2::uuid))) " +
  "AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM opportunities o WHERE o.workspace_id = p.workspace_id AND o.person_id = p.id AND o.stage = $4::text)) " +
  "ORDER BY p.display_name, p.id";

const statusOf = (v: unknown): AudienceCandidate["status"] => (v === "withdrawn" || v === "erased" ? v : "active");

export function createPgAudienceSource(client: TxClient): AudienceSource {
  return {
    candidates: (ws, f) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(await tx.query(SQL, [ws, f.eventId ?? null, f.tag ?? null, f.stage ?? null])).map((r) => ({
          id: String(r.id),
          name: String(r.display_name ?? ""),
          status: statusOf(r.status),
          // NULL reads as a minor, the safe side (as guardianPerson reads it).
          minor: r.minor_flag !== false,
          phoneE164: r.phone == null ? null : String(r.phone),
          email: r.email == null ? null : String(r.email),
          saidNo: r.said_no === true,
        })),
      ),
  };
}

/**
 * The reader on Postgres: the source above and the Consent_Gate on the ledger, both on `tx.client`, and every read of one call
 * in one workspace transaction (`tx.runner`), so the counts come from one snapshot and use one connection. A call made inside
 * the caller's own transaction joins it.
 */
export function createPgAudienceReader(tx: { client: TxClient; runner: TxRunner }): AudienceReader {
  const read = createAudienceReader({ source: createPgAudienceSource(tx.client), gate: createConsentGate({ store: createPgConsentStore(tx.client) }) });
  return (filter, ctx) => tx.runner.run(ctx.workspaceId, () => read(filter, ctx));
}
