// Postgres GuardianStore (CR-01 task 44.1; CR1-R46.1, AC-R12.9, AC-R38.2, AC-R38.3, AC-R38.9). Columns follow
// db/migrations/0032. Every statement runs inside withWorkspace (forced RLS, role ap_app); on a createPgTx client each call
// joins the caller's transaction, so a request, its token and its audit rows are stored together or not at all.
// The token is derived from the request id (guardianToken) and only its hash is stored, in public_tokens (kind 'guardian').
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import {
  contactDigest,
  effectiveStatus,
  expiryOf,
  GuardianRequestError,
  guardianToken,
  isRelation,
  type GuardianRequest,
  type GuardianStatus,
  type GuardianStore,
  type NewGuardianRequest,
} from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GUARDIAN_COLS =
  "id, workspace_id, person_id, event_id, created_at, expires_at, status, confirmed_at, receipt_id, guardian_contact, guardian_contact_kind, guardian_name, guardian_relation, handover_channel";

const statusOf = (v: unknown): GuardianStatus => (v === "confirmed" || v === "expired" ? v : "pending");

export function toGuardianRequest(r: Row): GuardianRequest {
  const kind = r.guardian_contact_kind === "email" ? "email" : "phone";
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    personId: String(r.person_id),
    eventId: r.event_id == null ? null : String(r.event_id),
    createdAt: iso(r.created_at),
    expiresAt: iso(r.expires_at),
    status: statusOf(r.status),
    confirmedAt: r.confirmed_at == null ? null : iso(r.confirmed_at),
    receiptId: r.receipt_id == null ? null : String(r.receipt_id),
    contact: typeof r.guardian_contact === "string" ? { kind, value: r.guardian_contact } : null,
    guardian: isRelation(r.guardian_relation) ? { name: typeof r.guardian_name === "string" ? r.guardian_name : null, relation: r.guardian_relation } : null,
    handoverChannel: r.handover_channel === "email" || r.handover_channel === "whatsapp" ? r.handover_channel : null,
  };
}

/** Inserts the request, its token hash and the audit row. The caller has checked the person. */
async function insertRequest(tx: TxClient, ws: string, masterKey: string, input: NewGuardianRequest, ctx: WorkspaceContext): Promise<{ request: GuardianRequest; token: string }> {
  const id = randomUUID();
  const createdAt = now(ctx);
  const expiresAt = expiryOf(createdAt);
  const digest = contactDigest(input.contact);
  const row = rowsOf(
    await tx.query(
      `INSERT INTO guardian_requests (id, workspace_id, person_id, event_id, created_at, expires_at, created_by, guardian_contact, guardian_contact_kind,
         guardian_contact_hash, guardian_contact_salt)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::timestamptz, $6::timestamptz, $7, $8, $9, $10, $11) RETURNING ${GUARDIAN_COLS}`,
      [id, ws, input.personId, input.eventId, createdAt.toISOString(), expiresAt.toISOString(), input.actor, input.contact.value, input.contact.kind, digest.hash, digest.salt],
    ),
  )[0];
  if (!row) throw new Error("the guardian request was not stored");
  const t = guardianToken(masterKey, ws, id);
  await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'guardian', $3::uuid)", [ws, t.hash, id]);
  // Ids, kinds and times only: the guardian's contact stays out of the audit row (CR1-R3.3).
  await recordAudit(tx, ctx, {
    actor: input.actor,
    action: "guardian_request.create",
    entity: "guardian_request",
    entityId: id,
    before: null,
    after: { status: "pending", person_id: input.personId, event_id: input.eventId, contact_kind: input.contact.kind, expires_at: expiresAt.toISOString() },
  });
  return { request: toGuardianRequest(row), token: t.token };
}

/**
 * A person marked as under 18 with their name only (AC-R38.2): no identity, organisation or receipt. One masked audit row
 * (CR1-R3.2) names the student (`person:<id>`, the Visitor_Form) or the member who captured them (Expo Mode). Call it inside
 * the workspace transaction.
 */
export async function createMinorPerson(
  tx: TxClient,
  ws: string,
  name: string,
  by: { actor: string | null; action: "person.create_from_visitor_form" | "person.create_from_card" },
  ctx: WorkspaceContext,
): Promise<string> {
  const trimmed = name.trim();
  if (trimmed === "") throw new Error("a minor needs a name");
  const person = String(rowsOf(await tx.query("INSERT INTO people (workspace_id, display_name, minor_flag) VALUES ($1::uuid, $2, true) RETURNING id", [ws, trimmed]))[0]?.id ?? "");
  if (!UUID.test(person)) throw new Error("the person was not stored");
  await recordAudit(tx, ctx, {
    actor: by.actor ?? `person:${person}`,
    action: by.action,
    entity: "person",
    entityId: person,
    before: null,
    after: { status: "active", minor_flag: true, organisation_id: null, identities: [] },
  });
  return person;
}

/** The status of each person's newest request as of the workspace Clock (effectiveStatus). Reads only. */
export async function guardianStatusFor(client: TxClient, ws: string, personIds: readonly string[], ctx: WorkspaceContext): Promise<Map<string, GuardianStatus>> {
  const out = new Map<string, GuardianStatus>();
  const ids = [...new Set(personIds)].filter((id) => UUID.test(id));
  if (ids.length === 0) return out;
  const at = now(ctx);
  const rows = await withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT DISTINCT ON (person_id) person_id, status, expires_at FROM guardian_requests WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) " +
          "ORDER BY person_id, created_at DESC, id DESC",
        [ws, ids],
      ),
    ),
  );
  for (const r of rows) out.set(String(r.person_id), effectiveStatus({ status: statusOf(r.status), expiresAt: iso(r.expires_at) }, at));
  return out;
}

