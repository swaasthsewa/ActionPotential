// ReceiptSigner (AC-R12.1, AC-R12.2a, AC-R37.1 to AC-R37.4, AC-R37.12): canonical JSON, per-field salted hashes,
// payload_digest over the non-personal fields plus the salted hashes, Ed25519 over the digest.
import { createHash, randomBytes, randomUUID, sign, verify } from "node:crypto";
import type { KeyObject } from "node:crypto";
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import type { KeyService } from "../../../platform/keys/index.ts";
import type { ReceiptInput, SignedReceipt } from "../types.ts";

/** Sorted keys, no insignificant whitespace; undefined members are dropped (AC-R37.1). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("canonical JSON cannot hold a non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(",")}]`;
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    const parts = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`);
    return `{${parts.join(",")}}`;
  }
  throw new Error(`canonical JSON cannot hold ${typeof value}`);
}

export const canonicalBytes = (value: unknown): Buffer => Buffer.from(canonicalJson(value), "utf8");
export const sha256Hex = (...parts: (Buffer | string)[]): string => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest("hex");
};

/** hash = SHA-256(salt || canonical value), so equal values under different salts differ (AC-R37.2). */
export function fieldHash(saltHex: string, value: unknown): string {
  return sha256Hex(Buffer.from(saltHex, "hex"), canonicalBytes(value));
}

type Digestable = Pick<
  SignedReceipt,
  "id" | "workspaceId" | "personId" | "purpose" | "channel" | "basis" | "method" | "noticeVersion" | "capturedBy" | "capturedAt" | "evidenceRef" | "fieldHashes"
>;

/** payload_digest = SHA-256 over canonical JSON of the non-personal fields and the salted field hashes (AC-R37.3). */
export function computeDigest(r: Digestable): string {
  return sha256Hex(
    canonicalBytes({
      id: r.id,
      workspace_id: r.workspaceId,
      person_id: r.personId,
      purpose: r.purpose,
      channel: r.channel,
      basis: r.basis,
      method: r.method,
      notice_version: r.noticeVersion,
      captured_by: r.capturedBy,
      captured_at: r.capturedAt,
      evidence_ref: r.evidenceRef,
      field_hashes: r.fieldHashes,
    }),
  );
}

export interface SignerDeps {
  keys: KeyService;
  signingKeyId: string;
  /** Injectable for tests. */
  random?: (n: number) => Buffer;
  newId?: () => string;
}

export interface ReceiptSigner {
  buildAndSign(input: ReceiptInput, ctx: Pick<WorkspaceContext, "workspaceId">): SignedReceipt;
}

export function createReceiptSigner(deps: SignerDeps): ReceiptSigner {
  const random = deps.random ?? ((n: number) => randomBytes(n));
  const newId = deps.newId ?? randomUUID;
  return {
    buildAndSign(input, ctx) {
      if (input.workspaceId !== ctx.workspaceId) throw new Error("receipt workspace does not match the request workspace");
      const fields: Record<string, unknown> = { ...input.personal };
      if (input.guardian) fields.guardian = input.guardian;
      const fieldHashes: Record<string, string> = {};
      const fieldSalts: Record<string, string> = {};
      for (const name of Object.keys(fields).sort()) {
        const salt = random(16).toString("hex");
        fieldSalts[name] = salt;
        fieldHashes[name] = fieldHash(salt, fields[name]);
      }
      const base: Digestable = {
        id: newId(),
        workspaceId: input.workspaceId,
        personId: input.personId,
        purpose: input.purpose,
        channel: input.channel,
        basis: input.basis,
        method: input.method,
        noticeVersion: input.noticeVersion,
        capturedBy: input.capturedBy ?? null,
        capturedAt: input.capturedAt.toISOString(),
        evidenceRef: input.evidenceRef ?? null,
        fieldHashes,
      };
      const payloadDigest = computeDigest(base);
      const key = deps.keys.signingKey(input.workspaceId, deps.signingKeyId);
      const signature = sign(null, Buffer.from(payloadDigest, "hex"), key).toString("hex");
      return { ...base, fieldSalts, payloadDigest, keyId: deps.signingKeyId, signature };
    },
  };
}

/** True when the signature is a valid Ed25519 signature over the digest. Never throws. */
export function verifyDigestSignature(digestHex: string, signatureHex: string, publicKey: KeyObject): boolean {
  try {
    if (!/^[0-9a-f]+$/.test(digestHex) || !/^[0-9a-f]+$/.test(signatureHex)) return false;
    return verify(null, Buffer.from(digestHex, "hex"), publicKey, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

/** Recomputes the digest from the receipt's own fields and checks the signature (AC-R37.4). */
export function verifyReceipt(r: SignedReceipt, publicKey: KeyObject): boolean {
  return computeDigest(r) === r.payloadDigest && verifyDigestSignature(r.payloadDigest, r.signature, publicKey);
}
