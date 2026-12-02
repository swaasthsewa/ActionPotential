// The six status icons (CR1-R12.1, AC-R34.12), drawn for ActionPotential on a 24 by 24 grid with round 2.2-unit strokes.
// Pure data, so the set is unit tested without React; components/icons/icon.tsx draws them. Each icon goes with a word, so
// colour and shape are never the only signal.

export const ICON_NAMES = ["ok", "waiting", "blocked", "alert", "info", "simulated"] as const;
export type IconName = (typeof ICON_NAMES)[number];

/** A full circle of radius 9 around the centre, drawn as two arcs. */
const RING = "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z";

export const ICON_PATHS: Record<IconName, readonly string[]> = {
  /** A tick in a ring. */
  ok: [RING, "M8 12.4l2.7 2.7L16.2 9.6"],
  /** A clock face with hands at about ten past four. */
  waiting: [RING, "M12 7.4V12l3.1 2"],
  /** A stop sign: an octagon with a bar across. */
  blocked: ["M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3z", "M8.4 12h7.2"],
  /** A warning triangle with an exclamation mark. */
  alert: ["M12 3.6L21.4 20H2.6z", "M12 9.6v4.2", "M12 16.9v.1"],
  /** A ring with a lower-case i. */
  info: [RING, "M12 11v5.2", "M12 7.9v.1"],
  /** A four-pointed sparkle with a small one beside it: made by the Simulator. */
  simulated: ["M10.5 3.5l1.7 5.1 5.1 1.7-5.1 1.7-1.7 5.1-1.7-5.1-5.1-1.7 5.1-1.7z", "M18 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"],
};

export const ICON_SIZE_PX = 14;
