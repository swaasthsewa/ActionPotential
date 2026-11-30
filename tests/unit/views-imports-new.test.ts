import { test } from "node:test";
import assert from "node:assert/strict";
import { importsNewView, limitLabel } from "../../src/views/imports-new.ts";
import { RESPONSIBILITY_NOTICE, SIZE_LIMITS } from "../../src/modules/upload/index.ts";

test("every upload kind is listed with the limit the Upload_Service enforces", () => {
  const v = importsNewView();
  assert.deepEqual(v.kinds.map((k) => k.kind), ["whatsapp", "mbox", "image"]);
  assert.equal(v.kinds[1].limit, "Up to 200 MB");
  assert.equal(v.kinds[2].limit, "Up to 10 MB");
  assert.equal(v.kinds[0].limit, `Up to ${limitLabel(SIZE_LIMITS.whatsapp)}`);
});

test("the responsibility notice is shown and the page does not claim an upload works", () => {
  const v = importsNewView();
  assert.equal(v.notice, RESPONSIBILITY_NOTICE);
  assert.match(v.availability, /not switched on/);
  assert.equal(v.back.href, "/imports");
});
