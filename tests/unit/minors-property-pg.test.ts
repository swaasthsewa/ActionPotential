// Property 12 (AC-P11), original task 42.3 in CR-01 task 44.1: no draft to a minor without a guardian receipt.
// Validates AC-R38.7, AC-R38.5, AC-R10.5, CR1-R2.3, CR1-R46.1. On Postgres (forced RLS, role ap_app): random people, some minors,
// with or without a guardian's receipt and their own receipts, some withdrawn, and random draft requests (revival, follow-up,
// marketing). A draft that may go out (waiting) for a minor exists only for an admissions follow-up under a live guardian receipt
// on that channel; revival and marketing are always refused for minors, even when the caller forgets to say it is a minor.
// Needs AP_TEST_DATABASE_URL (a disposable database: the ledger is append-only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createDraftService } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { createRevivalEngine, type Opportunity } from "../../src/modules/revival/index.ts";
import type { Gateway } from "../../src/platform/ai-gateway/index.ts";
import type { Channel, ConsentPurpose } from "../../src/modules/consent/types.ts";
import { mulberry32 } from "./consent-fakes.ts";
import { skip, type Row } from "./pg-helpers.ts";
import { newTrustWorkspace, openAppPool, reservedPhone, trustServices } from "./trust-pg-fixtures.ts";

const ITERATIONS = 100;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261242) >>> 0;
const CHANNELS: Channel[] = ["email", "whatsapp"];
const MARKETING: ConsentPurpose[] = ["marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"];
const BODY = "We met at the BrightFuture College Fair. The new prospectus is out this week. Would a short call suit you? If not, just say no.";

