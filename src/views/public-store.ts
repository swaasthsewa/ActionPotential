// Postgres adapters for the public consent pages. UNVERIFIED: written without a database. Columns follow db/migrations/0001, 0002, 0003, 0015.
// resolve_public_token runs without a workspace (it is the SECURITY DEFINER lookup); every other query runs inside withWorkspace.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { RECEIPT_COLS, toReceipt } from "../modules/consent/ledger/pg-store.ts";
import type { SignedReceipt } from "../modules/consent/types.ts";
import type { BusinessInfo, EventContext, PersonWriter, PublicResolver } from "./public-consent.ts";
import { toEventRow } from "./events-store.ts";
import { recordAudit } from "../platform/audit/index.ts";
import { linkPersonOrganisation, upsertOrganisation } from "../modules/people/organisations.ts";
import type { HandshakePort } from "../modules/consent/handshake.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);

/** `client` must not be inside a workspace transaction: the lookup is how the workspace is found. */
export function createPgPublicResolver(client: Pick<TxClient, "query">): PublicResolver {
  return {
    async resolve(kind, tokenHash) {
      const row = rowsOf(await client.query("SELECT workspace_id, target_id FROM resolve_public_token($1::bytea, $2)", [tokenHash, kind]))[0];
      return row ? { workspaceId: String(row.workspace_id), targetId: String(row.target_id) } : null;
    },
  };
}

export async function loadBusiness(client: TxClient, ws: string): Promise<BusinessInfo | null> {
  return withWorkspace(client, ws, async (tx) => {
    const row = rowsOf(await tx.query("SELECT name, grievance_contact, signing_key_id, clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
    if (!row) return null;
    return {
      name: String(row.name),
      grievanceContact: row.grievance_contact == null ? null : String(row.grievance_contact),
      signingKeyId: String(row.signing_key_id),
      ctx: { workspaceId: ws, clockOffsetDays: Number(row.clock_offset_days ?? 0) },
    };
  });
}

export function createPgEventContextLoader(client: TxClient): (ws: string, eventId: string) => Promise<EventContext | null> {
  return async (ws, eventId) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId)) return null;
    const business = await loadBusiness(client, ws);
    if (!business) return null;
    const row = await withWorkspace(client, ws, async (tx) =>
      rowsOf(
        await tx.query(
          "SELECT id, name, kind, venue, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, notice_text, notice_version, created_at FROM events WHERE workspace_id = $1::uuid AND id = $2::uuid",
          [ws, eventId],
        ),
      )[0],
    );
    return row ? { event: toEventRow(row), business } : null;
  };
}

export async function receiptById(client: TxClient, ws: string, id: string): Promise<SignedReceipt | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return withWorkspace(client, ws, async (tx) => {
    const row = rowsOf(await tx.query(`SELECT ${RECEIPT_COLS} FROM consent_receipts WHERE workspace_id = $1::uuid AND id = $2::uuid`, [ws, id]))[0];
    return row ? toReceipt(row) : null;
  });
}

export async function issueReceiptToken(client: TxClient, ws: string, receiptId: string, tokenHash: Buffer): Promise<void> {
  await withWorkspace(client, ws, async (tx) => {
    await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'receipt', $3::uuid)", [ws, tokenHash, receiptId]);
  });
}

/**
 * The booth handshake on Postgres (CR-02 W2-F4; CR2-R23.2, CR2-R23.3; 0041). `resolve` calls resolve_capture_handshake inside
 * the form's own workspace scope (the definer function returns the token's workspace, which must match). `claim` runs inside
 * the submit transaction: it locks the capture, refuses a minor's capture or an erased person, marks the token used (once,
 * before its expiry), and returns the person the visitor's own basis is recorded on. A capture with a person keeps it, gains
 * the visitor's phone and email where no one else holds them, and becomes active again if they had withdrawn; a capture with no
 * person yet links the person the visitor's details find or make (createPgPersonWriter). One masked audit row names the link.
 */
