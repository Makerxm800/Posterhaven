import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const PH = require("../src/core.js");
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("Posterhaven Sans is the whole-app default, first in the list", () => {
  assert.equal(PH.DEFAULT_APP_FONT, "Posterhaven Sans");
  assert.equal(PH.FONTS[0], "Posterhaven Sans", "picker lists it first");
  assert.equal(PH.normalizeSettings(null).appFont, "Posterhaven Sans");
  assert.equal(PH.DEFAULT_SETTINGS.appFont, "Posterhaven Sans");
  // New text layers default to it too, not another app's font.
  assert.equal(PH.textLayer("Hi", 0, 0, 100).font, "Posterhaven Sans");
  // Stylesheet default matches (no flash of the old font at startup).
  assert.ok(read("../src/styles.css").includes("--app-font:'Posterhaven Sans'"));
  assert.ok(!read("../src/styles.css").includes("Plus Jakarta"));
  assert.ok(read("../src/index.html").includes("posterhaven-sans-400.woff2"));
});

test("saved Plus Jakarta default migrates; explicit picks are kept", () => {
  // Old saved default (no explicit-pick marker) -> Posterhaven Sans.
  assert.equal(PH.normalizeSettings({ appFont: "Plus Jakarta Sans" }).appFont,
    "Posterhaven Sans");
  // Explicitly picking Plus Jakarta now sticks across restarts.
  const picked = PH.normalizeSettings({ appFont: "Plus Jakarta Sans", appFontPicked: true });
  assert.equal(picked.appFont, "Plus Jakarta Sans");
  assert.equal(PH.normalizeSettings(JSON.parse(JSON.stringify(picked))).appFont,
    "Plus Jakarta Sans");
  // Any other saved font was a deliberate choice: kept as-is.
  for (const f of ["Inter", "Caveat", "My Uploaded Font"])
    assert.equal(PH.normalizeSettings({ appFont: f }).appFont, f);
  // Corrupt values fall back to Posterhaven Sans, never Jakarta.
  assert.equal(PH.normalizeSettings({ appFont: "" }).appFont, "Posterhaven Sans");
  assert.equal(PH.normalizeSettings({ appFont: 42 }).appFont, "Posterhaven Sans");
});

test("every picker font has real bundled files for its real weights", () => {
  assert.equal(PH.FONTS.length, 19, "honest count (README/About use this)");
  assert.equal(new Set(PH.FONTS).size, PH.FONTS.length, "no duplicates");
  const css = read("../src/fonts.css");
  const hashes = new Set();
  for (const f of PH.FONTS) {
    for (const w of PH.fontWeights(f)) {
      const rel = `../src/fonts/${PH.fontSlug(f)}-${w}.woff2`;
      assert.ok(existsSync(new URL(rel, import.meta.url)), `${f} ${w} file`);
      const buf = readFileSync(new URL(rel, import.meta.url));
      assert.equal(buf.subarray(0, 4).toString(), "wOF2", `${f} ${w} is woff2`);
      assert.ok(buf.length > 4000, `${f} ${w} not empty`);
      hashes.add(buf.length + ":" + buf[100] + ":" + buf[1000]);
      // fonts.css declares exactly this family/weight/file.
      assert.ok(css.includes(
        `font-family:'${f}';src:url('fonts/${PH.fontSlug(f)}-${w}.woff2')`),
        `${f} ${w} in fonts.css`);
      assert.ok(css.includes(`font-weight:${w}`), `${f} weight ${w} declared`);
    }
  }
  assert.ok(hashes.size >= 30, "font files are distinct, not copies");
  // Posterhaven Sans ships real UI weights, incl. 600/800 the UI uses.
  assert.deepEqual(PH.fontWeights("Posterhaven Sans"), [400, 500, 600, 700, 800]);
  // Single-weight fonts are declared honestly (bold = made bold).
  for (const f of ["Anton", "Bebas Neue", "Pacifico"])
    assert.deepEqual(PH.fontWeights(f), [400], f);
});

test("no Plus Jakarta default anywhere in app code; credit is plain", () => {
  const app = read("../src/app.js");
  // Only the old-vs-new comparison panel may name it; never as a
  // default, canvas font, or fallback.
  assert.ok(!/ctx\.font[^\n]*Plus Jakarta/.test(app), "canvas text uses Posterhaven Sans");
  assert.ok(!/appFont\s*=\s*"Plus Jakarta/.test(app), "no Jakarta app-font default");
  assert.ok(app.includes("Old — Plus Jakarta Sans"), "comparison panel labels the old font");
  assert.ok(app.includes("customized version of Bricolage Grotesque"), "About credit");
  assert.ok(app.includes("not an original typeface"), "never called original");
  assert.ok(app.includes("appFontPicked = true"), "picker records explicit pick");
  assert.ok(app.includes("document.fonts.load"), "export loads fonts for real");
  const readme = read("../README.md");
  assert.ok(readme.includes("19 bundled open-license fonts"), "README count honest");
  assert.ok(readme.includes("Bricolage Grotesque"), "README credit");
  // Templates only use bundled fonts, and none defaults to Jakarta.
  for (const t of PH.TEMPLATES) for (const l of t.pages[0].layers)
    if (l.type === "text") {
      assert.ok(PH.FONTS.includes(l.font), t.id + " " + l.font);
      assert.notEqual(l.font, "Plus Jakarta Sans", t.id);
    }
});

test("all frontend JS parses (a syntax error blanks the whole app)", () => {
  for (const f of ["app.js", "core.js", "vip.js", "prepaint.js"])
    assert.doesNotThrow(() => new Function(read("../src/" + f)), f);
});
