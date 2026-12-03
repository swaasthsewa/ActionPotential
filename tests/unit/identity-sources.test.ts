// Identity across sources (golden path): AC-R8.1, AC-R8.2, AC-R8.4, AC-R46.4, AC-R46.5, AC-R46.12 (0 duplicate people), AC-R7.1.
// The same counterpart across the windows of one chat is one person; a person met by email or phone in another source joins an
// anchor (a person made outside identity resolution) and the anchor keeps its id; a person only named in someone else's message
// is a mention, joined on a shared number and otherwise only proposed (same_name), never merged on the name alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyReviewedMerge, createIdentityResolver, createInMemoryIdentityStore, type SourceItem } from "../../src/modules/identity/index.ts";
import { identityItems, mentionItemId } from "../../src/modules/extract/pipeline/index.ts";
import { contactFacts, mentionRows, type ConversationItem } from "../../src/modules/imports/conversation.ts";
import { CTX } from "./consent-fakes.ts";

const ANCHOR = "0190a1b2-0000-7000-8000-000000000001";
const OTHER_ANCHOR = "0190a1b2-0000-7000-8000-000000000002";
const resolver = () => createIdentityResolver({ store: createInMemoryIdentityStore() });
const fact = (kind: string, value: string, quote: string, confidence: "high" | "medium" | "low" = "medium") => ({ kind, value, quote, confidence });

test("identityItems: the writer is the high-confidence person; a number on the line that names someone else is theirs", () => {
  const priyaLine = "[2026-11-01 10:00] Meera Kapoor: Priya Nair ka number +91 99999 01010 hai, wo Verma Schools mein nahi hain.";
  const items = identityItems(
    "w1",
    [
      fact("person", "Priya Nair", priyaLine),
      fact("person", "Meera Kapoor", "[2026-11-01 09:00] Meera Kapoor: Namaste", "high"),
      fact("phone", "+91 99999 01010", priyaLine),
      fact("email", "meera.kapoor@kapoor-school.example.com", "[2026-11-01 11:00] Meera Kapoor: Mera email meera.kapoor@kapoor-school.example.com hai"),
      fact("price", "Rs 9,200", "[2026-11-01 12:00] You: Rs 9,200"),
    ],
    "chat:imp1:Meera Kapoor",
  );
  assert.equal(items.length, 2);
  const [author, priya] = items;
  assert.deepEqual(
    { name: author!.name, email: author!.email, phone: author!.phone ?? null, conversation: author!.conversation, facts: author!.facts },
    { name: "Meera Kapoor", email: "meera.kapoor@kapoor-school.example.com", phone: null, conversation: "chat:imp1:Meera Kapoor", facts: [{ kind: "price", value: "Rs 9,200" }] },
  );
  assert.equal(priya!.id, mentionItemId("w1", "Priya Nair"));
  assert.equal(priya!.id, "w1~priya nair");
  assert.equal(priya!.mention, true);
  assert.equal(priya!.phone, "+91 99999 01010");
  assert.equal(priya!.conversation, "chat:imp1:Meera Kapoor~priya nair");
  assert.deepEqual(priya!.facts, [{ kind: "mentioned_in", value: priyaLine }]);
});

test("the windows of one chat are one person, and the counterpart's own address joins the mail thread (AC-R8.1)", async () => {
  const conv = "chat:imp1:Meera Kapoor";
  const items: SourceItem[] = [
    { id: "w1", name: "Meera Kapoor", conversation: conv, email: "Meera.Kapoor@kapoor-school.example.com" },
    { id: "w2", name: "Meera Kapoor", conversation: conv },
    { id: "w3", name: "Meera Kapoor", conversation: conv },
    { id: "m1", name: "Meera Kapoor", email: "meera.kapoor@kapoor-school.example.com" },
    // Another chat with the same name and no shared detail stays apart, and is proposed for review.
    { id: "x1", name: "Meera Kapoor", conversation: "chat:imp2:Meera Kapoor" },
  ];
  const r = await resolver().resolve(items, CTX);
  assert.equal(r.people.length, 2);
  const meera = r.people.find((p) => p.sourceItemIds.includes("w1"))!;
  assert.deepEqual(meera.sourceItemIds, ["m1", "w1", "w2", "w3"]);
  assert.deepEqual(new Set(r.merges.map((m) => m.rule)), new Set(["same_conversation", "shared_email"]));
  assert.deepEqual(r.proposals.map((p) => p.rule), ["same_name"]);
});

