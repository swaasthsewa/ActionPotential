// View-model for the operator console Plan requests tab (CR-01 task 65.2; CR1-R59.2, CR1-P9). Pure.
// The "Request a plan change" rows of every workspace, through ops_plan_requests (workspace name, requested plan code, the
// owner's message, status, the operator's note; no person field). GET ?status=open|done|declined|all picks the list, open by
// default; any other value shows one fixed message and the open list. An open request can be marked done or declined with an
// optional note, which the owner sees on /admin; that posts to /api/ops/plan-requests (src/ops/console-actions.ts).
import type { OpsPlanRequest, OpsPlanVersion, PlanRequestStatus } from "../ops/pg-store.ts";
import { OPERATOR_NOTE_MAX } from "../ops/console-forms.ts";
import { codeText, COMMON_ERRORS } from "./ops-catalogue.ts";
import { countText, utcDateTime } from "./ops-format.ts";

export const PLAN_REQUESTS_PATH = "/ops/plan-requests";

export const REQUEST_NOTICES = {
  request_done: "The request is marked done. The owner sees it, with your note, on the Plan and usage tab of Admin.",
  request_declined: "The request is marked declined. The owner sees it, with your note, on the Plan and usage tab of Admin.",
} as const;
export type RequestNotice = keyof typeof REQUEST_NOTICES;

export const REQUEST_ERRORS = {
  ...COMMON_ERRORS,
  bad_status: "Choose done or declined.",
  bad_note: `The note must be at most ${OPERATOR_NOTE_MAX} characters.`,
  no_request: "That request no longer exists, so nothing was changed.",
  not_open: "That request was closed already, so nothing was changed.",
  bad_filter: "That list does not exist. Showing the open requests instead.",
} as const;
export type RequestError = keyof typeof REQUEST_ERRORS;

export const requestNoticeText = (code: string | undefined): string | null => codeText(REQUEST_NOTICES, code);
export const requestErrorText = (code: string | undefined): string | null => codeText(REQUEST_ERRORS, code);

export type RequestFilter = PlanRequestStatus | "all";
export const REQUEST_FILTERS: readonly { value: RequestFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
  { value: "declined", label: "Declined" },
  { value: "all", label: "All" },
];

export const STATUS_LABELS: Readonly<Record<PlanRequestStatus, string>> = { open: "Open", done: "Done", declined: "Declined" };
export const STATUS_PILLS: Readonly<Record<PlanRequestStatus, string>> = { open: "pill sun", done: "pill leaf", declined: "pill glass" };

/** ?status= as a filter: open when missing; an unknown value is refused (bad_filter) and reads open. */
export function parseRequestFilter(raw: string | undefined): { filter: RequestFilter; refused: boolean } {
  if (raw === undefined || raw === "") return { filter: "open", refused: false };
  const f = REQUEST_FILTERS.find((x) => x.value === raw);
  return f ? { filter: f.value, refused: false } : { filter: "open", refused: true };
}

export interface RequestView {
  id: string;
  workspace: string;
  plan: string;
  message: string | null;
  status: PlanRequestStatus;
  statusLabel: string;
  pill: string;
  created: string;
  closed: string | null;
  note: string | null;
  open: boolean;
}

export interface PlanRequestsView {
  filter: RequestFilter;
  filterLabel: string;
  requests: RequestView[];
  sentence: string;
  empty: string | null;
  notice: string | null;
  error: string | null;
}

export function planRequestsView(
  requests: readonly OpsPlanRequest[],
  plans: readonly Pick<OpsPlanVersion, "code" | "name" | "version">[],
  filter: RequestFilter,
  query: { notice?: string; error?: string; refused?: boolean },
): PlanRequestsView {
  // The newest version's name for each code.
  const names = new Map<string, { name: string; version: number }>();
  for (const p of plans) if ((names.get(p.code)?.version ?? 0) < p.version) names.set(p.code, { name: p.name, version: p.version });
  const label = REQUEST_FILTERS.find((f) => f.value === filter)?.label ?? "Open";
  const n = requests.length;
  return {
    filter,
    filterLabel: label,
    requests: requests.map((r) => ({
      id: r.id,
      workspace: r.workspaceName,
      plan: names.has(r.requestedPlanCode) ? `${names.get(r.requestedPlanCode)?.name} (${r.requestedPlanCode})` : r.requestedPlanCode,
      message: r.message,
      status: r.status,
      statusLabel: STATUS_LABELS[r.status],
      pill: STATUS_PILLS[r.status],
      created: utcDateTime(r.createdAt),
      closed: r.closedAt ? utcDateTime(r.closedAt) : null,
      note: r.operatorNote,
      open: r.status === "open",
    })),
    sentence: n === 0 ? "" : `${n === 1 ? "1 request" : `${countText(n)} requests`} in this list, newest first.`,
    empty: n === 0 ? (filter === "all" ? "No workspace has asked for a plan change yet." : `There are no ${label.toLowerCase()} requests.`) : null,
    notice: requestNoticeText(query.notice),
    error: query.refused ? REQUEST_ERRORS.bad_filter : requestErrorText(query.error),
  };
}
