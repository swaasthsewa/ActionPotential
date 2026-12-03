// CR-02 W3-L8 (CR2-R42.1; original task 36, AC-R40.1 to AC-R40.3, AC-P12): the daily retention job against Postgres
// (migration 0046). One workspace holds a person for every rule and its edge:
//   erased:  withdrew every purpose 40 days ago; an erasure request past its due date; a clear no 400 days ago with no consent since;
//   kept:    withdrew 10 days ago; withdrew one purpose of two; a legal hold (counted as held); a clear no followed by new consent.
// Source text stored 400 days ago is removed with its facts' quotes; text stored today stays. After the run the ledger still
// verifies (one `erased` event per receipt and a new checkpoint), the request is completed, retention_runs has the counts,
// and a second run changes nothing. The legal hold is set through setLegalHold, with an audit row.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations to 0046 applied, a role that may SET ROLE ap_app).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { enqueue, runJob, type JobHandler } from "../../src/platform/jobs/index.ts";
import { RETENTION_ACTOR, RETENTION_QUEUE, duePeople, retentionHandler, setLegalHold } from "../../src/platform/jobs/retention.ts";
import { loadLatestCheckpoint } from "../../src/modules/consent/checkpoint/pg-store.ts";
import { newTrustWorkspace, openAppPool, seedPerson, trustServices } from "./trust-pg-fixtures.ts";
import { asRole, claimMineEventually, skip, type Pool, type Row } from "./pg-helpers.ts";

const DAY = 86_400_000;
const ago = (days: number): Date => new Date(new Date().getTime() - days * DAY);
const LONG_AGO = new Date("2000-01-01T00:00:00Z");

const status = async (pool: Pool, ws: string, id: string): Promise<string> =>
  asRole(pool, "ap_app", ws, async (q) => String((await q("SELECT status FROM people WHERE id = $1::uuid", [id])).rows[0].status));

async function runRetention(client: TxClient, ws: string, key: string, handler: JobHandler): Promise<string> {
  const id = await withWorkspace(client, ws, async (tx) => {
    // Priority 0, so the claim meets it before the due jobs other test files leave at the default priority.
    await enqueue(tx, { workspaceId: ws, queue: RETENTION_QUEUE, runAfter: LONG_AGO, priority: 0 }, key);
    return String(((await tx.query("SELECT id FROM jobs WHERE workspace_id = $1::uuid AND queue = $2 AND idempotency_key = $3", [ws, RETENTION_QUEUE, key])) as { rows: Row[] }).rows[0].id);
  });
  const job = await claimMineEventually(client, (j) => j.id === id);
  return runJob(client, job, { handlers: { [RETENTION_QUEUE]: handler }, now: () => LONG_AGO });
}

