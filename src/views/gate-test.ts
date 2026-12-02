// "Test consent gate block" on the Stitch_Board, demo copies only (CR-01 task 25.3, CR1-R33.5; Addendum 15.14 D3 header).
// Pure: the route passes the store calls in (src/views/gate-test-store.ts). Outside a live Demo_Copy the route answers 403
// and changes nothing; the page never renders the button there (StitchView.gateTest).
//   block   withdraws every purpose the person still holds, one purpose at a time, through the real withdrawal service. The
//           person stays listed (a withdrawal of "all" would also set them to withdrawn, and their page would show only the
//           status, AC-R12.4a), so the blocked gate can be seen on the board.
//   restore records a fresh follow-up consent told to staff, with the note "demo re-consent", through the basis recorder, so
//           the ledger stays valid: a withdrawn receipt is never revived, a new one is added after it.

export const DEMO_RECONSENT_NOTE = "demo re-consent";

export const GATE_TEST_ERRORS = {
  gate_bad: "That request could not be read. Nothing was changed.",
  gate_nothing: "There is no consent in force to withdraw, so the gate is already blocked.",
  gate_open: "The gate is already open, so no new consent was recorded.",
  gate_no_contact: "There is no phone number or email address to record a consent for. Nothing was changed.",
  gate_unavailable: "The gate test could not run right now. Nothing was changed. Try again later.",
} as const;
export type GateTestErrorCode = keyof typeof GATE_TEST_ERRORS;

export const GATE_TEST_NOTICES = {
  blocked: "Gate blocked: drafting stopped for this person.",
  restored: "Gate open: a new consent was recorded for this demo.",
} as const;
export const NOT_DEMO_TEXT = "The gate test runs only in a demo copy. Nothing was changed.";

export const gateTestErrorMessage = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(GATE_TEST_ERRORS, code) ? GATE_TEST_ERRORS[code as GateTestErrorCode] : null;
export const gateTestNotice = (v: string | undefined): string | null => (v === "blocked" || v === "restored" ? GATE_TEST_NOTICES[v] : null);

export type BlockResult = "done" | "nothing";
export type RestoreResult = "done" | "open" | "no_contact";

export interface GateTestDeps {
  isDemo(): Promise<boolean>;
  block(personId: string): Promise<BlockResult>;
  restore(personId: string): Promise<RestoreResult>;
}

export type GateTestResponse = { status: 403; body: string } | { status: 303; location: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The caller has already checked the same-site rule and the session. */
export async function gateTestAction(deps: GateTestDeps, form: { personId?: unknown; action?: unknown }): Promise<GateTestResponse> {
  if (!(await deps.isDemo())) return { status: 403, body: NOT_DEMO_TEXT };
  if (typeof form.personId !== "string" || !UUID.test(form.personId)) return { status: 303, location: "/people" };
  const page = `/people/${form.personId.toLowerCase()}`;
  const fail = (code: GateTestErrorCode): GateTestResponse => ({ status: 303, location: `${page}?error=${code}` });
  try {
    if (form.action === "block") {
      const r = await deps.block(form.personId.toLowerCase());
      return r === "done" ? { status: 303, location: `${page}?gate=blocked` } : fail("gate_nothing");
    }
    if (form.action === "restore") {
      const r = await deps.restore(form.personId.toLowerCase());
      return r === "done" ? { status: 303, location: `${page}?gate=restored` } : fail(r === "open" ? "gate_open" : "gate_no_contact");
    }
  } catch {
    return fail("gate_unavailable");
  }
  return fail("gate_bad");
}
