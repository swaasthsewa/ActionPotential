"use client";
// The command palette (CR-01 task 46.1; CR1-R47.1, S-17). Ctrl K, Cmd K or the top bar's "Search or jump" button opens it on
// any page a signed-in member sees; app/layout.tsx renders it only for a member (paletteView in chrome-model.ts gives the
// pages and actions for the role) and top-bar.tsx renders the button.
// It is a native <dialog> opened with showModal(), so the browser traps focus inside it, makes the page inert and closes it on
// Esc; focus then goes back to whatever had it before (as components/shell/modal.tsx does). Inside is the WAI-ARIA combobox
// pattern: a text input (role combobox) that owns a listbox, with the active option named by aria-activedescendant. The arrow
// keys move the active option, Enter goes there. People come from GET /api/palette?q= (names and organisations only).
// The rules (matching, ranking, the arrow keys, the words) are in src/views/palette.ts. Styles: styles/command-palette.css.
// The search icon is an inline SVG, so this is a client module (tests/unit/no-inline-style.test.ts).
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import "../../styles/command-palette.css";
import { MAIN_ID } from "../../src/platform/ui/bar.ts";
import { focusReturnTarget, isVeilClick } from "../../src/platform/ui/modal-model.ts";
import {
  BRIEF_BUTTON_ID,
  PALETTE_DEBOUNCE_MS,
  PALETTE_EMPTY,
  PALETTE_INPUT_LABEL,
  PALETTE_PEOPLE_ERRORS,
  PALETTE_TITLE,
  activeAfterResults,
  entryHref,
  flatOptions,
  isPaletteShortcut,
  moveActive,
  optionDomId,
  paletteButtonName,
  paletteQuery,
  paletteResults,
  parsePaletteAnswer,
  peopleErrorFor,
  resultsText,
  shortcutLabel,
  type PaletteEntry,
  type PalettePeopleError,
  type PalettePerson,
  QUICK_LEAD_BUTTON_ID,
} from "../../src/views/palette.ts";

/** The top bar button asks the palette to open with this window event, so the two islands share no state. */
const OPEN_EVENT = "ap:open-palette";

function SearchIcon() {
  return (
    <svg aria-hidden="true" focusable="false" className="ap-palette-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 5 5" />
    </svg>
  );
}

/** The platform name, from User-Agent Client Hints where the browser has them. */
function browserPlatform(): string {
  const hints = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return hints?.platform || navigator.platform || "";
}

/** "Search or jump" and "Ctrl K" in the top bar. Below 640 px only the icon shows; the name stays "Search or jump, Ctrl K". */
export function PaletteButton() {
  const [shortcut, setShortcut] = useState(() => shortcutLabel(null));
  useEffect(() => setShortcut(shortcutLabel(browserPlatform())), []);
  return (
    <button
      type="button"
      className="ap-palette-button"
      aria-haspopup="dialog"
      aria-label={paletteButtonName(shortcut)}
      aria-keyshortcuts="Control+K Meta+K"
      onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}
    >
      <SearchIcon />
      <span className="ap-palette-button-text">{PALETTE_TITLE}</span>{" "}
      <kbd className="ap-palette-kbd">{shortcut}</kbd>
    </button>
  );
}

