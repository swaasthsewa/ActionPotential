// Postgres createPersonManual (CR-02 W2-C4; CR2-R2.4, CR2-R20.2, CR2-P8). Build it on a createPgTx client (workspaceClient()
// in the Web process): the whole add is one workspace transaction, and the consent store, ledger and recorder called inside
// join it, so a failure stores nothing.
// In order, under one advisory lock per workspace (two quick leads with the same phone cannot both miss each other):
//   1. identity resolution (src/modules/identity/manual-match-pg.ts): who may this already be;
//   2. the person row (anchor: uuid_v7), its organisation, and only the email and phone no one else holds;
//   3. a deal on the board: "quoted" with the quote in paise, or "new" without one; the note as a hand-written Timeline item;
//   4. no match: the basis for staff_verbal and card_given, one receipt per channel given, exactly as a card capture records
//      it (src/modules/capture/pg-store.ts recordBasis); ask_via_qr records nothing;
//      a possible match: a pending_match fact on the new person and an open review item (reason possible_duplicate, import_ref
//      "manual"), and no basis at all. Nothing is ever added to the existing person, and their status is never changed.
//   5. one masked audit row (ids, kinds and flags; never a name, number or address).
import { randomUUID } from "node:crypto";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { now } from "../../platform/clock/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { createKeyService } from "../../platform/keys/index.ts";
import { createPgConsentStore } from "../consent/ledger/pg-store.ts";
import { createLedger } from "../consent/ledger/index.ts";
import { createReceiptSigner } from "../consent/receipt/index.ts";
import { createBasisRecorder } from "../consent/gate/basis.ts";
import { basisChannels } from "../capture/index.ts";
import { findPossibleMatches } from "../identity/manual-match-pg.ts";
import { heldBack, type PossibleMatch } from "../identity/manual-match.ts";
import { upsertOrganisation } from "./organisations.ts";
import { entererOf, MANUAL_NOTICE_VERSION, ManualPersonRefused, parseManualPerson, type ManualPeopleService } from "./manual.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** review_items.import_ref of a quick lead's possible match; review_items.source_ref is `manual:<new person id>`. */
export const MANUAL_REVIEW_REF = "manual";
/** facts.kind of the record behind a possible match: which person, why, and the consent method that was not recorded. */
export const PENDING_MATCH_KIND = "pending_match";
export const PENDING_MATCH_DETAIL = "Added by hand with details that someone already in your people has.";
/** interactions.channel and direction of the note typed with a quick lead. */
export const MANUAL_NOTE = { channel: "manual", direction: "note" } as const;

export interface PendingMatchValue {
  matchedPersonId: string;
  kinds: PossibleMatch["kinds"];
  /** The method chosen in the drawer; nothing was recorded for it. */
  consentMethod: string;
  enteredBy: string;
}

export interface PgManualPeopleOptions {
  client: TxClient;
  /** CONSENT_MASTER_KEY: receipts are signed with the workspace's key derived from it. */
  masterKey: string;
  /** System time, injectable for tests; the Clock adds the workspace offset. */
  system?: () => Date;
}

