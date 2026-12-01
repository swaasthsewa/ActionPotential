// GET /manifest.webmanifest (task 21.2): the web app manifest that makes Expo Mode installable.
import { MANIFEST } from "../../src/platform/expo/sw.ts";

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(JSON.stringify(MANIFEST), { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
