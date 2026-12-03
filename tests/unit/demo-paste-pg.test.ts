// Paste and stitch on /demo against Postgres (CR-02 W2-K5): CR2-R26.3 (with ZG's CR2-R26.1 and CR2-R26.2 underneath).
// SKIPPED unless AP_TEST_DATABASE_URL is set (every migration applied, a role that may SET ROLE ap_app). In an owner copy made
// as the demo route makes it, the sample chat goes through importSnippet's Postgres importer and the pipeline (Simulator AI);
// the board then shows it joined to the copy's Priya Nair with her card and the pasted chat as two sources, and "Draft a
// reply" makes one waiting WhatsApp draft of origin demo through composeDraft. Another workspace sees none of it.
// Synthetic data only. DATA LEFT BEHIND: workspaces, imports and the ledger (append-only). Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { signInAsPersona } from "../../src/modules/demo/index.ts";
import { createPgDemoStore } from "../../src/modules/demo/pg-store.ts";
import { createPipeline } from "../../src/modules/extract/pipeline/index.ts";
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { loadAllPurposes } from "../../src/live-gateway.ts";
import { buildJobDeps } from "../../src/job-deps.ts";
import { createPgSnippetImporter } from "../../src/modules/imports/snippet-pg.ts";
import { pastedBy } from "../../src/modules/imports/snippet-bind.ts";
import { bindComposeDraft } from "../../src/modules/drafts/compose.ts";
import { createPgComposer } from "../../src/modules/drafts/compose-pg.ts";
import { demoPasteSample, DEMO_PASTE_REPLY, pasteBoardView } from "../../src/views/demo-paste.ts";
import { draftPasteReply, loadPasteResult } from "../../src/views/demo-paste-store.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { asRole, openPool, skip, type Pool } from "./pg-helpers.ts";
import { newTrustWorkspace } from "./trust-pg-fixtures.ts";

const MASTER = "test-master-key-not-a-secret-0123456789";
const as = (pool: Pool, role: string): Pick<TxClient, "query"> => ({ query: (sql, params) => asRole(pool, role, null, (q) => q(sql, params as unknown[])) as never });

test("the sample paste joins the copy's Priya Nair (card and chat), and Draft a reply leaves one waiting draft (CR2-R26.3)", { skip }, async () => {
  const app = await openPool("ap_app");
  const admin = await openPool();
  try {
    const client = createPgTx(app as unknown as PgPool).client;
    bindComposeDraft(createPgComposer({ client, appBaseUrl: "https://ap.test" }));
    const gateway = createGateway({
      text: new SimulatorText(),
      purposes: await loadAllPurposes("prompts"),
      budget: { reserve: async () => true, adjust: async () => {} },
      dailyTokenBudget: 1e12,
      record: async () => {},
      clockMs: () => performance.now(),
    });
    const pipeline = createPipeline(buildJobDeps({ client, storage: () => undefined, gateway, masterKey: MASTER }).pipeline);
    const s = await signInAsPersona(createPgDemoStore(client, as(app, "ap_web_login"), { masterKey: MASTER }), "owner", { masterKey: MASTER });
    const ws = s.plan.workspace.id;
    const member = String((await admin.query("SELECT id FROM members WHERE workspace_id = $1::uuid", [ws])).rows[0]?.id);
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    const card = String((await admin.query("SELECT person_id FROM captures WHERE workspace_id = $1::uuid AND person_id IS NOT NULL AND fields->>'name' = 'Priya Nair'", [ws])).rows[0]?.person_id);

    const { importId } = await createPgSnippetImporter(client)({ text: demoPasteSample(systemNow()) }, pastedBy(ctx, member));
    const reading = await loadPasteResult(client, ws, importId);
    assert.equal(reading?.status, "processing");
    assert.equal(pasteBoardView(reading!).stage, "reading");
    assert.deepEqual(await draftPasteReply(client, ctx, importId, member), { ok: false, code: "not_ready" }, "no draft before the chat is read");

    await pipeline.extract(importId, ctx);
    await pipeline.resolve(ctx);
    await pipeline.finishImport(importId, ctx);

    const joined = await loadPasteResult(client, ws, importId);
    assert.ok(joined?.person, JSON.stringify(joined));
    assert.equal(joined.person.id, card, "the paste joined the person her card made, not a new one");
    assert.equal(joined.person.name, "Priya Nair");
    assert.deepEqual(joined.sources.map((x) => x.kind).sort(), ["card", "whatsapp"]);
    const board = pasteBoardView(joined);
    assert.equal(board.stage, "joined");
    assert.match(board.sentence, /^The pasted chat joined Priya Nair: 2 sources, one person\./);

    assert.deepEqual(await draftPasteReply(client, ctx, importId, member), { ok: true });
    assert.deepEqual(await draftPasteReply(client, ctx, importId, member), { ok: true }, "a second press makes no second draft");
    const drafts = (await admin.query("SELECT channel, status, origin, body, purpose FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND origin = 'demo'", [ws, card])).rows;
    assert.deepEqual(drafts.map((d) => [d.channel, d.status, d.origin, d.purpose]), [["whatsapp", "waiting", "demo", "follow_up"]]);
    // The composer adds the receipt's withdraw link under the reply.
    assert.ok(String(drafts[0]?.body).startsWith(DEMO_PASTE_REPLY), String(drafts[0]?.body));
    const drafted = pasteBoardView((await loadPasteResult(client, ws, importId))!);
    assert.equal(drafted.stage, "drafted");
    assert.equal(drafted.draft?.label, "WhatsApp draft, waiting for your approval");

    // Another workspace cannot read the paste or draft on it.
    const other = await newTrustWorkspace(client, { demo: true });
    assert.equal(await loadPasteResult(client, other.ws, importId), null);
    assert.deepEqual(await draftPasteReply(client, other.ctx, importId, other.owner), { ok: false, code: "not_found" });
  } finally {
    bindComposeDraft(null);
    await app.end();
    await admin.end();
  }
});
