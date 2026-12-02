// Props every /admin tab receives (CR-01 task 52). The page has already checked that the session is the workspace owner.
import type { SessionInfo } from "../../src/platform/auth/session.ts";

export interface AdminTabProps {
  session: SessionInfo;
  /** The page's query string values, for filters and notices (?saved=, ?error=, ?action= and so on). */
  query: Record<string, string | undefined>;
}
