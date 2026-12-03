// The Approval desk's keyboard shortcuts (CR-02 W2-B6; CR2-R19.3): the pure key map behind components/approvals/desk-keys.tsx.
// J and K move between drafts, A approves, E edits, S skips. In a .ts file so the unit tests load it.
//
// How the keys stay out of the way of assistive technology and typing:
//   - The island listens for keydown on the desk's own container, never on window or document. A key does something only when
//     focus is already inside the desk, so no single-letter key is taken from the rest of the page or from the browser.
//   - A screen reader in browse (virtual cursor) mode uses single letters for its own navigation and does not pass them to the
//     page, so they never reach this handler; in focus or forms mode the user is working with the page and the keys arrive.
//   - A key is ignored while focus is in a text field, a textarea, a select, anything contenteditable, an ARIA widget that uses
//     letter keys itself (listbox, menu, combobox, grid, tree, slider, spinbutton, textbox), or an open dialog; with Alt, Ctrl,
//     Meta or Shift held; while an input method is composing; on a repeat; and when another handler already used the key.
//   - Each action is the same button the user could press (Approve, Skip) or the Edit disclosure, so the server's checks are
//     unchanged, and the buttons carry aria-keyshortcuts so screen readers can announce the key.

export type DeskCommand = "next" | "previous" | "approve" | "edit" | "skip";

export interface DeskShortcut {
  /** The key as printed on the keyboard. */
  key: string;
  command: DeskCommand;
  /** What it does, for the "Keyboard shortcuts" list. */
  words: string;
}

export const DESK_SHORTCUTS: readonly DeskShortcut[] = [
  { key: "J", command: "next", words: "Go to the next draft" },
  { key: "K", command: "previous", words: "Go to the previous draft" },
  { key: "A", command: "approve", words: "Approve the draft you are on" },
  { key: "E", command: "edit", words: "Edit the draft you are on" },
  { key: "S", command: "skip", words: "Skip the draft you are on" },
];

/** The one-line hint shown above the drafts. */
export const DESK_KEYS_HINT = "Shortcuts: J and K move between drafts, A approves, E edits, S skips. They work once you are on a draft, not while you type.";

/** The aria-keyshortcuts value of a command's button. */
export const shortcutFor = (command: DeskCommand): string => DESK_SHORTCUTS.find((s) => s.command === command)?.key ?? "";

/** What the handler knows about the focused element, read from the DOM by the island. */
export interface KeyTarget {
  /** Upper-case tag name, for example "INPUT". */
  tagName: string;
  /** The input's type attribute, lower case; "" for other elements. */
  type?: string;
  /** The element's role attribute, lower case; "" when it has none. */
  role?: string;
  isContentEditable?: boolean;
  /** True when the element is inside an open <dialog>. */
  inDialog?: boolean;
}

export interface DeskKeyEvent {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  defaultPrevented?: boolean;
  target: KeyTarget | null;
}

/** Input types that take no typed text, so a letter key on them is free. */
const BUTTON_LIKE_INPUTS = new Set(["button", "submit", "reset", "checkbox", "radio", "image"]);
/** ARIA roles whose widgets use letter keys themselves (typeahead, editing). */
const LETTER_ROLES = new Set(["textbox", "searchbox", "combobox", "listbox", "option", "menu", "menubar", "menuitem", "menuitemcheckbox", "menuitemradio", "grid", "gridcell", "tree", "treegrid", "treeitem", "slider", "spinbutton"]);

/** True when the focused element takes typed letters, so the desk's keys leave them alone. */
export function isTypingTarget(t: KeyTarget | null): boolean {
  if (!t) return false;
  if (t.inDialog) return true;
  if (t.isContentEditable) return true;
  const tag = t.tagName.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return !BUTTON_LIKE_INPUTS.has((t.type ?? "").toLowerCase());
  return LETTER_ROLES.has((t.role ?? "").toLowerCase());
}

const BY_KEY: ReadonlyMap<string, DeskCommand> = new Map(DESK_SHORTCUTS.map((s) => [s.key.toLowerCase(), s.command]));

/** The command of a keydown, or null when the desk must let the key through. */
export function deskCommand(e: DeskKeyEvent): DeskCommand | null {
  if (e.defaultPrevented || e.isComposing || e.repeat) return null;
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  if (typeof e.key !== "string" || e.key.length !== 1) return null;
  if (isTypingTarget(e.target)) return null;
  return BY_KEY.get(e.key.toLowerCase()) ?? null;
}

/**
 * The draft to move to: J from nowhere goes to the first, K from nowhere to the last; both stop at the ends (no wrap, so the
 * user knows where the list ends). `current` is -1 when focus is on no draft.
 */
export function moveTo(current: number, count: number, command: "next" | "previous"): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return command === "next" ? 0 : count - 1;
  return command === "next" ? Math.min(current + 1, count - 1) : Math.max(current - 1, 0);
}

/** What a draft card offers, read from its buttons by the island. */
export interface CardAbilities {
  approve: boolean;
  edit: boolean;
  skip: boolean;
}

export type DeskStep =
  | { kind: "focus"; index: number; words: string | null }
  | { kind: "press"; command: "approve" | "edit" | "skip" }
  | { kind: "say"; words: string };

/** The words read out (aria-live) when a key has nothing to act on. */
export const DESK_KEY_WORDS = {
  noDraft: "Move to a draft first with J or K.",
  first: "This is the first draft.",
  last: "This is the last draft.",
  cannot: { approve: "This draft cannot be approved now.", edit: "This draft cannot be edited.", skip: "This draft cannot be skipped." },
} as const;

/** The step for a command, given the focused draft (-1 for none), the number of drafts and what the focused one offers. */
export function deskStep(command: DeskCommand, current: number, count: number, card: CardAbilities | null): DeskStep {
  if (command === "next" || command === "previous") {
    if (count === 0) return { kind: "say", words: DESK_KEY_WORDS.noDraft };
    const index = moveTo(current, count, command);
    const stuck = index === current;
    return { kind: "focus", index, words: stuck ? (command === "next" ? DESK_KEY_WORDS.last : DESK_KEY_WORDS.first) : null };
  }
  if (current < 0 || !card) return { kind: "say", words: DESK_KEY_WORDS.noDraft };
  return card[command] ? { kind: "press", command } : { kind: "say", words: DESK_KEY_WORDS.cannot[command] };
}
