// Postgres reads and the draft step for paste and stitch on /demo (CR-02 W2-K5; CR2-R26.3). Reads only through the workspace
// scope: the pasted import (source paste), who it joined (importStitch, ZG's), that person's sources as the Stitch_Board
// lists them (loadStitch and stitchView, ZC's), and their newest open draft. The draft step goes through composeDraft with
// origin demo, so the Consent_Gate decides; WhatsApp first, then email when WhatsApp has no basis.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import type { WorkspaceContext } from "../platform/clock/index.ts";
import { importStitch } from "../modules/imports/pg-store.ts";
import { composeDraft } from "../modules/drafts/contracts.ts";
import { loadStitch } from "./stitch-store.ts";
import { stitchView } from "./stitch.ts";
import { DEMO_PASTE_REPLY, type PasteResultData } from "./demo-paste.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** The pasted import's state and who it joined, or null when the id is not a paste of this workspace. */
export async function loadPasteResult(client: TxClient, ws: string, importId: string): Promise<PasteResultData | null> {
  const row = await withWorkspace(client, ws, async (tx) =>
    rowsOf(await tx.query("SELECT status FROM imports WHERE workspace_id = $1::uuid AND id = $2::uuid AND source = 'paste'", [ws, importId]))[0],
  );
  if (!row) return null;
  const status = String(row.status);
  if (status !== "done") return { importId, status, person: null, sources: [], draft: null };
  const stitch = await importStitch(client, ws, importId);
  const p = stitch.people.find((x) => x.status === "active");
  if (!p) return { importId, status, person: null, sources: [], draft: null };
  const rec = await loadStitch(client, ws, p.id);
  const sources = rec ? stitchView(rec, { role: "owner", demo: true }).sources.map((s) => ({ id: s.id, kind: s.kind, label: s.label })) : [];
  const d = stitch.drafts.find((x) => x.personId === p.id);
  return { importId, status, person: { id: p.id, name: p.name }, sources, draft: d ? { channel: d.channel, status: d.status } : null };
}

export type PasteDraftResult = { ok: true } | { ok: false; code: "not_found" | "not_ready" | "draft_blocked" };

/**
 * "Draft a reply": a waiting draft for the person the paste joined, unless they already have an open one. Through
 * composeDraft (origin demo): WhatsApp, or email when the gate finds no WhatsApp basis. Never sends.
 */
export async function draftPasteReply(client: TxClient, ctx: WorkspaceContext, importId: string, actor: string): Promise<PasteDraftResult> {
  const r = await loadPasteResult(client, ctx.workspaceId, importId);
  if (!r) return { ok: false, code: "not_found" };
  if (r.status !== "done" || !r.person) return { ok: false, code: "not_ready" };
  if (r.draft) return { ok: true };
  for (const channel of ["whatsapp", "email"] as const) {
    const made = await composeDraft({ personId: r.person.id, purpose: "follow_up", channel, origin: "demo", body: DEMO_PASTE_REPLY, ...(channel === "email" ? { subject: "Chart paper rate list" } : {}), actor }, ctx);
    if (made.ok) return { ok: true };
    if (made.blocked.reason !== "no_basis" && made.blocked.reason !== "no_channel") return { ok: false, code: "draft_blocked" };
  }
  return { ok: false, code: "draft_blocked" };
}
