// Postgres side of pending identity matches (CR-02 W3-C8; CR2-R34.1, CR2-R36.2, CR2-P8; rules in ./pending-match.ts).
// Every function runs inside the caller's workspace transaction (withWorkspace joins it), so the person, the receipts the caller
// records next and the review item commit or fail together. Each takes the review-identity lock first (the key of the Review
// page's decisions, Undo stitch and pipeline_resolve, W3-L2): a form, a card and a reviewer's merge take turns, so a detail
// cannot move between the match and the insert.
//   * ensurePublicPerson: the booth form's and the card's person. No one holds the email or phone: a new person with both, as
//     before. Someone does: a new person with only the details no one holds, and a pending match for /review. The existing person
//     is never changed: no identity, no organisation, no status (CR-S05).
//   * handshakeTargetOpen and attachHandshakeDetails: the booth handshake answer (CR2-R23.2). The capture's person (the one the
//     rep's code names) takes the visitor's details no one holds; a detail someone else holds stays with them and makes a pending
//     match. A capture person who withdrew, was merged away, was erased or is under 18 does not take the answer: the form is then
//     the plain booth form, and ensurePublicPerson decides.
//   * insertPendingMatch: the fact and the open review item, shared with the quick lead (src/modules/people/manual-pg.ts).
import { randomUUID } from "node:crypto";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { upsertOrganisation } from "../people/organisations.ts";
import { findPossibleMatches } from "./manual-match-pg.ts";
import { heldBack, type PossibleMatch } from "./manual-match.ts";
import {
  contactDetails,
  contactMatches,
  heldAsMatches,
  PENDING_DETAIL,
  PENDING_FACT_KIND,
  PENDING_REVIEW_REF,
  splitForHandshake,
  type ContactDetail,
  type PendingMatchValue,
  type PendingVia,
} from "./pending-match.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** The review-identity lock (W3-L2, migration 0045's 64-bit hashtextextended form). The same key as pipeline_resolve's. */
export const REVIEW_IDENTITY_LOCK_SQL = "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))";
export const reviewIdentityKey = (workspaceId: string): string => `review-identity:${workspaceId}`;

/** Takes the review-identity lock for the rest of the transaction. */
export async function lockReviewIdentity(tx: TxClient, workspaceId: string): Promise<void> {
  await tx.query(REVIEW_IDENTITY_LOCK_SQL, [reviewIdentityKey(workspaceId)]);
}

/** The fact and the open review item of a pending match. Returns the review item's id. Call under the review-identity lock. */
export async function insertPendingMatch(
  tx: TxClient,
  ws: string,
  m: { personId: string; match: PossibleMatch; via: PendingVia; consentMethod: string; enteredBy: string; at: string },
): Promise<string> {
  const value: PendingMatchValue = { matchedPersonId: m.match.personId, kinds: m.match.kinds, consentMethod: m.consentMethod, enteredBy: m.enteredBy, via: m.via };
  const fact = rowsOf(
    await tx.query("INSERT INTO facts (workspace_id, person_id, kind, value, status) VALUES ($1::uuid, $2::uuid, $3, $4::jsonb, 'proposed') RETURNING id", [ws, m.personId, PENDING_FACT_KIND, JSON.stringify(value)]),
  )[0];
  if (!fact) throw new Error("the pending match was not stored");
  const item = randomUUID();
  await tx.query(
    "INSERT INTO review_items (id, workspace_id, import_ref, reason, detail, source_ref, fact_id, created_at) VALUES ($1::uuid, $2::uuid, $3, 'possible_duplicate', $4, $5, $6::uuid, $7::timestamptz)",
    [item, ws, PENDING_REVIEW_REF, PENDING_DETAIL[m.via], `${PENDING_REVIEW_REF}:${m.personId}`, String(fact.id), m.at],
  );
  return item;
}

