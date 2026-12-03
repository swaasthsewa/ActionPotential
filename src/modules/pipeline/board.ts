// Pipeline board stages and moves (CR1-R31.2, CR1-R31.4, OD-R = A). Pure: no I/O.
// Stored stages are the four open ones the Revival_Engine scores (STAGES) plus the closed `won` and `lost`. The board shows
// them in columns; "Quiet or Revival" is derived, never stored: an open deal the Revival_Engine's own stall rule (detectStalled)
// marks stalled shows there whatever its stored stage, and leaves it when a new interaction arrives.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { detectStalled, STAGES, type Opportunity, type Stage } from "../revival/index.ts";

export const CLOSED_STAGES = ["won", "lost"] as const;
export type ClosedStage = (typeof CLOSED_STAGES)[number];
/** Every value opportunities.stage may hold (migration 0022). */
export type DealStage = Stage | ClosedStage;
export const DEAL_STAGES: readonly DealStage[] = [...STAGES, ...CLOSED_STAGES];

export const isDealStage = (v: unknown): v is DealStage => typeof v === "string" && (DEAL_STAGES as readonly string[]).includes(v);
export const isOpenStage = (s: DealStage): s is Stage => (STAGES as readonly string[]).includes(s);
export const isClosedStage = (s: DealStage): s is ClosedStage => (CLOSED_STAGES as readonly string[]).includes(s);

/** The board's columns, left to right. `lost` is shown only with the "Show lost" filter. */
export const BOARD_COLUMNS = ["captured", "talked", "quoted", "quiet", "won", "lost"] as const;
export type BoardColumnId = (typeof BOARD_COLUMNS)[number];

/**
 * The one stage vocabulary (CR2-R10.1). Every screen that names a stage reads it from here: the board's columns and funnel,
 * the "Move to" menu, the "Moved {name} to {stage}" confirmation, and the stage on /people and /people/<id>.
 */
export const STAGE_LABELS: Record<DealStage, string> = {
  new: "New or Expo capture",
  contacted: "Talked",
  quoted: "Quoted",
  negotiating: "Negotiating",
  won: "Won",
  lost: "Lost",
};

/** The derived Quiet column's name; it is not a stored stage. */
export const QUIET_LABEL = "Quiet or Revival";

/** Each column is named after the stage it stores; Quoted also holds negotiating deals, which carry their own badge. */
export const COLUMN_LABELS: Record<BoardColumnId, string> = {
  captured: STAGE_LABELS.new,
  talked: STAGE_LABELS.contacted,
  quoted: STAGE_LABELS.quoted,
  quiet: QUIET_LABEL,
  won: STAGE_LABELS.won,
  lost: STAGE_LABELS.lost,
};

const STORED_COLUMN: Record<DealStage, Exclude<BoardColumnId, "quiet">> = {
  new: "captured",
  contacted: "talked",
  quoted: "quoted",
  negotiating: "quoted",
  won: "won",
  lost: "lost",
};

/** The column a deal shows in. `stalled` is the Revival_Engine's reading; it wins over the stored stage of an open deal. */
export function columnOf(stage: DealStage, stalled: boolean): BoardColumnId {
  if (stalled && isOpenStage(stage)) return "quiet";
  return STORED_COLUMN[stage];
}

/**
 * The stored stage a card names next to its column, when the column does not already say it (CR2-R10.1): "Negotiating" in
 * Quoted, and the stage of a stalled open deal in Quiet or Revival. Null when the column is the stage.
 */
export function stageBadge(stage: DealStage, column: BoardColumnId): string | null {
  return COLUMN_LABELS[column] === STAGE_LABELS[stage] ? null : STAGE_LABELS[stage];
}

/** The stage a drop on a column stores, for drag and drop. Null for Quiet, which cannot be set by hand. */
export function stageForColumn(column: BoardColumnId): DealStage | null {
  if (column === "quiet") return null;
  return column === "captured" ? "new" : column === "talked" ? "contacted" : column;
}

/**
 * Ids of the open deals the Revival_Engine marks stalled: detectStalled, the same rule the revival list and the daily job use
 * (open, quiet past the workspace's stall window, last reply not a clear no).
 */
export function stalledIds(open: readonly Opportunity[], ctx: WorkspaceContext & { stallWindowDays: number }, system?: () => Date): Set<string> {
  return new Set(detectStalled([...open], ctx, ctx.stallWindowDays, system).map((o) => o.id));
}

export interface BoardDeal {
  id: string;
  stage: DealStage;
}

export interface BoardColumn<T extends BoardDeal> {
  id: BoardColumnId;
  label: string;
  deals: T[];
}

/** The board's columns with their deals, in the given deal order. Without `showLost` the Lost column is left out. */
export function buildBoard<T extends BoardDeal>(deals: readonly T[], stalled: ReadonlySet<string>, opts: { showLost?: boolean } = {}): BoardColumn<T>[] {
  const shown = BOARD_COLUMNS.filter((c) => c !== "lost" || opts.showLost === true);
  const columns = shown.map((id): BoardColumn<T> => ({ id, label: COLUMN_LABELS[id], deals: [] }));
  for (const d of deals) {
    const col = columns.find((c) => c.id === columnOf(d.stage, stalled.has(d.id)));
    if (col) col.deals.push(d);
  }
  return columns;
}

// ---- Moves ----

/** Why a move is refused. The keys are the `?error=` codes of the move route; the text is shown as is. */
export const MOVE_REFUSALS = {
  not_found: "That deal could not be found.",
  bad_stage: "Choose a stage to move the deal to.",
  quiet: "Quiet or Revival is worked out from the dates of the last messages, so a deal cannot be moved there by hand.",
  same_stage: "The deal is already at that stage.",
  reopen_first: "This deal is closed. Move it back to an open stage before closing it another way.",
  no_basis: "There is no valid basis to work this deal. Record consent first.",
} as const;
export type MoveRefusal = keyof typeof MOVE_REFUSALS;

/**
 * The stage rule: an open deal may move forward or back to any other open stage, or close as won or lost; a closed deal may
 * only reopen to an open stage. Quiet is never a target (it is not a stored stage). Null when the move is allowed.
 */
export function moveRefusal(from: DealStage, to: DealStage): Extract<MoveRefusal, "same_stage" | "reopen_first"> | null {
  if (from === to) return "same_stage";
  if (isClosedStage(from) && isClosedStage(to)) return "reopen_first";
  return null;
}

export const canMove = (from: DealStage, to: DealStage): boolean => moveRefusal(from, to) === null;

/** The "Move to" menu of a deal at `from`, in board order. */
export function moveTargets(from: DealStage): DealStage[] {
  return DEAL_STAGES.filter((to) => canMove(from, to));
}

/** The confirmation after a move (CR1-R31.4). */
export const movedMessage = (name: string, to: DealStage): string => `Moved ${name} to ${STAGE_LABELS[to]}`;
