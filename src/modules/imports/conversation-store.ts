// Postgres port for the import follow-through step (src/modules/imports/conversation.ts). Each call is one workspace
// transaction (forced RLS). Every write is an upsert by a deterministic id, so a repeated or retried job writes the same rows.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { chatConversationKey, promiseLines, type ConversationItem, type FollowThroughPort, type PromiseFact, type PromiseLine } from "./conversation.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex = (v: unknown): string => String(v).replace(/-/g, "");
const BATCH = 500;

async function itemsOf(tx: TxClient, ws: string, importId: string): Promise<ConversationItem[]> {
  return rowsOf(
    await tx.query(
      "SELECT id, kind, occurred_at, author_label, text FROM source_items WHERE workspace_id = $1::uuid AND import_id = $2::uuid AND kind IN ('chat_window', 'mail_thread') ORDER BY id",
      [ws, importId],
    ),
  ).map((r) => ({
    id: hex(r.id),
    uuid: String(r.id),
    kind: String(r.kind),
    occurredAt: iso(r.occurred_at),
    authorLabel: r.author_label == null ? null : String(r.author_label),
    text: r.text == null ? "" : String(r.text),
  }));
}

async function promiseFactsOf(tx: TxClient, ws: string, importId: string): Promise<PromiseFact[]> {
  return rowsOf(
    await tx.query("SELECT id, source_ref, value #>> '{}' AS value, quote, simulated FROM facts WHERE workspace_id = $1::uuid AND import_ref = $2 AND kind = 'promise' AND status <> 'rejected' ORDER BY ord", [ws, importId]),
  ).map((r) => ({ id: hex(r.id), sourceId: String(r.source_ref ?? ""), value: String(r.value ?? ""), quote: String(r.quote ?? ""), simulated: r.simulated === true }));
}

export function createPgFollowThroughPort(client: TxClient): FollowThroughPort {
  return {
    load: async (ws, importId) => {
      if (!UUID.test(importId)) return null;
      return withWorkspace(client, ws, async (tx) => {
        const imp = rowsOf(
          await tx.query("SELECT i.source, i.started_by, w.signing_key_id FROM imports i JOIN workspaces w ON w.id = i.workspace_id WHERE i.workspace_id = $1::uuid AND i.id = $2::uuid", [ws, importId]),
        )[0];
        if (!imp) return null;
        return { source: String(imp.source), startedBy: imp.started_by == null ? null : String(imp.started_by), signingKeyId: String(imp.signing_key_id), items: await itemsOf(tx, ws, importId) };
      });
    },
    promiseFacts: (ws, importId) => withWorkspace(client, ws, (tx) => promiseFactsOf(tx, ws, importId)),
    saveInteractions: async (ws, rows) => {
      if (rows.length === 0) return;
      await withWorkspace(client, ws, async (tx) => {
        for (let i = 0; i < rows.length; i += BATCH) {
          const b = rows.slice(i, i + BATCH);
          await tx.query(
            `INSERT INTO interactions (id, workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary, clear_no)
             SELECT u.id, $1::uuid, u.person_id, u.source_item_id, u.channel, u.direction, u.occurred_at, u.summary, u.clear_no
             FROM unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::text[], $7::timestamptz[], $8::text[], $9::boolean[])
               AS u(id, person_id, source_item_id, channel, direction, occurred_at, summary, clear_no)
             ON CONFLICT (id) DO UPDATE SET person_id = EXCLUDED.person_id, source_item_id = EXCLUDED.source_item_id, channel = EXCLUDED.channel,
               direction = EXCLUDED.direction, occurred_at = EXCLUDED.occurred_at, summary = EXCLUDED.summary, clear_no = EXCLUDED.clear_no
             WHERE interactions.workspace_id = EXCLUDED.workspace_id`,
            [
              ws,
              b.map((r) => r.id),
              b.map((r) => r.personId),
              b.map((r) => r.sourceItemId),
              b.map((r) => r.channel),
              b.map((r) => r.direction),
              b.map((r) => r.occurredAt),
              b.map((r) => r.summary),
              b.map((r) => r.clearNo),
            ],
          );
        }
      });
    },
    savePromiseDues: async (ws, rows) => {
      if (rows.length === 0) return;
      await withWorkspace(client, ws, async (tx) => {
        for (const r of rows) {
          await tx.query(
            `INSERT INTO facts (id, workspace_id, person_id, kind, value, quote, source_ref, import_ref, simulated)
             VALUES ($1::uuid, $2::uuid, $3::uuid, 'promise_due', to_jsonb($4::text), $5, $6, $7, $8)
             ON CONFLICT (id) DO UPDATE SET person_id = EXCLUDED.person_id, value = EXCLUDED.value, quote = EXCLUDED.quote, simulated = EXCLUDED.simulated
             WHERE facts.workspace_id = EXCLUDED.workspace_id AND facts.kind = 'promise_due'`,
            [r.id, ws, r.personId, r.due, r.quote, r.sourceId, r.importId, r.simulated === true],
          );
        }
      });
    },
    saveSummary: (ws, importId, s) =>
      withWorkspace(client, ws, async (tx) => {
        await tx.query("UPDATE imports SET counts = counts || jsonb_build_object('basis', $3::jsonb) WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, importId, JSON.stringify(s)]);
      }),
  };
}

/** The promise list of an import for the Import result page, with the Workspace's time zone and clock offset for "today". */
export async function importPromises(client: TxClient, ws: string, importId: string): Promise<{ lines: PromiseLine[]; timeZone: string; clockOffsetDays: number }> {
  if (!UUID.test(importId)) return { lines: [], timeZone: "UTC", clockOffsetDays: 0 };
  return withWorkspace(client, ws, async (tx) => {
    const w = rowsOf(await tx.query("SELECT timezone, clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
    const facts = await promiseFactsOf(tx, ws, importId);
    const items = facts.length > 0 ? await itemsOf(tx, ws, importId) : [];
    return { lines: promiseLines(facts, items), timeZone: String(w?.timezone ?? "UTC"), clockOffsetDays: Number(w?.clock_offset_days ?? 0) };
  });
}

/**
 * Conversation keys for identity resolution (PipelineDeps.conversations): every window of one WhatsApp import is the same
 * one-to-one conversation (a group chat is refused, AC-R5.4), so its windows share `chat:<import>:<counterpart>`. Mail threads
 * get no key: two threads from one name are only joined on a shared address.
 */
export async function chatConversationKeys(client: TxClient, ws: string): Promise<Map<string, string>> {
  return withWorkspace(client, ws, async (tx) => {
    const rows = rowsOf(
      await tx.query("SELECT id, import_id, author_label FROM source_items WHERE workspace_id = $1::uuid AND kind = 'chat_window' AND import_id IS NOT NULL AND author_label IS NOT NULL", [ws]),
    );
    return new Map(rows.map((r) => [hex(r.id), chatConversationKey(String(r.import_id), String(r.author_label))] as const));
  });
}
