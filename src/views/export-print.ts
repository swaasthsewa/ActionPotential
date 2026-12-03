// Print pages (CR-02 W2-H4; CR2-R28.2; design "Exports and print pages"): a consent receipt with its hashes, its signature
// status and a verify QR, and an event packet with the recap and the event's pipeline. Pure: no I/O, no React. The pages print
// through the browser (Save as PDF); no PDF library is used. Owner only.
// Decision D2 (owner, 2026-12-03): nothing is public. The QR opens /verify, which works only for someone signed in to this
// workspace; the page says so. The signature is checked here against the workspace's own key bundle (verificationKeyBundle).
import { createPublicKey, type KeyObject } from "node:crypto";
import type { Basis, ConsentEvent, Method, SignedReceipt } from "../modules/consent/types.ts";
import type { VerificationKeyBundle } from "../modules/consent/ledger/contracts.ts";
import { verifyReceipt } from "../modules/consent/receipt/index.ts";
import { STAGE_LABELS } from "../modules/pipeline/board.ts";
import { CHANNEL_LABELS, dateTimeWords, PURPOSE_LABELS } from "./campaigns.ts";
import { ERASED_NAME, STATUS_WORDS, valueWords, type PersonStatus, type PipelineExportRow } from "./exports.ts";
import type { RecapMetricView, StaffRecapView } from "./event-recap.ts";

export const PRINT_HINT = "Use your browser's Print and choose Save as PDF to keep a copy. Only the sheet below is printed.";
export const VERIFY_SIGNED_IN_NOTE =
  "The code opens the Verify page of ActionPotential. It works only for someone signed in to this workspace: nothing about this receipt is public.";

const BASIS_WORDS: Record<Basis, string> = { consent: "Consent", voluntary_provision: "Given for this purpose (voluntary provision)" };
const METHOD_WORDS: Record<Method, string> = {
  self_qr: "They ticked the box themselves on the sign-up form",
  card_given: "They gave their card",
  staff_verbal: "They told a member of staff",
  import_existing_conversation: "From a conversation they already had with you",
  guardian_link: "A parent or guardian agreed on their own link",
};
const EVENT_WORDS: Record<ConsentEvent["kind"], string> = { granted: "Agreed", withdrawn: "Withdrawn", erased: "Personal details erased" };

export type SignatureState = "valid" | "invalid" | "other_key" | "unchecked";

export interface SignatureView {
  state: SignatureState;
  /** Plain words with the state, never colour alone. */
  label: string;
  detail: string;
}

/** The bundle's raw Ed25519 public key (base64url) as a KeyObject, or null. */
export function bundleKey(publicKey: string): KeyObject | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(publicKey)) return null;
  try {
    return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
  } catch {
    return null;
  }
}

/**
 * The receipt's signature checked against the workspace's own key bundle: its current key, or the earlier key the receipt names
 * when the workspace rotated its key since (CR-02 W3-L8, CR2-R42.2).
 */
export function signatureView(r: SignedReceipt, bundle: VerificationKeyBundle | null): SignatureView {
  if (!bundle) return { state: "unchecked", label: "Signature not checked", detail: "The workspace's signing key could not be loaded just now. Reload the page to try again." };
  const earlier = bundle.keyId === r.keyId ? undefined : bundle.earlierKeys?.find((k) => k.keyId === r.keyId);
  if (bundle.keyId !== r.keyId && !earlier)
    return {
      state: "other_key",
      label: "Signed with an earlier key",
      detail: `This receipt was signed with key ${r.keyId}; the workspace now signs with key ${bundle.keyId}. Check a ledger export on the Verify page.`,
    };
  const key = bundleKey(earlier ? earlier.publicKey : bundle.publicKey);
  if (key && verifyReceipt(r, key))
    return {
      state: "valid",
      label: "Signature valid",
      detail: earlier
        ? `Signed with key ${r.keyId}, which this workspace used before it moved to key ${bundle.keyId}. The digest matches the receipt's own fields.`
        : `Signed with key ${r.keyId}. The digest matches the receipt's own fields.`,
    };
  return { state: "invalid", label: "Signature does not match", detail: "The receipt's fields or signature changed after it was signed. Check a ledger export on the Verify page." };
}

export interface ReceiptPrintView {
  title: string;
  business: string;
  person: string;
  facts: { label: string; value: string }[];
  hashes: { label: string; value: string }[];
  fieldHashes: { label: string; value: string }[];
  events: { seq: string; what: string; when: string; hash: string; prevHash: string }[];
  signature: SignatureView;
  verifyUrl: string;
  verifyNote: string;
}

