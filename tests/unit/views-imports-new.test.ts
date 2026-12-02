import { test } from "node:test";
import assert from "node:assert/strict";
import { importErrorText, importsNewView, limitLabel } from "../../src/views/imports-new.ts";
import { RESPONSIBILITY_NOTICE, SIZE_LIMITS } from "../../src/modules/upload/index.ts";

test("every upload kind is listed with the limit the Upload_Service enforces", () => {
  const v = importsNewView({ grievanceContact: "a@b.in" });
  assert.deepEqual(v.kinds.map((k) => k.kind), ["whatsapp", "mbox", "image"]);
  assert.equal(v.kinds[1].limit, "Up to 200 MB");
  assert.equal(v.kinds[2].limit, "Up to 10 MB");
  assert.equal(v.kinds[0].limit, `Up to ${limitLabel(SIZE_LIMITS.whatsapp)}`);
});

test("the responsibility notice is shown and the page says the file itself is not kept (AC-R29.5a, AC-R29.8)", () => {
  const v = importsNewView({ grievanceContact: "a@b.in" });
  assert.equal(v.notice, RESPONSIBILITY_NOTICE);
  assert.match(v.availability, /the file itself is not kept/);
  assert.equal(v.back.href, "/imports");
  assert.deepEqual(v.kinds.filter((k) => k.uploadHere).map((k) => k.kind), ["whatsapp", "mbox"]);
});

test("error codes map to fixed sentences and unknown codes show nothing", () => {
  assert.match(importErrorText("zip_path_traversal") ?? "", /outside its own folder/);
  assert.equal(importErrorText("<script>"), null);
  assert.equal(importErrorText("toString"), null);
  assert.equal(importErrorText(undefined), null);
});

test("imports cannot start without a grievance contact", () => {
  const blocked = importsNewView({ grievanceContact: " " });
  assert.equal(blocked.blocked?.href, "/admin?tab=workspace");
  assert.equal(importsNewView(null).blocked !== null, true);
  assert.equal(importsNewView({ grievanceContact: "a@b.in" }).blocked, null);
});
