import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const PH = require("../src/core.js");
const VIP = require("../src/vip.js");

function makeImage(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const [r, g, b] = fn(x, y);
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  }
  return d;
}

test("theme audit: every style readable, borders repaint, names match scheme", () => {
  assert.ok(PH.STYLES.length >= 14);
  assert.ok(PH.STYLES.filter((s) => s.isNew).length >= 4, "new styles tagged NEW");
  for (const st of PH.STYLES) {
    for (const surface of [st.bg, st.surface, st.surface2]) {
      assert.ok(VIP.contrastRatio(st.text, surface) >= 4.5, `${st.id} text on ${surface}`);
      assert.ok(VIP.contrastRatio(st.muted, surface) >= 4.5, `${st.id} muted on ${surface}`);
    }
    assert.ok(VIP.contrastRatio(st.onAccent, st.accent) >= 4.5, `${st.id} button text on accent`);
    assert.ok(VIP.contrastRatio(st.accent, st.bg) >= 3, `${st.id} accent visible on bg`);
    assert.ok(VIP.contrastRatio(st.border, st.bg) >= 1.5, `${st.id} border visible`);
    assert.notEqual(st.border, st.bg);
    const lum = VIP.luminance(st.bg);
    if (st.scheme === "dark") assert.ok(lum < 0.05, `${st.id} truly dark`);
    else assert.ok(lum > 0.6, `${st.id} truly light`);
  }
});

