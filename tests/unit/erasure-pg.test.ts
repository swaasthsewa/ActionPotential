// Erasure, person export and erasure requests against a real Postgres (original tasks 35.1 and 35.2; CR1-R42.1 to CR1-R42.4,
// AC-R12.7, AC-R26.3, AC-R40.4 to AC-R40.8, AC-R12.8, OD-K = A). SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0026
// applied, a role that may SET ROLE ap_app, ap_eraser and ap_demo_purger, such as a superuser).
// DATA LEFT BEHIND: the ledger is append-only, so the workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { verifyCheckpointSignature } from "../../src/modules/consent/checkpoint/index.ts";
import { verifyReceipt } from "../../src/modules/consent/receipt/index.ts";
import { createPgReminderStore } from "../../src/modules/next-action/reminders-pg-store.ts";
import { actingAs, addDays, createReminderService, reminderToday } from "../../src/modules/next-action/reminders.ts";
import { asRole, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";
import { newTrustWorkspace, openAppPool, seedPerson, tablesHolding, tenantTables, trustServices } from "./trust-pg-fixtures.ts";

type Rows = { rows: Record<string, unknown>[] };

async function withPools(fn: (app: Awaited<ReturnType<typeof openAppPool>>, admin: Pool) => Promise<void>): Promise<void> {
  const app = await openAppPool();
  const admin = await openPool();
  try {
    await fn(app, admin);
  } finally {
    await app.end();
    await admin.end();
  }
}

const count = async (admin: Pool, sql: string, params: unknown[]): Promise<number> => Number((await admin.query(sql, params)).rows[0]?.n ?? 0);

test("the owner's erasure removes the person's data everywhere, keeps the receipts verifiable and checkpoints the new head (AC-R40.4 to AC-R40.7)", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const gone = await seedPerson(s, w, `Gone${randomUUID().slice(0, 8)}`, 11, { receipts: ["self_qr", "card"] });
    const kept = await seedPerson(s, w, `Kept${randomUUID().slice(0, 8)}`, 12);
    const before = await s.consent.receiptsForPerson(w.ws, gone.id);
    const keptBefore = await s.consent.receiptsForPerson(w.ws, kept.id);
    const eventsBefore = (await s.consent.allEvents(w.ws)).length;
    const tables = await tenantTables(admin);
    // The scan sees the data before the erasure, so an empty scan afterwards means something.
    const seen = await tablesHolding(admin, tables, w.ws, gone.name);
    for (const t of ["people", "source_items", "interactions", "facts", "drafts", "captures", "opportunities"]) assert.ok(seen[t] > 0, `${t} holds the name before`);
    assert.ok((await tablesHolding(admin, tables, w.ws, gone.phone)).identities > 0);

    const r = await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, gone.id, w.owner);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.ok && r.alreadyErased, false);
    assert.equal(r.ok && r.erasedEvents, before.length, "one erased event per receipt");
    assert.ok(r.ok && r.checkpoint, "a checkpoint after the erasure");

    // Receipts: salts and guardian gone; field hashes, digest and signature kept, so each still verifies.
    const after = await s.consent.receiptsForPerson(w.ws, gone.id);
    assert.equal(after.length, before.length);
    for (const a of after) {
      const b = before.find((x) => x.id === a.id);
      assert.ok(b);
      assert.equal(a.fieldSalts, null);
      assert.deepEqual(a.fieldHashes, b.fieldHashes);
      assert.equal(a.payloadDigest, b.payloadDigest);
      assert.equal(a.signature, b.signature);
      assert.ok(verifyReceipt(a, s.keys.publicKey(w.ws, a.keyId)));
    }
    // The chain continues: erased events at the head, and a checkpoint signing that head.
    const events = await s.consent.allEvents(w.ws);
    assert.equal(events.length, eventsBefore + before.length);
    assert.deepEqual(events.slice(-before.length).map((e) => e.kind), before.map(() => "erased"));
    assert.deepEqual(new Set(events.slice(-before.length).map((e) => e.receiptId)), new Set(before.map((x) => x.id)));
    const latest = await s.checkpointStore.latest(w.ws);
    assert.ok(latest);
    assert.equal(latest.seq, events[events.length - 1].seq);
    assert.equal(latest.headHash, events[events.length - 1].hash);
    assert.ok(verifyCheckpointSignature(latest, s.keys.publicKey(w.ws, latest.keyId)));
    assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true });

    // The person row stays (foreign keys), with no personal data.
    const person = (await admin.query("SELECT display_name, title, organisation_id, status FROM people WHERE id = $1::uuid", [gone.id])).rows[0];
    assert.deepEqual(person, { display_name: "[erased]", title: null, organisation_id: null, status: "erased" });
    for (const t of ["identities", "interactions", "drafts", "next_actions", "captures", "opportunities"]) {
      assert.equal(await count(admin, `SELECT count(*)::int AS n FROM ${t} WHERE person_id = $1::uuid`, [gone.id]), 0, t);
    }
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM facts WHERE workspace_id = $1::uuid AND (person_id = $2::uuid OR value::text LIKE $3)", [w.ws, gone.id, `%${gone.name}%`]), 0, "facts, identity records and proposals");
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM source_items WHERE id = $1::uuid", [gone.sourceItem]), 0, "their own source item");
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM opportunity_stage_history WHERE opportunity_id = $1::uuid", [gone.opportunity]), 0);
    // No table holds their name, email or phone any more.
    for (const needle of [gone.name, gone.email, gone.phone]) assert.deepEqual(await tablesHolding(admin, tables, w.ws, needle), {}, needle);

    // One masked audit row for the erasure.
    const audit = (await admin.query("SELECT actor, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'person.erase' AND entity_id = $2", [w.ws, gone.id])).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor, w.owner);

    // Another person is untouched, and the gate refuses the erased one.
    const keptAfter = await s.consent.receiptsForPerson(w.ws, kept.id);
    assert.deepEqual(keptAfter, keptBefore);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM identities WHERE person_id = $1::uuid", [kept.id]), 2);
    assert.equal((await admin.query("SELECT display_name FROM people WHERE id = $1::uuid", [kept.id])).rows[0].display_name, kept.name);
    assert.deepEqual(await s.gate.allow({ personId: gone.id, purpose: "follow_up", channel: "email" }, w.ctx), { allowed: false, reason: "this person's details were erased" });
    assert.deepEqual(await s.gate.allow({ personId: kept.id, purpose: "follow_up", channel: "email" }, w.ctx), { allowed: true });

    // A second erasure changes nothing: no event, no checkpoint.
    const again = await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, gone.id, w.owner);
    assert.ok(again.ok && again.alreadyErased && again.erasedEvents === 0 && again.checkpoint === null);
    assert.equal((await s.consent.allEvents(w.ws)).length, events.length);
  });
});

