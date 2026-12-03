// People search tests. AC-R9.5, AC-R12.4a.
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchPeople, type PeopleSearchStore, type SearchablePerson } from "../../src/modules/people/search.ts";

const W = "11111111-1111-4111-8111-111111111111";
const p = (over: Partial<SearchablePerson>): SearchablePerson => ({ personId: "p1", status: "active", name: "Asha Rao", organisation: "Example Labs", events: ["Demo Day 2026"], tags: ["hot"], ...over });
const store = (...people: SearchablePerson[]): PeopleSearchStore => ({ people: async () => people });

test("finds by name, organisation, Event and tag, ignoring case and accents", async () => {
  const s = store(p({}), p({ personId: "p2", name: "José Mehta", organisation: null, events: [], tags: ["investor"] }));
  assert.deepEqual((await searchPeople(s, W, "asha"))[0], { status: "active", personId: "p1", name: "Asha Rao", organisation: "Example Labs", events: ["Demo Day 2026"], tags: ["hot"], matched: ["name"] });
  assert.deepEqual((await searchPeople(s, W, "LABS")).map((h) => (h as { matched: string[] }).matched), [["organisation"]]);
  assert.deepEqual((await searchPeople(s, W, "demo day")).map((h) => (h as { matched: string[] }).matched), [["event"]]);
  assert.deepEqual((await searchPeople(s, W, "investor")).map((h) => (h as { personId: string }).personId), ["p2"]);
  assert.equal((await searchPeople(s, W, "jose")).length, 1);
});

test("a withdrawn person is found but only the status is returned", async () => {
  for (const q of ["asha", "labs", "demo", "hot"]) {
    const hits = await searchPeople(store(p({ status: "withdrawn" })), W, q);
    assert.deepEqual(hits, [{ status: "withdrawn" }]);
    assert.deepEqual(Object.keys(hits[0]), ["status"]);
  }
  assert.deepEqual(await searchPeople(store(p({ status: "erased" })), W, "asha"), [{ status: "erased" }]);
});

test("empty or blank query returns nothing; no match returns nothing; hits are capped", async () => {
  assert.deepEqual(await searchPeople(store(p({})), W, "   "), []);
  assert.deepEqual(await searchPeople(store(p({})), W, "zzz"), []);
  const many = Array.from({ length: 80 }, (_, i) => p({ personId: `p${i}` }));
  assert.equal((await searchPeople(store(...many), W, "asha")).length, 50);
});

// CR-02 W3-E11 (CR2-R43.1): a name in Devanagari or Tamil is kept as written and found by its Latin form.
test("a Devanagari or Tamil name is found by its Latin transliteration, and is returned as written", async () => {
  const people: SearchablePerson[] = [
    { personId: "p-hi", status: "active", name: "रवि कुमार", organisation: null, events: [], tags: [] },
    { personId: "p-ta", status: "active", name: "முருகன்", organisation: null, events: [], tags: [] },
    { personId: "p-la", status: "active", name: "Priya Nair", organisation: null, events: [], tags: [] },
  ];
  const store = { people: async () => people };
  const names = async (q: string) => (await searchPeople(store, "w1", q)).map((h) => (h.status === "active" ? h.name : h.status));
  assert.deepEqual(await names("ravi"), ["रवि कुमार"]);
  assert.deepEqual(await names("Kumar"), ["रवि कुमार"]);
  assert.deepEqual(await names("murugan"), ["முருகன்"]);
  assert.deepEqual(await names("रवि"), ["रवि कुमार"]);
  assert.deepEqual(await names("priya"), ["Priya Nair"]);
  assert.deepEqual(await names("nair"), ["Priya Nair"]);
});