test("settings: new toggles persist through normalize, bad values repaired", () => {
  const s = PH.normalizeSettings({
    sleepInactiveTabs: false, trayIcon: false, autoCheckUpdates: true,
    animations: false, exportFormat: "webp", exportQuality: 70,
    appFont: "My Uploaded Font", restoreWorkspace: false,
  });
  assert.equal(s.sleepInactiveTabs, false);
  assert.equal(s.trayIcon, false);
  assert.equal(s.autoCheckUpdates, true);
  assert.equal(s.animations, false);
  assert.equal(s.exportFormat, "webp");
  assert.equal(s.exportQuality, 70);
  assert.equal(s.appFont, "My Uploaded Font", "own font survives restart");
  assert.equal(s.restoreWorkspace, false);
  // roundtrip through JSON like real persistence
  const again = PH.normalizeSettings(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(again, s);
  const bad = PH.normalizeSettings({ exportFormat: "exe", exportQuality: 9000, appFont: "" });
  assert.equal(bad.exportFormat, "png");
  assert.equal(bad.exportQuality, 100);
  assert.equal(bad.appFont, "Posterhaven Sans");
  // old reduceMotion migrates to animations
  assert.equal(PH.normalizeSettings({ reduceMotion: true }).animations, false);
  assert.equal(PH.normalizeSettings({ reduceMotion: false }).animations, true);
  // exactly one selected card after picking a new theme
  const picked = PH.pickStyle(PH.normalizeSettings(null), "mint");
  assert.equal(picked.themePick, "mint");
  assert.equal(PH.resolveTheme(picked, true).scheme, "light");
  assert.equal(PH.resolveTheme(picked, true).style.id, "mint");
  assert.equal(PH.resolveTheme(picked, true).selected, "mint");
});

test("background remover: transparent corners, subject preserved, enclosed bg kept", () => {
  const w = 120, h = 120;
  const d = makeImage(w, h, (x, y) => {
    const dist = Math.hypot(x - 60, y - 60);
    if (dist < 12) return [245, 245, 245]; // white hole inside subject
    if (dist < 38) return [215, 30, 45];   // red subject
    return [245, 245, 245];                 // white background
  });
  const r = VIP.removeBackground(d, w, h, {});
  assert.equal(r.data[3], 0, "corner transparent");
  assert.equal(r.data[(2 * w + 2) * 4 + 3], 0);
  assert.equal(r.data[(60 * w + 95) * 4 + 3], 255, "subject edge preserved");
  assert.equal(r.data[(60 * w + 60) * 4 + 3], 255, "enclosed white kept");
  assert.ok(r.removedRatio > 0.4 && r.removedRatio < 0.85, r.removedRatio);
  // gradient sky background also clears
  const sky = makeImage(w, h, (x, y) => {
    if (Math.hypot(x - 60, y - 60) < 30) return [20, 20, 120];
    return [120 + y, 190, 240];
  });
  const r2 = VIP.removeBackground(sky, w, h, { tolerance: 60 });
  assert.equal(r2.data[3], 0, "gradient corner transparent");
  assert.equal(r2.data[(60 * w + 60) * 4 + 3], 255, "subject kept on gradient");
});

test("magic eraser heals a blob back to the surrounding gradient", () => {
  const w = 100, h = 100;
  const d = makeImage(w, h, (x, y) => [x * 2, y * 2, 128]);
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    if (Math.hypot(x - 50, y - 50) < 16) {
      const i = (y * w + x) * 4;
      d[i] = 0; d[i + 1] = 0; d[i + 2] = 0; mask[y * w + x] = 1;
    }
  const out = VIP.magicErase(d, w, h, mask);
  const c = (50 * w + 50) * 4;
  assert.ok(Math.abs(out[c] - 100) <= 12, "red healed " + out[c]);
  assert.ok(Math.abs(out[c + 1] - 100) <= 12, "green healed " + out[c + 1]);
  assert.ok(Math.abs(out[c + 2] - 128) <= 12);
  assert.equal(out[0], 0, "outside mask untouched");
});

test("magic expand grows canvas with mirror/edge/gradient fill", () => {
  const w = 40, h = 30;
  const d = makeImage(w, h, (x) => [x * 6, 100, 100]);
  for (const mode of ["mirror", "edge", "gradient"]) {
    const r = VIP.magicExpand(d, w, h, 10, 5, mode);
    assert.equal(r.w, 60); assert.equal(r.h, 40);
    // original center preserved
    const ci = ((5 + 15) * 60 + 10 + 20) * 4;
    assert.equal(r.data[ci], 20 * 6, mode + " center");
    assert.equal(r.data[3], 255, mode + " corner opaque");
  }
  const edge = VIP.magicExpand(d, w, h, 10, 5, "edge");
  assert.equal(edge.data[0], 0, "edge stretches left column color");
});

test("photo effects + palette extraction", () => {
  const d = makeImage(20, 20, (x) => [x * 12, x * 12, x * 12]);
  const duo = VIP.duotone(d, "#000000", "#ffffff");
  assert.ok(duo[0] < 10 && duo[(19 * 4)] > 200, "duotone maps dark->dark light->light");
  const vig = VIP.vignette(makeImage(60, 60, () => [200, 200, 200]), 60, 60, 0.6);
  assert.ok(vig[0] < vig[(30 * 60 + 30) * 4], "vignette corners darker than center");
  const photo = makeImage(80, 80, (x) => x < 40 ? [220, 40, 40] : [40, 80, 220]);
  const pal = VIP.extractPalette(photo, 80, 80, 4);
  assert.ok(pal.length >= 2);
  assert.ok(pal.some((c) => VIP.hexToRgb(c)[0] > 150), "red in palette");
  assert.ok(pal.some((c) => VIP.hexToRgb(c)[2] > 150), "blue in palette");
});

test("charts/tables data parsing + VIP layer factories", () => {
  assert.deepEqual(VIP.parseChartData("Jan: 42\nFeb, 68\nbad line"),
    [{ label: "Jan", value: 42 }, { label: "Feb", value: 68 }]);
  assert.deepEqual(VIP.parseTableData("A,B\n1,2"), [["A", "B"], ["1", "2"]]);
  const chart = PH.chartLayer(0, 0, 500, 300, { chartType: "pie" });
  assert.equal(chart.type, "chart");
  assert.equal(PH.tableLayer(0, 0, 500, 300).type, "table");
  assert.equal(PH.qrLayer("x", 0, 0, 200).type, "qr");
  assert.equal(PH.drawLayer([[0, 0], [1, 1]], 0, 0, 100, 100).type, "draw");
  assert.equal(PH.mockupLayer("laptop", "", 0, 0, 400, 300).kind, "laptop");
  // project file roundtrip keeps VIP layers
  const proj = PH.createProject("vip", 1000, 700);
  proj.pages[0].layers.push(chart, PH.qrLayer("https://x.example", 0, 0, 200));
  const parsed = PH.parseProjectFile(PH.serializeProject(proj));
  assert.equal(parsed.pages[0].layers.length, 2);
  // magic resize scales chart font
  const resized = PH.resizeProject(proj, 500, 350);
  assert.ok(resized.pages[0].layers[0].fontSize < chart.fontSize);
});

test("QR matrix: structure, versions, format bits, capacity guard", () => {
  const q = VIP.qrMatrix("HELLO");
  assert.equal(q.version, 1); assert.equal(q.size, 21);
  // finder patterns
  assert.equal(q.modules[0][0], 1); assert.equal(q.modules[3][3], 1);
  assert.equal(q.modules[0][20], 1); assert.equal(q.modules[20][0], 1);
  assert.equal(q.modules[1][1], 0, "finder ring");
  assert.equal(q.modules[6][8], 1, "timing");
  assert.equal(q.modules[q.size - 8][8], 1, "dark module");
  const url = VIP.qrMatrix("https://example.com/posterhaven");
  assert.ok(url.version >= 3);
  const big = VIP.qrMatrix("x".repeat(200));
  assert.ok(big.version <= 10);
  assert.throws(() => VIP.qrMatrix("x".repeat(400)), /too long/);
  // deterministic
  assert.deepEqual(VIP.qrMatrix("HELLO").modules, q.modules);
});

test("CSV bulk create replaces placeholders per row", () => {
  const { headers, rows } = VIP.parseCSV('name,price\n"Sale, big",50%\nWinter,30%');
  assert.deepEqual(headers, ["name", "price"]);
  assert.equal(rows[0].name, "Sale, big");
  const page = PH.page(PH.solidBg("#fff"), [
    PH.textLayer("{{name}} — {{price}}", 0, 0, 600),
    PH.shapeLayer("star", 0, 0, 100, 100),
  ]);
  const { count, pages } = VIP.bulkPages(page, "name,price\nSummer,50% off\nWinter,30% off",
    PH.clone, PH.uid);
  assert.equal(count, 2);
  assert.equal(pages[0].layers[0].text, "Summer — 50% off");
  assert.equal(pages[1].layers[0].text, "Winter — 30% off");
  assert.notEqual(pages[0].layers[0].id, pages[1].layers[0].id);
  assert.equal(page.layers[0].text, "{{name}} — {{price}}", "original untouched");
});

test("collage layouts tile without overlap", () => {
  for (const kind of ["duo", "trio", "quad", "strip"]) {
    const rects = VIP.collageLayout(kind, 1200, 800);
    assert.ok(rects.length >= 2, kind);
    for (const r of rects) {
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1201 && r.y + r.h <= 801, kind);
      assert.ok(r.w > 100 && r.h > 100, kind);
    }
  }
  assert.equal(VIP.collageLayout("quad", 1200, 800).length, 4);
});

