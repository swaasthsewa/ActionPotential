// Campaigns and exports on Postgres (CR-02 W2-H1 to W2-H4; migration 0039): CR2-R27.1 (campaigns, waves and members with
// forced RLS; ap_app reads and inserts only; the guards refuse another workspace's person or member, an eligible member without
// their own campaign draft and an excluded member with one; drafts.campaign_id names only a campaign of the draft's workspace),
// CR2-R27.2 and CR2-P4 end to end (the audience is recomputed at launch, so a person who withdrew after the preview gets no
// draft; one waiting draft per eligible person through composeDraft with the receipt's withdraw link; every member's
// eligibility and reason recorded; a double or concurrent submit makes one wave), CR2-R27.3 (progress per wave and the desk
// filter), the erasure of a drafted person, CR2-R28.1 (the export reads and their audit row of kind and count only) and
// CR2-R28.2 (the receipt packet). The CR2-P4 property runs 100 seeded campaigns of two waves each (FAST_CHECK_SEED replays;
// the seed is printed on failure). Needs AP_TEST_DATABASE_URL (a disposable database). DATA LEFT BEHIND: the ledger is
// append-only, so workspaces stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgAudienceReader } from "../../src/modules/consent/audience-pg.ts";
import { configureAudience } from "../../src/modules/consent/audience.ts";
import { eligibleAudience } from "../../src/modules/consent/contracts.ts";
import { createPgComposer } from "../../src/modules/drafts/compose-pg.ts";
import type { Channel, ConsentPurpose } from "../../src/modules/consent/types.ts";
import { TAGS, type Tag } from "../../src/modules/capture/index.ts";
import { DEAL_STAGES, type DealStage } from "../../src/modules/pipeline/board.ts";
import { createCampaign, createPgLaunchStore, campaignWaves, getCampaign, listCampaigns, waveDraftStates, waveExclusions } from "../../src/modules/campaigns/pg-store.ts";
import { launchWave, type LaunchDeps } from "../../src/modules/campaigns/launch.ts";
import { deskCampaignFilter } from "../../src/modules/campaigns/desk-filter.ts";
import { waveProgress, type CampaignFilter } from "../../src/modules/campaigns/index.ts";
import { readPeopleRows, readPipelineRows, readReceiptPacket, recordExportAudit } from "../../src/views/export-store.ts";
import { peopleTable, ERASED_NAME } from "../../src/views/exports.ts";
import { mulberry32 } from "./consent-fakes.ts";
import { hasCode, skip, type Row } from "./pg-helpers.ts";
import { ledgerState, newTrustWorkspace, openAppPool, reservedPhone, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

const NONE = { phones: [], emails: [], gstins: [], skus: [] };
const BODY = "Hello {name}, the new catalogue is ready. Reply if you would like a copy.";
const BASE = "https://app.example.test";

type Services = ReturnType<typeof trustServices>;

const q = async (client: TxClient, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> =>
  withWorkspace(client, ws, async (tx) => ((await tx.query(sql, params)) as { rows: Row[] }).rows);

/** Letters only, so a name never trips the number check: 0 -> "Aa", 27 -> "Bb". */
const letters = (n: number): string => `${String.fromCharCode(65 + (Math.floor(n / 26) % 26))}${String.fromCharCode(97 + (n % 26))}`;

function launchDeps(s: Services): LaunchDeps {
  return {
    inTransaction: (ws, fn) => s.tx.runner.run(ws, fn),
    store: createPgLaunchStore(s.client),
    audience: eligibleAudience,
    compose: createPgComposer({ client: s.client, appBaseUrl: BASE }),
    ownIdentifiers: async () => NONE,
  };
}

interface PersonSpec {
  name: string;
  event: string;
  tag?: Tag;
  stage?: DealStage;
  status?: "active" | "withdrawn" | "erased";
  minor?: boolean;
  email?: boolean;
  phone?: boolean;
  saidNo?: boolean;
  ticks?: { purpose: ConsentPurpose; channel: Channel }[];
}

let phoneSeq = Math.floor(Math.random() * 5000);

async function addPerson(s: Services, w: Workspace, p: PersonSpec): Promise<string> {
  const id = randomUUID();
  const tag = p.tag ?? "warm";
  await withWorkspace(s.client, w.ws, async (tx) => {
    await tx.query("INSERT INTO people (id, workspace_id, display_name, status, minor_flag) VALUES ($1::uuid, $2::uuid, $3, $4, $5)", [id, w.ws, p.status === "erased" ? "[erased]" : p.name, p.status ?? "active", p.minor === true]);
    if (p.email !== false && p.status !== "erased") await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [w.ws, id, `camp-${id.slice(0, 8)}@example.com`]);
    if (p.phone !== false && p.status !== "erased") await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'phone', $3)", [w.ws, id, reservedPhone(phoneSeq++)]);
    if (p.saidNo) await tx.query("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, clear_no) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'inbound', now(), true)", [w.ws, id]);
    await tx.query(
      "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, person_id, status) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now(), $5, 'not_asked', $6::uuid, 'done')",
      [w.ws, p.event, `camp-${id}`, w.staff, tag, id],
    );
    if (p.stage) {
      const closed = p.stage === "won" || p.stage === "lost";
      await tx.query(`INSERT INTO opportunities (workspace_id, person_id, stage, value_minor, currency${closed ? ", closed_at" : ""}) VALUES ($1::uuid, $2::uuid, $3, 4500000, 'INR'${closed ? ", now()" : ""})`, [w.ws, id, p.stage]);
    }
  });
  if (p.ticks && p.ticks.length > 0) await s.recorder.recordSelfQr({ personId: id, noticeVersion: "v1", personal: { name: p.name }, ticks: p.ticks }, w.ctx);
  return id;
}