export function CommandPalette({ entries }: { entries: PaletteEntry[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  /** Runs after the dialog has closed and focus has gone back (the brief button's click). */
  const after = useRef<(() => void) | null>(null);
  const base = useId();
  const titleId = `${base}-title`;
  const inputId = `${base}-input`;
  const listId = `${base}-list`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<PalettePerson[]>([]);
  /** The query the people in `people` were found for, so a stale answer is never mistaken for the current one. */
  const [peopleFor, setPeopleFor] = useState<string | null>(null);
  const [latestEventId, setLatestEventId] = useState<string | null>(null);
  const [peopleError, setPeopleError] = useState<PalettePeopleError | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const q = paletteQuery(query);
  const groups = useMemo(() => paletteResults(entries, people, q), [entries, people, q]);
  const options = useMemo(() => flatOptions(groups), [groups]);
  const active = activeAfterResults(activeId, options);
  const activeEntry = active >= 0 ? options[active] : undefined;
  const activeDomId = activeEntry ? optionDomId(base, activeEntry.id) : undefined;
  const searching = q !== "" && peopleFor !== q && peopleError === null;

  const show = useCallback(() => {
    const d = dialog.current;
    if (!d) return;
    if (!d.open) {
      const focused = document.activeElement;
      opener.current = focused instanceof HTMLElement && focused !== document.body ? focused : null;
      setQuery("");
      setActiveId(null);
      setPeopleError(null);
      d.showModal();
      setOpen(true);
    }
    input.current?.focus();
    input.current?.select();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!isPaletteShortcut(e)) return;
      e.preventDefault();
      show();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, show);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, show);
    };
  }, [show]);

  // People for the current query (and the latest event, which the answer always names). Debounced while typing; an answer
  // that arrives after the query changed is dropped by the abort.
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const res = await fetch(`/api/palette?q=${encodeURIComponent(q)}`, { signal: ctrl.signal, headers: { Accept: "application/json" }, credentials: "same-origin" });
          if (!res.ok) {
            setPeopleError(peopleErrorFor(res.status));
            return;
          }
          const answer = parsePaletteAnswer(await res.json());
          if (!answer) {
            setPeopleError("unavailable");
            return;
          }
          setPeople(answer.people);
          setPeopleFor(q);
          setLatestEventId(answer.latestEventId);
          setPeopleError(null);
        } catch {
          if (!ctrl.signal.aborted) setPeopleError("unavailable");
        }
      },
      q === "" ? 0 : PALETTE_DEBOUNCE_MS,
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [open, q]);

  // Keeps the active option in view while the arrow keys walk a list longer than the box.
  useEffect(() => {
    if (activeDomId) document.getElementById(activeDomId)?.scrollIntoView({ block: "nearest" });
  }, [activeDomId]);

  // The close event fires for Esc, the Close button, a veil click and a choice alike.
  const handleClose = (): void => {
    setOpen(false);
    focusReturnTarget(opener.current, document.getElementById(MAIN_ID))?.focus();
    opener.current = null;
    const run = after.current;
    after.current = null;
    run?.();
  };

  const choose = (entry: PaletteEntry): void => {
    const d = dialog.current;
    if (entry.special === "quick_lead") {
      // On People, Pipeline and Today the drawer's button is on the page: press it once the palette has closed, so the drawer
      // opens and later hands focus back to it. Anywhere else the link opens /people/new.
      const button = document.getElementById(QUICK_LEAD_BUTTON_ID);
      if (button instanceof HTMLButtonElement) {
        opener.current = button;
        after.current = () => button.click();
        d?.close();
        return;
      }
    }
    if (entry.special === "brief") {
      // On Today the button is on the page: press it (the key or click that chose this still counts as the user's gesture,
      // so the clipboard allows the copy). Anywhere else the link opens Today at the button.
      const button = document.getElementById(BRIEF_BUTTON_ID);
      if (button instanceof HTMLButtonElement) {
        opener.current = button;
        after.current = () => button.click();
        d?.close();
        return;
      }
    }
    d?.close();
    window.location.assign(entryHref(entry, latestEventId));
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    const next = moveActive(active, options.length, e.key);
    if (next !== null) {
      e.preventDefault();
      setActiveId(next >= 0 ? (options[next]?.id ?? null) : null);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (activeEntry) choose(activeEntry);
    }
  };

  const status = [searching ? "Searching for people." : resultsText(options.length), peopleError ? PALETTE_PEOPLE_ERRORS[peopleError] : ""].filter(Boolean).join(" ");

  return (
    <dialog
      ref={dialog}
      className="ap-modal ap-palette"
      aria-labelledby={titleId}
      onClose={handleClose}
      onClick={(e) => {
        if (isVeilClick(e.target, dialog.current)) dialog.current?.close();
      }}
    >
      <div className="ap-palette-panel">
        <div className="ap-palette-head">
          <h2 id={titleId} className="ap-palette-title">
            {PALETTE_TITLE}
          </h2>
          <button type="button" className="btn line sm" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <label htmlFor={inputId} className="ap-palette-label">
          {PALETTE_INPUT_LABEL}
        </label>
        <div className="ap-palette-field">
          <SearchIcon />
          <input
            ref={input}
            id={inputId}
            className="ap-palette-input"
            type="text"
            role="combobox"
            aria-expanded={options.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeDomId}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={200}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveId(null);
            }}
            onKeyDown={onKeyDown}
          />
        </div>
        <p role="status" className="visually-hidden">
          {open ? status : ""}
        </p>
        {peopleError ? (
          <p className="ap-palette-note" aria-hidden="true">
            {PALETTE_PEOPLE_ERRORS[peopleError]}
          </p>
        ) : null}
        {options.length === 0 ? (
          <p className="ap-palette-empty" aria-hidden="true">
            {searching ? "Searching for people…" : PALETTE_EMPTY}
          </p>
        ) : null}
        <div id={listId} role="listbox" aria-label="Results" className="ap-palette-list" hidden={options.length === 0}>
          {groups.map((g) => (
            <div key={g.kind} role="group" aria-label={g.label} className="ap-palette-group">
              <div className="ap-palette-group-label" aria-hidden="true">
                {g.label}
              </div>
              {g.options.map((o) => (
                <div
                  key={o.id}
                  id={optionDomId(base, o.id)}
                  role="option"
                  aria-selected={o.id === activeEntry?.id}
                  className="ap-palette-option"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => {
                    if (o.id !== activeEntry?.id) setActiveId(o.id);
                  }}
                  onClick={() => choose(o)}
                >
                  <span className="ap-palette-option-label">{o.label}</span>
                  {o.hint ? <span className="ap-palette-option-hint">{o.hint}</span> : null}
                </div>
              ))}
            </div>
          ))}
        </div>
        <p className="ap-palette-keys">
          Arrow keys move, Enter opens, Esc closes.
        </p>
      </div>
    </dialog>
  );
}
