// POST /api/c/e/[eventToken] (task 15.2; CR-01 task 44.1, AC-R38.1, AC-R38.2, AC-R38.3): the Visitor_Form submit.
// Public: the token is the only credential. On success an adult lands on their receipt at once, and a college fair visitor
// under 18 lands on their guardian link to forward. A rejected submit stores nothing and returns to the same form step.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite } from "../../../../../src/auth-server.ts";
import { publicDeps } from "../../../../../src/web-data.ts";
import { submitVisitor } from "../../../../../src/views/public-consent.ts";
import { guardianPath } from "../../../../../src/modules/guardian/index.ts";
import { handshakeTokenOf } from "../../../../../src/modules/consent/handshake.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

export async function POST(req: Request, ctx: { params: Promise<{ eventToken: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const { eventToken } = await ctx.params;
  const here = `/c/e/${encodeURIComponent(eventToken)}`;
  let age: "adult" | "minor" | null = null;
  let capture: string | null = null;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const answer = field("age");
    age = answer === "adult" || answer === "minor" ? answer : null;
    capture = handshakeTokenOf(field("capture"));
    const result = await submitVisitor((await publicDeps()).visitor, eventToken, {
      name: field("name"),
      phone: field("phone"),
      email: field("email"),
      organisation: field("organisation"),
      website: field("website"),
      powChallenge: field("pow_challenge"),
      powNonce: field("pow_nonce"),
      ticked: data.getAll("ticked").filter((v): v is string => typeof v === "string"),
      age: answer,
      guardianContact: field("guardian_contact"),
      capture: capture ?? undefined,
    });
    if (result.ok && result.kind === "guardian") return see(`${guardianPath(result.guardianToken)}?new=1`);
    if (result.ok) return see(`/c/r/${encodeURIComponent(result.receiptToken)}?new=1`);
    return see(`${here}?${capture ? `capture=${capture}&` : ""}${age ? `age=${age}&` : ""}error=${result.code}`);
  } catch (e) {
    logFailure("/api/c/e", e);
    return see(`${here}?${capture ? `capture=${capture}&` : ""}${age ? `age=${age}&` : ""}error=unavailable`);
  }
}