async function newEvent(s: Services, w: Workspace): Promise<string> {
  const id = randomUUID();
  await q(s.client, w.ws, "INSERT INTO events (id, workspace_id, name, kind) VALUES ($1::uuid, $2::uuid, 'Campaign expo', 'trade_show')", [id, w.ws]);
  return id;
}

const draftsOf = (s: Services, ws: string, campaign: string) =>
  q(s.client, ws, "SELECT id, person_id, status, origin, body, campaign_id FROM drafts WHERE workspace_id = $1::uuid AND campaign_id = $2::uuid ORDER BY created_at, id", [ws, campaign]);
const membersOf = (s: Services, ws: string, campaign: string) =>
  q(s.client, ws, "SELECT wave, person_id, eligibility, reason, draft_id FROM campaign_members WHERE workspace_id = $1::uuid AND campaign_id = $2::uuid ORDER BY wave, person_id", [ws, campaign]);

test("0039: forced RLS, read and insert only for ap_app, and the guards on members, creators and drafts (CR2-R27.1, CR2-P4)", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const a = await newTrustWorkspace(s.client);
    const b = await newTrustWorkspace(s.client);
    const event = await newEvent(s, a);
    const person = await addPerson(s, a, { name: "Guard Person", event, ticks: [{ purpose: "marketing_email", channel: "email" }] });
    const other = await addPerson(s, b, { name: "Other Person", event: await newEvent(s, b) });
    const id = await createCampaign(s.client, a.ctx, a.owner, { purpose: "marketing_email", channel: "email", filter: { eventId: event }, name: "Guard campaign", template: { subject: "News", body: BODY } });

    // Another workspace sees nothing.
    assert.equal((await q(s.client, b.ws, "SELECT id FROM campaigns WHERE id = $1::uuid", [id])).length, 0);
    assert.equal(await getCampaign(s.client, b.ws, id), null);
    assert.equal((await listCampaigns(s.client, b.ws)).length, 0);
    assert.equal((await listCampaigns(s.client, a.ws))[0]?.campaign.name, "Guard campaign");
    // The audit row of the create holds no name or text.
    const audit = await q(s.client, a.ws, "SELECT after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'campaign.create' AND entity_id = $2", [a.ws, id]);
    assert.deepEqual(audit[0]?.after, { purpose: "marketing_email", channel: "email", event: true, tag: null, stage: null });

    // ap_app may not update or delete.
    await assert.rejects(q(s.client, a.ws, "UPDATE campaigns SET name = 'x' WHERE id = $1::uuid", [id]), hasCode("42501"));
    await assert.rejects(q(s.client, a.ws, "DELETE FROM campaigns WHERE id = $1::uuid", [id]), hasCode("42501"));
    // A creator from another workspace is refused.
    await assert.rejects(
      q(s.client, a.ws, "INSERT INTO campaigns (workspace_id, name, purpose, channel, template_body, created_by, created_at) VALUES ($1::uuid, 'x', 'follow_up', 'email', 'b', $2::uuid, now())", [a.ws, b.owner]),
      hasCode("23503"),
    );
    // A subject is for email only.
    await assert.rejects(
      q(s.client, a.ws, "INSERT INTO campaigns (workspace_id, name, purpose, channel, template_subject, template_body, created_by, created_at) VALUES ($1::uuid, 'x', 'follow_up', 'whatsapp', 's', 'b', $2::uuid, now())", [a.ws, a.owner]),
      hasCode("23514"),
    );

    await q(s.client, a.ws, "INSERT INTO campaign_waves (workspace_id, campaign_id, wave, launched_at, launched_by, drafted, excluded, queued) VALUES ($1::uuid, $2::uuid, 1, now(), $3::uuid, 0, 0, 0)", [a.ws, id, a.owner]);
    await assert.rejects(
      q(s.client, a.ws, "INSERT INTO campaign_waves (workspace_id, campaign_id, wave, launched_at, launched_by, drafted, excluded, queued) VALUES ($1::uuid, $2::uuid, 1, now(), $3::uuid, 0, 0, 0)", [a.ws, id, a.owner]),
      hasCode("23505"),
      "one wave 1",
    );
    const member = (personId: string, eligibility: string, reason: string | null, draft: string | null) =>
      q(s.client, a.ws, "INSERT INTO campaign_members (workspace_id, campaign_id, wave, person_id, eligibility, reason, draft_id, recorded_at) VALUES ($1::uuid, $2::uuid, 1, $3::uuid, $4, $5, $6::uuid, now())", [a.ws, id, personId, eligibility, reason, draft]);
    await assert.rejects(member(person, "eligible", null, null), hasCode("23000"), "an eligible member needs their campaign draft");
    await assert.rejects(member(other, "excluded", "no_basis", null), hasCode("23503"), "a person of another workspace");
    // A draft that is not a campaign draft cannot back an eligible member.
    const manual = String((await q(s.client, a.ws, "INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status) VALUES ($1::uuid, $2::uuid, 'email', 'marketing_email', 'x', 'waiting') RETURNING id", [a.ws, person]))[0]?.id);
    await assert.rejects(member(person, "eligible", null, manual), hasCode("23000"));
    await assert.rejects(member(person, "excluded", "withdrawn", manual), hasCode("23514"), "an excluded member has no draft");
    await assert.rejects(member(person, "excluded", null, null), hasCode("23514"), "an excluded member has a reason");
    await member(person, "excluded", "no_basis", null);
    await assert.rejects(q(s.client, a.ws, "UPDATE campaign_members SET reason = 'minor' WHERE campaign_id = $1::uuid", [id]), hasCode("42501"));
    await assert.rejects(q(s.client, a.ws, "DELETE FROM campaign_members WHERE campaign_id = $1::uuid", [id]), hasCode("42501"));
    // drafts.campaign_id names only a campaign of the draft's own workspace.
    await assert.rejects(
      q(s.client, a.ws, "INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, campaign_id) VALUES ($1::uuid, $2::uuid, 'email', 'follow_up', 'x', $3::uuid)", [a.ws, person, randomUUID()]),
      hasCode("23503"),
    );
    const bCampaign = await createCampaign(s.client, b.ctx, b.owner, { purpose: "follow_up", channel: "email", filter: {}, name: "B", template: { subject: "s", body: "b" } });
    await assert.rejects(
      q(s.client, a.ws, "INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, campaign_id) VALUES ($1::uuid, $2::uuid, 'email', 'follow_up', 'x', $3::uuid)", [a.ws, person, bCampaign]),
      hasCode("23503"),
    );
  } finally {
    await app.end();
  }
});

