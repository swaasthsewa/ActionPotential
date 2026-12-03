// CR-02 Wave 0 contracts (CR2-R2.1 to CR2-R2.11): each contract file exists, names its implementing zone in its first comment
// line, and its stubs throw NotBuilt until that zone builds them (built: reminders W1-D1, composeDraft W1-B3, sendAccountMail W2-A6,
// importSnippet W2-G5, eligibleAudience by ZF (CR2-R2.3), createPersonManual W2-C4). ownIdentifiers and goLiveStatus are built (W2-J5, W2-J6, CR2-R30): they read the store a process wires with
// configureOwnWorkspace.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONTRACTS, NotBuilt } from "../../src/platform/contracts.ts";
import { composeDraft, DRAFT_ORIGINS } from "../../src/modules/drafts/contracts.ts";
import { bindComposeDraft } from "../../src/modules/drafts/compose.ts";
import { done, listReminders, scheduleReminder, snooze } from "../../src/modules/next-action/contracts.ts";
import { RemindersNotConfigured } from "../../src/modules/next-action/reminders.ts";
import { eligibleAudience, EXCLUSION_REASONS } from "../../src/modules/consent/contracts.ts";
import { AudienceNotConfigured, configureAudience } from "../../src/modules/consent/audience.ts";
import { createPersonManual } from "../../src/modules/people/contracts.ts";
import { configureManualPeople, enteredBy, entererOf, ManualPeopleNotConfigured } from "../../src/modules/people/manual.ts";
import { goLiveStatus, ownIdentifiers } from "../../src/ops/contracts.ts";
import { configureOwnWorkspace, OwnWorkspaceNotConfigured } from "../../src/ops/workspace-reads.ts";
import { verificationKeyBundle } from "../../src/modules/consent/ledger/contracts.ts";
import { importSnippet, MAX_SNIPPET_BYTES } from "../../src/modules/imports/contracts.ts";
import { bindSnippetImporter, isDuplicateSnippet, pastedBy, pasterOf } from "../../src/modules/imports/snippet-bind.ts";
import { configureKeyBundle, KeyBundleNotConfigured } from "../../src/modules/consent/ledger/key-bundle.ts";
import { budgetRefusalWords, isBudgetRefusal } from "../../src/platform/ai-gateway/budget-contracts.ts";
import { AccountMailNotSetUp, PLACEHOLDER_ACCOUNT_MAIL, sendAccountMail } from "../../src/platform/account-mail/contracts.ts";
import { configureAccountMail } from "../../src/platform/account-mail/sender.ts";
import { appPageClass } from "../../components/shell/app-page-model.ts";

const ctx = { workspaceId: "00000000-0000-0000-0000-000000000001", clockOffsetDays: 0 };

test("every contract file names its implementing zone in its first comment line", () => {
  assert.equal(CONTRACTS.length, 10);
  for (const c of CONTRACTS) {
    const first = readFileSync(c.file, "utf8").split("\n")[0] ?? "";
    assert.match(first, /^\/\/ (Contract|AppPage)/, c.file);
    const text = readFileSync(c.file, "utf8");
    if (c.zone !== "Z0") assert.match(text, new RegExp(`zone ${c.zone}\\b`), `${c.file} names ${c.zone}`);
    for (const e of c.exports) assert.match(text, new RegExp(`export (async )?(function|const) ${e}\\b`), `${c.file} exports ${e}`);
  }
});