test("people merged into the erased person are erased with them, and their merges go (AC-R40.4)", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const survivor = await seedPerson(s, w, `Surv${randomUUID().slice(0, 8)}`, 21);
    const merged = await seedPerson(s, w, `Merg${randomUUID().slice(0, 8)}`, 22);
    await withWorkspace(s.client, w.ws, (tx) =>
      tx.query("INSERT INTO merges (workspace_id, survivor_person_id, merged_person_id, rule, status, snapshot) VALUES ($1::uuid, $2::uuid, $3::uuid, 'shared_email', 'applied', $4::jsonb)", [
        w.ws, survivor.id, merged.id, JSON.stringify({ survivorName: survivor.name, mergedName: merged.name }),
      ]),
    );
    const r = await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, survivor.id, w.owner);
    assert.ok(r.ok);
    assert.deepEqual(new Set(r.ok ? r.people : []), new Set([survivor.id, merged.id]));
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM people WHERE id = ANY($1::uuid[]) AND status = 'erased'", [[survivor.id, merged.id]]), 2);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM merges WHERE workspace_id = $1::uuid", [w.ws]), 0);
    const tables = await tenantTables(admin);
    for (const needle of [survivor.name, merged.name, merged.email]) assert.deepEqual(await tablesHolding(admin, tables, w.ws, needle), {}, needle);
    assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true });
  });
});

test("a source item another person also refers to is kept unchanged", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const a = await seedPerson(s, w, `ShA${randomUUID().slice(0, 8)}`, 31);
    const b = await seedPerson(s, w, `ShB${randomUUID().slice(0, 8)}`, 32);
    await withWorkspace(s.client, w.ws, (tx) =>
      tx.query("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, $3::uuid, 'whatsapp', 'mention', now(), 'named in a group')", [w.ws, b.id, a.sourceItem]),
    );
    assert.ok((await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, a.id, w.owner)).ok);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM source_items WHERE id = $1::uuid", [a.sourceItem]), 1, "kept: b refers to it");
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM interactions WHERE person_id = $1::uuid", [b.id]), 2);
  });
});

