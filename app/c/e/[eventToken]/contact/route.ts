// /c/e/[eventToken]/contact (CR-02 W2-E7; CR2-R23.1, CR2-R23.3): the booth form's "Save our contact" card. Public (the /c/e/
// prefix: booth rate limits, no session). Keyed by the event's own Booth_QR token, never the single-use handshake token, so it
// works after the visitor answered. The card holds the business name and its own phones and emails only (src/views/expo-contact-card.ts).
import { publicDeps } from "../../../../../src/web-data.ts";
import { ownIdentifiers } from "../../../../../src/ops/contracts.ts";
import { contactCardResponse, loadContactCard } from "../../../../../src/views/expo-contact-card.ts";
import { logFailure } from "../../../../../src/web-log.ts";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ eventToken: string }> }): Promise<Response> {
  const { eventToken } = await params;
  try {
    const visitor = (await publicDeps()).visitor;
    return contactCardResponse(await loadContactCard({ ...visitor, own: ownIdentifiers }, eventToken));
  } catch (e) {
    logFailure("/c/e/[eventToken]/contact", e);
    return new Response("The contact card could not be made right now. Try again in a moment.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
}
