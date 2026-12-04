// CR2-P4 on Postgres (CR2-R2.3, CR2-R27.1): for any audience filter, eligible and excluded are disjoint and together are
// exactly the people the filter matches; every eligible person passes the Consent_Gate for the purpose and channel; every
// excluded person carries one reason and gets no campaign draft from composeDraft; and eligibleAudience records nothing.
// A seeded model of people (active, withdrawn or erased; some under 18; phones and emails; a clear no; receipts for random
// purposes and channels, some withdrawn; captures at two events with tags; opportunities at stages) and 120 seeded filters
// (FAST_CHECK_SEED replays; the seed is printed on failure). Needs AP_TEST_DATABASE_URL (a disposable database).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createPgAudienceReader } from "../../src/modules/consent/audience-pg.ts";
import { configureAudience } from "../../src/modules/consent/audience.ts";
import { eligibleAudience, type AudienceFilter } from "../../src/modules/consent/contracts.ts";
import { createPgComposer } from "../../src/modules/drafts/compose-pg.ts";
import { TAGS, type Tag } from "../../src/modules/capture/index.ts";
import { DEAL_STAGES, type DealStage } from "../../src/modules/pipeline/board.ts";
import type { Channel, ConsentPurpose } from "../../src/modules/consent/types.ts";
import { mulberry32 } from "./consent-fakes.ts";
import { skip, type Row } from "./pg-helpers.ts";
import { ledgerState, newTrustWorkspace, openAppPool, reservedPhone, trustServices } from "./trust-pg-fixtures.ts";

const RUNS = 120;
const PEOPLE = 28;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261241) >>> 0;
const why = (what: string, run: number) => `${what} (seed ${seed}, run ${run}; replay with FAST_CHECK_SEED=${seed})`;
const PURPOSES: ConsentPurpose[] = ["follow_up", "marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"];
const CHANNELS: Channel[] = ["email", "whatsapp"];
const BODY = "Thank you for asking to hear from us. We will write when there is news worth sharing.";

interface Model {
  id: string;
  events: Set<string>;
  captures: { event: string; tag: Tag }[];
  stages: Set<DealStage>;
}

