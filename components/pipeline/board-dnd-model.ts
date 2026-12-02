// Pure rules of the board's drag and drop island (CR1-R31.4, WCAG 2.5.7). No DOM, so each case is unit tested.
// A drop reads only what the server rendered on the column: its stored stage (stageForColumn) or, for Quiet or Revival, the
// fixed refusal text. The move itself is the same POST as the card's "Move to" menu, so the server's stage rule, basis check
// and audit row apply to both.

/** A press becomes a drag after the pointer moves this far, so a click or a tap on a card never moves it. */
export const DRAG_START_PX = 6;

/** Presses that start on these keep their own meaning (links, the "Move to" menu, buttons) and never start a drag. */
export const INTERACTIVE_SELECTOR = "a, button, summary, input, select, textarea, label, .deal-move-menu";

export type DropDecision = { kind: "none" } | { kind: "refuse"; message: string } | { kind: "post"; stage: string };

export interface DropInput {
  /** The column the card was dragged from. */
  from: string;
  /** The column under the pointer at the drop, or null outside every column. */
  to: string | null;
  /** The column's data-drop-stage: the stage a drop stores, or "" when the column cannot be set by hand. */
  dropStage: string | null;
  /** The column's data-drop-refusal: why a drop there is refused. */
  refusal: string | null;
}

export function dropDecision(i: DropInput): DropDecision {
  if (i.to === null || i.to === "" || i.to === i.from) return { kind: "none" };
  if (i.dropStage === null || i.dropStage === "") return i.refusal ? { kind: "refuse", message: i.refusal } : { kind: "none" };
  return { kind: "post", stage: i.dropStage };
}

/** True once the pointer has moved far enough from where it was pressed. */
export function dragStarted(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) >= DRAG_START_PX;
}
