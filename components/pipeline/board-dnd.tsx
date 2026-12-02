"use client";
// Drag and drop on the /pipeline board (CR1-R31.4, D2). A small island: the board, its cards and every "Move to" form are
// rendered on the server and work without it. It listens to Pointer Events, which cover the mouse, pen and touch:
// - a mouse or pen press on a movable card (anywhere but its links, buttons and menu) or a press on its grip starts a drag
//   once the pointer has moved DRAG_START_PX; a touch press starts one only on the grip, so a finger elsewhere still scrolls;
// - the card follows the pointer through the CSSOM (`translate`), never a style attribute (CSP style-src 'self');
// - a drop on another column submits the card's own "Move to" form for the column's stored stage (stageForColumn), so the
//   server checks the stage rule and the basis and writes the stage, the history row and the audit row as for the menu;
// - a drop on Quiet or Revival is refused with the reason, in a toast; Escape or a cancelled pointer puts the card back.
// Keyboard users use the "Move to" menu, which every movable card keeps (WCAG 2.5.7).
import { useEffect } from "react";
import { toast } from "../../src/platform/ui/toast-bus.ts";
import { dragStarted, dropDecision, INTERACTIVE_SELECTOR } from "./board-dnd-model.ts";

interface Drag {
  card: HTMLElement;
  pointerId: number;
  x0: number;
  y0: number;
  from: string;
  started: boolean;
  over: HTMLElement | null;
}

/** Submits the card's own move form for `stage`, or, for a stage its menu does not offer, the same POST built here. */
function submitMove(board: HTMLElement, card: HTMLElement, stage: string): void {
  const own = [...card.querySelectorAll<HTMLFormElement>("form[data-move-to]")].find((f) => f.dataset.moveTo === stage);
  if (own) {
    own.requestSubmit();
    return;
  }
  const action = card.dataset.moveAction;
  if (!action) return;
  // The stage rule refuses this move (for example closing a closed deal another way); the server answers with its fixed reason.
  const back = card.querySelector<HTMLInputElement>("form[data-move-to] input[name=back]")?.value ?? "/pipeline";
  const form = document.createElement("form");
  form.method = "post";
  form.action = action;
  form.hidden = true;
  for (const [name, value] of [
    ["to", stage],
    ["back", back],
  ]) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.append(input);
  }
  board.append(form);
  form.requestSubmit();
}

export function BoardDnd() {
  useEffect(() => {
    const board = document.querySelector<HTMLElement>("[data-board]");
    if (!board) return;
    for (const grip of board.querySelectorAll<HTMLElement>("[data-drag-handle]")) grip.hidden = false;
    board.classList.add("dnd-ready");
    let drag: Drag | null = null;

    const columnAt = (x: number, y: number, card: HTMLElement): HTMLElement | null => {
      for (const el of document.elementsFromPoint(x, y)) {
        if (card.contains(el)) continue;
        const col = el.closest<HTMLElement>("[data-column]");
        if (col && board.contains(col)) return col;
      }
      return null;
    };
    const setOver = (d: Drag, col: HTMLElement | null) => {
      if (d.over === col) return;
      d.over?.classList.remove("is-drop-target");
      col?.classList.add("is-drop-target");
      d.over = col;
    };
    const end = (): Drag | null => {
      const d = drag;
      drag = null;
      if (!d) return null;
      setOver(d, null);
      d.card.classList.remove("is-dragging");
      d.card.style.removeProperty("translate");
      board.classList.remove("is-dragging-board");
      if (d.card.hasPointerCapture(d.pointerId)) d.card.releasePointerCapture(d.pointerId);
      return d;
    };

    const onDown = (e: PointerEvent) => {
      if (drag || e.button !== 0 || !(e.target instanceof Element)) return;
      const card = e.target.closest<HTMLElement>("[data-deal-card][data-draggable]");
      if (!card || !board.contains(card)) return;
      const onGrip = e.target.closest("[data-drag-handle]") !== null;
      if (!onGrip && (e.pointerType === "touch" || e.target.closest(INTERACTIVE_SELECTOR) !== null)) return;
      const from = card.closest<HTMLElement>("[data-column]")?.dataset.column ?? "";
      drag = { card, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, from, started: false, over: null };
    };
    const onMove = (e: PointerEvent) => {
      const d = drag;
      if (!d || e.pointerId !== d.pointerId) return;
      const dx = e.clientX - d.x0;
      const dy = e.clientY - d.y0;
      if (!d.started) {
        if (!dragStarted(dx, dy)) return;
        d.started = true;
        d.card.setPointerCapture(e.pointerId);
        d.card.classList.add("is-dragging");
        board.classList.add("is-dragging-board");
      }
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      d.card.style.setProperty("translate", `${dx}px ${dy}px`);
      setOver(d, columnAt(e.clientX, e.clientY, d.card));
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const col = drag.started ? columnAt(e.clientX, e.clientY, drag.card) : null;
      const d = end();
      if (!d || !d.started) return;
      const decision = dropDecision({ from: d.from, to: col?.dataset.column ?? null, dropStage: col?.dataset.dropStage ?? null, refusal: col?.dataset.dropRefusal ?? null });
      if (decision.kind === "refuse") toast(decision.message);
      else if (decision.kind === "post") submitMove(board, d.card, decision.stage);
    };
    const onCancel = () => {
      end();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drag?.started) end();
    };

    board.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    return () => {
      end();
      board.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
      board.classList.remove("dnd-ready");
    };
  }, []);
  return null;
}