export function createPgGuardianStore(client: TxClient, opts: { masterKey: string }): GuardianStore {
  const masterKey = opts.masterKey;
  if (!masterKey) throw new Error("the guardian store needs the master key");

  /** A pending request past its expiry becomes expired (AC-R38.9), with its audit row. */
  async function expireIn(tx: TxClient, ws: string, id: string, actor: string, ctx: WorkspaceContext): Promise<boolean> {
    const at = now(ctx).toISOString();
    const r = await tx.query(
      "UPDATE guardian_requests SET status = 'expired' WHERE workspace_id = $1::uuid AND id = $2::uuid AND status = 'pending' AND expires_at <= $3::timestamptz",
      [ws, id, at],
    );
    if (countOf(r) !== 1) return false;
    await recordAudit(tx, ctx, { actor, action: "guardian_request.expire", entity: "guardian_request", entityId: id, before: { status: "pending" }, after: { status: "expired" } });
    return true;
  }

  return {
    createMinor: (ws, input, ctx) =>
      withWorkspace(client, ws, async (tx) => {
        if (ctx.workspaceId !== ws) throw new Error("the context and the request are in different workspaces");
        // The form records only what the Guardian_Request needs (AC-R38.2): no identity, organisation or receipt for the student.
        const person = await createMinorPerson(tx, ws, input.name, { actor: null, action: "person.create_from_visitor_form" }, ctx);
        const actor = `person:${person}`;
        const made = await insertRequest(tx, ws, masterKey, { personId: person, eventId: input.eventId, contact: input.contact, actor }, ctx);
        return { personId: person, ...made };
      }),

    create: (ws, input, ctx) =>
      withWorkspace(client, ws, async (tx) => {
        if (ctx.workspaceId !== ws) throw new Error("the context and the request are in different workspaces");
        if (!UUID.test(input.personId)) throw new GuardianRequestError("not_minor");
        const p = rowsOf(await tx.query("SELECT status, minor_flag FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE", [ws, input.personId]))[0];
        if (!p || p.minor_flag !== true) throw new GuardianRequestError("not_minor");
        if (p.status !== "active") throw new GuardianRequestError("not_active");
        const open = rowsOf(await tx.query("SELECT id, status, expires_at FROM guardian_requests WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND status = 'pending'", [ws, input.personId]))[0];
        if (open) {
          if (effectiveStatus({ status: "pending", expiresAt: iso(open.expires_at) }, now(ctx)) === "pending") throw new GuardianRequestError("pending");
          await expireIn(tx, ws, String(open.id), input.actor, ctx);
        }
        return insertRequest(tx, ws, masterKey, input, ctx);
      }),

    get: (ws, id) =>
      UUID.test(id)
        ? withWorkspace(client, ws, async (tx) => {
            const r = rowsOf(await tx.query(`SELECT ${GUARDIAN_COLS} FROM guardian_requests WHERE workspace_id = $1::uuid AND id = $2::uuid`, [ws, id]))[0];
            return r ? toGuardianRequest(r) : null;
          })
        : Promise.resolve(null),

    latestFor: (ws, personId) =>
      UUID.test(personId)
        ? withWorkspace(client, ws, async (tx) => {
            const r = rowsOf(
              await tx.query(`SELECT ${GUARDIAN_COLS} FROM guardian_requests WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY created_at DESC, id DESC LIMIT 1`, [ws, personId]),
            )[0];
            return r ? toGuardianRequest(r) : null;
          })
        : Promise.resolve(null),

    statusFor: (ws, personIds, ctx) => guardianStatusFor(client, ws, personIds, ctx),

    markExpired: (ws, id, actor, ctx) => (UUID.test(id) ? withWorkspace(client, ws, (tx) => expireIn(tx, ws, id, actor, ctx)) : Promise.resolve(false)),

    markConfirmed: (ws, id, c, actor, ctx) =>
      withWorkspace(client, ws, async (tx) => {
        const at = now(ctx).toISOString();
        // The guardian's sealed contact goes with the confirmation (0041); the minor's own contact is never asked for (CR2-P5).
        const r = await tx.query(
          "UPDATE guardian_requests SET status = 'confirmed', confirmed_at = $3::timestamptz, receipt_id = $4::uuid, guardian_name = $5, guardian_relation = $6, " +
            "handover_channel = $7, handover_value_enc = $8 " +
            "WHERE workspace_id = $1::uuid AND id = $2::uuid AND status = 'pending' AND expires_at > $3::timestamptz",
          [ws, id, at, c.receiptId, c.guardianName, c.relation, c.handover.channel, c.handover.valueEnc],
        );
        if (countOf(r) !== 1) return false;
        await recordAudit(tx, ctx, {
          actor,
          action: "guardian_request.confirm",
          entity: "guardian_request",
          entityId: id,
          before: { status: "pending" },
          // The hand-over channel only: the contact stays out of the audit row (CR1-R3.3).
          after: { status: "confirmed", receipt_id: c.receiptId, confirmed_at: at, relation: c.relation, handover_channel: c.handover.channel },
        });
        return true;
      }),
  };
}

/** The student as the guardian page shows them: name, status and the minor flag (NULL reads as a minor). */
export async function guardianPerson(client: TxClient, ws: string, personId: string): Promise<{ name: string; status: "active" | "withdrawn" | "erased"; minor: boolean } | null> {
  if (!UUID.test(personId)) return null;
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(await tx.query("SELECT display_name, status, minor_flag FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, personId]))[0];
    if (!r) return null;
    const status = r.status === "withdrawn" || r.status === "erased" ? r.status : "active";
    return { name: String(r.display_name ?? ""), status, minor: r.minor_flag !== false };
  });
}
