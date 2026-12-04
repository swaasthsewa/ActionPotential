// View-model and action runner for the demo (tasks 25.2, 25.3, AC-R13.1, AC-R13.3a, AC-R13.3d, AC-R13.5, AC-R46.1 to AC-R46.3,
// AC-R46.9, AC-R46.10). Pure apart from the ports it is given. The page at /demo offers the three Demo_Personas; inside a
// Demo_Copy, Today shows the Demo_Actions. Every result and error goes back to the page as a fixed code.
import { DEMO_PERSONAS, PERSONA_LABELS, type DemoPersona } from "../modules/demo/index.ts";
import { DEMO_ACTIONS, DEMO_ACTION_LABELS, importSampleChat, importSampleMailbox, simulateVisitorConsent, tamperWithLedger, withdrawAsVisitor, type DemoAction, type DemoActionDeps } from "../modules/demo/actions.ts";
import type { Role } from "../platform/auth/roles.ts";
import type { WorkspaceContext } from "../platform/clock/index.ts";
import type { PasteViewer } from "./demo-paste.ts";

// CR-02 W6-04 (CR2-R32.8): the staff cards name only what staff cannot open (components/nav-model.ts and the owner-only pages);
// staff open People, Pipeline and Imports like the owner.
const STAFF_SEES = "Sees the team's people and deals, with no settings, campaigns or consent ledger.";

export const PERSONA_HINTS: Record<DemoPersona, string> = {
  owner: "Sees everything: imports, the consent ledger, settings and the demo actions.",
  booth_staff: `Opens Expo Mode to capture cards at the booth. ${STAFF_SEES}`,
  admissions_officer: `Runs a school open house and a college fair, and opens Expo Mode at the fair, where students under 18 need a guardian's consent first. ${STAFF_SEES}`,
};

/**
 * CR-02 W6-04 (CR2-R32.8): the page each persona's button opens in its new copy (src/views/demo-next.ts), as the showcase's
 * booth staff entry does. The owner sends none, so in a demo copy its button still makes a new copy (reusesCopy).
 */
export const PERSONA_NEXT: Record<DemoPersona, string | null> = { owner: null, booth_staff: "expo", admissions_officer: "expo" };

export interface DemoPageView {
  enabled: boolean;
  sentence: string;
  /** `next`: the persona's own page to open, sent when the link to /demo carries none (CR2-R32.8). */
  personas: { persona: DemoPersona; label: string; hint: string; button: string; next: string | null }[];
  /** CR2-R32.7: the one line under the buttons in a demo copy; null for everyone else. */
  replaces: string | null;
  /** Whether the buttons pass a `next` from the link on to the sign-in. Not in a demo copy, where each button makes a fresh copy. */
  carriesNext: boolean;
}

export const REPLACES_COPY = "This replaces your current demo copy.";

/**
 * The persona page for this viewer (`viewer()` in app/demo/page.tsx). CR-02 W5-03 (CR2-R32.7): a member of a demo copy is
 * offered a fresh copy, so the buttons say so; a visitor and a member of a real workspace see them as before.
 */
export function demoPageView(enabled: boolean, viewer: PasteViewer = "visitor"): DemoPageView {
  const inCopy = viewer === "copy";
  return {
    enabled,
    sentence: enabled
      ? "Pick a role. Each click makes your own private copy of a sample business, with sample data only, deleted after 24 hours."
      : "The demo is switched off on this site.",
    personas: DEMO_PERSONAS.map((p) => {
      const label = PERSONA_LABELS[p];
      return { persona: p, label, hint: PERSONA_HINTS[p], button: `${inCopy ? "Start a fresh copy as" : "Sign in as"} ${label.toLowerCase()}`, next: PERSONA_NEXT[p] };
    }),
    replaces: enabled && inCopy ? REPLACES_COPY : null,
    carriesNext: !inCopy,
  };
}

