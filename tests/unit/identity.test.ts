import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createIdentityResolver,
  createInMemoryIdentityStore,
  isRoleEmail,
  normaliseEmail,
  normalisePhone,
  type SourceItem,
} from "../../src/modules/identity/index.ts";
import { CTX } from "./consent-fakes.ts";

function setup() {
  const store = createInMemoryIdentityStore();
  return { store, resolver: createIdentityResolver({ store }) };
}

test("normalisePhone gives E.164 and rejects junk (AC-R8.6)", () => {
  assert.equal(normalisePhone("98765 43210"), "+919876543210");
  assert.equal(normalisePhone("09876543210"), "+919876543210");
  assert.equal(normalisePhone("+91 (98765) 43-210"), "+919876543210");
  assert.equal(normalisePhone("919876543210"), "+919876543210");
  assert.equal(normalisePhone("0044 20 7946 0958"), "+442079460958");
  assert.equal(normalisePhone("+44 20 7946 0958"), "+442079460958");
  assert.equal(normalisePhone("12345"), null);
  assert.equal(normalisePhone("call me"), null);
  assert.equal(normalisePhone(null), null);
});

test("normaliseEmail lower-cases and trims; role addresses are detected", () => {
  assert.equal(normaliseEmail("  Asha@Example.COM "), "asha@example.com");
  assert.equal(normaliseEmail("not an email"), null);
  for (const l of ["info", "sales", "admin", "office", "contact", "hello", "support"]) assert.ok(isRoleEmail(`${l}@x.com`));
  assert.ok(!isRoleEmail("asha@x.com"));
});

test("a shared normalised email auto-merges and records a Merge with a snapshot (AC-R8.1)", async () => {
  const { resolver } = setup();
  const r = await resolver.resolve(
    [
      { id: "s2", name: "A. Rao", email: "ASHA@example.com", facts: [{ kind: "role", value: "Dean" }] },
      { id: "s1", name: "Asha Rao", email: "asha@example.com", phone: "9876543210" },
    ],
    CTX,
  );
  assert.equal(r.people.length, 1);
  assert.equal(r.people[0].id, "p_s1");
  assert.deepEqual(r.people[0].sourceItemIds, ["s1", "s2"]);
  assert.deepEqual(r.people[0].facts, [{ kind: "role", value: "Dean" }]);
  assert.equal(r.merges.length, 1);
  assert.equal(r.merges[0].rule, "shared_email");
  assert.equal(r.merges[0].snapshot.merged.id, "p_s2");
});

test("a shared phone in different formats auto-merges (AC-R8.1, AC-R8.6)", async () => {
  const { resolver } = setup();
  const r = await resolver.resolve([{ id: "a", name: "Ravi", phone: "+91 98765 43210" }, { id: "b", name: "Ravi K", phone: "09876543210" }], CTX);
  assert.equal(r.people.length, 1);
  assert.equal(r.merges[0].rule, "shared_phone");
  assert.equal(r.merges[0].value, "+919876543210");
});

test("name and organisation alone propose, never merge (AC-R8.2)", async () => {
  const { resolver } = setup();
  const r = await resolver.resolve(
    [
      { id: "a", name: "Meera  Nair", organisation: "Lotus School", email: "m1@x.com" },
      { id: "b", name: "meera nair", organisation: "LOTUS school", email: "m2@x.com" },
      { id: "c", name: "Meera Nair", organisation: "Other Co", email: "m3@x.com" },
    ],
    CTX,
  );
  assert.equal(r.people.length, 3);
  assert.equal(r.merges.length, 0);
  assert.equal(r.proposals.length, 1);
  assert.equal(r.proposals[0].rule, "name_organisation");
  assert.deepEqual(r.proposals[0].personIds, ["p_a", "p_b"]);
});

test("a role address proposes instead of merging (AC-R8.5)", async () => {
  const { resolver } = setup();
  const r = await resolver.resolve(
    [{ id: "a", name: "Ann", email: "info@firm.com" }, { id: "b", name: "Bob", email: "INFO@firm.com" }],
    CTX,
  );
  assert.equal(r.people.length, 2);
  assert.equal(r.merges.length, 0);
  assert.deepEqual(r.proposals.map((p) => p.rule), ["role_email"]);
});

test("a phone held by 3 different names proposes; 2 names still merge (AC-R8.5)", async () => {
  const { resolver } = setup();
  const three = await resolver.resolve(
    [1, 2, 3].map((n) => ({ id: `s${n}`, name: `Person ${n}`, phone: "9876543210" })),
    CTX,
  );
  assert.equal(three.people.length, 3);
  assert.equal(three.merges.length, 0);
  assert.equal(three.proposals.length, 3);
  assert.ok(three.proposals.every((p) => p.rule === "shared_phone_many_names"));
  const two = await resolver.resolve([1, 2].map((n) => ({ id: `s${n}`, name: `Person ${n}`, phone: "9876543210" })), CTX);
  assert.equal(two.people.length, 1);
});