/** Inserts the details for the person where no one holds them; returns those stored. */
async function storeFree(tx: TxClient, ws: string, personId: string, details: readonly ContactDetail[]): Promise<{ stored: ContactDetail[]; raced: boolean }> {
  const stored: ContactDetail[] = [];
  let raced = false;
  for (const d of details) {
    const r = rowsOf(
      await tx.query(
        "INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3, $4) ON CONFLICT (workspace_id, kind, value_normalised) DO NOTHING RETURNING id",
        [ws, personId, d.kind, d.value],
      ),
    );
    if (r.length === 1) stored.push(d);
    else raced = true;
  }
  return { stored, raced };
}

export interface PublicPersonInput {
  name: string;
  organisation: string | null;
  /** Normalised: lowercase email, E.164 phone (as identities hold them). */
  email: string | null;
  phone: string | null;
}

export interface PublicPersonBy {
  via: "visitor_form" | "card_capture";
  /** The capturing member (or "system") for a card; a form's rows name the visitor, `person:<id>`. */
  actor?: string;
  ctx: WorkspaceContext;
  /** Recorded on the pending match: "self_qr" for a form (the default), the card's answer for a card. */
  consentMethod?: string;
}

export interface EnsuredPerson {
  personId: string;
  /** True when the details matched someone already there: the person is new and a review item waits. */
  pending: boolean;
  matchedPersonId: string | null;
  reviewItemId: string | null;
}

/**
 * The person of a booth form or a card (see the file comment). Always a new person when anything matched; the found person is
 * never returned, changed or re-activated. One masked audit row (ids, kinds and flags; never a name, number or address).
 */
export async function ensurePublicPerson(client: TxClient, ws: string, p: PublicPersonInput, by: PublicPersonBy, system?: () => Date): Promise<EnsuredPerson> {
  if (by.ctx.workspaceId !== ws) throw new Error("the audit context and the person are in different workspaces");
  return withWorkspace(client, ws, async (tx) => {
    await lockReviewIdentity(tx, ws);
    const identity = { name: p.name, organisation: null, email: p.email, phone: p.phone };
    let matches = contactMatches(await findPossibleMatches(tx, ws, identity));
    const orgId = await upsertOrganisation(tx, ws, p.organisation);
    const made = rowsOf(await tx.query("INSERT INTO people (workspace_id, display_name, organisation_id) VALUES ($1::uuid, $2, $3::uuid) RETURNING id", [ws, p.name, orgId]))[0];
    if (!made) throw new Error("the person was not stored");
    const personId = String(made.id);
    const held = heldBack(identity, matches);
    const { stored, raced } = await storeFree(tx, ws, personId, contactDetails(p).filter((d) => !held[d.kind]));
    // A writer outside the lock (none is expected) took a detail between the match and the insert: it is a match too.
    if (raced) matches = contactMatches(await findPossibleMatches(tx, ws, identity, personId));
    const first = matches[0];
    const actor = by.via === "visitor_form" ? `person:${personId}` : (by.actor ?? "system");
    const reviewItemId = first
      ? await insertPendingMatch(tx, ws, { personId, match: first, via: by.via, consentMethod: by.consentMethod ?? (by.via === "visitor_form" ? "self_qr" : "card_capture"), enteredBy: actor, at: now(by.ctx, system).toISOString() })
      : null;
    await recordAudit(
      tx,
      by.ctx,
      {
        actor,
        action: by.via === "visitor_form" ? "person.create_from_visitor_form" : "person.create_from_card",
        entity: "person",
        entityId: personId,
        before: null,
        after: {
          status: "active",
          organisation_id: orgId,
          identities: stored.map((s) => s.kind),
          ...(first ? { possible_match: first.personId, match_kinds: first.kinds, review_item: reviewItemId } : {}),
        },
      },
      system,
    );
    return { personId, pending: first !== undefined, matchedPersonId: first?.personId ?? null, reviewItemId };
  });
}

/**
 * True when the capture's person may take the visitor's handshake answer: active (not withdrawn or erased), not marked as under
 * 18, and not merged into someone else. Otherwise the booth form is the plain one and ensurePublicPerson decides, so a person who
 * withdrew is never made active again by the answer (CR2-R34.1).
 */