/** Actions that change what the owner pages show are for the owner persona; staff copies get the visitor actions. */
export const OWNER_ONLY_ACTIONS: readonly DemoAction[] = ["import_chat", "import_mailbox", "tamper_ledger"];

export function demoActionsFor(role: Role): { action: DemoAction; label: string }[] {
  return DEMO_ACTIONS.filter((a) => role === "owner" || !OWNER_ONLY_ACTIONS.includes(a)).map((a) => ({ action: a, label: DEMO_ACTION_LABELS[a] }));
}

export type DemoRunResult =
  | { ok: true; location: string; receiptToken?: string }
  | { ok: false; code: "unknown" | "owner_only" | "not_demo" | "no_receipt" | "empty_ledger" | "no_event" | "failed" };

/** Runs one Demo_Action. `receiptToken` is the visitor's receipt from the last booth simulation in this browser, if any. */
export async function runDemoAction(action: unknown, role: Role, ctx: WorkspaceContext, deps: DemoActionDeps, receiptToken: string | null): Promise<DemoRunResult> {
  if (typeof action !== "string" || !(DEMO_ACTIONS as readonly string[]).includes(action)) return { ok: false, code: "unknown" };
  const a = action as DemoAction;
  if (role !== "owner" && OWNER_ONLY_ACTIONS.includes(a)) return { ok: false, code: "owner_only" };
  switch (a) {
    case "import_chat": {
      const r = await importSampleChat(deps, ctx);
      return r.ok ? { ok: true, location: r.location } : { ok: false, code: "failed" };
    }
    case "import_mailbox": {
      const r = await importSampleMailbox(deps, ctx);
      return r.ok ? { ok: true, location: r.location } : { ok: false, code: "failed" };
    }
    case "visitor_consent": {
      const r = await simulateVisitorConsent(deps, ctx);
      return r.ok ? { ok: true, location: `${r.location}?new=1`, receiptToken: r.receiptToken } : { ok: false, code: "failed" };
    }
    case "visitor_withdraw": {
      if (!receiptToken) return { ok: false, code: "no_receipt" };
      const r = await withdrawAsVisitor(deps, receiptToken);
      return r.ok ? { ok: true, location: r.location } : { ok: false, code: "failed" };
    }
    case "upload_sample_cards": {
      if (!deps.sampleCards) return { ok: false, code: "failed" };
      const r = await deps.sampleCards(ctx);
      if (r.ok) return { ok: true, location: r.location };
      return { ok: false, code: r.code === "not_demo" ? "not_demo" : "no_event" };
    }
    case "tamper_ledger": {
      const r = await tamperWithLedger(deps, ctx);
      if (!r.ok) return { ok: false, code: "empty_ledger" };
      // The changed file's result is shown on /consent with the same fixed codes an uploaded file gets.
      return { ok: true, location: `/consent?check=break&scope=this&seq=${r.verification.firstBreakSeq}&reason=digest&demo=tamper#upload-result` };
    }
  }
}

export const DEMO_ERRORS: Record<string, string> = {
  unknown: "That demo action does not exist.",
  owner_only: "That demo action is for the owner role. Sign in to the demo as the owner to try it.",
  not_demo: "Demo actions run only in a demo copy. Open the demo and pick a role.",
  no_receipt: "Run \"Simulate a visitor consenting at the booth\" first, then withdraw as that visitor.",
  empty_ledger: "The ledger is empty. Run \"Simulate a visitor consenting at the booth\" first, then tamper.",
  no_event: "This demo copy has no event to add sample cards to. Open the demo again and pick the owner or booth staff role.",
  failed: "The demo action could not finish. Nothing else was changed. Try again.",
  disabled: "The demo is switched off on this site.",
  busy: "Too many demo sign-ins from your network. Wait a minute and try again.",
  persona: "Pick one of the three roles.",
};

export const demoErrorText = (code: string | undefined): string | null => (code && Object.hasOwn(DEMO_ERRORS, code) ? DEMO_ERRORS[code] : null);