test("an anchor keeps its id and wins every merge; two anchors are never merged", async () => {
  const items: SourceItem[] = [
    { id: "0000", name: "Kabir Mehta", email: "kabir@mehta-stationers.example.com" },
    { id: `anchor:${ANCHOR}`, personId: ANCHOR, name: "Kabir Mehta", emails: ["kabir@mehta-stationers.example.com"], phones: ["+919999901040"] },
    { id: `anchor:${OTHER_ANCHOR}`, personId: OTHER_ANCHOR, name: "Kabir M", phones: ["+919999901040"] },
  ];
  const r = await resolver().resolve(items, CTX);
  const kabir = r.people.find((p) => p.id === ANCHOR)!;
  assert.deepEqual(kabir.sourceItemIds, ["0000", `anchor:${ANCHOR}`]);
  assert.ok(r.people.some((p) => p.id === OTHER_ANCHOR), "the second anchor stays its own person");
  assert.ok(r.merges.every((m) => m.survivorId === ANCHOR));
  assert.equal(r.proposals.length, 0, "two anchors are not proposed either");
});

test("a mention joins on a shared number; a mention by name only is proposed, never merged, and never listed (AC-R8.2)", async () => {
  const items: SourceItem[] = [
    { id: `anchor:${ANCHOR}`, personId: ANCHOR, name: "Priya Nair", emails: ["priya.nair@nair-books.example.com"], phones: ["+919999901010"] },
    { id: "w1~priya nair", name: "Priya Nair", mention: true, phone: "+91 99999 01010" },
    { id: "m5", name: "Sunita Verma", email: "sunita@verma-schools.example.com" },
    { id: "w1~sunita verma", name: "Sunita Verma", mention: true, organisation: "Verma Schools" },
    { id: "w1~rajiv menon", name: "Rajiv Menon", mention: true, organisation: "Menon Traders" },
    { id: "m6", name: "Rajiv Menon", organisation: "Kapoor Public School", email: "rajiv@kapoor-school.example.com" },
    { id: "w2~sunita verma", name: "Sunita Verma", mention: true },
  ];
  const r = await resolver().resolve(items, CTX);
  const priya = r.people.find((p) => p.id === ANCHOR)!;
  assert.deepEqual(priya.sourceItemIds, [`anchor:${ANCHOR}`, "w1~priya nair"]);
  assert.equal(priya.mentionOnly, undefined);
  const mentions = r.people.filter((p) => p.mentionOnly);
  assert.deepEqual(mentions.map((p) => p.id).sort(), ["p_w1~rajiv menon", "p_w1~sunita verma", "p_w2~sunita verma"]);
  // Sunita: each mention is asked about against the listed Sunita, not against each other. Rajiv: two organisations, no question.
  assert.deepEqual(
    r.proposals.map((p) => [p.rule, ...p.personIds]),
    [
      ["same_name", "p_m5", "p_w1~sunita verma"],
      ["same_name", "p_m5", "p_w2~sunita verma"],
    ],
  );
  assert.ok(!r.merges.some((m) => m.rule === "reviewed"));
});

test("a reviewer's merge of a mention keeps the listed person as the survivor", async () => {
  const r = await resolver().resolve(
    [
      { id: "zz", name: "Sunita Verma", email: "sunita@verma-schools.example.com" },
      { id: "aa~sunita verma", name: "Sunita Verma", mention: true },
    ],
    CTX,
  );
  const out = applyReviewedMerge(r, r.proposals[0]!.id, "2026-12-01T00:00:00.000Z")!;
  assert.equal(out.merge.survivorId, "p_zz");
  assert.equal(out.state.people.length, 1);
  assert.equal(out.state.people[0]!.mentionOnly, undefined);
});

