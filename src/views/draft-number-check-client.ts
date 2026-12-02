// The number check's names and texts for the browser island (task 29.1, CR1-R38.2). No imports, so the island never pulls the
// drafts module (and node:crypto) into the browser bundle. src/views/draft-number-check.ts re-exports these for the server.

/** Wait after the last keystroke before asking the server (ms). */
export const CHECK_DEBOUNCE_MS = 400;

export type CheckTone = "leaf" | "coral";

export const CHECK_ERRORS = {
  bad_request: "The check needs a draft and its text.",
  not_found: "That draft could not be found.",
  rate_limited: "Too many checks in a minute. Wait a moment; the server still checks the numbers when you approve.",
  unavailable: "The number check is not available right now. The server still checks the numbers when you approve.",
} as const;