export function receiptPrintView(
  r: SignedReceipt,
  events: readonly ConsentEvent[],
  person: { name: string; status: PersonStatus } | null,
  business: string | null,
  bundle: VerificationKeyBundle | null,
  appBaseUrl: string,
): ReceiptPrintView {
  const erased = person?.status === "erased" || !person;
  const purpose = (PURPOSE_LABELS as Record<string, string>)[r.purpose] ?? r.purpose;
  return {
    title: `Consent receipt: ${purpose}`,
    business: business ?? "This workspace",
    person: erased ? ERASED_NAME : `${person.name} (${STATUS_WORDS[person.status]})`,
    facts: [
      { label: "Receipt", value: r.id },
      { label: "Purpose", value: purpose },
      { label: "Channel", value: (CHANNEL_LABELS as Record<string, string>)[r.channel] ?? r.channel },
      { label: "Basis", value: BASIS_WORDS[r.basis] ?? r.basis },
      { label: "How they agreed", value: METHOD_WORDS[r.method] ?? r.method },
      { label: "Notice version", value: r.noticeVersion },
      { label: "Recorded", value: dateTimeWords(r.capturedAt) },
    ],
    hashes: [
      { label: "Payload digest (SHA-256)", value: r.payloadDigest },
      { label: "Signature (Ed25519)", value: r.signature },
      { label: "Signing key", value: r.keyId },
    ],
    // The salted hashes of the personal fields; the values and salts are never printed.
    fieldHashes: Object.keys(r.fieldHashes)
      .sort()
      .map((k) => ({ label: k, value: r.fieldHashes[k] ?? "" })),
    events: events.map((e) => ({ seq: String(e.seq), what: EVENT_WORDS[e.kind] ?? e.kind, when: dateTimeWords(e.at), hash: e.hash, prevHash: e.prevHash || "Genesis" })),
    signature: signatureView(r, bundle),
    verifyUrl: `${appBaseUrl.replace(/\/+$/, "")}/verify`,
    verifyNote: VERIFY_SIGNED_IN_NOTE,
  };
}

export interface PacketPipelineRow {
  key: string;
  person: string;
  organisation: string;
  stage: string;
  value: string;
  status: string;
}

export interface EventPacketView {
  title: string;
  when: string;
  metrics: { id: string; label: string; value: string; detail: string | null }[];
  staff: StaffRecapView;
  pipeline: { sentence: string; rows: PacketPipelineRow[] };
}

export function packetPipeline(rows: readonly PipelineExportRow[]): EventPacketView["pipeline"] {
  const open = rows.filter((r) => r.stage !== "won" && r.stage !== "lost").length;
  return {
    sentence:
      rows.length === 0
        ? "No deal yet with the people met at this event."
        : `${rows.length} ${rows.length === 1 ? "deal" : "deals"} with the people met at this event, ${open} open.`,
    rows: rows.map((r) => {
      const erased = r.personStatus === "erased";
      const value = valueWords(r.stage === "won" ? (r.closedValueMinor ?? r.valueMinor) : r.valueMinor, r.currency);
      return {
        key: r.id,
        person: erased ? ERASED_NAME : r.personName,
        organisation: erased ? "" : (r.organisation ?? ""),
        stage: STAGE_LABELS[r.stage],
        value: value === "" ? "No value yet" : r.quoted ? `${value} (stated in a quote)` : `${value} (not stated in a quote)`,
        status: STATUS_WORDS[r.personStatus],
      };
    }),
  };
}

export function eventPacketView(
  event: { name: string; startsOn: string | null; endsOn: string | null; venue: string | null },
  metrics: readonly RecapMetricView[],
  staff: StaffRecapView,
  pipeline: readonly PipelineExportRow[],
): EventPacketView {
  const dates = [event.startsOn, event.endsOn].filter((d): d is string => !!d);
  const when = [dates.length === 2 && dates[0] !== dates[1] ? `${dates[0]} to ${dates[1]}` : (dates[0] ?? ""), event.venue ?? ""].filter((x) => x !== "").join(" · ");
  return {
    title: `Event packet: ${event.name}`,
    when: when || "No dates set",
    metrics: metrics.map((m) => ({ id: m.id, label: m.label, value: m.value, detail: m.detail })),
    staff,
    pipeline: packetPipeline(pipeline),
  };
}