test("erase_person refuses another workspace, and only it may change a receipt (AC-R26.3)", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const a = await newTrustWorkspace(s.client);
    const b = await newTrustWorkspace(s.client);
    const pb = await seedPerson(s, b, `Iso${randomUUID().slice(0, 8)}`, 41);
    // The caller's workspace is A; erasing B's person is refused, and so is a call with no workspace at all.
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => q("SELECT erase_person($1::uuid, $2::uuid, 'x')", [b.ws, pb.id])), (e: unknown) => hasCode("42501")(e) && /only inside the workspace/.test((e as Error).message));
    await assert.rejects(asRole(admin, "ap_app", null, (q) => q("SELECT erase_person($1::uuid, $2::uuid, 'x')", [b.ws, pb.id])), hasCode("42501"));
    // B's person in A's call scope: not found (RLS and the explicit workspace filter), so nothing changes.
    const r = await asRole(admin, "ap_app", a.ws, (q) => q("SELECT erase_person($1::uuid, $2::uuid, 'x') AS r", [a.ws, pb.id]));
    assert.equal(r.rows[0].r, null);
    assert.equal((await admin.query("SELECT status FROM people WHERE id = $1::uuid", [pb.id])).rows[0].status, "active");

    // The app role cannot update a receipt itself (no grant), even with the erasure flag set.
    await assert.rejects(
      asRole(admin, "ap_app", b.ws, async (q) => {
        await q("SELECT set_config('ap.erase_workspace', $1, true)", [b.ws]);
        return q("UPDATE consent_receipts SET field_salts = NULL WHERE person_id = $1::uuid", [pb.id]);
      }),
      hasCode("42501"),
    );
    // Any other role with the flag set is still stopped by the trigger.
    await assert.rejects(
      (async () => {
        const c = await admin.connect();
        try {
          await c.query("BEGIN");
          await c.query("SELECT set_config('ap.erase_workspace', $1, true)", [b.ws]);
          await c.query("UPDATE consent_receipts SET field_salts = NULL WHERE person_id = $1::uuid", [pb.id]);
        } finally {
          await c.query("ROLLBACK");
          c.release();
        }
      })(),
      (e: unknown) => hasCode("23000")(e) && /append-only/.test((e as Error).message),
    );
    // Even as ap_eraser with the flag, only setting guardian and field_salts to NULL passes; other columns have no grant.
    const asEraser = (sql: string) =>
      (async () => {
        const c = await admin.connect();
        try {
          await c.query("BEGIN");
          await c.query("SET LOCAL ROLE ap_eraser");
          await c.query("SELECT set_config('app.workspace_id', $1, true), set_config('ap.erase_workspace', $1, true)", [b.ws]);
          return await c.query(sql, [pb.id]);
        } finally {
          await c.query("ROLLBACK");
          c.release();
        }
      })();
    await assert.rejects(asEraser("UPDATE consent_receipts SET field_salts = '{}'::jsonb WHERE person_id = $1::uuid"), (e: unknown) => hasCode("23000")(e));
    await assert.rejects(asEraser("UPDATE consent_receipts SET purpose = 'marketing_email' WHERE person_id = $1::uuid"), hasCode("42501"));
    await assert.rejects(asEraser("DELETE FROM consent_events WHERE workspace_id = (SELECT workspace_id FROM people WHERE id = $1::uuid)"), hasCode("42501"));
    assert.ok(Number(((await asEraser("UPDATE consent_receipts SET field_salts = NULL, guardian = NULL WHERE person_id = $1::uuid")) as Rows & { rowCount: number }).rowCount) > 0);
  });
});