test("CR2-R42.1: the retention job erases what the receipt says, keeps the rest, redacts old source text and keeps the ledger verifiable", { skip }, async () => {
  const app = await openAppPool();
  try {
    const now = trustServices(app);
    const w = await newTrustWorkspace(now.client);
    const client: TxClient = { query: (sql, params) => app.query(sql, params), scoped: now.client.scoped };
    const tag = randomUUID().slice(0, 6);
    const servicesAt = (days: number) => trustServices(app, { system: () => ago(days) });
    const at40 = servicesAt(40);
    const at10 = servicesAt(10);
    const withdrawAll = async (s: ReturnType<typeof trustServices>, personId: string) => {
      await s.recorder.recordWithdrawal({ personId, purpose: "follow_up", actor: `person:${personId}` }, w.ctx);
      await s.recorder.recordWithdrawal({ personId, purpose: "event_updates", actor: `person:${personId}` }, w.ctx);
    };

    const gone = await seedPerson(at40, w, `RtGone${tag}`, 401);
    await withdrawAll(at40, gone.id);
    const recent = await seedPerson(at10, w, `RtRecent${tag}`, 402);
    await withdrawAll(at10, recent.id);
    const partial = await seedPerson(at40, w, `RtPartial${tag}`, 403);
    await at40.recorder.recordWithdrawal({ personId: partial.id, purpose: "follow_up", actor: `person:${partial.id}` }, w.ctx);
    const hold = await seedPerson(at40, w, `RtHold${tag}`, 404);
    await withdrawAll(at40, hold.id);
    assert.deepEqual(await setLegalHold(now.client, w.ctx, hold.id, "  Kept for an open tax case.  ", w.owner), { ok: true, changed: true });
    assert.deepEqual(await setLegalHold(now.client, w.ctx, hold.id, "", w.owner), { ok: false, code: "bad_reason" });
    const requested = await seedPerson(now, w, `RtRequest${tag}`, 405);
    const req = await now.erasureStore.openRequest(w.ctx, requested.id, null, `person:${requested.id}`, ago(31));
    assert.ok(req && "request" in req);

    // A clear no 400 days ago as the newest message: with no consent since (erased), and with a receipt recorded today (kept).
    const saidNo = randomUUID();
    const saidNoThenYes = { id: randomUUID() };
    await withWorkspace(now.client, w.ws, async (tx) => {
      for (const [p, name] of [[saidNo, `Said No ${tag}`], [saidNoThenYes.id, `Said Yes Later ${tag}`]]) {
        await tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [p, w.ws, name]);
        await tx.query("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'inbound', $3::timestamptz, 'No, thank you', true)", [w.ws, p, ago(400).toISOString()]);
      }
    });
    await now.recorder.recordCardGiven({ personId: saidNoThenYes.id, channel: "email", noticeVersion: "v1", personal: { name: `Said Yes Later ${tag}`, email: `yes.${tag}@example.com` }, capturedBy: w.staff }, w.ctx);

    // Source text: one item stored 400 days ago with a fact quoting it, one stored today.
    const oldItem = randomUUID();
    const newItem = randomUUID();
    await withWorkspace(now.client, w.ws, async (tx) => {
      await tx.query("INSERT INTO source_items (id, workspace_id, created_at, kind, author_label, text) VALUES ($1::uuid, $2::uuid, $3::timestamptz, 'chat_window', 'Old Author', 'Send 40 units to the old address')", [oldItem, w.ws, ago(400).toISOString()]);
      await tx.query("INSERT INTO source_items (id, workspace_id, kind, author_label, text) VALUES ($1::uuid, $2::uuid, 'chat_window', 'New Author', 'Send 12 units')", [newItem, w.ws]);
      await tx.query("INSERT INTO facts (workspace_id, kind, value, quote, source_ref, status) VALUES ($1::uuid, 'quantity', '\"40\"'::jsonb, 'Send 40 units', $2, 'proposed'), ($1::uuid, 'quantity', '\"12\"'::jsonb, 'Send 12 units', $3, 'proposed')", [w.ws, oldItem.replace(/-/g, ""), newItem.replace(/-/g, "")]);
    });

    const due = await withWorkspace(now.client, w.ws, (tx) => duePeople(tx, w.ws, new Date()));
    const byPerson = new Map(due.map((d) => [d.personId, d]));
    assert.equal(byPerson.get(gone.id)?.reason, "withdrawn");
    assert.equal(byPerson.get(requested.id)?.reason, "erasure_request");
    assert.equal(byPerson.get(saidNo)?.reason, "clear_no");
    assert.equal(byPerson.get(hold.id)?.held, true);
    for (const kept of [recent.id, partial.id, saidNoThenYes.id]) assert.equal(byPerson.has(kept), false, `${kept} is not due`);
    assert.deepEqual([...due].map((d) => d.held), [...due].map((d) => d.held).sort(), "held people come last");

    const handler = retentionHandler({ keys: now.keys });
    const r = await runRetention(client, w.ws, "daily:first", handler);
    assert.equal(r, "done");

    for (const id of [gone.id, requested.id, saidNo]) assert.equal(await status(app, w.ws, id), "erased");
    for (const id of [recent.id, partial.id, hold.id, saidNoThenYes.id]) assert.equal(await status(app, w.ws, id), "active");

    // AC-P12: the ledger still verifies; every erased receipt got its event, and a checkpoint covers the new head.
    assert.deepEqual(await now.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true });
    const events = await now.consent.allEvents(w.ws);
    const erasedEvents = events.filter((e) => e.kind === "erased");
    assert.deepEqual(new Set(erasedEvents.map((e) => e.receiptId)), new Set([...gone.receipts, ...requested.receipts]));
    assert.ok(erasedEvents.every((e) => e.actor === RETENTION_ACTOR));
    const cp = await loadLatestCheckpoint(now.client, w.ws);
    assert.equal(cp?.seq, events.length, "a checkpoint signs the head after the erasures");

    const rows = await asRole(app, "ap_app", w.ws, async (q) => ({
      request: (await q("SELECT completed_at, completed_by FROM erasure_requests WHERE person_id = $1::uuid", [requested.id])).rows[0],
      items: (await q("SELECT id, text, author_label, text_redacted_at FROM source_items WHERE id = ANY($1::uuid[]) ORDER BY created_at", [[oldItem, newItem]])).rows,
      quotes: (await q("SELECT source_ref, quote FROM facts WHERE source_ref = ANY($1::text[]) ORDER BY quote NULLS FIRST", [[oldItem.replace(/-/g, ""), newItem.replace(/-/g, "")]])).rows,
      run: (await q("SELECT erased_people, held_people, redacted_items FROM retention_runs WHERE workspace_id = $1::uuid", [w.ws])).rows,
      audit: (await q("SELECT after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'retention.run'", [w.ws])).rows,
      holdAudit: (await q("SELECT before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'person.legal_hold_set'", [w.ws])).rows,
    }));
    assert.ok(rows.request.completed_at instanceof Date, "the due erasure request is completed");
    assert.equal(rows.request.completed_by, null);
    assert.equal(rows.items[0].text, null);
    assert.equal(rows.items[0].author_label, null);
    assert.ok(rows.items[0].text_redacted_at instanceof Date);
    assert.equal(rows.items[1].text, "Send 12 units", "text stored today stays");
    assert.deepEqual(rows.quotes, [{ source_ref: oldItem.replace(/-/g, ""), quote: null }, { source_ref: newItem.replace(/-/g, ""), quote: "Send 12 units" }]);
    assert.deepEqual(rows.run, [{ erased_people: 3, held_people: 1, redacted_items: 1 }]);
    assert.deepEqual(rows.audit.map((a) => a.after), [{ erased: 3, held: 1, redacted: 1 }]);
    assert.deepEqual(rows.holdAudit, [{ before: { held: false }, after: { held: true } }], "the hold's audit row carries no reason text");

    // A second run on the same day finds nothing more to do.
    assert.equal(await runRetention(client, w.ws, "daily:again", handler), "done");
    const again = await asRole(app, "ap_app", w.ws, async (q) => (await q("SELECT erased_people, held_people, redacted_items FROM retention_runs WHERE workspace_id = $1::uuid", [w.ws])).rows);
    assert.deepEqual(again, [{ erased_people: 3, held_people: 1, redacted_items: 1 }]);
    assert.equal((await now.consent.allEvents(w.ws)).length, events.length, "no new ledger event");

    // Clearing the hold makes the person due on the next run.
    assert.deepEqual(await setLegalHold(now.client, w.ctx, hold.id, null, w.owner), { ok: true, changed: true });
    assert.deepEqual(await setLegalHold(now.client, w.ctx, hold.id, null, w.owner), { ok: true, changed: false });
    const after = await withWorkspace(now.client, w.ws, (tx) => duePeople(tx, w.ws, new Date()));
    assert.deepEqual(after.map((d) => [d.personId, d.reason, d.held]), [[hold.id, "withdrawn", false]]);
  } finally {
    await app.end();
  }
});
