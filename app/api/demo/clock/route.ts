// POST /api/demo/clock (CR-02 W2-K4; CR2-R31.1, CR2-P11): the judge bar's time travel pills, "+14 days", "+30 days" and
// "Reset". Form fields: `move` (plus_14, plus_30 or reset) and `back`, the same-site path the pill was pressed on
// (clockBackPath keeps only a plain path, or Today). The move runs through setDemoClockOffset, the one writer of
// clock_offset_days, which refuses anything but a live demo copy. Outside a demo copy the answer is a 403 with fixed words;
// inside one, the browser goes back with `?clock=<offset>` or `?clock_error=<code>`, which the pills read for their sentence.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../src/web-data.ts";
import { setDemoClockOffset } from "../../../../src/modules/demo/clock-pg.ts";
import { clockBackPath, DEMO_CLOCK_WORDS } from "../../../../src/modules/demo/clock.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
const refuse = (words: string, status: number): Response =>
  new Response(words, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return refuse("Requests from another site are refused.", 403);
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const s = gate.session;
  let back = "/";
  try {
    const form = await req.formData();
    back = clockBackPath(form.get("back"));
    const r = await setDemoClockOffset((await workspaceTx()).client, s.workspaceId, form.get("move"), s.memberId);
    if (!r.ok) return r.code === "not_demo" ? refuse(DEMO_CLOCK_WORDS.not_demo, 403) : see(`${back}?clock_error=${r.code}`);
    return see(`${back}?clock=${r.offset}`);
  } catch (e) {
    logFailure("/api/demo/clock", e);
    return see(`${back}?clock_error=failed`);
  }
}
