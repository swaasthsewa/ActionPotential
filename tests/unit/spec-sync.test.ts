import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { definedIds, format, report, taskCitations } from "../../scripts/spec-sync.ts";

const requirements = `
1. [GP] (P0) **AC-R1.1** THE X SHALL y.
2. [GP] (P0) **AC-R1.2** THE X SHALL y.
3. [GP] (P0) **AC-R2.1a** THE X SHALL y.
`;
const tasks = `
- [ ] 1. [GP] Parent
  - [ ] 1.1 [GP] Child
    - _Requirements: AC-R1.1,
      AC-R2.1a_
    - _Depends on: none_
  - [x] 1.2 [GP] Other
    - _Requirements: AC-R1.1_
`;

test("definedIds reads bold ids only", () => {
  assert.deepEqual(definedIds(requirements + "see AC-R9.9"), ["AC-R1.1", "AC-R1.2", "AC-R2.1a"]);
});

test("taskCitations follows wrapped requirement lines", () => {
  assert.deepEqual(taskCitations(tasks), { "1.1": ["AC-R1.1", "AC-R2.1a"], "1.2": ["AC-R1.1"] });
});

test("report lists citing tasks, citing tests and uncovered requirements", () => {
  const r = report({
    requirements,
    tasks,
    tests: { "tests/unit/a.test.ts": "// AC-R1.1 holds", "tests/unit/b.test.ts": "// none" },
    changed: ["AC-R1.1", "AC-R1.2"],
  });
  assert.deepEqual(r.tasks, { "AC-R1.1": ["1.1", "1.2"], "AC-R1.2": [] });
  assert.deepEqual(r.tests, { "AC-R1.1": ["tests/unit/a.test.ts"], "AC-R1.2": [] });
  assert.deepEqual(r.uncovered, ["AC-R1.2"]);
  assert.match(format(r), /Requirements with no task \(1\): AC-R1\.2/);
});

test("taskCitations also reads Validates lines of property tasks, including wrapped ones", () => {
  const t = `
- [ ] 8.6 [GP] Property test
  - **Property 1: Tenant isolation (AC-P1)**
  - **Validates: Requirements AC-R1.3, AC-R25.7**
  - _Depends on: 8.3_
- [ ] 9.1 [GP] Other
  - **Validates: Requirements AC-R2.1a,
    AC-R1.2**
  - Done when: tests pass AC-R1.1
`;
  assert.deepEqual(taskCitations(t), { "8.6": ["AC-R1.3", "AC-R25.7"], "9.1": ["AC-R2.1a", "AC-R1.2"] });
});

// CR2-R4.2: the CR-01 and CR-02 ids and the CR-02 wave task headings are read too.
test("definedIds and taskCitations read CR1 and CR2 ids and W<n>- task headings", () => {
  const req = "1. **CR1-R50.1** THE X SHALL y.\n2. **CR2-R8.1** THE X SHALL y.\n| CR2-P3 | property |\n";
  assert.deepEqual(definedIds(req), ["CR1-R50.1", "CR2-R8.1"]);
  const t = [
    "- [ ] W1-A1 Rate limit answers 429",
    "  - _Requirements: CR2-R8.1, CR2-P3_",
    "- [x] W2-Z1 Wire new features",
    "  - _Requirements: CR2-R33.1,",
    "    CR1-R50.13_",
    "  - [ ] 51.1 Pending match",
    "    - _Requirements: CR1-R50.1_",
  ].join("\n");
  assert.deepEqual(taskCitations(t), { "W1-A1": ["CR2-R8.1", "CR2-P3"], "W2-Z1": ["CR2-R33.1", "CR1-R50.13"], "51.1": ["CR1-R50.1"] });
});

test("every CR-02 criterion is cited by a CR-02 task, and every CR-02 task cites one (CR2-R4.1)", () => {
  const req = readFileSync(".kiro/specs/action-potential-cr-02/requirements.md", "utf8");
  const tasks = readFileSync(".kiro/specs/action-potential-cr-02/tasks.md", "utf8");
  const r = report({ requirements: req, tasks, tests: {}, changed: [] });
  assert.deepEqual(r.uncovered, []);
  const cites = taskCitations(tasks);
  const ids = [...tasks.matchAll(/^- \[[ xX]\] (W\d-[A-Z]*\d+) /gm)].map((m) => m[1]);
  // The plan's 86 tasks are Waves 0 to 4; Waves 5 and 6 hold the pre-submission and pre-tag fixes (W5-01 and W6-01 on),
  // added one per fix.
  const fix = (id: string): boolean => id.startsWith("W5-") || id.startsWith("W6-");
  assert.equal(ids.filter((id) => !fix(id)).length, 86, "86 CR-02 tasks in Waves 0 to 4");
  assert.ok(ids.filter(fix).every((id) => /^W[56]-\d{2}$/.test(id)), "Wave 5 and 6 fixes are W5-01, W6-01 ...");
  assert.equal(new Set(ids).size, ids.length, "task ids are unique");
  for (const id of ids) assert.ok((cites[id] ?? []).some((c) => c.startsWith("CR2-")), `${id} cites a CR2 id`);
  assert.equal((tasks.match(/^- \[[ xX]\] W\d-[A-Z]*\d+ .* ▶ video$/gm) ?? []).length, 22, "22 tasks marked ▶ video");
});

test("a cited range of one requirement's criteria counts every criterion in it", () => {
  const t = "- [ ] 56.2 Sign-in\n  - _Requirements: CR1-R53.1 to CR1-R53.4, AC-R23.1 to AC-R23.3_\n";
  assert.deepEqual(taskCitations(t)["56.2"]?.sort(), ["AC-R23.1", "AC-R23.2", "AC-R23.3", "CR1-R53.1", "CR1-R53.2", "CR1-R53.3", "CR1-R53.4"]);
});