export async function handshakeTargetOpen(client: TxClient, ws: string, personId: string): Promise<boolean> {
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(
      await tx.query(
        "SELECT p.status, p.minor_flag, EXISTS (SELECT 1 FROM merges m WHERE m.workspace_id = p.workspace_id AND m.merged_person_id = p.id AND m.status = 'applied') AS merged " +
          "FROM people p WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid",
        [ws, personId],
      ),
    )[0];
    return r !== undefined && r.status === "active" && r.minor_flag !== true && r.merged !== true;
  });
}

export interface HandshakeAttach {
  /** The kinds the capture's person gained (details no one held). */
  added: ("email" | "phone")[];
  /** Set when a detail was held by someone else: the review item of the pending match. */
  reviewItemId: string | null;
  matchedPersonId: string | null;
}

/**
 * The visitor's handshake answer on the capture's person (see the file comment). Call after handshakeTargetOpen, inside the
 * submit transaction. The capture's person's status is never changed; one masked audit row when anything was added or held.
 */
export async function attachHandshakeDetails(
  client: TxClient,
  ws: string,
  personId: string,
  visitor: { email: string | null; phone: string | null },
  by: { ctx: WorkspaceContext },
  system?: () => Date,
): Promise<HandshakeAttach> {
  if (by.ctx.workspaceId !== ws) throw new Error("the audit context and the person are in different workspaces");
  return withWorkspace(client, ws, async (tx) => {
    await lockReviewIdentity(tx, ws);
    const details = contactDetails(visitor);
    const holderRows = details.length === 0
      ? []
      : rowsOf(
          await tx.query(
            "SELECT i.kind, i.value_normalised, i.person_id, p.display_name, p.status FROM identities i JOIN people p ON p.id = i.person_id AND p.workspace_id = i.workspace_id " +
              "WHERE i.workspace_id = $1::uuid AND ((i.kind = 'email' AND i.value_normalised = $2) OR (i.kind = 'phone' AND i.value_normalised = $3))",
            [ws, visitor.email ?? "", visitor.phone ?? ""],
          ),
        );
    const holders = new Map(holderRows.map((r) => [`${String(r.kind)}:${String(r.value_normalised)}`, String(r.person_id)]));
    const who = new Map(holderRows.map((r) => [String(r.person_id), { name: r.display_name == null ? null : String(r.display_name), status: r.status === "withdrawn" ? ("withdrawn" as const) : ("active" as const) }]));
    const split = splitForHandshake(personId, details, holders);
    const { stored } = await storeFree(tx, ws, personId, split.free);
    const first = heldAsMatches(split.held, who)[0];
    let reviewItemId: string | null = null;
    if (first) {
      // One open question per pair: a second answer with the same detail does not ask again.
      const open = rowsOf(
        await tx.query(
          "SELECT ri.id FROM review_items ri JOIN facts f ON f.id = ri.fact_id AND f.workspace_id = ri.workspace_id " +
            "WHERE ri.workspace_id = $1::uuid AND ri.import_ref = $2 AND ri.resolution IS NULL AND f.person_id = $3::uuid AND f.kind = $4 AND f.value ->> 'matchedPersonId' = $5 LIMIT 1",
          [ws, PENDING_REVIEW_REF, personId, PENDING_FACT_KIND, first.personId],
        ),
      )[0];
      reviewItemId = open
        ? String(open.id)
        : await insertPendingMatch(tx, ws, { personId, match: first, via: "handshake", consentMethod: "self_qr", enteredBy: `person:${personId}`, at: now(by.ctx, system).toISOString() });
    }
    if (stored.length > 0 || first) {
      await recordAudit(
        tx,
        by.ctx,
        {
          actor: `person:${personId}`,
          action: "person.handshake_details",
          entity: "person",
          entityId: personId,
          before: null,
          after: { identities: stored.map((s) => s.kind), ...(first ? { possible_match: first.personId, match_kinds: first.kinds, review_item: reviewItemId } : {}) },
        },
        system,
      );
    }
    return { added: stored.map((s) => s.kind), reviewItemId, matchedPersonId: first?.personId ?? null };
  });
}
