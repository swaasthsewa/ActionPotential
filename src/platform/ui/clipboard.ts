// Copying text to the clipboard (CR1-R29.3, the weekly team brief on Today). Pure apart from the clipboard it is given, so
// the rules are unit tested with a stand-in. A browser refuses the Clipboard API outside a secure context, without a user
// gesture or when the permission is denied; the caller then shows the text for the user to copy by hand.

export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

/** Writes the text. True when the browser took it; false for blank text, no Clipboard API, or a refusal. Never throws. */
export async function copyText(text: string, clipboard: ClipboardLike | null | undefined): Promise<boolean> {
  if (text.trim() === "" || !clipboard || typeof clipboard.writeText !== "function") return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