export function createPgHandshake(client: TxClient): HandshakePort {
  const people = createPgPersonWriter(client);
  return {
    resolve: (ws, eventId, tokenHash) =>
      withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(await tx.query("SELECT workspace_id, capture_id, event_id FROM resolve_capture_handshake($1::bytea)", [tokenHash]))[0];
        if (!row || String(row.workspace_id) !== ws || String(row.event_id) !== eventId) return null;
        return { captureId: String(row.capture_id), tokenHash };
      }),
    claim: (ws, link, visitor, ctx) =>
      withWorkspace(client, ws, async (tx) => {
        if (ctx.workspaceId !== ws) throw new Error("the audit context and the capture are in different workspaces");
        const c = rowsOf(
          await tx.query(
            "SELECT c.person_id, c.adult, p.status, p.minor_flag FROM captures c LEFT JOIN people p ON p.id = c.person_id AND p.workspace_id = c.workspace_id " +
              "WHERE c.workspace_id = $1::uuid AND c.id = $2::uuid FOR UPDATE OF c",
            [ws, link.captureId],
          ),
        )[0];
        if (!c || c.adult === false || c.minor_flag === true || c.status === "erased") return null;
        const used = await tx.query(
          "UPDATE capture_handshake_tokens SET used_at = now() WHERE workspace_id = $1::uuid AND capture_id = $2::uuid AND token_hash = $3 AND used_at IS NULL AND expires_at > now()",
          [ws, link.captureId, link.tokenHash],
        );
        if (countOf(used) !== 1) return null;
        let personId: string;
        if (c.person_id != null) {
          personId = String(c.person_id);
          const wanted: { kind: "email" | "phone"; value: string }[] = [];
          if (visitor.email) wanted.push({ kind: "email", value: visitor.email });
          if (visitor.phone) wanted.push({ kind: "phone", value: visitor.phone });
          for (const w of wanted) {
            await tx.query(
              "INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3, $4) ON CONFLICT (workspace_id, kind, value_normalised) DO NOTHING",
              [ws, personId, w.kind, w.value],
            );
          }
          const back = await tx.query("UPDATE people SET status = 'active' WHERE id = $1::uuid AND workspace_id = $2::uuid AND status = 'withdrawn'", [personId, ws]);
          if (countOf(back) === 1) {
            await recordAudit(tx, ctx, { actor: `person:${personId}`, action: "person.status_change", entity: "person", entityId: personId, before: { status: "withdrawn" }, after: { status: "active", via: "visitor_form" } });
          }
        } else {
          personId = await people.ensure(ws, visitor, { via: "visitor_form", ctx });
          await tx.query("UPDATE captures SET person_id = $3::uuid WHERE workspace_id = $1::uuid AND id = $2::uuid AND person_id IS NULL", [ws, link.captureId, personId]);
        }
        // Ids only: what the visitor typed stays out of the audit row (CR1-R3.3).
        await recordAudit(tx, ctx, {
          actor: `person:${personId}`,
          action: "capture.handshake_link",
          entity: "capture",
          entityId: link.captureId,
          before: { person_id: c.person_id == null ? null : String(c.person_id) },
          after: { person_id: personId, via: "visitor_form" },
        });
        return personId;
      }),
  };
}

/**
 * Finds the person by normalised email or phone, else creates one (no merge, no overwrite of what is held). A person who had
 * withdrawn everything and now agrees again becomes active; an erased person is not revived. The organisation is upserted and
 * linked (CR1-R7.1; a found person keeps one already held). An insert or a status change writes one masked audit row (CR1-R3.2).
 */
export function createPgPersonWriter(client: TxClient): PersonWriter {
  return {
    ensure: (ws, p, by) =>
      withWorkspace(client, ws, async (tx) => {
        if (by.ctx.workspaceId !== ws) throw new Error("the audit context and the person are in different workspaces");
        const wanted: { kind: "email" | "phone"; value: string }[] = [];
        if (p.email) wanted.push({ kind: "email", value: p.email });
        if (p.phone) wanted.push({ kind: "phone", value: p.phone });
        let personId: string | null = null;
        for (const w of wanted) {
          const hit = rowsOf(
            await tx.query("SELECT person_id FROM identities WHERE workspace_id = $1::uuid AND kind = $2 AND value_normalised = $3 LIMIT 1", [ws, w.kind, w.value]),
          )[0];
          if (hit) {
            personId = String(hit.person_id);
            break;
          }
        }
        const actor = (id: string): string => (by.via === "visitor_form" ? `person:${id}` : by.actor);
        if (!personId) {
          const orgId = await upsertOrganisation(tx, ws, p.organisation);
          const row = rowsOf(await tx.query("INSERT INTO people (workspace_id, display_name, organisation_id) VALUES ($1::uuid, $2, $3::uuid) RETURNING id", [ws, p.name, orgId]))[0];
          personId = String(row.id);
          // Ids and kinds only: the name, organisation, email and phone stay out of the audit row (CR1-R3.3).
          await recordAudit(tx, by.ctx, {
            actor: actor(personId),
            action: by.via === "visitor_form" ? "person.create_from_visitor_form" : "person.create_from_card",
            entity: "person",
            entityId: personId,
            before: null,
            after: { status: "active", organisation_id: orgId, identities: wanted.map((w) => w.kind) },
          });
        } else {
          const back = await tx.query("UPDATE people SET status = 'active' WHERE id = $1::uuid AND workspace_id = $2::uuid AND status = 'withdrawn'", [personId, ws]);
          if (countOf(back) === 1) {
            await recordAudit(tx, by.ctx, { actor: actor(personId), action: "person.status_change", entity: "person", entityId: personId, before: { status: "withdrawn" }, after: { status: "active", via: by.via } });
          }
          // Someone else's email or phone may have matched, so an organisation already held is kept.
          await linkPersonOrganisation(tx, ws, personId, p.organisation, { keepHeld: true });
        }
        for (const w of wanted) {
          await tx.query(
            "INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3, $4) ON CONFLICT (workspace_id, kind, value_normalised) DO NOTHING",
            [ws, personId, w.kind, w.value],
          );
        }
        return personId;
      }),
  };
}
