// POST /api/consent/verify (task 24, AC-R12.6a; CR1-R39.2, CR1-R39.3, CR1-P8): the owner checks a Ledger_Export.
// Three inputs. A form upload (field `export`) redirects back to /consent with fixed codes only. A JSON body (Content-Type
// application/json, the Tamper_Lab's edited copy, checkpoints included) gets a JSON answer { ok, brokenAt, reason } in plain words.
// CR-02 W2-I2 (CR2-R29.1, CR2-R29.3): the /verify form posts here with `?to=verify` (a file `export` or pasted text `pasted`), is
// checked against the session's own workspace's verification key bundle, and redirects back to /verify with fixed codes and whole
// numbers only. Nothing is stored and nothing is written in any case. Logic in src/views/consent.ts and src/views/verify.ts.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { consentDeps } from "../../../../src/web-data.ts";
import { verificationKeyBundle } from "../../../../src/modules/consent/ledger/contracts.ts";
import { checkUpload, MAX_EXPORT_BYTES, uploadLocation, verifyPostedCopy } from "../../../../src/views/consent.ts";
import { verifyFormAction, verifyLocation } from "../../../../src/views/verify.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

const isJson = (req: Request): boolean => (req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
const toVerify = (req: Request): boolean => new URL(req.url).searchParams.get("to") === "verify";

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  const wantsJson = isJson(req);
  if (!wantsJson && toVerify(req)) {
    // /verify: any member of the workspace, for the session's workspace only (CR2-R29.3).
    try {
      return see(
        await verifyFormAction(
          gate,
          {
            contentLength: req.headers.get("content-length"),
            form: async () => {
              const data = await req.formData();
              const f = data.get("export");
              const p = data.get("pasted");
              return { file: f && typeof f !== "string" ? { size: f.size, text: () => f.text() } : null, pasted: typeof p === "string" ? p : null };
            },
          },
          verificationKeyBundle,
        ),
      );
    } catch (e) {
      logFailure("/api/consent/verify?to=verify", e);
      return see(verifyLocation({ code: "unavailable" }));
    }
  }
  if (!gate.ok) return wantsJson ? json(401, { ok: false, brokenAt: null, reason: "Sign in as the owner to check a copy." }) : see(gate.redirect);
  // Refuse a large body before reading it; the form adds a little multipart overhead to the file itself.
  const declared = Number(req.headers.get("content-length") ?? "0");
  try {
    if (wantsJson) {
      if (declared > MAX_EXPORT_BYTES) return json(413, verifyPostedCopy(gate.session.role, gate.session.workspaceId, (await consentDeps()).keys, "", declared).body);
      const text = await req.text();
      const r = verifyPostedCopy(gate.session.role, gate.session.workspaceId, (await consentDeps()).keys, text, Buffer.byteLength(text, "utf8"));
      return json(r.status, r.body);
    }
    if (declared > MAX_EXPORT_BYTES + 64 * 1024) return see(uploadLocation({ code: "too_big" }));
    const data = await req.formData();
    const f = data.get("export");
    const file = f && typeof f !== "string" ? { size: f.size, text: f.size > MAX_EXPORT_BYTES ? "" : await f.text() } : null;
    return see(uploadLocation(checkUpload(gate.session.role, gate.session.workspaceId, (await consentDeps()).keys, file)));
  } catch (e) {
    logFailure("/api/consent/verify", e);
    return wantsJson ? json(503, { ok: false, brokenAt: null, reason: "The copy could not be checked right now. Nothing was changed. Try again in a moment." }) : see("/consent?check=unavailable#upload-result");
  }
}
