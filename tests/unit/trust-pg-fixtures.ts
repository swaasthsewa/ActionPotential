// Shared Postgres fixtures for the checkpoint, erasure and export tests (original tasks 33 and 35; CR1-R40.1, CR1-R42, CR1-P7).
// Every store runs on one createPgTx client over a pool whose connections are ap_app, so forced RLS applies as in the Web process.
// Synthetic data only: example.com addresses and the +91 99999 0xxxx phone range.
// DATA LEFT BEHIND: the ledger is append-only, so workspaces stay. Use a disposable database.
import { randomUUID } from "node:crypto";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { createLedger } from "../../src/modules/consent/ledger/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createReceiptSigner } from "../../src/modules/consent/receipt/index.ts";
import { createBasisRecorder } from "../../src/modules/consent/gate/basis.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createCheckpointWriter } from "../../src/modules/consent/checkpoint/index.ts";
import { createPgCheckpointStore } from "../../src/modules/consent/checkpoint/pg-store.ts";
import { createLedgerExporter, createLedgerVerifier } from "../../src/modules/consent/verifier/index.ts";
import { createErasureService } from "../../src/modules/erasure/index.ts";
import { createPgErasureStore } from "../../src/modules/erasure/pg-store.ts";
import { isDemoCopy } from "../../src/modules/demo/pg-store.ts";
import { DB_URL, type Pool } from "./pg-helpers.ts";

export const MASTER = "test-master-key-not-a-secret-0123456789";
export const KEY_ID = "k1";

export async function openAppPool(max = 6): Promise<Pool & PgPool> {
  const pg = (await import("pg" as string)) as { default: { Pool: new (o: { connectionString: string; max: number; options?: string }) => Pool & PgPool } };
  return new pg.default.Pool({ connectionString: DB_URL ?? "", max, options: "-c role=ap_app" });
}

/** Every service the trust tests need, wired like src/web-data.ts. */
export function trustServices(pool: PgPool, opts: { system?: () => Date } = {}) {
  const tx = createPgTx(pool);
  const client = tx.client;
  const consent = createPgConsentStore(client);
  const keys = createKeyService(MASTER);
  const ledger = createLedger({ store: consent, system: opts.system });
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId: KEY_ID }), ledger, store: consent, system: opts.system });
  const checkpointStore = createPgCheckpointStore(client);
  const checkpoints = createCheckpointWriter({ store: checkpointStore, keys, system: opts.system });
  const erasureStore = createPgErasureStore(client);
  const erasure = createErasureService({ tx: tx.runner, store: erasureStore, ledger, checkpoints, isDemoCopy: (ws) => isDemoCopy(client, ws), system: opts.system });
  const exporter = createLedgerExporter({ store: consent, keys, checkpoints: checkpointStore });
  const verifier = createLedgerVerifier({ store: consent, keys, checkpoints: checkpointStore });
  return { tx, client, consent, keys, ledger, recorder, gate: createConsentGate({ store: consent }), checkpointStore, checkpoints, erasureStore, erasure, exporter, verifier };
}

export interface Workspace {
  ws: string;
  owner: string;
  staff: string;
  ctx: { workspaceId: string; clockOffsetDays: number };
}

/** A workspace with an owner and a staff member. `demo` makes it a live demo copy (expires in a day). */
export async function newTrustWorkspace(client: TxClient, opts: { demo?: boolean | "expired"; name?: string } = {}): Promise<Workspace> {
  const ws = randomUUID();
  const owner = randomUUID();
  const staff = randomUUID();
  await withWorkspace(client, ws, async (tx) => {
    await tx.query(
      `INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, $2, $3, ${opts.demo === "expired" ? "now() - interval '1 minute'" : opts.demo ? "now() + interval '1 day'" : "NULL"})`,
      [ws, opts.name ?? "Trust test", KEY_ID],
    );
    await tx.query("INSERT INTO members (id, workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3::uuid, 'owner'), ($4::uuid, $2::uuid, $5::uuid, 'staff')", [owner, ws, randomUUID(), staff, randomUUID()]);
  });
  return { ws, owner, staff, ctx: { workspaceId: ws, clockOffsetDays: 0 } };
}

