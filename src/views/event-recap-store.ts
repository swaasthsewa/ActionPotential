// Postgres reads for the event recap and the Expo Mode button label (CR-01 tasks 40.1 and 40.2; CR1-R43.2, CR1-R43.3).
// Every query runs inside withWorkspace (forced RLS, role ap_app). The rules are in src/views/event-recap.ts and
// src/views/capture-timing.ts; this file only reads rows.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { eventRecap, type EventRecap } from "./event-recap.ts";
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
        "SELECT count(*)::int AS cards, " +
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
