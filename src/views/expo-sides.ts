// The back of a card in Expo Mode (CR-02 W3-E11, CR2-R43.1): the words of the "Add the back of the card" control. Pure, for the
// phone (components/expo-capture.tsx) and its tests. The phone puts the back under the front in one photo
// (stitchLayout in src/modules/cards/sides.ts), and the capture is sent as one card with both sides.

export const BACK_WORDS = {
  button: "Add the back of the card",
  hint: "Details on the back too? Add a photo of the back before you choose the tag. Both sides are read as one card.",
  working: "Putting the front and the back together on this phone.",
  added: "Back added. Both sides are sent as one card; choose the tag to save it.",
  failed: "The back could not be added on this phone. The front photo is kept; choose the tag to save it.",
  queued: "Front and back",
} as const;

/** Whether the phone offers to add the back: a card photo is taken and has no back yet. */
export function offersBack(shot: { kind: "photo" | "badge"; sides?: 2 } | null): boolean {
  return shot !== null && shot.kind === "photo" && shot.sides !== 2;
}
