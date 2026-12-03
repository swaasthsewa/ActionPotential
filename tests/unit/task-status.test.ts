// docs/task-status.md is generated from the three task lists (CR2-R4.3) (scripts/task-status.ts); this keeps the page in step with the ticks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CR01, CR02, ORIGINAL, parseTasks, renderStatus } from "../../scripts/task-status.ts";

test("parseTasks reads parents, sub-tasks and the open note first", () => {
  const md = [
    "- [x] 1. First task (backlog 3; only if time remains)",
    "  - [x] 1.1 Sub one",
    "    - Verified 2026-12-02: ok",
    "- [ ] 2. Second | task",
    "  - [x] 2.1 Sub",
    "  - [ ] 2.2 Sub",
    "    - Remaining: needs the owner",
    "    - Verified 2026-12-02: part",
  ].join("\n");
  const t = parseTasks(md);
  assert.equal(t.length, 2);
  assert.deepEqual([t[0].id, t[0].title, t[0].done, t[0].subs.length, t[0].note], ["1", "First task", true, 1, "Verified 2026-12-02: ok"]);
  assert.deepEqual([t[1].title, t[1].done, t[1].note], ["Second \\| task", false, "Remaining: needs the owner"]);
});

test("docs/task-status.md is exactly what scripts/task-status.ts writes (run npm run status)", () => {
  const expected = renderStatus(readFileSync(ORIGINAL, "utf8"), readFileSync(CR01, "utf8"), readFileSync(CR02, "utf8"));
  assert.equal(readFileSync("docs/task-status.md", "utf8"), expected);
});

test("parseTasks reads CR-02 wave ids as parent tasks", () => {
  const t = parseTasks(["- [x] W0-01 Baseline", "  - Done when CI is green", "- [ ] W2-Z1 Wire new features ▶ video"].join("\n"));
  assert.deepEqual(t.map((x) => [x.id, x.done]), [["W0-01", true], ["W2-Z1", false]]);
  assert.equal(t[0].note, "", "a Done-when line alone is not a status note");
});