test("a wave end to end: recomputed at launch, one waiting draft with the withdraw link per eligible person, every member recorded, one wave per number (CR2-R27.2, CR2-R27.3, CR2-P4)", { skip, timeout: 120_000 }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { name: "Rao Stationers" });
    configureAudience(async () => createPgAudienceReader({ client: s.client, runner: s.tx.runner }));
    const event = await newEvent(s, w);
    const tick = [{ purpose: "marketing_email" as const, channel: "email" as const }];
    const asha = await addPerson(s, w, { name: "Asha Rao", event, ticks: tick });
    const ravi = await addPerson(s, w, { name: "Ravi Kumar", event, ticks: tick });
    const meera = await addPerson(s, w, { name: "Meera Shah", event, ticks: [{ purpose: "follow_up", channel: "email" }] });
    const minor = await addPerson(s, w, { name: "Kiran Patel", event, minor: true, ticks: tick });
    const digits = await addPerson(s, w, { name: "Unit 7 Buyer", event, ticks: tick });
    const ctx = w.ctx;
    const filter: CampaignFilter = { eventId: event };
    const id = await createCampaign(s.client, ctx, w.owner, { purpose: "marketing_email", channel: "email", filter, name: "Catalogue", template: { subject: "New catalogue for {name}", body: BODY } });

    // The preview: Asha, Ravi and the buyer are eligible.
    const preview = await eligibleAudience({ purpose: "marketing_email", channel: "email", eventId: event }, ctx);
    assert.deepEqual(preview.eligible.map((p) => p.id).sort(), [asha, ravi, digits].sort());
    // Ravi withdraws after the preview.
    await s.recorder.recordWithdrawal({ personId: ravi, purpose: "marketing_email", actor: `person:${ravi}` }, ctx);
    const ledgerBefore = await ledgerState(s.client, w.ws);

    const deps = launchDeps(s);
    const r = await launchWave(deps, { campaignId: id, wave: 1, actor: w.owner }, ctx);
    assert.deepEqual(r, { ok: true, already: false, wave: 1, drafted: 1, excluded: 4, queued: 0 });
    const drafts = await draftsOf(s, w.ws, id);
    assert.deepEqual(drafts.map((d) => [d.person_id, d.status, d.origin]), [[asha, "waiting", "campaign"]]);
    const body = String(drafts[0]?.body);
    assert.ok(body.startsWith("Hello Asha Rao, the new catalogue is ready."), body);
    assert.match(body, /To stop further messages, open your receipt and withdraw: https:\/\/app\.example\.test\/c\/r\/[A-Za-z0-9_-]+/);
    assert.match(body, /Sent by Rao Stationers\./);
    assert.deepEqual(
      (await membersOf(s, w.ws, id)).map((m) => [m.person_id, m.eligibility, m.reason, m.draft_id]).sort(),
      [
        [asha, "eligible", null, drafts[0]?.id],
        [ravi, "excluded", "withdrawn", null],
        [meera, "excluded", "no_basis", null],
        [minor, "excluded", "minor", null],
        // eligibleAudience let them through; composeDraft refused the number in their name, and nothing was stored.
        [digits, "excluded", "number_check", null],
      ].sort(),
    );
    // Only the drafts and the wave were added: no receipt or ledger event (the withdrawal came before).
    assert.deepEqual(await ledgerState(s.client, w.ws), ledgerBefore);
    const audit = await q(s.client, w.ws, "SELECT actor, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'campaign.launch_wave'", [w.ws]);
    assert.deepEqual(audit, [{ actor: w.owner, after: { wave: 1, drafted: 1, excluded: 4, queued: 0 } }]);
    assert.deepEqual(await waveExclusions(s.client, w.ws, id), [
      { wave: 1, reason: "minor", count: 1 },
      { wave: 1, reason: "no_basis", count: 1 },
      { wave: 1, reason: "number_check", count: 1 },
      { wave: 1, reason: "withdrawn", count: 1 },
    ]);

    // A double submit of wave 1 drafts nothing.
    assert.deepEqual(await launchWave(deps, { campaignId: id, wave: 1, actor: w.owner }, ctx), { ok: true, already: true, wave: 1, drafted: 1, excluded: 4, queued: 0 });
    assert.equal((await draftsOf(s, w.ws, id)).length, 1);

    // Meera opts in; two submits of wave 2 at once make one wave.
    await s.recorder.recordSelfQr({ personId: meera, noticeVersion: "v1", personal: { name: "Meera Shah" }, ticks: tick }, ctx);
    const both = await Promise.all([launchWave(launchDeps(s), { campaignId: id, wave: 2, actor: w.owner }, ctx), launchWave(launchDeps(s), { campaignId: id, wave: 2, actor: w.owner }, ctx)]);
    assert.deepEqual(both.map((x) => x.ok && x.already).sort(), [false, true]);
    assert.deepEqual((await campaignWaves(s.client, w.ws, id)).map((x) => [x.wave, x.drafted]), [[1, 1], [2, 1]]);
    const after = await draftsOf(s, w.ws, id);
    assert.deepEqual(after.map((d) => d.person_id), [asha, meera], "Asha is not drafted again");
    assert.deepEqual(await launchWave(deps, { campaignId: id, wave: 3, actor: w.owner }, ctx), { ok: false, code: "nobody" });

    // Progress per wave, and the desk filter.
    assert.deepEqual(waveProgress(await campaignWaves(s.client, w.ws, id), await waveDraftStates(s.client, w.ws, id)).map((p) => [p.wave, p.waiting, p.sent]), [[1, 1, 0], [2, 1, 0]]);
    const desk = await deskCampaignFilter(s.client, w.ws, id);
    assert.equal(desk?.name, "Catalogue");
    assert.equal(desk?.notice, "Showing only the drafts of the campaign Catalogue.");
    const other = await newTrustWorkspace(s.client);
    assert.equal(await deskCampaignFilter(s.client, other.ws, id), null, "another workspace's campaign does not filter the desk");
    const filtered = await q(s.client, w.ws, "SELECT d.id FROM drafts d WHERE d.workspace_id = $1::uuid AND d.status = ANY($2::text[]) AND ($3::uuid IS NULL OR d.campaign_id = $3::uuid)", [w.ws, ["waiting", "approved", "blocked"], id]);
    assert.equal(filtered.length, 2);

    // Erasing a drafted person deletes their draft; the member row keeps only ids and the reason, and progress says removed.
    assert.equal((await s.erasure.eraseAsOwner({ ...ctx, role: "owner" }, asha, w.owner)).ok, true);
    const asMember = (await membersOf(s, w.ws, id)).filter((m) => m.person_id === asha);
    assert.deepEqual(asMember.map((m) => [m.eligibility, m.draft_id]), [["eligible", null]]);
    assert.deepEqual(waveProgress(await campaignWaves(s.client, w.ws, id), await waveDraftStates(s.client, w.ws, id)).map((p) => [p.wave, p.waiting, p.removed]), [[1, 0, 1], [2, 1, 0]]);
  } finally {
    configureAudience(null);
    await app.end();
  }
});

