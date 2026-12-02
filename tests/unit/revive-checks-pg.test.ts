// CR1-R2.1 to CR1-R2.4, CR1-P2, AC-R10.1, AC-R10.5 against a real Postgres: reviveAction, wired with the same Postgres reads as
// src/web-data.ts reviveDeps (createPgReviveReads, the Consent_Gate on the ledger store, loadWorkspaceContext), refuses a clear
// no, an unassessed last reply, "chose another option", a deal that is not stalled, a minor and a revival inside 90 days, each
// with its reason and without asking the engine, and lets a valid stalled deal through.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: workspaces and people (append-only tables block deletes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { loadWorkspaceContext } from "../../src/modules/scheduler-jobs/pg-store.ts";
import { createPgReviveReads, reviveFacts } from "../../src/views/revival-store.ts";
import { REVIVE_ERRORS, reviveAction, type ReviveDeps } from "../../src/views/revival.ts";
import type { RevivalRequest } from "../../src/modules/revival/index.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;

interface Seed {
  minor?: boolean;
  /** interactions.clear_no of the inbound message; undefined leaves it NULL (not assessed). */
  clearNo?: boolean | null;
  quietDays?: number;
  stallReason?: string;
  /** Adds a waiting Draft made now, after the deal's last interaction. */
  revivedNow?: boolean;
}

let seq = 0;
/** One person with a follow_up WhatsApp basis, an inbound message `quietDays` ago and an open quoted deal. Returns the deal id. */
async function seedDeal(pool: Pool, ws: string, s: Seed): Promise<{ personId: string; opportunityId: string }> {
  const personId = randomUUID();
  const opportunityId = randomUUID();
  const receipt = randomUUID();
  const quiet = `${s.quietDays ?? 100} days`;
  await asRole(pool, "ap_app", ws, async (q) => {
    await q("INSERT INTO people (id, workspace_id, display_name, minor_flag) VALUES ($1::uuid, $2::uuid, 'Asha Rao', $3)", [personId, ws, s.minor === true]);
    await q(
      "INSERT INTO consent_receipts (id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_at, field_hashes, payload_digest, key_id, signature) " +
        "VALUES ($1::uuid, $2::uuid, $3::uuid, 'follow_up', 'whatsapp', 'consent', 'card', 'v1', now(), '{}'::jsonb, '\\x00'::bytea, 'k1', '\\x00'::bytea)",
      [receipt, ws, personId],
    );
    await q(
      "INSERT INTO consent_events (workspace_id, receipt_id, seq, kind, at, actor, payload_digest, hash) VALUES ($1::uuid, $2::uuid, $3, 'granted', now(), 'staff', '\\x00'::bytea, '\\x01'::bytea)",
      [ws, receipt, ++seq],
    );
    await q(
      "INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'inbound', now() - $3::interval, 'Asked for the price of 40 desks', $4)",
      [ws, personId, quiet, s.clearNo === undefined ? null : s.clearNo],
    );
    await q(
      "INSERT INTO opportunities (id, workspace_id, person_id, stage, value_minor, last_activity_at, stall_reason) VALUES ($1::uuid, $2::uuid, $3::uuid, 'quoted', 5000000, now() - $4::interval, $5)",
      [opportunityId, ws, personId, quiet, s.stallReason ?? "waiting_for_budget"],
    );
    if (s.revivedNow) {
      await q("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'follow_up', 'Hello', 'waiting')", [ws, personId]);
    }
  });
  return { personId, opportunityId };
}

test("Revive on Postgres refuses each unsafe deal with its reason and drafts only the valid stalled one (CR1-P2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const client = poolClient(pool);
    const calls: RevivalRequest[] = [];
    const deps: ReviveDeps = {
      engine: { draftRevival: async (req) => { calls.push(req); return { ok: true, draft: {} as never }; } },
      gate: createConsentGate({ store: createPgConsentStore(client) }),
      ctx: await loadWorkspaceContext(client, ws),
      ...createPgReviveReads(client),
    };
    const revive = (opportunityId: string, channel = "whatsapp") => reviveAction(deps, { opportunityId, channel, reasonNow: "New term prices from April" });

    const cases: [string, Seed][] = [
      ["clear_no", { clearNo: true }],
      ["clear_no_unchecked", {}],
      ["chose_another_option", { clearNo: false, stallReason: "chose_another_option" }],
      ["not_stalled", { clearNo: false, quietDays: 10 }],
      ["minor", { clearNo: false, minor: true }],
      ["cooldown", { clearNo: false, revivedNow: true }],
    ];
    for (const [code, seed] of cases) {
      const { opportunityId } = await seedDeal(pool, ws, seed);
      const r = await revive(opportunityId);
      assert.equal(r.location, `/revival?error=${code}`, code);
      assert.equal(r.error, REVIVE_ERRORS[code as keyof typeof REVIVE_ERRORS], code);
    }
    assert.equal(calls.length, 0, "no refused deal reaches the engine");

    const ok = await seedDeal(pool, ws, { clearNo: false });
    assert.equal((await revive(ok.opportunityId, "email")).location, "/revival?error=no_basis", "the basis is per channel: only WhatsApp was granted");
    assert.equal(calls.length, 0);
    assert.equal((await revive(ok.opportunityId)).location, "/approvals");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.opportunity.id, ok.opportunityId);
    assert.equal(calls[0]!.saidNo, false);
    assert.equal(calls[0]!.isMinor, false);
    assert.equal(calls[0]!.lastRevivedAt, null);
    assert.equal(calls[0]!.stallReason, "waiting_for_budget");

    // The reads stay inside the caller's workspace: another workspace cannot see the person.
    const other = await newWorkspace(pool);
    assert.equal(await reviveFacts(client, other, ok.personId), null);
    assert.deepEqual(await reviveFacts(client, ws, ok.personId), { minor: false, lastInboundClearNo: false, guardianConfirmed: false });
    assert.equal((await reviveAction({ ...deps, ctx: await loadWorkspaceContext(client, other) }, { opportunityId: ok.opportunityId, channel: "whatsapp", reasonNow: "x" })).location, "/revival?error=notFound");
  } finally {
    await pool.end();
  }
});