test("staff cannot erase, export or complete a request; the owner can export (AC-R12.7, AC-R40.8)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const p = await seedPerson(s, w, `Staff${randomUUID().slice(0, 8)}`, 51);
    const staff = { ...w.ctx, role: "staff" as const };
    const refused = await s.erasure.eraseAsOwner(staff, p.id, w.staff);
    assert.deepEqual(refused, { ok: false, code: "owner_only", message: "Only the owner of the workspace can erase a person. Ask the owner to do it." });
    assert.equal((await s.erasure.exportPerson(staff, p.id)).ok, false);
    const req = await s.erasure.requestErasure(w.ctx, p.id, p.receipts[0], `person:${p.id}`);
    assert.ok(req.ok && "request" in req);
    assert.equal((await s.erasure.completeRequest(staff, req.request.id, w.staff)).ok, false);
    assert.equal((await s.consent.allEvents(w.ws)).some((e) => e.kind === "erased"), false, "nothing was erased");

    const ex = await s.erasure.exportPerson({ ...w.ctx, role: "owner" }, p.id);
    assert.ok(ex.ok);
    const d = ex.data;
    assert.equal(d.person.displayName, p.name);
    assert.deepEqual(d.identities.map((i) => i.value).sort(), [p.email, p.phone].sort());
    assert.ok(d.facts.some((f) => f.quote?.includes(p.name)), "facts with quotes");
    assert.equal(d.interactions.length, 1);
    assert.equal(d.drafts.length, 1);
    assert.equal(d.receipts.length, p.receipts.length);
    for (const r of d.receipts) assert.equal("fieldSalts" in r, false, "no salts");
    assert.equal(d.events.length, p.receipts.length);
    assert.ok(d.ledger.head);
    assert.equal((await s.erasure.exportPerson({ ...w.ctx, role: "owner" }, randomUUID())).ok, false);
  });
});

test("the owner's export lists the person's reminders without internal ids, and erasure leaves none (CR2-R11.3, AC-R40.8)", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const p = await seedPerson(s, w, `Rem${randomUUID().slice(0, 8)}`, 55);
    const other = await seedPerson(s, w, `RemO${randomUUID().slice(0, 8)}`, 56);
    const svc = createReminderService({ store: createPgReminderStore(s.client) });
    const as = actingAs(w.ctx, w.staff);
    const day = reminderToday(w.ctx, "Asia/Kolkata");
    const call = await svc.schedule({ personId: p.id, dueOn: day, kind: "call", note: "Ask about the Diwali order" }, as);
    const follow = await svc.schedule({ personId: p.id, dueOn: addDays(day, 3), kind: "follow_up", assigneeId: w.staff }, as);
    await svc.done(call.id, as);
    await svc.snooze(follow.id, addDays(day, 5), as);
    await svc.schedule({ personId: other.id, dueOn: day, kind: "meeting", note: "Someone else's reminder" }, as);

    const ex = await s.erasure.exportPerson({ ...w.ctx, role: "owner" }, p.id);
    assert.ok(ex.ok);
    const rows = ex.data.reminders;
    assert.equal(rows.length, 2, "both of the person's reminders, not the other person's");
    const [first, second] = rows;
    assert.deepEqual(
      { title: first.title, kind: first.kind, note: first.note, dueOn: first.dueOn, snoozedUntil: first.snoozedUntil, state: first.state },
      { title: `Call ${p.name}`, kind: "call", note: "Ask about the Diwali order", dueOn: day, snoozedUntil: null, state: "done" },
    );
    assert.ok(first.doneAt && !Number.isNaN(Date.parse(first.doneAt)), "done time");
    assert.equal(first.createdAt, call.createdAt);
    assert.deepEqual(
      { title: second.title, kind: second.kind, note: second.note, dueOn: second.dueOn, snoozedUntil: second.snoozedUntil, state: second.state, doneAt: second.doneAt },
      { title: `Follow up with ${p.name}`, kind: "follow_up", note: null, dueOn: addDays(day, 3), snoozedUntil: addDays(day, 5), state: "open", doneAt: null },
    );
    assert.equal(second.createdAt, follow.createdAt);
    // No reminder id, assignee or actor in the file (the JSON download is this data as is).
    assert.deepEqual(Object.keys(first).sort(), ["createdAt", "doneAt", "dueOn", "kind", "note", "snoozedUntil", "state", "title"]);
    const body = JSON.stringify(ex.data);
    for (const id of [call.id, follow.id, w.staff]) assert.equal(body.includes(id), false, id);
    assert.equal(body.includes("Someone else's reminder"), false);
    // Staff are still refused.
    assert.equal((await s.erasure.exportPerson({ ...w.ctx, role: "staff" }, p.id)).ok, false);

    // Erasure: erase_person (0037, restated through 0045) deletes the reminders, so the export then lists none.
    assert.ok((await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, p.id, w.owner)).ok);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM reminders WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [w.ws, p.id]), 0);
    const after = await s.erasure.exportPerson({ ...w.ctx, role: "owner" }, p.id);
    assert.ok(after.ok);
    assert.deepEqual(after.data.reminders, []);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM reminders WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [w.ws, other.id]), 1, "the other person's reminder stays");
  });
});

