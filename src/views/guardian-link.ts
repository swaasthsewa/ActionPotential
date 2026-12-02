// The guardian link check shared by the server and the "Copy guardian link" island (CR-01 task 44.1, AC-R38.3). No imports, so
// a client component can use it without pulling server code.

/** True only for a guardian link of this App (`/c/g/<token>`), so a copy button can never copy anything else. */
export const isGuardianLink = (link: string): boolean => /^https?:\/\/[^/\s]+\/c\/g\/[A-Za-z0-9_-]{16,64}$/.test(link);
