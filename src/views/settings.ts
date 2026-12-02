// View-model and actions for the workspace settings (task 11.3, AC-R14.1a, AC-R14.2, AC-R14.5, AC-R26.5), shown on the
// Workspace tab of /admin since CR-01 task 52.1 (CR1-R51.1; /settings redirects there). Pure: no I/O, no React.
// UNVERIFIED under Next.js. Owner only; every change is written to the Audit_Log with the old and new values.
import { requireOwnerPage, RoleError, type Role } from "../platform/auth/roles.ts";

export const DEFAULT_TIMEZONE = "Asia/Kolkata";
export const DEFAULT_STALL_DAYS = 45;
export const MAX_STALL_DAYS = 365;
export const NAME_MAX = 120;
export const CONTACT_MAX = 200;
export const NOTICE_MAX = 2000;
/** Where the workspace settings live (CR1-R51.1). Redirects and links go here; /settings itself redirects to it. */
export const WORKSPACE_SETTINGS_HREF = "/admin?tab=workspace";
export const OWNER_PAGE = "/admin";
export const GRIEVANCE_REQUIRED = "Add a grievance contact in Admin, on the Workspace tab, before you add your first event or import.";

export interface WorkspaceSettings {
  name: string;
  grievanceContact: string | null;
  consentNoticeDefault: string | null;
  stallWindowDays: number;
  timezone: string;
}

export interface SettingsStore {
  get(workspaceId: string): Promise<WorkspaceSettings | null>;
  /** Writes the new values and one Audit_Log row in the same transaction. */
  update(workspaceId: string, actor: string, before: WorkspaceSettings, after: WorkspaceSettings): Promise<void>;
}

export interface SettingsFieldView {
  name: "name" | "grievanceContact" | "consentNoticeDefault" | "stallWindowDays" | "timezone";
  label: string;
  hint: string;
  value: string;
  required: boolean;
}

export interface SettingsPageView {
  state: "ready" | "error";
  sentence: string;
  fields: SettingsFieldView[];
  /** Shown above the form while the grievance contact is missing. */
  needsGrievance: string | null;
}

export function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(tz) || tz === "UTC";
  } catch {
    return false;
  }
}

export function settingsView(role: Role, s: WorkspaceSettings | null): SettingsPageView {
  requireOwnerPage(role, OWNER_PAGE);
  if (!s) return { state: "error", sentence: "Settings could not be loaded.", fields: [], needsGrievance: null };
  return {
    state: "ready",
    sentence: "These choices apply to everyone in your workspace.",
    needsGrievance: s.grievanceContact ? null : GRIEVANCE_REQUIRED,
    fields: [
      { name: "name", label: "Workspace name", hint: "Shown to your team.", value: s.name, required: true },
      {
        name: "grievanceContact",
        label: "Grievance contact",
        hint: "An email or phone number where people can raise a complaint. It appears on every consent notice.",
        value: s.grievanceContact ?? "",
        required: true,
      },
      {
        name: "consentNoticeDefault",
        label: "Default consent notice",
        hint: "The words people see when they are asked to agree. Leave empty to use the standard text.",
        value: s.consentNoticeDefault ?? "",
        required: false,
      },
      { name: "stallWindowDays", label: "Stall window in days", hint: `Days without contact before an opportunity counts as stalled. Standard: ${DEFAULT_STALL_DAYS}.`, value: String(s.stallWindowDays), required: true },
      { name: "timezone", label: "Timezone", hint: `For example ${DEFAULT_TIMEZONE}.`, value: s.timezone, required: true },
    ],
  };
}

export interface SettingsInput {
  name?: string;
  grievanceContact?: string;
  consentNoticeDefault?: string;
  stallWindowDays?: string;
  timezone?: string;
}

/** Short codes carried in /admin?tab=workspace&error=; the page maps them to these fixed words, so a link cannot show arbitrary text. */
export const SETTINGS_ERRORS: Record<string, string> = {
  name: `Enter a workspace name of up to ${NAME_MAX} characters.`,
  contact: "Enter a grievance contact.",
  contactlong: `Keep the grievance contact under ${CONTACT_MAX} characters.`,
  notice: `Keep the consent notice under ${NOTICE_MAX} characters.`,
  stall: `Enter a stall window from 1 to ${MAX_STALL_DAYS} days.`,
  timezone: "Enter a timezone such as Asia/Kolkata.",
  unavailable: "Settings could not be saved right now. Try again.",
};

export const settingsErrorText = (code: string | undefined): string | null => (code && Object.hasOwn(SETTINGS_ERRORS, code) ? SETTINGS_ERRORS[code] : null);

export type SettingsParse = { ok: true; value: WorkspaceSettings } | { ok: false; error: string; code: string };
const bad = (code: string): { ok: false; error: string; code: string } => ({ ok: false, error: SETTINGS_ERRORS[code], code });

export function parseSettings(input: SettingsInput): SettingsParse {
  const name = (input.name ?? "").trim();
  if (name === "" || name.length > NAME_MAX) return bad("name");
  const contact = (input.grievanceContact ?? "").trim();
  if (contact === "") return bad("contact");
  if (contact.length > CONTACT_MAX) return bad("contactlong");
  const notice = (input.consentNoticeDefault ?? "").trim();
  if (notice.length > NOTICE_MAX) return bad("notice");
  const raw = (input.stallWindowDays ?? "").trim();
  const days = Number(raw);
  if (!/^\d+$/.test(raw) || days < 1 || days > MAX_STALL_DAYS) return bad("stall");
  const timezone = (input.timezone ?? "").trim();
  if (!validTimezone(timezone)) return bad("timezone");
  return { ok: true, value: { name, grievanceContact: contact, consentNoticeDefault: notice === "" ? null : notice, stallWindowDays: days, timezone } };
}

export interface SettingsResult {
  ok: boolean;
  /** Redirect target for the POST route. */
  location: string;
  message: string;
}

export async function saveSettings(
  store: SettingsStore,
  session: { workspaceId: string; role: Role; userId: string },
  input: SettingsInput,
): Promise<SettingsResult> {
  try {
    requireOwnerPage(session.role, OWNER_PAGE);
  } catch (e) {
    // The page shows the owner-only refusal to a staff member (CR1-R13.1).
    if (e instanceof RoleError) return { ok: false, location: OWNER_PAGE, message: e.message };
    throw e;
  }
  const parsed = parseSettings(input);
  if (!parsed.ok) return { ok: false, location: `${WORKSPACE_SETTINGS_HREF}&error=${parsed.code}`, message: parsed.error };
  const before = await store.get(session.workspaceId);
  if (!before) return { ok: false, location: `${WORKSPACE_SETTINGS_HREF}&error=unavailable`, message: "Settings could not be loaded." };
  const changed = (Object.keys(parsed.value) as (keyof WorkspaceSettings)[]).some((k) => parsed.value[k] !== before[k]);
  if (changed) await store.update(session.workspaceId, session.userId, before, parsed.value);
  return { ok: true, location: `${WORKSPACE_SETTINGS_HREF}&saved=1`, message: changed ? "Saved." : "Nothing changed." };
}

/** Guard for the first Event or Import (AC-R14.5): refuses until a grievance contact is set and asks for it. */
export type GrievanceGuard = { ok: true } | { ok: false; reason: string; href: string };
export function requireGrievanceContact(s: Pick<WorkspaceSettings, "grievanceContact"> | null): GrievanceGuard {
  if (s && s.grievanceContact && s.grievanceContact.trim() !== "") return { ok: true };
  return { ok: false, reason: GRIEVANCE_REQUIRED, href: WORKSPACE_SETTINGS_HREF };
}