test("exports on Postgres: people and pipeline rows, erased people with no personal field, one audit row of kind and count; the receipt packet (CR2-R28.1, CR2-R28.2)", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const event = await newEvent(s, w);
    const asha = await addPerson(s, w, { name: "Asha Export", event, stage: "quoted", ticks: [{ purpose: "follow_up", channel: "email" }] });
    const gone = await addPerson(s, w, { name: "Gone Export", event, stage: "contacted", ticks: [{ purpose: "follow_up", channel: "email" }] });
    assert.equal((await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, gone, w.owner)).ok, true);
    const people = await withWorkspace(s.client, w.ws, (tx) => readPeopleRows(tx, w.ws));
    assert.deepEqual(people.map((p) => [p.id, p.status]).sort(), [[asha, "active"], [gone, "erased"]].sort());
    const table = peopleTable(people);
    assert.ok(table.rows.some((r) => r[0] === ERASED_NAME && r.slice(1, 4).every((c) => c === "")));
    assert.ok(!JSON.stringify(table.rows).includes("Gone Export"));
    const pipeline = await withWorkspace(s.client, w.ws, (tx) => readPipelineRows(tx, w.ws, { eventId: event }));
    assert.deepEqual(pipeline.map((p) => [p.personName, p.stage, p.valueMinor, p.quoted]), [["Asha Export", "quoted", 4500000, false]]);
    assert.deepEqual(await withWorkspace(s.client, w.ws, (tx) => readPipelineRows(tx, w.ws, { eventId: randomUUID() })), []);
    await withWorkspace(s.client, w.ws, (tx) => recordExportAudit(tx, w.ctx, w.owner, "people", people.length));
    assert.deepEqual(await q(s.client, w.ws, "SELECT actor, entity, entity_id, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'export.csv'", [w.ws]), [
      { actor: w.owner, entity: "export", entity_id: "people", after: { kind: "people", rows: 2 } },
    ]);
    // The receipt packet: the receipt, its granted event, the person; another workspace reads nothing.
    const receipt = String((await q(s.client, w.ws, "SELECT id FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [w.ws, asha]))[0]?.id);
    const packet = await readReceiptPacket(s.client, w.ws, receipt);
    assert.equal(packet?.person?.name, "Asha Export");
    assert.deepEqual(packet?.events.map((e) => e.kind), ["granted"]);
    assert.match(packet?.events[0]?.hash ?? "", /^[0-9a-f]{64}$/);
    const other = await newTrustWorkspace(s.client);
    assert.equal(await readReceiptPacket(s.client, other.ws, receipt), null);
  } finally {
    await app.end();
  }
});

