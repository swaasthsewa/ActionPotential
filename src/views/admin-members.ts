// The Members and roles tab of /admin (CR-01 task 52.2, original task 38; CR1-R51.2, CR1-R51.3, AC-R1.4a, AC-R1.4b, PRD 7
// `members`). Pure: the view-model, the four owner actions behind POST /api/admin/members and /api/admin/invites, and the
// read-only permission matrix. Storage sits behind MembersStore (src/views/admin-members-store.ts), which writes each change
// and its one masked audit row in one transaction and keeps the last owner in SQL too (migration 0028).
// Redirects carry fixed codes only (?done=, ?error=), mapped to fixed words here, so no text from a URL reaches the page. The
// new invite's token travels once, in the URL fragment (#invite=), which the browser never sends to a server; the copy island
// (components/admin/invite-link.tsx) reads it and removes it from the address bar.
import { requireOwnerAction, requireOwnerPage, RoleError, isRole, type Role } from "../platform/auth/roles.ts";
import { AuthRefusal, normaliseEmail } from "../platform/auth/signup.ts";
import { dayLabel } from "./day-label.ts";
import type { AdminSummary } from "./admin.ts";
import { INVITE_FRAGMENT_KEY } from "./invite-link.ts";

export { INVITE_FRAGMENT_KEY, INVITE_PATH, INVITE_TOKEN_SHAPE, inviteLink, inviteTokenFromHash } from "./invite-link.ts";

export const MEMBERS_TAB_HREF = "/admin?tab=members";
export const INVITE_DAYS = 7;

export const LAST_OWNER = "A workspace needs at least one owner. Make someone else owner first.";
export const DEMO_INVITE_NOTE = "This is a demo copy: invited people join this copy, which is deleted after 24 hours.";

export interface MemberRow {
  id: string;
  /** Null only when the account row cannot be found (a member made outside sign-up). */
  email: string | null;
  role: Role;
  joinedAt: string;
}

export interface InviteRow {
  id: string;
  email: string;
  role: Role;
  createdAt: string;
  expiresAt: string;
}

export type ChangeResult = "ok" | "unchanged" | "not_found" | "last_owner";

/** Port. Every write runs in one workspace transaction with its audit row (src/views/admin-members-store.ts). */
export interface MembersStore {
  summary(workspaceId: string): Promise<AdminSummary>;
  /** Active members, owners first, then by join date; open invites that have not expired, newest first. */
  list(workspaceId: string): Promise<{ members: MemberRow[]; invites: InviteRow[] }>;
  setRole(workspaceId: string, actor: string, memberId: string, role: Role): Promise<ChangeResult>;
  remove(workspaceId: string, actor: string, memberId: string): Promise<Exclude<ChangeResult, "unchanged">>;
  createInvite(
    workspaceId: string,
    actor: string,
    invite: { email: string; role: Role; tokenHash: Buffer },
  ): Promise<{ ok: true; id: string } | { ok: false; code: "invite_member" | "invite_open" }>;
  revokeInvite(workspaceId: string, actor: string, inviteId: string): Promise<"ok" | "gone">;
}

// ─── Fixed words for the redirect codes ───

export const MEMBERS_ERRORS = {
  last_owner: LAST_OWNER,
  not_found: "That member is no longer in this workspace, so nothing was changed.",
  invite_email: "Enter an email address like name@example.com.",
  invite_role: "Choose owner or staff for the invite.",
  invite_member: "This email already belongs to a member of this workspace, so no invite was made.",
  invite_open: "This email already has an open invite. Revoke it first to make a new link.",
  invite_gone: "That invite was already used, revoked or never existed, so there was nothing to revoke.",
  reset_self: "You cannot make a reset link for yourself. Use Forgot password on the sign-in page instead.",
  bad_request: "That request was not complete, so nothing was changed. Try again from this page.",
  unavailable: "The change could not be saved right now, so nothing was changed. Try again in a moment.",
} as const;
export type MembersErrorCode = keyof typeof MEMBERS_ERRORS;

export const MEMBERS_DONE = {
  role_owner: "The member is now an owner.",
  role_staff: "The member is now staff.",
  removed: "The member was removed and can no longer sign in to this workspace. What they did stays in the history.",
  revoked: "The invite was revoked. Its link no longer works.",
  invited: "The invite is ready. Copy the link and send it yourself: ActionPotential sends nothing. It works once, for 7 days.",
  reset_link: "The reset link is ready. Copy it and give it to the member yourself. It works once, for 30 minutes.",
} as const;
export type MembersDoneCode = keyof typeof MEMBERS_DONE;