test("every contract is built: no contract file still throws NotBuilt (end of Wave 2 batch 2)", () => {
  for (const c of CONTRACTS) assert.doesNotMatch(readFileSync(c.file, "utf8"), /throw new NotBuilt\(/, `${c.file} is still a stub`);
  assert.equal(new NotBuilt("x", "ZA").zone, "ZA", "the class stays for later contracts");
});

test("composeDraft is built (W1-B3): it calls the composer bound for the process", async () => {
  const seen: unknown[] = [];
  bindComposeDraft(async (input, c) => {
    seen.push([input.origin, c.workspaceId]);
    return { ok: false, blocked: { reason: "no_basis", message: "No draft was made." } };
  });
  try {
    const r = await composeDraft({ personId: "p", purpose: "follow_up", channel: "email", origin: "manual" }, ctx);
    assert.deepEqual(r, { ok: false, blocked: { reason: "no_basis", message: "No draft was made." } });
    assert.deepEqual(seen, [["manual", ctx.workspaceId]]);
  } finally {
    bindComposeDraft(null);
  }
});

test("eligibleAudience is built (ZF, CR2-R2.3): unwired it asks for configureAudience, wired it reads the configured reader once", async () => {
  configureAudience(null);
  await assert.rejects(eligibleAudience({ purpose: "marketing_email", channel: "email" }, ctx), (e: unknown) => e instanceof AudienceNotConfigured && !(e instanceof NotBuilt));
  const seen: unknown[] = [];
  let built = 0;
  configureAudience(async () => {
    built += 1;
    return async (filter, c) => {
      seen.push([filter.purpose, filter.channel, filter.tag ?? null, c.workspaceId]);
      return { eligible: [{ id: "p1", name: "Asha Test" }], excluded: [{ personId: "p2", reason: "withdrawn" }] };
    };
  });
  try {
    const a = await eligibleAudience({ purpose: "marketing_email", channel: "email", tag: "hot" }, ctx);
    assert.deepEqual(a, { eligible: [{ id: "p1", name: "Asha Test" }], excluded: [{ personId: "p2", reason: "withdrawn" }] });
    await eligibleAudience({ purpose: "event_updates", channel: "whatsapp" }, ctx);
    assert.deepEqual(seen, [["marketing_email", "email", "hot", ctx.workspaceId], ["event_updates", "whatsapp", null, ctx.workspaceId]]);
    assert.equal(built, 1, "the reader is built once per process");
  } finally {
    configureAudience(null);
  }
});

test("importSnippet is built (W2-G5): it calls the importer bound for the process, with the member pastedBy names", async () => {
  const member = "44444444-4444-4444-8444-444444444444";
  const seen: unknown[] = [];
  bindSnippetImporter(async (input, c) => {
    seen.push([input.text, c.workspaceId, pasterOf(c)]);
    return { importId: "00000000-0000-4000-8000-000000000009", duplicate: true };
  });
  try {
    const r = await importSnippet({ text: "Priya: Please send the price list." }, pastedBy(ctx, member));
    assert.equal(r.importId, "00000000-0000-4000-8000-000000000009");
    assert.equal(isDuplicateSnippet(r), true);
    assert.deepEqual(seen, [["Priya: Please send the price list.", ctx.workspaceId, member]]);
    assert.equal(pasterOf(pastedBy(ctx, "not a member id")), null, "only a member id is carried");
    assert.equal(MAX_SNIPPET_BYTES, 20 * 1024);
  } finally {
    bindSnippetImporter(null);
  }
});

test("the reminder contract is built (W1-D1): unwired, it asks for configureReminders instead of throwing NotBuilt", async () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["scheduleReminder", () => scheduleReminder({ personId: "p", dueOn: "2026-12-10", kind: "follow_up" }, ctx)],
    ["listReminders", () => listReminders({}, ctx)],
    ["snooze", () => snooze("r", "2026-12-11", ctx)],
    ["done", () => done("r", ctx)],
  ];
  for (const [name, call] of calls) await assert.rejects(call, RemindersNotConfigured, name);
});

test("ownIdentifiers and goLiveStatus are built (W2-J5, W2-J6): unwired they ask for configureOwnWorkspace, wired they read its store", async () => {
  configureOwnWorkspace(null);
  await assert.rejects(ownIdentifiers(ctx.workspaceId), OwnWorkspaceNotConfigured);
  await assert.rejects(goLiveStatus(ctx.workspaceId), OwnWorkspaceNotConfigured);
  const seen: string[] = [];
  configureOwnWorkspace(async () => ({
    ownIdentifiers: async (ws) => {
      seen.push(`own:${ws}`);
      return { phones: ["+919999901001"], emails: ["sales@example.com"], gstins: ["27AAAAA0000A1Z5"], skus: ["KIT-500"] };
    },
    goLiveFacts: async (ws) => {
      seen.push(`facts:${ws}`);
      return { sandbox: true, demo: false, liveSince: null, grievanceContactSet: true, planCode: null };
    },
  }));
  try {
    assert.deepEqual(await ownIdentifiers(ctx.workspaceId), { phones: ["+919999901001"], emails: ["sales@example.com"], gstins: ["27AAAAA0000A1Z5"], skus: ["KIT-500"] });
    const s = await goLiveStatus(ctx.workspaceId);
    assert.deepEqual([s.live, s.liveSince], [false, null]);
    assert.deepEqual(s.checks.map((c) => [c.id, c.ok]), [["grievance_contact", true], ["plan", false], ["owner_mfa", true], ["domain", true]]);
    assert.deepEqual(seen, [`own:${ctx.workspaceId}`, `facts:${ctx.workspaceId}`]);
  } finally {
    configureOwnWorkspace(null);
  }
});