test(`CR2-P4: eligible and excluded are disjoint, cover the filter, and every eligible person passes the gate (${RUNS} runs, seed ${seed})`, { skip, timeout: 300_000 }, async () => {
  const app = await openAppPool();
  try {
    const rnd = mulberry32(seed);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const events = [randomUUID(), randomUUID()];
    const people: Model[] = [];
    await withWorkspace(s.client, w.ws, async (tx) => {
      for (const ev of events) await tx.query("INSERT INTO events (id, workspace_id, name, kind) VALUES ($1::uuid, $2::uuid, 'Expo', 'trade_show')", [ev, w.ws]);
    });

    for (let i = 0; i < PEOPLE; i++) {
      const id = randomUUID();
      const m: Model = { id, events: new Set(), captures: [], stages: new Set() };
      const r = rnd();
      const status = r < 0.1 ? "erased" : r < 0.2 ? "withdrawn" : "active";
      const minor = rnd() < 0.15;
      const email = status !== "erased" && rnd() < 0.7 ? `cr2p4-${seed}-${i}@example.com` : null;
      const phone = status !== "erased" && rnd() < 0.7 ? reservedPhone(5000 + i) : null;
      await withWorkspace(s.client, w.ws, async (tx) => {
        await tx.query("INSERT INTO people (id, workspace_id, display_name, status, minor_flag) VALUES ($1::uuid, $2::uuid, $3, $4, $5)", [id, w.ws, status === "erased" ? "[erased]" : `P4 person ${i}`, status, minor]);
        if (email) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [w.ws, id, email]);
        if (phone) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'phone', $3)", [w.ws, id, phone]);
        // Some said a clear no; some said no once and later wrote again (the newest inbound message counts).
        if (rnd() < 0.2) {
          const later = rnd() < 0.5;
          await tx.query("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, clear_no) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'inbound', now() - interval '2 days', true)", [w.ws, id]);
          if (later) await tx.query("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, clear_no) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'inbound', now() - interval '1 day', false)", [w.ws, id]);
        }
        for (let c = 0; c < 2; c++) {
          if (rnd() < 0.45) {
            const ev = pick(events);
            const tag = pick(TAGS);
            m.captures.push({ event: ev, tag });
            m.events.add(ev);
            await tx.query(
              "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, person_id, status) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now(), $5, 'not_asked', $6::uuid, 'done')",
              [w.ws, ev, `p4-${seed}-${i}-${c}`, w.staff, tag, id],
            );
          }
        }
        if (rnd() < 0.5) {
          const stage = pick(DEAL_STAGES);
          m.stages.add(stage);
          await tx.query(
            `INSERT INTO opportunities (workspace_id, person_id, stage${stage === "won" || stage === "lost" ? ", closed_at" : ""}) VALUES ($1::uuid, $2::uuid, $3${stage === "won" || stage === "lost" ? ", now()" : ""})`,
            [w.ws, id, stage],
          );
        }
      });
      // Receipts for random purposes and channels, some at an event (the booth form's evidence), some withdrawn later.
      if (rnd() < 0.75) {
        const ticks = PURPOSES.flatMap((purpose) => CHANNELS.filter(() => rnd() < 0.35).map((channel) => ({ purpose, channel })));
        if (ticks.length > 0) {
          const ev = rnd() < 0.5 ? pick(events) : null;
          if (ev) m.events.add(ev);
          await s.recorder.recordSelfQr({ personId: id, noticeVersion: "v1", personal: { name: `P4 person ${i}` }, ticks, ...(ev ? { evidenceRef: `event:${ev};form:${i}` } : {}) }, w.ctx);
          for (const p of new Set(ticks.map((t) => t.purpose))) {
            if (rnd() < 0.25) await s.recorder.recordWithdrawal({ personId: id, purpose: p, actor: `person:${id}` }, w.ctx);
          }
        }
      }
      if (minor && rnd() < 0.5) {
        await s.recorder.recordGuardianLink({ personId: id, channel: pick(CHANNELS), noticeVersion: "v1", requestId: randomUUID(), guardian: { name: "Kavita Patel", relation: "parent" }, personal: { name: `P4 person ${i}` } }, w.ctx);
      }
      people.push(m);
    }
    // One fixed person after the random ones (the random stream is unchanged, so earlier seeds replay as before): an adult
    // with both channels and a receipt for every purpose and channel, whose newest inbound message is a clear no. Every
    // filter without an event, tag or stage matches them, so each seed's model holds a clear no for the check at the end.
    // Seed 114098927 had none (every random clear no was withdrawn, a minor, unreachable or later wrote again).
    {
      const id = randomUUID();
      await withWorkspace(s.client, w.ws, async (tx) => {
        await tx.query("INSERT INTO people (id, workspace_id, display_name, status, minor_flag) VALUES ($1::uuid, $2::uuid, 'P4 clear no', 'active', false)", [id, w.ws]);
        await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [w.ws, id, `cr2p4-${seed}-clear-no@example.com`]);
        await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'phone', $3)", [w.ws, id, reservedPhone(5000 + PEOPLE)]);
      });
      const ticks = PURPOSES.flatMap((purpose) => CHANNELS.map((channel) => ({ purpose, channel })));
      await s.recorder.recordSelfQr({ personId: id, noticeVersion: "v1", personal: { name: "P4 clear no" }, ticks }, w.ctx);
      await withWorkspace(s.client, w.ws, async (tx) => {
        await tx.query("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, clear_no) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'inbound', now() - interval '1 day', true)", [w.ws, id]);
      });
      people.push({ id, events: new Set(), captures: [], stages: new Set() });
    }

    const reader = createPgAudienceReader({ client: s.client, runner: s.tx.runner });
    configureAudience(async () => reader);
    const compose = createPgComposer({ client: s.client, appBaseUrl: "https://app.example" });
    const ledgerBefore = await ledgerState(s.client, w.ws);
    const draftCount = async (): Promise<number> =>
      Number((await withWorkspace(s.client, w.ws, async (tx) => ((await tx.query("SELECT count(*)::int AS n FROM drafts WHERE workspace_id = $1::uuid", [w.ws])) as { rows: Row[] }).rows[0]?.n)) ?? 0);
    let drafts = await draftCount();
    const seen = { eligible: 0, excluded: new Map<string, number>(), composed: 0, refused: 0 };

    for (let run = 0; run < RUNS; run++) {
      const filter: AudienceFilter = {
        purpose: pick(PURPOSES),
        channel: pick(CHANNELS),
        ...(rnd() < 0.4 ? { eventId: pick(events) } : {}),
        ...(rnd() < 0.3 ? { tag: pick(TAGS) } : {}),
        ...(rnd() < 0.25 ? { stage: pick(DEAL_STAGES) } : {}),
      };
      const a = await eligibleAudience(filter, w.ctx);
      const eligible = a.eligible.map((p) => p.id);
      const excluded = a.excluded.map((x) => x.personId);
      // Disjoint, each once, and exactly the people the filter matches.
      assert.equal(new Set([...eligible, ...excluded]).size, eligible.length + excluded.length, why("each person once, never in both lists", run));
      const expected = people
        .filter((m) => !filter.eventId || m.events.has(filter.eventId))
        .filter((m) => !filter.tag || m.captures.some((c) => c.tag === filter.tag && (!filter.eventId || c.event === filter.eventId)))
        .filter((m) => !filter.stage || m.stages.has(filter.stage))
        .map((m) => m.id)
        .sort();
      assert.deepEqual([...eligible, ...excluded].sort(), expected, why(`the filter's people ${JSON.stringify(filter)}`, run));
      // Every eligible person passes the gate for the purpose and channel.
      for (const personId of eligible) {
        assert.deepEqual(await s.gate.allow({ personId, purpose: filter.purpose, channel: filter.channel }, w.ctx), { allowed: true }, why("an eligible person passes the gate", run));
      }
      seen.eligible += eligible.length;
      for (const x of a.excluded) seen.excluded.set(x.reason, (seen.excluded.get(x.reason) ?? 0) + 1);
      // composeDraft (origin campaign) agrees on one person of each list per run.
      const no = a.excluded[run % Math.max(1, a.excluded.length)];
      if (no?.reason === "minor") {
        // A minor is never eligible. The gate's campaign use refuses them under any receipt (composeDraft passes it for origin
        // campaign once ZB's request is applied; until then this checks the gate itself).
        const g = await s.gate.allow({ personId: no.personId, purpose: filter.purpose, channel: filter.channel, use: "campaign" }, w.ctx);
        assert.equal(g.allowed, false, why("a minor is refused a campaign draft", run));
        seen.refused += 1;
      } else if (no) {
        const r = await compose({ personId: no.personId, purpose: filter.purpose, channel: filter.channel, origin: "campaign", body: BODY, ...(filter.channel === "email" ? { subject: "News" } : {}) }, w.ctx);
        assert.equal(r.ok, false, why(`an excluded person (${no.reason}) gets no campaign draft`, run));
        // The same reason: for everyone but a minor the checks run in composeDraft's order.
        if (!r.ok) assert.equal(r.blocked.reason, no.reason, why("composeDraft refuses for the same reason", run));
        seen.refused += 1;
      }
      const yes = eligible[run % Math.max(1, eligible.length)];
      if (yes && run % 4 === 0) {
        const r = await compose({ personId: yes, purpose: filter.purpose, channel: filter.channel, origin: "campaign", body: BODY, ...(filter.channel === "email" ? { subject: "News" } : {}) }, w.ctx);
        assert.equal(r.ok, true, why("an eligible person can get the campaign draft", run));
        seen.composed += 1;
      }
      // eligibleAudience itself recorded nothing: only the composeDraft calls above add drafts.
      const now = await draftCount();
      assert.ok(now - drafts <= 1, why("no draft from eligibleAudience", run));
      drafts = now;
    }
    assert.deepEqual(await ledgerState(s.client, w.ws), ledgerBefore, "no receipt, event or checkpoint was added");
    const audit = await withWorkspace(s.client, w.ws, async (tx) => ((await tx.query("SELECT action FROM audit_log WHERE workspace_id = $1::uuid AND action NOT LIKE 'draft.%'", [w.ws])) as { rows: Row[] }).rows.length);
    assert.equal(audit, 0, "no audit row besides the composed drafts'");
    // The model reached every reason and both outcomes, so the property was not vacuous.
    for (const reason of ["no_basis", "withdrawn", "minor", "no_channel", "clear_no"]) assert.ok((seen.excluded.get(reason) ?? 0) > 0, `${reason} was seen (seed ${seed})`);
    assert.ok(seen.eligible > 0 && seen.composed > 0 && seen.refused > 0, `both outcomes were seen (seed ${seed})`);
  } finally {
    configureAudience(null);
    await app.end();
  }
});
