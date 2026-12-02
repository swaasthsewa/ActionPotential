// The person page's guardian card read (CR-01 task 44.1; AC-R12.9, AC-R38.3, CR1-R46.2). Reads only, on the client it is given
// (build it on workspaceClient(), CR1-R1): the person's minor flag and status, and their newest Guardian_Request with its link.
import type { TxClient } from "../platform/tenancy/index.ts";
import { now } from "../platform/clock/index.ts";
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import { guardianToken } from "../modules/guardian/index.ts";
import { createPgGuardianStore, guardianPerson } from "../modules/guardian/pg-store.ts";
import { guardianSectionView, type GuardianSectionView } from "./guardian.ts";

export async function loadGuardianSection(client: TxClient, ws: string, personId: string, opts: { masterKey: string; baseUrl: string }): Promise<GuardianSectionView | null> {
  const person = await guardianPerson(client, ws, personId);
  if (!person || !person.minor) return null;
  const ctx = await loadWorkspaceContext(client, ws);
  const request = await createPgGuardianStore(client, { masterKey: opts.masterKey }).latestFor(ws, personId);
  return guardianSectionView({
    minor: true,
    personStatus: person.status,
    request,
    token: request ? guardianToken(opts.masterKey, ws, request.id).token : null,
    baseUrl: opts.baseUrl,
    personId,
    at: now(ctx),
  });
}