test("verificationKeyBundle is built (W2-I2): unwired it asks for configureKeyBundle; wired it reads the context's workspace", async () => {
  await assert.rejects(verificationKeyBundle(ctx), KeyBundleNotConfigured);
  const seen: string[] = [];
  const bundle = { keyId: "k1", publicKey: "A".repeat(43), checkpoints: [{ seq: 2, headHash: "ab".repeat(32), signedAt: "2026-12-01T09:00:00.000Z" }] };
  configureKeyBundle(() => async (c) => {
    seen.push(c.workspaceId);
    return bundle;
  });
  try {
    assert.deepEqual(await verificationKeyBundle(ctx), bundle);
    assert.deepEqual(seen, [ctx.workspaceId]);
  } finally {
    configureKeyBundle(null);
  }
});

test("the shared vocabularies match the design", () => {
  assert.deepEqual([...DRAFT_ORIGINS], ["manual", "expo", "visitor_qr", "guardian", "revival", "campaign", "demo"]);
  assert.deepEqual([...EXCLUSION_REASONS], ["no_basis", "withdrawn", "minor", "no_channel", "clear_no"]);
});

test("a budget refusal is typed and has plain words for each limit (CR2-R2.9)", () => {
  const r = { kind: "budget_refusal", limit: "plan_month", resetsAt: new Date("2027-01-01T00:00:00Z") } as const;
  assert.equal(isBudgetRefusal(r), true);
  assert.equal(isBudgetRefusal(true), false);
  assert.equal(budgetRefusalWords(r, "1 January"), "Your plan's AI tokens for this month are used up. They reset on 1 January.");
  assert.match(budgetRefusalWords({ limit: "daily" }, "4 December"), /^Today's AI budget for this site is used up/);
});

test("the placeholder account mail sender refuses until the owner sets one up (D1)", async () => {
  assert.equal(PLACEHOLDER_ACCOUNT_MAIL.kind, "placeholder");
  await assert.rejects(PLACEHOLDER_ACCOUNT_MAIL.send({ kind: "password_reset", to: "a@example.com", subject: "s", text: "t" }), AccountMailNotSetUp);
});

test("sendAccountMail is built (W2-A6): unwired it sends through the placeholder, wired it sends through the configured port", async () => {
  const mail = { kind: "password_reset", to: "a@example.com", subject: "s", text: "t" } as const;
  configureAccountMail(null);
  await assert.rejects(sendAccountMail(mail), (e: unknown) => e instanceof AccountMailNotSetUp && !(e instanceof NotBuilt));
  const sent: unknown[] = [];
  configureAccountMail({ kind: "simulator", send: async (m) => void sent.push(m) });
  try {
    await sendAccountMail(mail);
    assert.deepEqual(sent, [mail]);
  } finally {
    configureAccountMail(null);
  }
});

test("AppPage keeps the V1 wrap and the legacy flow class (CR2-R6.1)", () => {
  assert.equal(appPageClass(), "ap-wrap app-page ap-page");
  assert.equal(appPageClass("review-page"), "ap-wrap app-page ap-page review-page");
});

test("createPersonManual is built (W2-C4): unwired it asks for configureManualPeople; wired it calls the service with the member enteredBy names", async () => {
  await assert.rejects(createPersonManual({ name: "Asha Test", consentMethod: "ask_via_qr" }, ctx), ManualPeopleNotConfigured);
  const member = "44444444-4444-4444-8444-444444444444";
  const seen: unknown[] = [];
  configureManualPeople(() => async (input, c) => {
    seen.push([input.name, input.consentMethod, c.workspaceId, entererOf(c)]);
    return { personId: "00000000-0000-7000-8000-000000000010", matched: { id: "00000000-0000-7000-8000-000000000011", name: "Asha Rao" } };
  });
  try {
    const r = await createPersonManual({ name: "Asha Test", phone: "+91 99999 01234", consentMethod: "card_given" }, enteredBy(ctx, member));
    assert.equal(r.personId, "00000000-0000-7000-8000-000000000010");
    assert.deepEqual(r.matched, { id: "00000000-0000-7000-8000-000000000011", name: "Asha Rao" });
    assert.deepEqual(seen, [["Asha Test", "card_given", ctx.workspaceId, member]]);
    assert.equal(entererOf(enteredBy(ctx, "not a member id")), null, "only a member id is carried");
  } finally {
    configureManualPeople(null);
  }
});
