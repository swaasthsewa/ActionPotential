// /settings (task 11.3) moved to the Workspace tab of /admin (CR-01 task 52.1, CR1-R51.1). This page only redirects, keeping a
// ?saved= or ?error= code from an old link. /admin checks the session and shows staff the owner-only refusal (CR1-R13.1).
// UNVERIFIED: Next.js is not installed here. The rule is settingsRedirect in src/views/admin.ts.
import { redirect } from "next/navigation";
import { flatQuery, settingsRedirect } from "../../src/views/admin.ts";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(settingsRedirect(flatQuery(await searchParams)));
}
