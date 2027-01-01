import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const PH = require("../src/core.js");

test("at least 24 original editable templates across all categories", () => {
  assert.ok(PH.TEMPLATES.length >= 24, PH.TEMPLATES.length);
  for (const cat of ["thumbnail","sale","event","quote","social","presentation","invitation","music","gaming","business"]) {
    assert.ok(PH.TEMPLATES.some(t => t.category === cat), cat);
  }
  for (const t of PH.TEMPLATES) {
    assert.ok(t.pages[0].layers.length >= 3, t.id);
    assert.ok(t.pages[0].layers.every(l => ["text","shape","image"].includes(l.type)), t.id);
    assert.ok(t.pages[0].layers.some(l => l.type === "text"), t.id + " has editable text");
  }
  const ids = new Set(PH.TEMPLATES.map(t => t.id));
  assert.equal(ids.size, PH.TEMPLATES.length);
});

test("template search + category filter", () => {
  assert.ok(PH.searchTemplates("sale", "all").length >= 3);
  assert.ok(PH.searchTemplates("", "gaming").every(t => t.category === "gaming"));
  assert.equal(PH.searchTemplates("zzzznope", "all").length, 0);
  assert.equal(PH.searchTemplates("", "all").length, PH.TEMPLATES.length);
});

test("most popular is ranked; popular-for-you learns locally", () => {
  const pop = PH.mostPopularTemplates(8);
  assert.equal(pop.length, 8);
  for (let i = 1; i < pop.length; i++) assert.ok(pop[i-1].popularity >= pop[i].popularity);
  assert.equal(PH.popularForYou({}, 8).length, 0);
  const fy = PH.popularForYou({ "thumb-shock": { opens: 5, exports: 2, searches: 1 } }, 8);
  assert.equal(fy[0].id, "thumb-shock");
});

test("16+ bundled fonts, every file exists and differs", () => {
  assert.ok(PH.FONTS.length >= 16);
  const sizes = new Set();
  for (const f of PH.FONTS) {
    const p = new URL(`../src/fonts/${PH.fontSlug(f)}-400.woff2`, import.meta.url);
    assert.ok(existsSync(p), f);
    const buf = readFileSync(p);
    assert.ok(buf.length > 4000, f);
    assert.equal(buf.subarray(0, 4).toString(), "wOF2", f + " is real woff2");
    sizes.add(buf.length);
  }
  assert.ok(sizes.size >= 14, "fonts are distinct files");
  // templates only use bundled fonts
  for (const t of PH.TEMPLATES) for (const l of t.pages[0].layers)
    if (l.type === "text") assert.ok(PH.FONTS.includes(l.font), t.id + " " + l.font);
});

test("project create/duplicate/serialize/parse roundtrip", () => {
  const t = PH.TEMPLATES[0];
  const p = PH.createProject(null, t.w, t.h, t);
  assert.equal(p.templateId, t.id);
  assert.notEqual(p.pages[0].layers[0].id, t.pages[0].layers[0].id);
  const copy = PH.duplicateProject(p);
  assert.notEqual(copy.id, p.id);
  assert.match(copy.name, /copy/);
  const parsed = PH.parseProjectFile(PH.serializeProject(p));
  assert.equal(parsed.w, p.w);
  assert.equal(parsed.pages[0].layers.length, p.pages[0].layers.length);
  assert.throws(() => PH.parseProjectFile("not json"), /not a Posterhaven/);
  assert.throws(() => PH.parseProjectFile("{}"), /not a Posterhaven/);
});

test("magic resize scales layers and text", () => {
  const p = PH.createProject("x", 1280, 720, PH.TEMPLATES[0]);
  const before = JSON.parse(JSON.stringify(p.pages[0].layers));
  const r = PH.resizeProject(p, 1080, 1080);
  assert.equal(r.w, 1080); assert.equal(r.h, 1080);
  const textBefore = before.find(l => l.type === "text");
  const textAfter = r.pages[0].layers.find(l => l.type === "text");
  assert.ok(textAfter.size < textBefore.size, "text scales down to square");
  assert.ok(r.pages[0].layers.every(l => l.x > -50 && l.x < 1200));
  const big = PH.resizeProject(p, 2560, 1440);
  assert.ok(Math.abs(big.pages[0].layers[0].x - before[0].x * 2) < 1);
});