export function createPgManualPeople(o: PgManualPeopleOptions): ManualPeopleService {
  const keys = createKeyService(o.masterKey);
  return async (input, ctx: WorkspaceContext) => {
    const parsed = parseManualPerson(input);
    if (!parsed.ok) throw new ManualPersonRefused(parsed.code);
    const v = parsed.value;
    const member = entererOf(ctx);
    if (!member && v.consentMethod !== "ask_via_qr") throw new ManualPersonRefused("no_member");
    const actor = member ?? "system";
    const ws = ctx.workspaceId;
    const at = now(ctx, o.system).toISOString();

    return withWorkspace(o.client, ws, async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`people-manual:${ws}`]);
      let matches = await findPossibleMatches(tx, ws, v.identity);
      const orgId = await upsertOrganisation(tx, ws, v.identity.organisation);
      const made = rowsOf(
        await tx.query("INSERT INTO people (workspace_id, display_name, organisation_id, created_at) VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz) RETURNING id", [
          ws,
          v.identity.name,
          orgId,
          at,
        ]),
      )[0];
      if (!made) throw new Error("the person was not stored");
      const personId = String(made.id);

      // Only the details no one else holds. A detail taken between the match and the insert (a visitor form at the same moment)
      // is found by ON CONFLICT, and then it is a possible match too.
      const held = heldBack(v.identity, matches);
      const stored: { kind: "email" | "phone"; value: string }[] = [];
      let raced = false;
      for (const [kind, value] of [
        ["email", v.identity.email],
        ["phone", v.identity.phone],
      ] as const) {
        if (!value || held[kind]) continue;
        const r = rowsOf(
          await tx.query(
            "INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3, $4) ON CONFLICT (workspace_id, kind, value_normalised) DO NOTHING RETURNING id",
            [ws, personId, kind, value],
          ),
        );
        if (r.length === 1) stored.push({ kind, value });
        else raced = true;
      }
      if (raced) matches = await findPossibleMatches(tx, ws, v.identity, personId);

      const deal = rowsOf(
        await tx.query(
          "INSERT INTO opportunities (workspace_id, person_id, organisation_id, stage, value_minor, currency, last_activity_at) " +
            "VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::bigint, 'INR', $6::timestamptz) RETURNING id",
          [ws, personId, orgId, v.quoteMinor === null ? "new" : "quoted", v.quoteMinor, at],
        ),
      )[0];
      if (v.note) {
        await tx.query("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, $3, $4, $5::timestamptz, $6)", [
          ws,
          personId,
          MANUAL_NOTE.channel,
          MANUAL_NOTE.direction,
          at,
          v.note,
        ]);
      }

      const first = matches[0];
      let reviewItem: string | null = null;
      let receipts = 0;
      if (first) {
        const value: PendingMatchValue = { matchedPersonId: first.personId, kinds: first.kinds, consentMethod: v.consentMethod, enteredBy: actor };
        const fact = rowsOf(
          await tx.query("INSERT INTO facts (workspace_id, person_id, kind, value, status) VALUES ($1::uuid, $2::uuid, $3, $4::jsonb, 'proposed') RETURNING id", [
            ws,
            personId,
            PENDING_MATCH_KIND,
            JSON.stringify(value),
          ]),
        )[0];
        reviewItem = randomUUID();
        await tx.query(
          "INSERT INTO review_items (id, workspace_id, import_ref, reason, detail, source_ref, fact_id, created_at) VALUES ($1::uuid, $2::uuid, $3, 'possible_duplicate', $4, $5, $6::uuid, $7::timestamptz)",
          [reviewItem, ws, MANUAL_REVIEW_REF, PENDING_MATCH_DETAIL, `${MANUAL_REVIEW_REF}:${personId}`, fact?.id ?? null, at],
        );
      } else if (v.consentMethod !== "ask_via_qr" && member) {
        const keyId = String(rowsOf(await tx.query("SELECT signing_key_id FROM workspaces WHERE id = $1::uuid", [ws]))[0]?.signing_key_id ?? "");
        if (!keyId) throw new Error("the workspace has no signing key");
        const consent = createPgConsentStore(o.client);
        const recorder = createBasisRecorder({
          signer: createReceiptSigner({ keys, signingKeyId: keyId }),
          ledger: createLedger({ store: consent, ...(o.system ? { system: o.system } : {}) }),
          store: consent,
          ...(o.system ? { system: o.system } : {}),
        });
        const email = stored.find((s) => s.kind === "email")?.value ?? null;
        const phone = stored.find((s) => s.kind === "phone")?.value ?? null;
        for (const ch of basisChannels(email, phone)) {
          const b = { personId, channel: ch.channel, capturedBy: member, noticeVersion: MANUAL_NOTICE_VERSION, personal: { name: v.identity.name, ...ch.personal } };
          if (v.consentMethod === "card_given") await recorder.recordCardGiven(b, ctx);
          else await recorder.recordStaffVerbal(b, ctx);
          receipts++;
        }
      }

      await recordAudit(
        tx,
        ctx,
        {
          actor,
          action: "person.create_manual",
          entity: "person",
          entityId: personId,
          before: null,
          after: {
            status: "active",
            organisation_id: orgId,
            identities: stored.map((s) => s.kind),
            opportunity: deal ? String(deal.id) : null,
            quote: v.quoteMinor !== null,
            note: v.note !== null,
            consent_method: v.consentMethod,
            receipts,
            ...(first ? { possible_match: first.personId, match_kinds: first.kinds, review_item: reviewItem } : {}),
          },
        },
        o.system,
      );
      return first ? { personId, matched: { id: first.personId, name: first.status === "withdrawn" ? WITHDRAWN_NAME : (first.name ?? "Someone in your people") } } : { personId };
    });
  };
}

/** How a possible match who withdrew is named: their name is not shown again (AC-R12.4a). */
export const WITHDRAWN_NAME = "A person who withdrew";
