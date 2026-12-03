// The store behind the ownIdentifiers and goLiveStatus contracts (src/ops/contracts.ts; CR-02 tasks W2-J5 and W2-J6). A process
// wires it once on its own workspace client (the Web on workspaceClient() in src/web-data.ts, the Worker on its createPgTx
// client), like configureReminders: the reads then run as ap_app inside the workspace's scope, never on the ops pool. Until a
// process wires it, a call is refused with OwnWorkspaceNotConfigured; the number check treats a failed read as no identifiers,
// which accepts fewer numbers (the closed side).
import type { OwnWorkspaceStore } from "./own-workspace-pg.ts";

export class OwnWorkspaceNotConfigured extends Error {
  constructor() {
    super("the own-workspace store is not configured in this process: call configureOwnWorkspace first");
    this.name = "OwnWorkspaceNotConfigured";
  }
}

type Factory = () => Promise<Pick<OwnWorkspaceStore, "ownIdentifiers" | "goLiveFacts">>;

let factory: Factory | null = null;

/** Wires the store for this process; null unwires it (tests). */
export function configureOwnWorkspace(f: Factory | null): void {
  factory = f;
}

export async function ownWorkspaceReads(): Promise<Pick<OwnWorkspaceStore, "ownIdentifiers" | "goLiveFacts">> {
  if (!factory) throw new OwnWorkspaceNotConfigured();
  return factory();
}