test("layer reorder, align, snap", () => {
  const layers = [PH.shapeLayer("rect", 0, 0, 100, 100), PH.shapeLayer("circle", 200, 0, 100, 100)];
  assert.equal(PH.moveLayer(layers, layers[0].id, 1), true);
  assert.equal(layers[1].shape, "rect");
  assert.equal(PH.moveLayer(layers, layers[1].id, 1), false);
  PH.alignLayers(layers, [layers[0].id], "centerX", 1000, 500);
  assert.equal(layers[0].x, 450);
  const snap = PH.snapPosition(layers[0], 446, 3, [], 1000, 500, 8);
  assert.equal(snap.x, 450);
  assert.equal(snap.y, 0);
  assert.ok(snap.guides.length >= 2);
});

test("themes are the picker: one selected card, click applies its scheme", () => {
  // Fresh install: the Device card is the one selected card.
  let s = PH.normalizeSettings(null);
  assert.equal(s.themePick, "device");
  assert.equal(PH.selectedThemeId(s), "device");
  assert.equal("mode" in s, false, "no separate mode picker state");
  assert.equal(PH.resolveTheme(s, true).selected, "device");
  assert.equal(PH.resolveTheme(s, true).style.id, "haven");
  assert.equal(PH.resolveTheme(s, false).style.id, "paper");
  // Clicking a light theme makes the app light, whatever the system says,
  // and that theme card becomes the only selected card.
  s = PH.pickStyle(s, "sky");
  assert.equal(s.themePick, "sky");
  assert.equal(PH.resolveTheme(s, true).scheme, "light");
  assert.equal(PH.resolveTheme(s, true).style.id, "sky");
  assert.equal(PH.resolveTheme(s, true).selected, "sky");
  // Clicking a dark theme makes the app dark again.
  s = PH.pickStyle(s, "midnight");
  assert.equal(PH.resolveTheme(s, false).scheme, "dark");
  assert.equal(PH.resolveTheme(s, false).selected, "midnight");
  // Unknown picks change nothing.
  assert.equal(PH.pickStyle(s, "neon").themePick, "midnight");
  const bad = PH.normalizeSettings({ themePick: "neon", styleDark: "nope", appFont: "Nope" });
  assert.equal(bad.themePick, "device"); assert.equal(bad.styleDark, "haven");
  assert.equal(PH.STYLES.length, 14);
  assert.ok(PH.STYLES.some(x => x.isNew));
  for (const st of PH.STYLES) assert.ok(st.border && st.border !== st.bg, st.id + " border repaints");
});

test("device card follows the system with remembered dark/light themes", () => {
  let s = PH.normalizeSettings(null);
  s = PH.pickStyle(s, "sunset"); // remembered dark theme
  s = PH.pickStyle(s, "mint");   // remembered light theme
  s = PH.pickStyle(s, "device"); // Device card selected, nothing else is
  assert.equal(PH.selectedThemeId(s), "device");
  const dark = PH.resolveTheme(s, true);
  assert.equal(dark.scheme, "dark"); assert.equal(dark.style.id, "sunset");
  assert.equal(dark.selected, "device", "resolved theme card is not also selected");
  const light = PH.resolveTheme(s, false);
  assert.equal(light.scheme, "light"); assert.equal(light.style.id, "mint");
  assert.equal(light.selected, "device");
  // Clicking any theme card leaves Device mode.
  s = PH.pickStyle(s, "rose");
  assert.equal(PH.resolveTheme(s, true).style.id, "rose");
  assert.equal(PH.resolveTheme(s, true).selected, "rose");
});

