// Pure decisions behind components/shell/modal.tsx (task 15.2, CR1-R18.3). The native <dialog> opened with showModal()
// traps focus and closes on Esc; these rules cover the rest: syncing the open prop with the element, closing on a click on
// the veil, and handing focus back to the element that opened the dialog.

export type DialogStep = "show" | "close" | "none";

/** What to do with the <dialog> element when the `open` prop and the element's own state differ. */
export function dialogStep(wantOpen: boolean, isOpen: boolean): DialogStep {
  if (wantOpen && !isOpen) return "show";
  if (!wantOpen && isOpen) return "close";
  return "none";
}

/**
 * The modal panel fills the <dialog> box and has no padding of its own on the dialog, so a click whose target is the
 * <dialog> itself landed on the ::backdrop veil.
 */
export function isVeilClick(target: unknown, dialog: unknown): boolean {
  return target !== null && target === dialog;
}

export interface Focusable {
  isConnected: boolean;
  focus: (options?: FocusOptions) => void;
}

/** The opener gets focus back when it is still in the page; otherwise the fallback (the main region) does. */
export function focusReturnTarget<T extends Focusable>(opener: T | null, fallback: T | null): T | null {
  if (opener?.isConnected) return opener;
  return fallback?.isConnected ? fallback : null;
}