export interface SeededPerson {
  id: string;
  name: string;
  email: string;
  phone: string;
  receipts: string[];
  sourceItem: string;
  opportunity: string;
}

/** A phone number in the reserved range +91 99999 0xxxx, normalised (E.164). */
export const reservedPhone = (n: number): string => `+91999990${String(n % 10000).padStart(4, "0")}`;

/**
 * One person with data in every table that refers to a person: identities, facts (with quotes), an interaction on their own source
 * item, a draft, a next action, a capture, an opportunity with stage history, an identity record, and signed receipts through the
 * basis recorder (their name, email and phone are the receipts' personal fields). Unique strings, so a scan can find leftovers.
 */
export async function seedPerson(s: ReturnType<typeof trustServices>, w: Workspace, tag: string, n: number, opts: { receipts?: ("self_qr" | "card")[] } = {}): Promise<SeededPerson> {
  const id = randomUUID();
  const name = `Erasable ${tag} Person`;
  const email = `${tag.toLowerCase()}@example.com`;
  const phone = reservedPhone(n);
  const sourceItem = randomUUID();
  const opportunity = randomUUID();
  const event = randomUUID();
  await withWorkspace(s.client, w.ws, async (tx) => {
    await tx.query("INSERT INTO people (id, workspace_id, display_name, title) VALUES ($1::uuid, $2::uuid, $3, 'Buyer')", [id, w.ws, name]);
    await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3), ($1::uuid, $2::uuid, 'phone', $4)", [w.ws, id, email, phone]);
    await tx.query("INSERT INTO source_items (id, workspace_id, kind, occurred_at, author_label, text) VALUES ($1::uuid, $2::uuid, 'chat_window', now(), $3, $4)", [sourceItem, w.ws, name, `${name}: write to ${email} or call ${phone}`]);
    await tx.query("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, $3::uuid, 'whatsapp', 'inbound', now(), $4)", [w.ws, id, sourceItem, `${name} asked for a quote`]);
    await tx.query("INSERT INTO facts (workspace_id, person_id, kind, value, quote, source_ref, status) VALUES ($1::uuid, $2::uuid, 'role', $3::jsonb, $4, $5, 'confirmed')", [w.ws, id, JSON.stringify("Head of buying"), `${name} said call ${phone}`, sourceItem.replace(/-/g, "")]);
    await tx.query("INSERT INTO facts (workspace_id, kind, value, quote, source_ref, status) VALUES ($1::uuid, 'price', $2::jsonb, $3, $4, 'proposed')", [w.ws, JSON.stringify("40 lakh"), `${email} quoted 40 lakh`, sourceItem.replace(/-/g, "")]);
    await tx.query(
      "INSERT INTO facts (workspace_id, person_id, kind, value, status) VALUES ($1::uuid, $2::uuid, 'identity_person', $3::jsonb, 'confirmed')",
      [w.ws, id, JSON.stringify({ id: `p_${tag}`, name, organisation: null, emails: [email], phones: [phone], facts: [], sourceItemIds: [sourceItem.replace(/-/g, "")] })],
    );
    await tx.query("INSERT INTO facts (workspace_id, kind, value, status) VALUES ($1::uuid, 'identity_proposal', $2::jsonb, 'proposed')", [w.ws, JSON.stringify({ id: `pr_${tag}`, personIds: [`p_${tag}`, "p_other"], rule: "same_name", value: name })]);
    await tx.query("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body) VALUES ($1::uuid, $2::uuid, 'email', 'follow_up', $3)", [w.ws, id, `Dear ${name}, following up at ${email}`]);
    await tx.query("INSERT INTO next_actions (workspace_id, person_id, kind, reason) VALUES ($1::uuid, $2::uuid, 'follow_up', $3)", [w.ws, id, `Call ${phone}`]);
    await tx.query("INSERT INTO events (id, workspace_id, name, kind) VALUES ($1::uuid, $2::uuid, 'Expo', 'trade_show')", [event, w.ws]);
    await tx.query(
      "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, note, image, image_type, fields, person_id) " +
        "VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now(), 'hot', 'card_given', $5, '\\x89504e47'::bytea, 'png', $6::jsonb, $7::uuid)",
      [w.ws, event, `cap-${tag}-${n}`.slice(0, 64).padEnd(8, "x"), w.staff, `Met ${name}`, JSON.stringify({ name, email, phone }), id],
    );
    await tx.query("INSERT INTO opportunities (id, workspace_id, person_id, stage, value_minor, currency, stall_reason) VALUES ($1::uuid, $2::uuid, $3::uuid, 'contacted', 4000000, 'INR', $4)", [opportunity, w.ws, id, `${name} went quiet`]);
    await tx.query("INSERT INTO opportunity_stage_history (workspace_id, opportunity_id, from_stage, to_stage, by_actor, at) VALUES ($1::uuid, $2::uuid, 'new', 'contacted', $3, now())", [w.ws, opportunity, w.staff]);
  });
  const personal = { name, email, phone };
  const receipts: string[] = [];
  for (const how of opts.receipts ?? ["self_qr"]) {
    if (how === "self_qr") {
      const made = await s.recorder.recordSelfQr({ personId: id, noticeVersion: "v1", personal, ticks: [{ purpose: "follow_up", channel: "email" }, { purpose: "event_updates", channel: "whatsapp" }], evidenceRef: `event:${event};form:${tag}` }, w.ctx);
      receipts.push(...made.map((r) => r.id));
    } else {
      receipts.push((await s.recorder.recordCardGiven({ personId: id, channel: "email", noticeVersion: "v1", personal, capturedBy: w.staff }, w.ctx)).id);
    }
  }
  return { id, name, email, phone, receipts, sourceItem, opportunity };
}