test("old mode+style settings migrate to the one selected card", () => {
  const dark = PH.normalizeSettings({ mode: "dark", styleDark: "violet", styleLight: "sky" });
  assert.equal(dark.themePick, "violet");
  assert.equal(PH.resolveTheme(dark, false).style.id, "violet");
  assert.equal("mode" in dark, false);
  const light = PH.normalizeSettings({ mode: "light", styleDark: "violet", styleLight: "sky" });
  assert.equal(light.themePick, "sky");
  assert.equal(PH.resolveTheme(light, true).style.id, "sky");
  const device = PH.normalizeSettings({ mode: "device", styleDark: "forest", styleLight: "ice" });
  assert.equal(device.themePick, "device");
  assert.equal(PH.resolveTheme(device, true).style.id, "forest");
  assert.equal(PH.resolveTheme(device, false).style.id, "ice");
  // A saved themePick wins over any stale legacy mode field.
  const both = PH.normalizeSettings({ themePick: "crimson", mode: "light", styleLight: "sky" });
  assert.equal(both.themePick, "crimson");
  assert.equal(both.styleDark, "crimson", "picked theme is remembered for Device");
  // Corrupt legacy values fall back to the Device card, never a mode.
  assert.equal(PH.normalizeSettings({ mode: "neon" }).themePick, "device");
});

test("no second Dark/Light picker anywhere in the UI source", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.ok(!app.includes("modeSeg"), "segmented mode control is gone");
  assert.ok(!app.includes("data-mode"), "no mode buttons");
  assert.ok(!app.includes("settings.mode"), "no mode state reads/writes");
  assert.ok(app.includes("Style · Optional"), "his exact heading stays");
  assert.ok(app.includes('data-style="${PH.DEVICE_PICK}"'), "Device is a card in the grid");
  assert.ok(app.includes("follows your system"), "Device card says what it does");
  const html = readFileSync(new URL("../src/index.html", import.meta.url), "utf8");
  assert.ok(html.includes('src="prepaint.js"'), "pre-paint theme runs before first paint");
});

test("export sizes 1x/2x", () => {
  assert.deepEqual(PH.exportSize(1280, 720, 1), { w: 1280, h: 720 });
  assert.deepEqual(PH.exportSize(1280, 720, 2), { w: 2560, h: 1440 });
});

test("PDF builder makes a real multi-page PDF", () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const pdf = PH.buildPdf([
    { bytes: fakeJpeg, w: 1280, h: 720 },
    { bytes: fakeJpeg, w: 1080, h: 1080 },
  ]);
  const text = new TextDecoder("latin1").decode(pdf);
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.ok(text.includes("/Count 2"));
  assert.ok(text.includes("/Width 1280"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
  assert.ok(text.includes("xref"));
});

test("space check blocks / warns / passes", () => {
  assert.equal(PH.checkSpace(10 * 1024 ** 2, 80 * 1024 ** 2).ok, false);
  const low = PH.checkSpace(250 * 1024 ** 2, 80 * 1024 ** 2);
  assert.equal(low.ok, true); assert.equal(low.warn, true);
  assert.equal(PH.checkSpace(50 * 1024 ** 3, 80 * 1024 ** 2).warn, false);
  assert.match(PH.checkSpace(1024, 999999).message, /only .* free/);
});

test("update asset picking per platform/arch", () => {
  const assets = [
    { name: "Posterhaven_1.1.0_x64-setup.exe" },
    { name: "Posterhaven_1.1.0_x86-setup.exe" },
    { name: "Posterhaven_1.1.0_arm64.dmg" },
    { name: "Posterhaven_1.1.0_x64.dmg" },
    { name: "Posterhaven_1.1.0_amd64.AppImage" },
  ];
  assert.match(PH.pickUpdateAsset(assets, "windows", "x64").name, /x64/);
  assert.match(PH.pickUpdateAsset(assets, "windows", "x86").name, /x86/);
  assert.match(PH.pickUpdateAsset(assets, "macos", "arm64").name, /arm64/);
  assert.match(PH.pickUpdateAsset(assets, "linux", "x64").name, /AppImage/);
  assert.ok(PH.compareVersions("v1.1.0", "1.0.0") > 0);
});

test("sizes include all required presets", () => {
  const names = PH.SIZES.map(s => s.name).join(" ");
  for (const n of ["YouTube thumbnail","Instagram post","Story","Facebook cover","X post","Poster","Presentation","Logo"])
    assert.ok(names.includes(n), n);
  assert.ok(PH.SHAPES.length >= 24);
  assert.ok(PH.GRADIENTS.length >= 8 && PH.PATTERNS.length >= 5 && PH.PALETTES.length >= 5);
});
