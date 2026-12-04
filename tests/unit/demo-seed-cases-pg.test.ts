// Postgres test of the seed's dashboard cases in a written Demo_Copy (CR-01 task 18.1): CR1-R49.1, CR1-R49.2, with AC-R12.4a,
// AC-R12.6a, AC-R36.1, AC-R36.3, AC-R36.7, AC-R9.2, CR1-R3.2, CR1-R31.1, CR1-R34.1. SKIPPED unless AP_TEST_DATABASE_URL is set.
// One owner copy is made through signInAsPersona, as the demo route makes it, and each case is read back through the App's own
// readers. The values the demo e2e suites assert (tests/e2e/demo*.spec.ts, people-pipeline.spec.ts) are checked here too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { signInAsPersona, type DemoSignIn } from "../../src/modules/demo/index.ts";
import { createPgDemoStore, demoBoothEvent } from "../../src/modules/demo/pg-store.ts";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createLedgerExporter, createLedgerVerifier } from "../../src/modules/consent/verifier/index.ts";
import { consentPageView } from "../../src/views/consent.ts";
import { hotCaptureTimes, loadPersonFacts, loadTodayDashboard } from "../../src/views/today-store.ts";
import { nextAction } from "../../src/modules/next-action/index.ts";
import { loadPeople } from "../../src/views/people-store.ts";
import { peoplePageView, pipelinePageView } from "../../src/views/people.ts";
import { loadCaptureForReview } from "../../src/modules/capture/pg-store.ts";
import { captureReviewPage } from "../../src/views/card-review.ts";
import { createPgRevivalStore } from "../../src/job-deps.ts";
import { score } from "../../src/modules/revival/index.ts";
import { countReviewWaiting } from "../../src/views/review-store.ts";
import { stageHistory } from "../../src/modules/pipeline/pg-store.ts";
import { asRole, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";

const MASTER = "test-master-key-not-a-secret-0123456789";
const HOUR_MS = 3_600_000;
const as = (pool: Pool, role: string): Pick<TxClient, "query"> => ({ query: (sql, params) => asRole(pool, role, null, (q) => q(sql, params as unknown[])) as never });

interface Copy {
  s: DemoSignIn;
  ws: string;
  client: TxClient;
  ctx: { workspaceId: string; clockOffsetDays: number };
  q: (sql: string, params?: unknown[]) => Promise<Row[]>;
  personId: (name: string) => Promise<string>;
}

async function ownerCopy(app: Pool): Promise<{ copy: Copy; ms: number }> {
  const client = createPgTx(app as unknown as PgPool).client;
  // With the copy's address, as the demo route makes it (src/web-data.ts demoStore): the sample campaign's drafts link to it.
  const store = createPgDemoStore(client, as(app, "ap_web_login"), { masterKey: MASTER, appBaseUrl: "https://demo.example.test" });
  const t0 = performance.now();
  const s = await signInAsPersona(store, "owner", { masterKey: MASTER });
  const ms = performance.now() - t0;
  const ws = s.plan.workspace.id;
  const q = async (sql: string, params: unknown[] = []) => (await asRole(app, "ap_app", ws, (run) => run(sql, params))).rows;
  const personId = async (name: string) => {
    const rows = await q("SELECT id FROM people WHERE workspace_id = $1::uuid AND display_name = $2", [ws, name]);
    assert.equal(rows.length, 1, `${name} is in the copy once`);
    return String(rows[0]!.id);
  };
  return { copy: { s, ws, client, ctx: { workspaceId: ws, clockOffsetDays: 0 }, q, personId }, ms };
}

test("the owner copy holds every dashboard case of CR1-R49.1, written through the App's writers, and the ledger verifies", { skip }, async (t) => {
  const app = await openPool("ap_app");
  try {
    // A warm-up copy first, so the timing below is of a copy made on a warm process, as the demo route makes them.
    await ownerCopy(app);
    const { copy, ms } = await ownerCopy(app);
    t.diagnostic(`owner demo copy (signInAsPersona) took ${ms.toFixed(1)} ms`);
    const { ws, client, ctx, q, personId } = copy;
    const at = new Date();

    await t.test("withdrawn person: the receipt was granted, then withdrawn through the withdrawal service, and the deal stays", async () => {
      const ananya = await personId("Ananya Rao");
      const events = await q(
        "SELECT e.kind, e.actor FROM consent_events e JOIN consent_receipts r ON r.id = e.receipt_id AND r.workspace_id = e.workspace_id WHERE r.workspace_id = $1::uuid AND r.person_id = $2::uuid ORDER BY e.seq",
        [ws, ananya],
      );
      assert.deepEqual(events.map((e) => e.kind), ["granted", "withdrawn"]);
      assert.equal(events.at(-1)?.kind, "withdrawn", "the latest consent event is the withdrawal");
      assert.equal(events.at(-1)?.actor, `person:${ananya}`);
      assert.deepEqual((await q("SELECT status FROM people WHERE id = $1::uuid", [ananya]))[0], { status: "withdrawn" });
      const audit = await q("SELECT action FROM audit_log WHERE workspace_id = $1::uuid AND entity_id = $2 ORDER BY created_at, id", [ws, ananya]);
      assert.ok(audit.some((a) => a.action === "person.withdraw") && audit.some((a) => a.action === "person.status_change"), JSON.stringify(audit));
      const deal = await q("SELECT stage, value_minor, stall_reason FROM opportunities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [ws, ananya]);
      assert.deepEqual(deal.map((d) => [d.stage, Number(d.value_minor), d.stall_reason]), [["quoted", 6_500_000, "went_quiet_after_price"]]);
      // Her open deal is stalled, so the revival list has it to show as protected; the gate refuses any draft for her.
      const open = (await createPgRevivalStore(client).listOpen(ws)).find((o) => o.personId === ananya);
      assert.ok(open);
      const facts = (await loadPersonFacts(client, ws, ananya)).facts[0]?.facts;
      assert.equal(facts?.opportunity?.stalled, true);
      assert.deepEqual([nextAction(facts!, at).kind, facts?.hasFollowUpBasis], ["no_contact", false]);
    });

    await t.test("minor: minor_flag is set, the booth form note is on the Timeline, no receipt is recorded, and a guardian request waits (CR1-R46.1)", async () => {
      const aarav = await personId("Aarav Patel");
      assert.deepEqual((await q("SELECT minor_flag, status FROM people WHERE id = $1::uuid", [aarav]))[0], { minor_flag: true, status: "active" });
      assert.deepEqual((await q("SELECT count(*)::int AS n FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [ws, aarav]))[0], { n: 0 });
      const notes = await q("SELECT channel, summary FROM interactions WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [ws, aarav]);
      assert.deepEqual(notes, [{ channel: "event", summary: "Answered under 18 on the booth form" }]);
      const audit = await q("SELECT action, actor FROM audit_log WHERE workspace_id = $1::uuid AND entity_id = $2 ORDER BY created_at, id", [ws, aarav]);
      // CR1-R46.1: the college fair form answered "no" makes the person with the flag set at once, and only the name.
      assert.deepEqual(audit.map((a) => a.action), ["person.create_from_visitor_form"]);
      assert.ok(audit.every((a) => a.actor === `person:${aarav}`));
      assert.deepEqual((await q("SELECT display_name, organisation_id FROM people WHERE id = $1::uuid", [aarav]))[0], { display_name: "Aarav Patel", organisation_id: null });
      assert.deepEqual((await q("SELECT count(*)::int AS n FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [ws, aarav]))[0], { n: 0 });
      // His pending Guardian_Request with the contact he gave, its token hash, and its audit row naming him.
      const g = await q("SELECT id, status, guardian_contact, guardian_contact_kind, event_id IS NOT NULL AS at_event FROM guardian_requests WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [ws, aarav]);
      assert.deepEqual(g.map((r) => [r.status, r.guardian_contact, r.guardian_contact_kind, r.at_event]), [["pending", "kavita.patel@patel-family.example.com", "email", true]]);
      assert.deepEqual((await q("SELECT count(*)::int AS n FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'guardian' AND target_id = $2::uuid", [ws, g[0]!.id]))[0], { n: 1 });
      const ga = await q("SELECT action, actor FROM audit_log WHERE workspace_id = $1::uuid AND entity_id = $2", [ws, String(g[0]!.id)]);
      assert.deepEqual(ga.map((a) => [a.action, a.actor]), [["guardian_request.create", `person:${aarav}`]]);
    });

    await t.test("won deal: stage won with its closed value, a stage history row and an audit row from the pipeline's move", async () => {
      const vikram = await personId("Vikram Desai");
      const deal = await q("SELECT id, stage, value_minor, closed_value_minor, closed_at FROM opportunities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [ws, vikram]);
      assert.equal(deal.length, 1);
      assert.deepEqual([deal[0]!.stage, Number(deal[0]!.value_minor), Number(deal[0]!.closed_value_minor)], ["won", 18_500_000, 18_500_000]);
      assert.ok(deal[0]!.closed_at instanceof Date);
      const history = await stageHistory(client, ws, String(deal[0]!.id));
      assert.deepEqual(history.map((h) => [h.fromStage, h.toStage]), [["negotiating", "won"]]);
      assert.deepEqual((await q("SELECT count(*)::int AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'opportunity.move' AND entity_id = $2", [ws, String(deal[0]!.id)]))[0], { n: 1 });
      // A closed deal is never listed for revival.
      assert.equal((await createPgRevivalStore(client).listOpen(ws)).some((o) => o.personId === vikram), false);
    });

    await t.test("owes a reply: the existing rule fires for Suresh Kulkarni, whose follow-up basis is valid", async () => {
      const suresh = await personId("Suresh Kulkarni");
      const f = (await loadPersonFacts(client, ws, suresh)).facts[0]?.facts;
      assert.ok(f);
      assert.deepEqual([f.hasFollowUpBasis, f.awaitingMyReply], [true, true]);
      const a = nextAction(f, at);
      assert.deepEqual([a.kind, a.reason], ["follow_up", "You owe them a reply"]);
      const deal = await q("SELECT stage, value_minor FROM opportunities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [ws, suresh]);
      assert.deepEqual(deal.map((d) => [d.stage, Number(d.value_minor)]), [["quoted", 8_800_000]]);
      const capture = await q("SELECT c.agreement, e.name FROM captures c JOIN events e ON e.id = c.event_id WHERE c.workspace_id = $1::uuid AND c.person_id = $2::uuid", [ws, suresh]);
      assert.deepEqual(capture, [{ agreement: "card_given", name: "Pune Book Fair" }]);
      const price = await q("SELECT value #>> '{}' AS v, quote, status FROM facts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND kind = 'price'", [ws, suresh]);
      assert.deepEqual(price, [{ v: "Rs 88,000", quote: "Quoted Rs 88,000 for 400 lab manuals, delivery included", status: "confirmed" }]);
    });

    await t.test("hot capture: Rohan Mehta was tagged hot under 72 hours ago, with a booth form basis on both his contacts", async () => {
      const rohan = await personId("Rohan Mehta");
      const hot = (await hotCaptureTimes(client, ws, [rohan], at)).get(rohan) ?? [];
      assert.equal(hot.length, 1);
      const age = at.getTime() - new Date(hot[0]!).getTime();
      assert.ok(age > 0 && age < 72 * HOUR_MS, `${age / HOUR_MS} hours`);
      const f = (await loadPersonFacts(client, ws, rohan)).facts[0]?.facts;
      assert.ok(f);
      assert.deepEqual([nextAction(f, at).kind, nextAction(f, at).reason], ["follow_up", "Tagged hot at an event in the last 3 days"]);
      const receipts = await q("SELECT purpose, channel, method, evidence_ref FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY channel", [ws, rohan]);
      assert.deepEqual(receipts.map((r) => [r.purpose, r.channel, r.method]), [["follow_up", "email", "self_qr"], ["follow_up", "whatsapp", "self_qr"]]);
      const mumbai = await q("SELECT id FROM events WHERE workspace_id = $1::uuid AND name = 'Mumbai Stationery Expo'", [ws]);
      assert.ok(receipts.every((r) => String(r.evidence_ref).startsWith(`event:${String(mumbai[0]!.id)};form:`)));
    });

    await t.test("the card has its regions and its photo until review confirm, and the review screen is ready", async () => {
      const rohan = await personId("Rohan Mehta");
      const rows = await q("SELECT id, card, image IS NOT NULL AS has_image, image_type, status, reviewed_at FROM captures WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [ws, rohan]);
      assert.equal(rows.length, 1);
      const row = rows[0]!;
      assert.deepEqual([row.status, row.has_image, row.image_type, row.reviewed_at], ["done", true, "png", null]);
      const card = row.card as { cardId: string; name: { value: string; regionId: string; box: Record<string, number> }; phones: unknown[]; emails: unknown[] };
      assert.equal(card.cardId, String(row.id));
      assert.equal(card.name.value, "Rohan Mehta");
      assert.equal(card.name.regionId, "r1");
      assert.deepEqual(Object.keys(card.name.box).sort(), ["height", "width", "x", "y"]);
      assert.equal(card.phones.length + card.emails.length, 2);
      const review = await loadCaptureForReview(client, ws, String(row.id));
      assert.ok(review);
      const page = captureReviewPage({ ok: true, capture: review });
      assert.equal(page.state, "ready");
    });

    await t.test("the ledger verifies, and the consent page counts the seeded receipts", async () => {
      const store = createPgConsentStore(client);
      const keys = createKeyService(MASTER);
      assert.deepEqual(await createLedgerVerifier({ store, keys }).verifyStored(ctx), { ok: true, keysTrusted: true });
      const v = await consentPageView("owner", ws, { store, keys, exporter: createLedgerExporter({ store, keys }), signingKeyId: async () => copy.s.plan.workspace.signingKeyId });
      // Kabir Mehta 2 (email, WhatsApp), Ananya Rao 1 and her withdrawal, Vikram Desai 1, Suresh Kulkarni 1, Rohan Mehta 2.
      assert.equal(v.sentence, "Your ledger holds 8 consent events for 7 receipts. The check on this page found no break.");
    });

    await t.test("what the demo e2e suites read in a fresh copy stays true (CR1-R49.2)", async () => {
      // Revival: the stalled deal is still Kabir Mehta at score 82.
      const kabir = await personId("Kabir Mehta");
      const opp = (await createPgRevivalStore(client).listOpen(ws)).find((o) => o.personId === kabir);
      assert.ok(opp);
      assert.equal(score(opp, "went_quiet_after_price", at).score, 82);
      // His quote line is a mail thread source item with a confirmed price Fact quoting it (parked item C 21.1), so the Today
      // quoted value counts his ₹2,00,000 with Suresh Kulkarni's ₹88,000 (won and withdrawn deals are not counted).
      const price = await q(
        "SELECT f.value #>> '{}' AS v, f.quote, f.status, s.kind, s.author_label, s.text FROM facts f JOIN source_items s ON replace(s.id::text, '-', '') = f.source_ref " +
          "WHERE f.workspace_id = $1::uuid AND f.person_id = $2::uuid AND f.kind = 'price'",
        [ws, kabir],
      );
      assert.deepEqual(price, [{ v: "Rs 2,00,000", quote: "Quoted Rs 2,00,000 for the full order", status: "confirmed", kind: "mail_thread", author_label: "Catalogue for the new term", text: "Quoted Rs 2,00,000 for the full order" }]);
      const linked = await q("SELECT count(*)::int AS n FROM interactions WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND source_item_id IS NOT NULL", [ws, kabir]);
      assert.deepEqual(linked, [{ n: 1 }], "only the quote line has a source item");
      const today = await loadTodayDashboard(client, ws);
      assert.deepEqual([today.kpis.quotedValueMinor, today.kpis.quotedDeals], [(200_000 + 88_000) * 100, 2]);
      // Pipeline (AC-R46.6): Kabir is the only card in Negotiating.
      const load = await loadPeople(client, ws);
      const negotiating = pipelinePageView(load).columns.find((c) => c.stage === "negotiating");
      assert.deepEqual(negotiating?.cards.map((c) => c.name), ["Kabir Mehta"]);
      for (const c of pipelinePageView(load).columns.flatMap((col) => col.cards)) assert.match(`Next: ${c.nextAction.label}. ${c.nextAction.reason}`, /Next: [^.]+\. \S+/);
      assert.equal((await peoplePageView(load, "")).sentence, "7 people in your pipeline");
      // Expo (AC-R46.8): the Delhi expo still has its 5 seed cards and stays the booth the demo visitor uses.
      const delhi = await q("SELECT e.id, count(c.id)::int AS n FROM events e LEFT JOIN captures c ON c.event_id = e.id WHERE e.workspace_id = $1::uuid AND e.name = 'Delhi Stationery Expo' GROUP BY e.id", [ws]);
      assert.equal(delhi[0]?.n, 5);
      assert.equal(await demoBoothEvent(client, ws), String(delhi[0]!.id));
      // Review starts empty. The only seeded draft is the sample campaign's one (CR2-R31.3, W5-04; before it Approvals started
      // empty), waiting on the Approval desk.
      assert.deepEqual(await q("SELECT count(*)::int AS n, count(*) FILTER (WHERE origin = 'campaign' AND status = 'waiting')::int AS campaign FROM drafts WHERE workspace_id = $1::uuid", [ws]), [{ n: 1, campaign: 1 }]);
      assert.equal(await countReviewWaiting(client, ws), 0);
    });
  } finally {
    await app.end();
  }
});