test("candidate pairs follow a stable order: lowest source item id survives", async () => {
  const { resolver } = setup();
  const items: SourceItem[] = [
    { id: "z", email: "q@x.com" },
    { id: "m", email: "q@x.com", phone: "9876543210" },
    { id: "c", phone: "9876543210" },
  ];
  const r = await resolver.resolve(items, CTX);
  assert.deepEqual(r.people.map((p) => p.id), ["p_c"]);
  assert.deepEqual(r.merges.map((m) => m.seq), [1, 2]);
});

test("undoMerge restores both people and their Facts exactly (AC-R8.3)", async () => {
  const { resolver, store } = setup();
  const items: SourceItem[] = [
    { id: "s1", name: "Asha", email: "asha@example.com", facts: [{ kind: "role", value: "Dean" }] },
    { id: "s2", name: "A. Rao", email: "asha@example.com", phone: "9876543210", facts: [{ kind: "city", value: "Pune" }] },
    { id: "s3", name: "Other", email: "o@example.com" },
  ];
  // Each item resolved alone gives the people as they were before any merge.
  const unmerged = [];
  for (const it of items) unmerged.push(...(await setup().resolver.resolve([it], CTX)).people);

  const merged = await resolver.resolve(items, CTX);
  assert.equal(merged.people.length, 2);
  const mergeId = merged.merges[0].id;
  await resolver.undoMerge(mergeId, CTX);
  const after = await store.load(CTX.workspaceId);
  assert.deepEqual(after.people, unmerged);
  assert.equal(after.merges[0].status, "undone");
  await assert.rejects(resolver.undoMerge(mergeId, CTX), /already undone/);
  await assert.rejects(resolver.undoMerge("nope", CTX), /not found/);
});

test("undo is refused while a later merge changed the same person", async () => {
  const { resolver } = setup();
  const r = await resolver.resolve(
    [{ id: "a", email: "x@x.com" }, { id: "b", email: "x@x.com", phone: "9876543210" }, { id: "c", phone: "9876543210" }],
    CTX,
  );
  assert.equal(r.merges.length, 2);
  await assert.rejects(resolver.undoMerge(r.merges[0].id, CTX), /Undo merge_p_\w+ first/);
  await resolver.undoMerge(r.merges[1].id, CTX);
  await resolver.undoMerge(r.merges[0].id, CTX);
});

test("resolve keeps an undone merge undone on the next run", async () => {
  const { resolver, store } = setup();
  const items: SourceItem[] = [
    { id: "s1", name: "Asha", email: "asha@example.com" },
    { id: "s2", name: "A. Rao", email: "asha@example.com" },
  ];
  const first = await resolver.resolve(items, CTX);
  await resolver.undoMerge(first.merges[0].id, CTX);
  const again = await resolver.resolve(items, CTX);
  assert.equal(again.people.length, 2);
  assert.deepEqual(again.merges.map((m) => m.status), ["undone"]);
  assert.deepEqual((await store.load(CTX.workspaceId)).people, again.people);
});

test("a third person cannot bring an undone pair back together", async () => {
  const { resolver } = setup();
  const ab: SourceItem[] = [
    { id: "b", email: "x@example.com" },
    { id: "c", email: "x@example.com" },
  ];
  const first = await resolver.resolve(ab, CTX);
  await resolver.undoMerge(first.merges[0].id, CTX);
  // A has the lowest id and links to B by phone and to C by email.
  const items: SourceItem[] = [{ id: "b", email: "x@example.com", phone: "9876543210" }, { id: "c", email: "y@example.com" }, { id: "a", email: "y@example.com", phone: "9876543210" }];
  const again = await resolver.resolve(items, CTX);
  const together = again.people.some((p) => p.sourceItemIds.includes("b") && p.sourceItemIds.includes("c"));
  assert.equal(together, false);
  assert.equal(again.people.length, 2);
});

test("an undone pair stays apart when the third person's cluster already holds a merge", async () => {
  const { resolver } = setup();
  const first = await resolver.resolve([{ id: "b", email: "x@example.com" }, { id: "c", email: "x@example.com" }], CTX);
  await resolver.undoMerge(first.merges[0].id, CTX);
  const items: SourceItem[] = [
    { id: "a", phone: "9876543210", email: "z@example.com" },
    { id: "b", phone: "9876543210" },
    { id: "d", email: "z@example.com" },
    { id: "c", email: "x@example.com", phone: "9123456780" },
    { id: "e", phone: "9123456780", email: "x@example.com" },
  ];
  const again = await resolver.resolve(items, CTX);
  assert.equal(again.people.some((p) => p.sourceItemIds.includes("b") && p.sourceItemIds.includes("c")), false);
});