/** Tables that have a workspace_id column, read from the catalogue so a new table is covered without editing this list. */
export async function tenantTables(pool: Pool): Promise<string[]> {
  const r = await pool.query(
    "SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name " +
      "WHERE c.table_schema = 'public' AND c.column_name = 'workspace_id' AND t.table_type = 'BASE TABLE' ORDER BY 1",
  );
  return r.rows.map((x) => String(x.table_name));
}

/**
 * Tables (and row counts) whose rows of the workspace hold `needle` anywhere in their text form. Run on an admin pool (no SET ROLE),
 * so RLS does not hide rows. The row's text form includes every column: jsonb, text and the hex of bytea.
 */
export async function tablesHolding(admin: Pool, tables: string[], ws: string, needle: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of tables) {
    const r = await admin.query(`SELECT count(*)::int AS n FROM public."${t}" x WHERE x.workspace_id = $1::uuid AND strpos(x::text, $2) > 0`, [ws, needle]);
    const n = Number(r.rows[0]?.n ?? 0);
    if (n > 0) out[t] = n;
  }
  return out;
}

/** Ledger row count and head hash, read as ap_app inside the workspace (CR1-P8). */
export async function ledgerState(client: TxClient, ws: string): Promise<{ events: number; receipts: number; checkpoints: number; head: string | null }> {
  return withWorkspace(client, ws, async (tx) => {
    const q = async (sql: string) => ((await tx.query(sql, [ws])) as { rows: Record<string, unknown>[] }).rows[0];
    const e = await q("SELECT count(*)::int AS n FROM consent_events WHERE workspace_id = $1::uuid");
    const r = await q("SELECT count(*)::int AS n FROM consent_receipts WHERE workspace_id = $1::uuid");
    const c = await q("SELECT count(*)::int AS n FROM ledger_checkpoints WHERE workspace_id = $1::uuid");
    const h = await q("SELECT encode(hash, 'hex') AS h FROM consent_events WHERE workspace_id = $1::uuid ORDER BY seq DESC LIMIT 1");
    return { events: Number(e?.n), receipts: Number(r?.n), checkpoints: Number(c?.n), head: h ? String(h.h) : null };
  });
}
