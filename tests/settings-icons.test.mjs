import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

const iconBlock = app.slice(app.indexOf("const SET_ICONS"), app.indexOf("function setIcon"));
const iconNames = new Set([...iconBlock.matchAll(/^  (\w+): '/gm)].map((m) => m[1]));

test("settings icons: every section tab has a real icon", () => {
  const sections = [...app.matchAll(/\["(\w+)", "([^"]+)", "(\w+)"\]/g)]
    .filter((m) => ["appearance", "app", "editor", "storage", "updates", "about"].includes(m[1]));
  assert.equal(sections.length, 6, "six settings sections");
  for (const [, id, , icon] of sections) assert.ok(iconNames.has(icon), `${id} icon ${icon} exists`);
  assert.equal(new Set(sections.map((m) => m[3])).size, 6, "tab icons are distinct");
  assert.ok(app.includes("${setIcon(icon)}<span>${label}</span>"), "nav renders icon + label");
});

test("settings icons: every settings row has an icon tile (logo row excepted)", () => {
  const rows = [...app.matchAll(/class="settings-row"/g)];
  assert.ok(rows.length >= 18, `found ${rows.length} row templates`);
  let logoExceptions = 0;
  for (const m of rows) {
    const after = app.slice(m.index, m.index + 220);
    if (after.includes("${rowLabel(")) continue;
    // The About header row carries the real app logo instead of a tile.
    assert.ok(after.includes("assets/logo.png") || app.slice(m.index, m.index + 400).includes("assets/logo.png"),
      "row without icon tile: " + after.slice(0, 120));
    logoExceptions++;
  }
  assert.equal(logoExceptions, 1, "only the About logo row has no tile");
  // Every rowLabel / toggleRow call names an icon that exists.
  for (const m of app.matchAll(/rowLabel\("(\w+)"/g)) assert.ok(iconNames.has(m[1]), m[1]);
  const toggles = [...app.matchAll(/toggleRow\("(\w+)", "[^"]+", "[^"]+", "(\w+)"\)/g)];
  const toggleCalls = [...app.matchAll(/\$\{toggleRow\(/g)];
  assert.equal(toggles.length, toggleCalls.length, "every toggle row passes an icon");
  for (const [, , icon] of toggles) assert.ok(iconNames.has(icon), icon);
});

test("settings icons: one stroke style, currentColor, no emoji or letter tiles", () => {
  assert.ok(iconNames.size >= 24, `${iconNames.size} icons defined`);
  assert.ok(app.includes('stroke="currentColor"'), "icons repaint with the theme");
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(iconBlock), "no emoji in icon set");
  for (const [, body] of iconBlock.matchAll(/^  \w+: '([^']*)'/gm)) {
    assert.ok(!/<text/.test(body), "no letter tiles");
    assert.ok(/<(path|circle|rect|ellipse)/.test(body), "real drawn shapes");
  }
  // Tile + active-tab styling is theme-aware (accent / on-accent / muted).
  assert.ok(css.includes(".settings-nav-btn.on .set-ico{background:var(--accent)"), "active tab icon filled accent");
  assert.ok(css.includes("color:var(--on-accent)"), "active icon readable on accent");
  assert.ok(css.includes(".set-ico{") && css.includes("color:var(--muted)"), "row tiles muted by default");
  assert.ok(css.includes(".settings-row:hover .set-ico{color:var(--accent)"), "row hover accent");
});