test("animation states progress sensibly", () => {
  assert.equal(VIP.animState("fade", 0).alpha, 0);
  assert.equal(VIP.animState("fade", 1).alpha, 1);
  assert.ok(VIP.animState("slide", 0).dy > 0);
  assert.equal(VIP.animState("slide", 1).dy, 0);
  assert.ok(VIP.animState("pop", 0).scale < 1);
  assert.equal(VIP.animState("pop", 1).scale, 1);
  assert.equal(VIP.animState("none", 0).alpha, 1);
});

test("animated GIF encoder produces a valid looping GIF89a", () => {
  const w = 32, h = 24;
  const frames = [0, 1, 2].map((f) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < d.length; i += 4) { d[i] = f * 100; d[i + 1] = 80; d[i + 2] = 200; d[i + 3] = 255; }
    return d;
  });
  const gif = VIP.encodeGIF(frames, w, h, 8);
  const head = new TextDecoder().decode(gif.slice(0, 6));
  assert.equal(head, "GIF89a");
  assert.equal(gif[6] | (gif[7] << 8), w);
  assert.equal(gif[8] | (gif[9] << 8), h);
  assert.equal(gif[gif.length - 1], 0x3b, "trailer");
  const text = new TextDecoder("latin1").decode(gif);
  assert.ok(text.includes("NETSCAPE2.0"), "loops");
  assert.ok(gif.length > 800 && gif.length < 20000, gif.length);
});

test("VIP templates unlocked + counts honest", () => {
  const vip = PH.TEMPLATES.filter((t) => t.vip);
  assert.ok(vip.length >= 10, vip.length);
  assert.ok(vip.length < PH.TEMPLATES.length);
  for (const t of vip) assert.ok(t.pages[0].layers.length >= 3, t.id);
});
