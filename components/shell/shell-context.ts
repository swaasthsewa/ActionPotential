// Server-only: who is looking at the page, for the top bar and the legal strip (task 15.1). React's cache() runs it once per
// request, so the two components share one session read and one demo check. The rules are in chrome-model.ts.
import { cache } from "react";
import { requireSession } from "../../src/auth-server.ts";
import { isDemoCopy } from "../../src/web-data.ts";
import { logFailure } from "../../src/web-log.ts";
import type { ShellInput } from "./chrome-model.ts";

/**
 * The public consent pages (the Visitor_Form and the Receipt_Page) are for visitors and never read a member session, so a
 * member's details can never appear on them. Every other page reads the session cookie; with no cookie no query is made.
 */
const readsSession = (path: string | null): boolean => !path?.startsWith("/c/");

export const shellInput = cache(async (path: string | null): Promise<ShellInput> => {
  const visitor: ShellInput = { path, role: null, demo: false };
  if (!readsSession(path)) return visitor;
  let gate;
  try {
    gate = await requireSession();
  } catch (e) {
    // The chrome must never break a page: without the auth database the page is shown as to a visitor.
    logFailure("shell session", e);
    return visitor;
  }
  if (!gate.ok) return visitor;
  let demo = false;
  try {
    demo = await isDemoCopy(gate.session.workspaceId);
  } catch (e) {
    logFailure("shell demo check", e);
  }
  return { path, role: gate.session.role, demo };
});