test("an erasure request is recorded once with its audit row, listed, and completed by the owner (CR1-R42.4)", { skip }, async () => {
  const at = new Date("2026-12-01T09:00:00.000Z");
  await withPools(async (app, admin) => {
    const s = trustServices(app, { system: () => at });
    const w = await newTrustWorkspace(s.client);
    const p = await seedPerson(s, w, `Req${randomUUID().slice(0, 8)}`, 61);
    const first = await s.erasure.requestErasure(w.ctx, p.id, p.receipts[0], `person:${p.id}`);
    const second = await s.erasure.requestErasure(w.ctx, p.id, p.receipts[0], `person:${p.id}`);
    assert.ok(first.ok && "request" in first && first.created);
    assert.ok(second.ok && "request" in second && !second.created);
    assert.equal(second.request.id, first.request.id, "one open request per person");
    assert.equal(first.request.requestedAt, at.toISOString());
    assert.equal(first.request.dueAt, "2026-12-31T09:00:00.000Z");
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'erasure_request.create'", [w.ws]), 1);
    const open = await s.erasure.openErasureRequests(w.ws);
    assert.deepEqual(open.map((o) => [o.id, o.personId, o.personName]), [[first.request.id, p.id, p.name]]);
    // The app may not rewrite a request's dates.
    await assert.rejects(asRole(admin, "ap_app", w.ws, (q) => q("UPDATE erasure_requests SET due_at = now() WHERE id = $1::uuid", [first.request.id])), hasCode("42501"));

    const done = await s.erasure.completeRequest({ ...w.ctx, role: "owner" }, first.request.id, w.owner);
    assert.ok(done.ok && done.completedRequests.includes(first.request.id) && done.checkpoint);
    const row = (await admin.query("SELECT completed_at, completed_by FROM erasure_requests WHERE id = $1::uuid", [first.request.id])).rows[0];
    assert.equal((row.completed_at as Date).toISOString(), at.toISOString());
    assert.equal(row.completed_by, w.owner);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'erasure_request.complete'", [w.ws]), 1);
    assert.deepEqual(await s.erasure.openErasureRequests(w.ws), []);
    assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true });
    // A request for an erased person is not recorded again.
    const late = await s.erasure.requestErasure(w.ctx, p.id, null, `person:${p.id}`);
    assert.deepEqual(late, { ok: true, alreadyErased: true });
    assert.equal((await s.erasure.completeRequest({ ...w.ctx, role: "owner" }, randomUUID(), w.owner)).ok, false);
  });
});

test("instant erasure runs only in a live demo copy (CR1-R42.3, OD-K = A)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const real = await newTrustWorkspace(s.client);
    const demo = await newTrustWorkspace(s.client, { demo: true });
    const pr = await seedPerson(s, real, `Real${randomUUID().slice(0, 8)}`, 71);
    const pd = await seedPerson(s, demo, `Demo${randomUUID().slice(0, 8)}`, 72);
    assert.deepEqual(await s.erasure.eraseInDemoCopy(real.ctx, pr.id, `person:${pr.id}`), { ok: false, code: "not_demo", message: "Instant erasure is only for demo copies. A request was not recorded." });
    const r = await s.erasure.eraseInDemoCopy(demo.ctx, pd.id, `person:${pd.id}`);
    assert.ok(r.ok && !r.alreadyErased && r.checkpoint);
    assert.deepEqual(await s.verifier.verifyStored(demo.ctx), { ok: true, keysTrusted: true });
  });
});

test("the demo purge removes erasure requests and checkpoints with the rest of an expired copy", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    // An expired copy (demo_expires_at cannot change after insert, so it is made expired).
    const w = await newTrustWorkspace(s.client, { demo: "expired" });
    const p = await seedPerson(s, w, `Purge${randomUUID().slice(0, 8)}`, 81);
    assert.ok((await s.erasure.requestErasure(w.ctx, p.id, p.receipts[0], `person:${p.id}`)).ok);
    assert.ok(await s.checkpoints.writeIfMoved(w.ctx));
    const counts = (await asRole(admin, "ap_app", w.ws, (q) => q("SELECT purge_demo_workspace($1::uuid) AS counts", [w.ws]))).rows[0].counts as Record<string, number>;
    assert.equal(counts.erasure_requests, 1);
    assert.equal(counts.ledger_checkpoints, 1);
    assert.equal(counts.workspaces, 1);
    for (const t of await tenantTables(admin)) assert.equal(await count(admin, `SELECT count(*)::int AS n FROM "${t}" WHERE workspace_id = $1::uuid`, [w.ws]), 0, t);
  });
});
