import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLicences, depsFromLock, licenceAllowed } from "../../scripts/check-licences.ts";

for (const l of ["AGPL-3.0-only", "GPL-3.0", "LGPL-2.1", "SSPL-1.0", "BUSL-1.1", "MIT AND Commons Clause", "UNLICENSED", "Proprietary", "", undefined, "SEE LICENSE IN x"]) {
  test(`banned licence fails: ${String(l)}`, () => {
    assert.equal(licenceAllowed(l), false);
  });
}

for (const l of ["MIT", "Apache-2.0", "ISC", "BSD-3-Clause", "(MIT OR GPL-3.0)", "0BSD"]) {
  test(`allowed licence passes: ${l}`, () => {
    assert.equal(licenceAllowed(l), true);
  });
}

test("checkLicences returns only offenders", () => {
  const bad = checkLicences([{ name: "a", license: "MIT" }, { name: "b", license: "GPL-3.0" }, { name: "c" }]);
  assert.deepEqual(bad.map((d) => d.name), ["b", "c"]);
});

test("depsFromLock reads package-lock shape", () => {
  const deps = depsFromLock({ packages: { "": {}, "node_modules/x": { license: "MIT" }, "node_modules/a/node_modules/y": {} } });
  assert.deepEqual(deps, [{ name: "x", license: "MIT" }, { name: "y", license: undefined }]);
});

test("only the optional sharp platform and libvips binaries are exempt from the LGPL ban", () => {
  const lgpl = "Apache-2.0 AND LGPL-3.0-or-later";
  const exempt = ["@img/sharp-libvips-linux-x64", "@img/sharp-libvips-linuxmusl-arm64", "@img/sharp-linux-x64", "@img/sharp-darwin-arm64", "@img/sharp-win32-x64", "@img/sharp-win32-arm64", "@img/sharp-win32-ia32", "@img/sharp-wasm32"];
  assert.deepEqual(checkLicences(exempt.map((name) => ({ name, license: lgpl }))), []);
  const bad = checkLicences(["@img/sharp", "@img/sharp-other-x64", "@img/sharp-win32-x64-extra", "libvips-other", "sharp-linux-x64"].map((name) => ({ name, license: "LGPL-3.0-or-later" })));
  assert.deepEqual(bad.map((d) => d.name), ["@img/sharp", "@img/sharp-other-x64", "@img/sharp-win32-x64-extra", "libvips-other", "sharp-linux-x64"]);
});