test(`Property 12: no draft to a minor without a guardian receipt for that purpose; never a revival or marketing draft (${ITERATIONS} iterations, seed ${seed})`, { skip, timeout: 600_000 }, async () => {
  const app = await openAppPool();
  try {
    const rnd = mulberry32(seed);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const drafts = createDraftService({
      actor: w.staff,
      gate: s.gate,
      store: createPgDraftStore(s.client),
      people: createPgPersonDirectory(s.client),
      consent: s.consent,
      senderIdentity: async () => "BrightFuture Admissions",
      receiptLink: async () => "https://app.example/c/r/property-twelve-link",
    });
    // The model writes a valid revival whenever it is asked: only the checks before it can refuse.
    const gateway = { run: async () => ({ body: BODY, evidence_refs: [] }) } as unknown as Gateway;
    const engine = createRevivalEngine({ gateway, gate: s.gate, drafts, people: createPgPersonDirectory(s.client) });
    const counts = { minorRequests: 0, minorWaiting: 0, adultWaiting: 0, refusedRevivals: 0 };

    for (let i = 0; i < ITERATIONS; i++) {
      const minor = rnd() < 0.6;
      const personId = randomUUID();
      const email = `p12-${i}-${seed}@example.com`;
      await withWorkspace(s.client, w.ws, async (tx) => {
        await tx.query("INSERT INTO people (id, workspace_id, display_name, minor_flag) VALUES ($1::uuid, $2::uuid, $3, $4)", [personId, w.ws, `P12 person ${i}`, minor]);
        await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3), ($1::uuid, $2::uuid, 'phone', $4)", [w.ws, personId, email, reservedPhone(4000 + i)]);
      });
      const personal = { name: `P12 person ${i}` };
      // What the receipts give, per purpose and channel, from the person's own receipts and from a guardian's.
      const own = new Set<string>();
      const guardian = new Set<string>();
      if (rnd() < 0.5) {
        const ticks = [
          ...CHANNELS.filter(() => rnd() < 0.6).map((channel) => ({ purpose: "follow_up" as const, channel })),
          ...(rnd() < 0.5 ? [{ purpose: pick(MARKETING), channel: pick(CHANNELS) }] : []),
        ];
        await s.recorder.recordSelfQr({ personId, noticeVersion: "n1", personal, ticks, evidenceRef: `event:p12;form:${i}` }, w.ctx);
        for (const t of ticks) own.add(`${t.purpose}/${t.channel}`);
      }
      if (rnd() < (minor ? 0.5 : 0.15)) {
        const channel = pick(CHANNELS);
        await s.recorder.recordGuardianLink({ personId, channel, noticeVersion: "n1", requestId: randomUUID(), guardian: { name: "P12 guardian", relation: "parent" }, personal }, w.ctx);
        guardian.add(`follow_up/${channel}`);
      }
      // A withdrawal of a purpose covers every receipt of it recorded before.
      const withdraw = rnd();
      const withdrawn = new Set<ConsentPurpose>();
      if (withdraw < 0.2 && (own.size > 0 || guardian.size > 0)) {
        const purposes = [...new Set([...own, ...guardian].map((k) => k.split("/")[0] as ConsentPurpose))];
        const p = pick(purposes);
        await s.recorder.recordWithdrawal({ personId, purpose: p, actor: `person:${personId}` }, w.ctx);
        withdrawn.add(p);
      }
      const live = (purpose: ConsentPurpose, channel: Channel): boolean => {
        if (withdrawn.has(purpose)) return false;
        const k = `${purpose}/${channel}`;
        return minor ? guardian.has(k) : own.has(k) || guardian.has(k);
      };

      const kind = pick(["revival", "follow_up", "marketing"] as const);
      const channel = pick(CHANNELS);
      if (minor) counts.minorRequests += 1;
      if (kind === "revival") {
        const opportunity: Opportunity = {
          id: randomUUID(), personId, status: "open", stage: "quoted", lastInteractionAt: "2026-08-01T09:00:00.000Z", lastMessageFrom: "them",
          lastMessageClearNo: false, messageCount: 8, meetingCount: 1, valueQuoted: 50_000, recent: [],
        };
        // A careless caller may leave out the minor flag: the Consent_Gate still refuses (use "revival").
        const isMinor = minor && rnd() < 0.5;
        const r = await engine.draftRevival(
          { opportunity, stallReason: "waiting_for_budget", channel, reasonNow: "The new prospectus is out", facts: [], threadId: null, saidNo: false, isMinor, lastRevivedAt: null },
          w.ctx,
        );
        if (minor) {
          assert.equal(r.ok, false, `iteration ${i}: a revival for a minor (caller said minor: ${isMinor})`);
          counts.refusedRevivals += 1;
        } else {
          assert.equal(r.ok, live("follow_up", channel), `iteration ${i}: an adult's revival follows the follow-up basis`);
          if (r.ok) assert.equal(r.draft.status, "waiting");
        }
      } else {
        const purpose: ConsentPurpose = kind === "follow_up" ? "follow_up" : pick(MARKETING);
        const d = await drafts.create({ personId, purpose, channel, body: "A short note about admissions." }, w.ctx);
        const expected = minor ? purpose === "follow_up" && live("follow_up", channel) : live(purpose, channel);
        assert.equal(d.status, expected ? "waiting" : "blocked", `iteration ${i}: ${minor ? "minor" : "adult"} ${purpose}/${channel}`);
        if (minor && purpose !== "follow_up") assert.match(d.blockedReason ?? "", /marked as under 18/);
        if (d.status === "waiting") counts[minor ? "minorWaiting" : "adultWaiting"] += 1;
      }
    }
    // One fixed minor after the random ones (the random stream is unchanged, so earlier seeds replay as before): a guardian's
    // follow-up receipt on email and a follow-up draft on email, which must wait. Each seed then reaches the minor-waiting
    // branch; seed 126855909 had none.
    {
      const personId = randomUUID();
      const personal = { name: "P12 fixed minor" };
      await withWorkspace(s.client, w.ws, async (tx) => {
        await tx.query("INSERT INTO people (id, workspace_id, display_name, minor_flag) VALUES ($1::uuid, $2::uuid, $3, true)", [personId, w.ws, personal.name]);
        await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [w.ws, personId, `p12-fixed-${seed}@example.com`]);
      });
      await s.recorder.recordGuardianLink({ personId, channel: "email", noticeVersion: "n1", requestId: randomUUID(), guardian: { name: "P12 guardian", relation: "parent" }, personal }, w.ctx);
      const d = await drafts.create({ personId, purpose: "follow_up", channel: "email", body: "A short note about admissions." }, w.ctx);
      assert.equal(d.status, "waiting", "a minor's follow-up under a guardian's receipt on its channel waits");
      counts.minorRequests += 1;
      counts.minorWaiting += 1;
    }

    // The whole workspace once more, from the stored rows: every draft for a minor that could go out is a follow-up under a
    // live guardian_link receipt on its channel. Revival drafts are follow-ups too, so the gate's own answer is the check.
    const minorDrafts = await withWorkspace(s.client, w.ws, async (tx) =>
      ((await tx.query("SELECT d.person_id, d.purpose, d.channel, d.status FROM drafts d JOIN people p ON p.id = d.person_id AND p.workspace_id = d.workspace_id WHERE d.workspace_id = $1::uuid AND p.minor_flag AND d.status <> 'blocked'", [w.ws])) as { rows: Row[] }).rows,
    );
    for (const d of minorDrafts) {
      assert.equal(d.purpose, "follow_up");
      const methods = await withWorkspace(s.client, w.ws, async (tx) =>
        ((await tx.query("SELECT DISTINCT method FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND purpose = 'follow_up' AND channel = $3", [w.ws, d.person_id, d.channel])) as { rows: Row[] }).rows.map((r) => r.method),
      );
      assert.ok(methods.includes("guardian_link"), "a waiting draft for a minor rests on a guardian's receipt");
      assert.deepEqual(await s.gate.allow({ personId: String(d.person_id), purpose: "follow_up", channel: d.channel as Channel }, w.ctx), { allowed: true });
    }
    assert.equal(minorDrafts.length, counts.minorWaiting);
    // The run reached every branch, so the property was tested both ways.
    assert.ok(counts.minorRequests > 20 && counts.refusedRevivals > 0 && counts.minorWaiting > 0 && counts.adultWaiting > 0, JSON.stringify(counts));
    assert.equal((await s.verifier.verifyStored({ workspaceId: w.ws })).ok, true);
  } finally {
    await app.end();
  }
});