const lookup = <T extends Record<string, string>>(map: T, code: string | undefined): string | null =>
  code && Object.hasOwn(map, code) ? map[code as keyof T] : null;
export const membersErrorText = (code: string | undefined): string | null => lookup(MEMBERS_ERRORS, code);
export const membersDoneText = (code: string | undefined): string | null => lookup(MEMBERS_DONE, code);

// ─── The permission matrix (read-only) ───

export interface PermissionRow {
  id: string;
  label: string;
  owner: boolean;
  staff: boolean;
}

const allowed = (role: Role, check: (r: Role) => void): boolean => {
  try {
    check(role);
    return true;
  } catch (e) {
    if (e instanceof RoleError) return false;
    throw e;
  }
};

/**
 * What owner and staff may do, worked out by calling the same role checks the routes call (src/platform/auth/roles.ts), so
 * the table cannot drift from the code. PRD 7 `members`: staff may capture and review; only an owner may change settings,
 * export or erase.
 */
const MATRIX: readonly { id: string; label: string; check: (r: Role) => void }[] = [
  { id: "capture", label: "Capture cards and visitors at a booth", check: (r) => requireOwnerAction(r, "capture") },
  { id: "review", label: "Review facts, cards and stitches", check: (r) => requireOwnerAction(r, "review") },
  { id: "import", label: "Import WhatsApp chats and mailboxes", check: (r) => requireOwnerAction(r, "import") },
  { id: "approve", label: "Approve drafts and hand them over", check: (r) => requireOwnerAction(r, "approve") },
  { id: "events", label: "Add events", check: (r) => requireOwnerPage(r, "/events/new") },
  { id: "consent", label: "See the consent ledger", check: (r) => requireOwnerPage(r, "/consent") },
  { id: "export", label: "Export the ledger or a person's data", check: (r) => requireOwnerAction(r, "export") },
  { id: "erase", label: "Erase a person's details", check: (r) => requireOwnerAction(r, "erase") },
  { id: "admin", label: "Open Admin: members, settings, keys and records", check: (r) => requireOwnerPage(r, "/admin") },
];

export function permissionMatrix(): PermissionRow[] {
  return MATRIX.map((m) => ({ id: m.id, label: m.label, owner: allowed("owner", m.check), staff: allowed("staff", m.check) }));
}

// ─── The tab view ───

export const ROLE_LABELS: Readonly<Record<Role, string>> = { owner: "Owner", staff: "Staff" };
/** Pill tints: the owner coral, staff glass. The word is always shown, so colour is never the only signal. */
export const ROLE_PILLS: Readonly<Record<Role, string>> = { owner: "pill coral", staff: "pill glass" };
export const ROLE_OPTIONS: readonly { value: Role; label: string; hint: string }[] = [
  { value: "staff", label: "Staff", hint: "Captures, reviews, imports and approves. Cannot open the owner pages." },
  { value: "owner", label: "Owner", hint: "Everything staff can do, plus consent, export, erasure and Admin." },
];

export interface MemberView {
  id: string;
  who: string;
  role: Role;
  roleLabel: string;
  pill: string;
  joined: string;
  you: boolean;
  /** "Make owner" or "Make staff", with the confirm sentence shown before the post. */
  roleAction: { role: Role; label: string; confirm: string };
  removeConfirm: string;
  /** "Make a reset link" (CR2-R18.2): the confirm sentence, or null on your own row (never for yourself). */
  resetConfirm: string | null;
}

export interface InviteView {
  id: string;
  email: string;
  roleLabel: string;
  pill: string;
  until: string;
}

export interface MembersTabView {
  sentence: string;
  members: MemberView[];
  invites: InviteView[];
  done: string | null;
  error: string | null;
  demoNote: string | null;
  matrix: PermissionRow[];
}

const day = (iso: string): string => dayLabel(iso.slice(0, 10));
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function memberView(m: MemberRow, me: string): MemberView {
  const you = m.id === me;
  const who = m.email ?? "An account without an email address";
  const to: Role = m.role === "owner" ? "staff" : "owner";
  const name = you ? "yourself" : who;
  return {
    id: m.id,
    who,
    role: m.role,
    roleLabel: ROLE_LABELS[m.role],
    pill: ROLE_PILLS[m.role],
    joined: day(m.joinedAt),
    you,
    roleAction: {
      role: to,
      label: to === "owner" ? "Make owner" : "Make staff",
      confirm:
        to === "owner"
          ? `Make ${name} an owner? Owners can see consent records, export, erase and open Admin.`
          : `Make ${name} staff? ${you ? "You" : "They"} will no longer open the owner pages.`,
    },
    removeConfirm: `Remove ${name} from this workspace? ${you ? "You lose" : "They lose"} access at once. What ${you ? "you" : "they"} did stays in the history.`,
    resetConfirm: you ? null : `Make a one-time reset link for ${who}? It works once, for 30 minutes, and signs them out everywhere when used. You give it to them yourself.`,
  };
}

