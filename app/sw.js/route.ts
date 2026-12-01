// GET /sw.js (task 21.2): the Expo_Mode service worker. Source in src/platform/expo/sw.ts.
import { SW_SCRIPT } from "../../src/platform/expo/sw.ts";

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(SW_SCRIPT, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": "/" } });
}
