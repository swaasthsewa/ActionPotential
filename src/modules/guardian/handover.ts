// The guardian draft's hand-over contact (CR-02 task W2-F3; CR2-R25.1, CR2-R25.2, CR2-P5; decision D4 = A; design "Guardian
// draft"). When a guardian confirms, the contact the student gave for them (guardian_requests.guardian_contact, 0032) is
// stored again, sealed, as guardian_requests.handover_value_enc with its channel (0041): the admissions_updates draft and its
// hand-over are addressed to it. The minor's own contact is never asked for, read or stored by any of this (CR2-P5).
//
// The box is AES-256-GCM under a key derived (HKDF-SHA-256) from CONSENT_MASTER_KEY and the workspace id, with the workspace and
// request ids as additional data, so a box copied onto another request or workspace does not open (the pattern of the morning
// brief's webhook URL, src/modules/scheduler-jobs/brief.ts). Format `v1.<iv>.<tag>.<ciphertext>`, base64url parts.
//
// Hand-over: src/modules/drafts/index.ts (zone ZB) builds the wa.me or mailto: link of an origin "guardian" draft from
// guardianHandoverContact, never from the person's own identities; guardianHandoverLink is that link.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import type { Channel } from "../consent/types.ts";
import { mailtoLink, whatsappLink } from "../drafts/index.ts";
import { channelOf, type GuardianContact } from "./index.ts";

const BOX_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const B64URL = /^[A-Za-z0-9_-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class HandoverSecretError extends Error {
  constructor() {
    super("the guardian's hand-over contact could not be opened: wrong key or changed data");
    this.name = "HandoverSecretError";
  }
}

function boxKey(masterKey: string, workspaceId: string): Buffer {
  if (!masterKey) throw new Error("consent master key is empty");
  return Buffer.from(hkdfSync("sha256", masterKey, workspaceId, "ap-guardian-handover:v1", 32));
}

const aad = (workspaceId: string, requestId: string): Buffer => Buffer.from(`ap-guardian-handover:${BOX_VERSION}:${workspaceId}:${requestId}`, "utf8");

/** The stored form of a guardian's contact: `<kind>:<value>`, so the box alone says whether it is a phone or an email. */
const plainOf = (c: GuardianContact): string => `${c.kind}:${c.value}`;

/** Seals the guardian's contact for one request. A fresh IV each time. */
export function sealHandover(masterKey: string, workspaceId: string, requestId: string, contact: GuardianContact): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", boxKey(masterKey, workspaceId), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad(workspaceId, requestId));
  const ct = Buffer.concat([cipher.update(plainOf(contact), "utf8"), cipher.final()]);
  return [BOX_VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

/** Opens a box made by sealHandover for the same workspace and request. Any change to the box, key or ids throws. */
export function openHandover(masterKey: string, workspaceId: string, requestId: string, box: string): GuardianContact {
  const parts = String(box).split(".");
  if (parts.length !== 4 || parts[0] !== BOX_VERSION || !parts.slice(1).every((p) => B64URL.test(p))) throw new HandoverSecretError();
  const [iv, tag, ct] = parts.slice(1).map((p) => Buffer.from(p, "base64url")) as [Buffer, Buffer, Buffer];
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new HandoverSecretError();
  let plain: string;
  try {
    const d = createDecipheriv("aes-256-gcm", boxKey(masterKey, workspaceId), iv, { authTagLength: TAG_BYTES });
    d.setAAD(aad(workspaceId, requestId));
    d.setAuthTag(tag);
    plain = Buffer.concat([d.update(ct), d.final()]).toString("utf8");
  } catch {
    throw new HandoverSecretError();
  }
  const i = plain.indexOf(":");
  const kind = plain.slice(0, i);
  const value = plain.slice(i + 1);
  if ((kind !== "phone" && kind !== "email") || value === "") throw new HandoverSecretError();
  return { kind, value };
}

/** What markConfirmed stores with the confirmation: the channel in clear and the sealed contact. */
export interface SealedHandover {
  channel: Channel;
  valueEnc: string;
}

export function sealedHandover(masterKey: string, workspaceId: string, requestId: string, contact: GuardianContact): SealedHandover {
  return { channel: channelOf(contact), valueEnc: sealHandover(masterKey, workspaceId, requestId, contact) };
}

/** The guardian a draft is handed over to: the request it came from, the channel and the guardian's own contact. */
export interface HandoverTarget {
  requestId: string;
  channel: Channel;
  contact: GuardianContact;
}

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/**
 * The hand-over target of a guardian draft for `personId`: the newest confirmed request that still holds a sealed contact
 * (erase_person clears it), opened with the master key. Null when the person is not an active minor or no such request is
 * left, so a hand-over fails closed. Reads only, inside the caller's workspace scope.
 */
export async function guardianHandoverContact(client: TxClient, masterKey: string, ws: string, personId: string): Promise<HandoverTarget | null> {
  if (!UUID.test(personId)) return null;
  const row = await withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT g.id, g.handover_channel, g.handover_value_enc FROM guardian_requests g JOIN people p ON p.id = g.person_id AND p.workspace_id = g.workspace_id " +
          "WHERE g.workspace_id = $1::uuid AND g.person_id = $2::uuid AND g.status = 'confirmed' AND g.handover_value_enc IS NOT NULL " +
          "AND p.minor_flag AND p.status = 'active' ORDER BY g.confirmed_at DESC, g.id DESC LIMIT 1",
        [ws, personId],
      ),
    )[0],
  );
  if (!row) return null;
  const requestId = String(row.id);
  const contact = openHandover(masterKey, ws, requestId, String(row.handover_value_enc));
  const channel: Channel = row.handover_channel === "email" ? "email" : "whatsapp";
  // The stored channel and the sealed contact must agree; anything else is a refusal.
  if (channelOf(contact) !== channel) return null;
  return { requestId, channel, contact };
}

/**
 * The hand-over link of a guardian draft: wa.me for a phone, mailto: for an email, always to the guardian's contact. Throws
 * when the draft's channel is not the guardian's, so a WhatsApp draft never opens a mail app and the other way round.
 */
export function guardianHandoverLink(target: Pick<HandoverTarget, "channel" | "contact">, draft: { channel: Channel; body: string; subject: string | null }): string {
  if (draft.channel !== target.channel) throw new Error("the draft's channel is not the guardian's");
  return target.contact.kind === "phone" ? whatsappLink(target.contact.value, draft.body) : mailtoLink(target.contact.value, draft.subject ?? "", draft.body);
}
