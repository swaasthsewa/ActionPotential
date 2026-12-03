// Postgres reads for the event recap and the Expo Mode button label (CR-01 tasks 40.1 and 40.2; CR1-R43.2, CR1-R43.3).
// Every query runs inside withWorkspace (forced RLS, role ap_app). The rules are in src/views/event-recap.ts and
// src/views/capture-timing.ts; this file only reads rows.
// CR-02 W2-E6: the cards count is of Expo Mode captures (batch_id IS NULL); W2-E8 (CR2-R24.1): loadStaffRecap reads the
// owner's staff attribution and the event's quoted pipeline (the rules are staffRecap in src/views/event-recap.ts).
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { eventRecap, staffRecap, type EventRecap, type StaffRecap } from "./event-recap.ts";
import { PRICE_EVIDENCE_SQL } from "./today-store.ts";
import { quoteBacksValue, type PriceEvidence } from "./today.ts";
import { STAGES } from "../modules/revival/index.ts";
import { LABEL_WINDOW, median } from "./capture-timing.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The three recap numbers of one event. Self-QR receipts carry `event:{event id};form:{submission id}` as evidence
 * (src/views/public-consent.ts), which is how a receipt is tied to this booth's visitor form.
 */
export async function loadEventRecap(client: TxClient, ws: string, eventId: string): Promise<EventRecap> {
  if (!UUID.test(eventId)) return eventRecap({ captureSeconds: [], cardsCaptured: 0, capturedPersonIds: [], selfQrPersonIds: [] });
  const id = eventId.toLowerCase();
  return withWorkspace(client, ws, async (tx) => {
    const caps = rowsOf(
      await tx.query(
        "SELECT (count(*) FILTER (WHERE batch_id IS NULL))::int AS cards, " +
          "coalesce(array_agg(extract(epoch FROM saved_at - started_at)::float8) FILTER (WHERE started_at IS NOT NULL AND saved_at IS NOT NULL), '{}') AS seconds, " +
          "coalesce(array_agg(DISTINCT person_id::text) FILTER (WHERE person_id IS NOT NULL), '{}') AS people " +
          "FROM captures WHERE workspace_id = $1::uuid AND event_id = $2::uuid",
        [ws, id],
      ),
    )[0];
    const self = rowsOf(
      await tx.query(
        "SELECT DISTINCT person_id::text AS person FROM consent_receipts " +
          "WHERE workspace_id = $1::uuid AND method = 'self_qr' AND (evidence_ref = $2 OR starts_with(evidence_ref, $3))",
        [ws, `event:${id}`, `event:${id};`],
      ),
    );
    const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
    return eventRecap({
      captureSeconds: list(caps?.seconds).map(Number).filter(Number.isFinite),
      cardsCaptured: Number(caps?.cards ?? 0),
      capturedPersonIds: list(caps?.people).map(String),
      selfQrPersonIds: self.map((r) => String(r.person)),
    });
  });
}

/** The median seconds of the workspace's last 20 timed captures (any event, any phone), or null when none is timed. */
export async function recentCaptureMedian(client: TxClient, ws: string): Promise<number | null> {
  return withWorkspace(client, ws, async (tx) => {
    const rows = rowsOf(
      await tx.query(
        "SELECT extract(epoch FROM saved_at - started_at)::float8 AS s FROM captures " +
          "WHERE workspace_id = $1::uuid AND saved_at IS NOT NULL AND started_at IS NOT NULL ORDER BY saved_at DESC LIMIT $2",
        [ws, LABEL_WINDOW],
      ),
    );
    return median(rows.map((r) => Number(r.s)).filter(Number.isFinite));
  });
}

const evidenceOf = (v: unknown): PriceEvidence[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? (JSON.parse(v) as unknown[]) : []).map((e: unknown) => {
    const o = (e ?? {}) as Record<string, unknown>;
    return { value: typeof o.value === "string" ? o.value : "", quote: typeof o.quote === "string" ? o.quote : "" };
  });