// The demo purge deletes a copy's campaigns, waves and members (with their drafts) once Z0 has added the three tables to the
// purge list that 0044 restates last (ZH's request). Until then the purge function does not name them, and this check waits.
const purgeKnowsCampaigns = async (): Promise<boolean> => {
  const app = await openAppPool(1);
  try {
    const r = await app.query("SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'purge_demo_workspace' AND prosrc LIKE '%''campaign_members''%' AND prosrc LIKE '%''campaigns''%'");
    return Number(r.rows[0]?.n) > 0;
  } finally {
    await app.end();
  }
};

test("the demo purge deletes a copy's campaign, its waves, members and drafts (0044's list with the 0039 tables)", { skip, timeout: 120_000 }, async (t) => {
  if (!(await purgeKnowsCampaigns())) {
    t.skip("waits for Z0 to add campaign_members, campaign_waves and campaigns to 0044's purge list (ZH's request)");
    return;
  }
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { demo: "expired" });
    configureAudience(async () => createPgAudienceReader({ client: s.client, runner: s.tx.runner }));
    const event = await newEvent(s, w);
    await addPerson(s, w, { name: "Purge Person", event, ticks: [{ purpose: "event_updates", channel: "whatsapp" }] });
    await addPerson(s, w, { name: "Purge Other", event });
    const id = await createCampaign(s.client, w.ctx, w.owner, { purpose: "event_updates", channel: "whatsapp", filter: { eventId: event }, name: "Purge", template: { subject: null, body: BODY } });
    assert.equal((await launchWave(launchDeps(s), { campaignId: id, wave: 1, actor: w.owner }, w.ctx)).ok, true);
    const counts = (await app.query("SELECT purge_demo_workspace($1::uuid) AS counts", [w.ws])).rows[0]?.counts as Record<string, number>;
    assert.equal(counts.campaigns, 1);
    assert.equal(counts.campaign_waves, 1);
    assert.equal(counts.campaign_members, 2);
    assert.equal(counts.workspaces, 1);
  } finally {
    configureAudience(null);
    await app.end();
  }
});