export function membersTabView(input: {
  me: string;
  members: MemberRow[];
  invites: InviteRow[];
  demo: boolean;
  query: Record<string, string | undefined>;
}): MembersTabView {
  const owners = input.members.filter((m) => m.role === "owner").length;
  const staff = input.members.length - owners;
  const open = input.invites.length;
  const sentence =
    `${plural(input.members.length, "member", "members")}: ${plural(owners, "owner", "owners")} and ${staff} staff. ` +
    (open === 0 ? "No invites are open." : `${plural(open, "invite is", "invites are")} open.`);
  return {
    sentence,
    members: input.members.map((m) => memberView(m, input.me)),
    invites: input.invites.map((i) => ({ id: i.id, email: i.email, roleLabel: ROLE_LABELS[i.role], pill: ROLE_PILLS[i.role], until: day(i.expiresAt) })),
    done: membersDoneText(input.query.done),
    error: membersErrorText(input.query.error),
    demoNote: input.demo ? DEMO_INVITE_NOTE : null,
    matrix: permissionMatrix(),
  };
}

// ─── The owner actions ───

export interface AdminSession {
  workspaceId: string;
  memberId: string;
  role: Role;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const done = (code: MembersDoneCode): string => `${MEMBERS_TAB_HREF}&done=${code}`;
const fail = (code: MembersErrorCode): string => `${MEMBERS_TAB_HREF}&error=${code}`;

/** Null for the owner; the page to send a staff member to (which shows the owner-only refusal, CR1-R13.1). */
function refusal(session: AdminSession): string | null {
  try {
    requireOwnerPage(session.role, "/admin");
    return null;
  } catch (e) {
    if (e instanceof RoleError) return "/admin";
    throw e;
  }
}

export interface MemberActionInput {
  action?: string;
  memberId?: string;
  role?: string;
}

/** POST /api/admin/members: "Make owner", "Make staff" or "Remove". Answers the redirect location. */
export async function memberAction(store: MembersStore, session: AdminSession, input: MemberActionInput): Promise<string> {
  const refused = refusal(session);
  if (refused) return refused;
  const id = input.memberId ?? "";
  if (!UUID.test(id)) return fail("bad_request");
  if (input.action === "role") {
    if (!isRole(input.role)) return fail("bad_request");
    const r = await store.setRole(session.workspaceId, session.memberId, id, input.role);
    if (r === "ok" || r === "unchanged") return done(input.role === "owner" ? "role_owner" : "role_staff");
    return fail(r);
  }
  if (input.action === "remove") {
    const r = await store.remove(session.workspaceId, session.memberId, id);
    return r === "ok" ? done("removed") : fail(r);
  }
  return fail("bad_request");
}

export interface InviteActionInput {
  action?: string;
  email?: string;
  role?: string;
  inviteId?: string;
}

/**
 * POST /api/admin/invites: "Create invite link" or "Revoke". A new invite answers the Members tab with the token in the
 * fragment, shown once by the copy island; only the token's hash is stored.
 */
export async function inviteAction(
  store: MembersStore,
  session: AdminSession,
  input: InviteActionInput,
  newToken: () => { token: string; hash: Buffer },
): Promise<string> {
  const refused = refusal(session);
  if (refused) return refused;
  if (input.action === "revoke") {
    const id = input.inviteId ?? "";
    if (!UUID.test(id)) return fail("bad_request");
    return (await store.revokeInvite(session.workspaceId, session.memberId, id)) === "ok" ? done("revoked") : fail("invite_gone");
  }
  if (input.action !== "create") return fail("bad_request");
  requireOwnerAction(session.role, "invite");
  let email: string;
  try {
    email = normaliseEmail(input.email);
  } catch (e) {
    if (e instanceof AuthRefusal) return fail("invite_email");
    throw e;
  }
  if (!isRole(input.role)) return fail("invite_role");
  const { token, hash } = newToken();
  const r = await store.createInvite(session.workspaceId, session.memberId, { email, role: input.role, tokenHash: hash });
  if (!r.ok) return fail(r.code);
  return `${done("invited")}#${INVITE_FRAGMENT_KEY}=${token}`;
}
