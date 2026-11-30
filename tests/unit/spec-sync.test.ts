import { test } from "node:test";
import assert from "node:assert/strict";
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