const RUNS = 100;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261239) >>> 0;
const PURPOSES: ConsentPurpose[] = ["follow_up", "marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"];
const CHANNELS: Channel[] = ["email", "whatsapp"];

test(`CR2-P4 end to end: no excluded person ever gets a campaign draft, across ${RUNS} two-wave campaigns (seed ${seed})`, { skip, timeout: 900_000 }, async () => {
  const app = await openAppPool();
  try {
    const rnd = mulberry32(seed);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    configureAudience(async () => createPgAudienceReader({ client: s.client, runner: s.tx.runner }));
    const deps = launchDeps(s);
    const seen = { drafted: 0, excluded: new Map<string, number>(), withdrewBetween: 0, joinedBetween: 0 };
    let n = 0;
    for (let run = 0; run < RUNS; run++) {
      const why = (what: string) => `${what} (seed ${seed}, run ${run}; replay with FAST_CHECK_SEED=${seed})`;
      const purpose = pick(PURPOSES);
      const channel = pick(CHANNELS);
      const event = await newEvent(s, w);
      const people: string[] = [];
      // People holding a receipt for the campaign's purpose (a withdrawal needs one).
      const holds = new Set<string>();
      for (let i = 0; i < 6; i++) {
        const r = rnd();
        const status = r < 0.08 ? "erased" : r < 0.16 ? "withdrawn" : "active";
        const ticks = PURPOSES.flatMap((p) => CHANNELS.filter((c) => (p === purpose && c === channel ? rnd() < 0.65 : rnd() < 0.15)).map((c) => ({ purpose: p, channel: c })));
        const added = await addPerson(s, w, {
            name: `Camp ${letters(n++)} Person`,
            event,
            tag: pick(TAGS),
            ...(rnd() < 0.5 ? { stage: pick(DEAL_STAGES) } : {}),
            status,
            minor: rnd() < 0.12,
            email: rnd() < 0.8,
            phone: rnd() < 0.8,
            saidNo: rnd() < 0.08,
            ticks,
          });
        people.push(added);
        if (ticks.some((t) => t.purpose === purpose)) holds.add(added);
      }
      const filter: CampaignFilter = { eventId: event, ...(rnd() < 0.2 ? { tag: pick(TAGS) } : {}) };
      const id = await createCampaign(s.client, w.ctx, w.owner, { purpose, channel, filter, name: `Run ${letters(run)}`, template: { subject: channel === "email" ? "News" : null, body: BODY } });
      const preview = await eligibleAudience({ purpose, channel, ...filter }, w.ctx);

      const w1 = await launchWave(deps, { campaignId: id, wave: 1, actor: w.owner }, w.ctx);
      // Between the waves some people withdraw the campaign's purpose and some opt in.
      const withdrew = new Set<string>();
      for (const p of people) {
        const x = rnd();
        if (x < 0.25 && holds.has(p)) {
          await s.recorder.recordWithdrawal({ personId: p, purpose, actor: `person:${p}` }, w.ctx);
          withdrew.add(p);
        } else if (x < 0.45) {
          await s.recorder.recordSelfQr({ personId: p, noticeVersion: "v1", personal: { name: "Opt in" }, ticks: [{ purpose, channel }] }, w.ctx);
        }
      }
      const w2 = await launchWave(deps, { campaignId: id, wave: 2, actor: w.owner }, w.ctx);
      const waves = [w1, w2].map((x) => (x.ok ? 1 : 0));

      const drafts = await draftsOf(s, w.ws, id);
      const members = await membersOf(s, w.ws, id);
      // Every campaign draft is exactly one eligible member's, of the same person; no excluded member has a draft.
      const eligibleByDraft = new Map(members.filter((m) => m.eligibility === "eligible").map((m) => [String(m.draft_id), m]));
      for (const d of drafts) {
        const m = eligibleByDraft.get(String(d.id));
        assert.ok(m, why(`draft ${d.id} belongs to an eligible member`));
        assert.equal(m.person_id, d.person_id, why("the member is the draft's person"));
        assert.equal(d.origin, "campaign", why("origin campaign"));
        assert.match(String(d.body), /To stop further messages, open your receipt and withdraw: /, why("the withdraw link"));
      }
      assert.equal(eligibleByDraft.size, drafts.length, why("one draft per eligible member"));
      for (const m of members.filter((x) => x.eligibility === "excluded")) {
        assert.equal(m.draft_id, null, why("an excluded member has no draft"));
        seen.excluded.set(String(m.reason), (seen.excluded.get(String(m.reason)) ?? 0) + 1);
        const wave = Number(m.wave);
        // No draft of this campaign was made for them in that wave.
        assert.ok(!members.some((o) => o.person_id === m.person_id && Number(o.wave) === wave && o.eligibility === "eligible"), why("excluded and eligible in one wave"));
      }
      // A person who withdrew after the preview got no draft in wave 2, and is recorded as excluded there.
      for (const p of withdrew) {
        assert.ok(!members.some((m) => m.person_id === p && Number(m.wave) === 2 && m.eligibility === "eligible"), why("a withdrawn person gets no wave 2 draft"));
        if (waves[1] && preview.eligible.some((x) => x.id === p) && members.some((m) => m.person_id === p && Number(m.wave) === 2)) seen.withdrewBetween++;
      }
      // Every eligible member of wave 2 still passes the gate for the campaign now (nothing changed since that launch).
      for (const m of members.filter((x) => Number(x.wave) === 2 && x.eligibility === "eligible")) {
        const g = await s.gate.allow({ personId: String(m.person_id), purpose, channel, use: "campaign" }, w.ctx);
        assert.equal(g.allowed, true, why("an eligible member passes the gate"));
        if (!preview.eligible.some((x) => x.id === m.person_id)) seen.joinedBetween++;
      }
      // Every excluded member of wave 2 would still be refused a campaign draft by composeDraft now (the same checks: the
      // person's status, under 18, a clear no, the channel, the gate, the text checks).
      const compose = createPgComposer({ client: s.client, appBaseUrl: BASE });
      for (const m of members.filter((x) => Number(x.wave) === 2 && x.eligibility === "excluded")) {
        const r = await compose({ personId: String(m.person_id), purpose, channel, origin: "campaign", campaignId: id, body: BODY.replace("{name}", "there"), ...(channel === "email" ? { subject: "News" } : {}) }, w.ctx);
        assert.equal(r.ok, false, why(`an excluded member (${m.reason}) gets no campaign draft`));
      }
      seen.drafted += drafts.length;
    }
    // The model reached both outcomes and the interesting cases, so the property was not vacuous.
    assert.ok(seen.drafted > 0, `drafts were made (seed ${seed})`);
    for (const reason of ["no_basis", "withdrawn", "minor", "no_channel"]) assert.ok((seen.excluded.get(reason) ?? 0) > 0, `${reason} was seen (seed ${seed})`);
    assert.ok(seen.withdrewBetween > 0, `a person withdrew between preview and launch (seed ${seed})`);
    assert.ok(seen.joinedBetween > 0, `a person opted in between the waves (seed ${seed})`);
  } finally {
    configureAudience(null);
    await app.end();
  }
});
