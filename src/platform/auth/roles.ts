// Owner and staff roles (AC-R1.2a, AC-R1.2b, AC-R1.2c, AC-R35.2).
export type Role = "owner" | "staff";
export type OwnerAction = "settings" | "export" | "erase" | "invite";
/** What every member may do. Import and approval have no role check in their routes; they are listed so the /admin permission matrix reads one source. */
export type StaffAction = "capture" | "review" | "import" | "approve";
export type Action = OwnerAction | StaffAction;

export const OWNER_ACTIONS: readonly OwnerAction[] = ["settings", "export", "erase", "invite"];
export const STAFF_ACTIONS: readonly StaffAction[] = ["capture", "review", "import", "approve"];
// "/settings" stays listed after it became a redirect to /admin (CR1-R51.1): the routes behind it still check that path.
export const OWNER_PAGES: readonly string[] = ["/consent", "/settings", "/events/new", "/admin"];

export const ACTION_REFUSAL = "only an owner can do it";
export const PAGE_REFUSAL = "the page is for the owner";

export class RoleError extends Error {
  readonly kind: "action" | "page";
  constructor(kind: "action" | "page", message: string) {
    super(message);
    this.name = "RoleError";
    this.kind = kind;
  }
}

export function isRole(value: unknown): value is Role {
  return value === "owner" || value === "staff";
}

/** Throws RoleError for a staff member who tries an owner-only action. Unknown actions are refused for staff. */
export function requireOwnerAction(role: Role, action: Action): void {
  if (role === "owner") return;
  if ((STAFF_ACTIONS as readonly string[]).includes(action)) return;
  throw new RoleError("action", ACTION_REFUSAL);
}

/** True when the path is an owner page or sits under one, ignoring query, hash and a trailing slash. */
export function isOwnerPage(path: string): boolean {
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  return OWNER_PAGES.some((p) => clean === p || clean.startsWith(`${p}/`));
}

export function requireOwnerPage(role: Role, path: string): void {
  if (role === "owner") return;
  if (isOwnerPage(path)) throw new RoleError("page", PAGE_REFUSAL);
}