/**
 * The staff attribution of one event and its quoted pipeline (CR2-R24.1), for the owner. Four reads in one transaction:
 * the event's Expo Mode captures by member, the approved drafts linked to each member's captures, the capturing members'
 * emails (member_emails(), the admin Members tab's source; a removed member has none) and the open rupee deals of the active
 * people captured here with the price Facts that quote them.
 */
export async function loadStaffRecap(client: TxClient, ws: string, eventId: string): Promise<StaffRecap> {
  if (!UUID.test(eventId)) return staffRecap({ members: [], captures: [], approvedDrafts: [], quoted: { minor: 0, deals: 0 } });
  const id = eventId.toLowerCase();
  return withWorkspace(client, ws, async (tx) => {
    const caps = rowsOf(
      await tx.query(
        "SELECT c.captured_by::text AS member, c.agreement, (c.adult IS NOT DISTINCT FROM false) AS minor, " +
          "(c.guardian_contact IS NOT NULL OR EXISTS (SELECT 1 FROM guardian_requests g WHERE g.workspace_id = c.workspace_id AND g.person_id = c.person_id)) AS guardian " +
          "FROM captures c WHERE c.workspace_id = $1::uuid AND c.event_id = $2::uuid AND c.batch_id IS NULL",
        [ws, id],
      ),
    );
    const drafts = rowsOf(
      await tx.query(
        "SELECT DISTINCT c.captured_by::text AS member, d.id::text AS draft FROM captures c " +
          "JOIN drafts d ON d.workspace_id = c.workspace_id AND d.person_id = c.person_id " +
          "WHERE c.workspace_id = $1::uuid AND c.event_id = $2::uuid AND c.batch_id IS NULL AND c.captured_by IS NOT NULL " +
          "AND d.approved_by IS NOT NULL AND d.status IN ('approved', 'handed_over') AND d.created_at >= c.captured_at",
        [ws, id],
      ),
    );
    const memberIds = [...new Set(caps.map((r) => (r.member == null ? null : String(r.member))).filter((x): x is string => x !== null))];
    const members =
      memberIds.length === 0
        ? []
        : rowsOf(
            await tx.query(
              "SELECT m.id::text AS id, e.email FROM members m LEFT JOIN member_emails() e ON e.user_id = m.user_id WHERE m.workspace_id = $1::uuid AND m.id = ANY($2::uuid[])",
              [ws, memberIds],
            ),
          ).map((r) => ({ id: String(r.id), email: r.email == null ? null : String(r.email) }));
    const deals = rowsOf(
      await tx.query(
        `SELECT o.id, o.value_minor, ${PRICE_EVIDENCE_SQL} AS evidence FROM opportunities o JOIN people p ON p.id = o.person_id AND p.workspace_id = o.workspace_id ` +
          "WHERE o.workspace_id = $1::uuid AND o.stage = ANY($2::text[]) AND o.value_minor > 0 AND (o.currency IS NULL OR o.currency = 'INR') AND p.status = 'active' " +
          "AND o.person_id IN (SELECT c.person_id FROM captures c WHERE c.workspace_id = $1::uuid AND c.event_id = $3::uuid AND c.person_id IS NOT NULL) ORDER BY o.id",
        [ws, [...STAGES], id],
      ),
    );
    let minor = 0;
    let count = 0;
    for (const d of deals) {
      const value = Number(d.value_minor);
      if (!Number.isSafeInteger(value) || !quoteBacksValue(value, evidenceOf(d.evidence))) continue;
      minor += value;
      count++;
    }
    return staffRecap({
      members,
      captures: caps.map((r) => ({ memberId: r.member == null ? null : String(r.member), agreement: String(r.agreement), minor: r.minor === true, guardianRequest: r.guardian === true })),
      approvedDrafts: drafts.map((r) => ({ memberId: String(r.member), draftId: String(r.draft) })),
      quoted: { minor, deals: count },
    });
  });
}