test("the same people whatever the order of items, with anchors, conversations and mentions (AC-R8.4)", async () => {
  const items: SourceItem[] = [
    { id: `anchor:${ANCHOR}`, personId: ANCHOR, name: "Meera Kapoor", emails: ["meera.kapoor@kapoor-school.example.com"] },
    { id: "w1", name: "Meera Kapoor", conversation: "c" },
    { id: "w2", name: "Meera Kapoor", conversation: "c", email: "meera.kapoor@kapoor-school.example.com" },
    { id: "w2~priya nair", name: "Priya Nair", mention: true, phone: "+919999901010", conversation: "c~priya nair" },
    { id: "w3~priya nair", name: "Priya Nair", mention: true, conversation: "c~priya nair" },
    { id: "m1", name: "Priya Nair", phone: "+91 99999 01010" },
  ];
  const shape = (s: Awaited<ReturnType<ReturnType<typeof resolver>["resolve"]>>) => s.people.map((p) => [p.id, p.sourceItemIds.join(","), p.mentionOnly ?? false]);
  const a = shape(await resolver().resolve(items, CTX));
  const b = shape(await resolver().resolve([...items].reverse(), CTX));
  assert.deepEqual(a, b);
  assert.deepEqual(a, [
    [ANCHOR, `anchor:${ANCHOR},w1,w2`, false],
    ["p_m1", "m1,w2~priya nair,w3~priya nair", false],
  ]);
});

test("contactFacts reads addresses and numbers the other side writes in a chat, and never the user's own lines", () => {
  const text = [
    "[2026-11-01 09:00] Meera Kapoor: Namaste",
    "[2026-11-01 09:05] You: Mera number +91 99999 01999 hai",
    "[2026-11-01 09:10] Meera Kapoor: Mera email Meera.Kapoor@kapoor-school.example.com hai",
    "[2026-11-01 09:20] Meera Kapoor: Priya Nair ka number +91 99999 01010 hai, rate Rs 48,500 tha.",
  ].join("\n");
  assert.deepEqual(contactFacts({ id: "w1", text }), [
    { kind: "email", value: "Meera.Kapoor@kapoor-school.example.com", quote: "[2026-11-01 09:10] Meera Kapoor: Mera email Meera.Kapoor@kapoor-school.example.com hai", confidence: "medium" },
    { kind: "phone", value: "+91 99999 01010", quote: "[2026-11-01 09:20] Meera Kapoor: Priya Nair ka number +91 99999 01010 hai, rate Rs 48,500 tha.", confidence: "medium" },
  ]);
  // A chat whose contact is saved by number still gives that number from the sender line.
  assert.deepEqual(contactFacts({ id: "w2", text: "[2026-11-01 09:00] +91 99999 04321: Hello" }), [
    { kind: "phone", value: "+91 99999 04321", quote: "[2026-11-01 09:00] +91 99999 04321: Hello", confidence: "high" },
  ]);
});

test("mentionRows: one Timeline row per message that names the person, kept once across overlapping windows (AC-R46.5)", () => {
  const ws = "11111111-1111-4111-8111-111111111111";
  const line = "[2026-11-01 09:20] Meera Kapoor: Priya Nair ka number +91 99999 01010 hai";
  const items: ConversationItem[] = [
    { id: "a1", uuid: "00000000-0000-4000-8000-0000000000a1", kind: "chat_window", occurredAt: null, authorLabel: "Meera Kapoor", text: `[2026-11-01 09:00] Meera Kapoor: Namaste\n${line}` },
    { id: "a2", uuid: "00000000-0000-4000-8000-0000000000a2", kind: "chat_window", occurredAt: null, authorLabel: "Meera Kapoor", text: `${line}\n[2026-11-01 09:30] You: Theek hai` },
  ];
  const state = {
    people: [{ id: ANCHOR, name: "Priya Nair", organisation: null, emails: [], phones: ["+919999901010"], facts: [], sourceItemIds: [`anchor:${ANCHOR}`, "a1~priya nair", "a2~priya nair"] }],
    merges: [],
    proposals: [],
  };
  const rows = mentionRows(ws, "imp1", items, state);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    { personId: rows[0]!.personId, channel: rows[0]!.channel, direction: rows[0]!.direction, occurredAt: rows[0]!.occurredAt, clearNo: rows[0]!.clearNo },
    { personId: ANCHOR, channel: "whatsapp", direction: "mention", occurredAt: "2026-11-01T03:50:00.000Z", clearNo: null }, // 09:20 IST (CR2-R14.1)
  );
  assert.match(rows[0]!.summary, /^Priya Nair ka number/);
});
