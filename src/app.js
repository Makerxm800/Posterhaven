/* Posterhaven app — original code. */
"use strict";
const PH = window.PH;
const VIP = window.PHVIP;
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const tauri = () => (window.__TAURI__ && window.__TAURI__.core) ? window.__TAURI__ : null;
async function invoke(cmd, args) {
  const t = tauri();
  if (!t) throw new Error("Desktop bridge unavailable");
  return t.core.invoke(cmd, args || {});
}
const isDesktop = () => !!tauri();

let state = {
  settings: PH.normalizeSettings(null),
  projects: [], brand: { colors: ["#ff6b4a", "#312040", "#ffd23f"], font: "Montserrat", logo: "" },
  activity: {}, installed: {}, groups: [], cacheBytes: 0, customFonts: [],
};
let tabs = [{ id: "home", home: true, pinned: true }];
let activeTabId = "home";
let closedTabs = [];
let splitTabId = null;
const editors = {}; // tabId -> {pageIdx, selected:[], undo:[], redo:[], zoom, tool, grid}
let homeCategory = "all", homeQuery = "";
let saveTimer = null;

function toast(msg, ms) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, ms || 3200);
}

/* ---------- persistence ---------- */
async function loadState() {
  try {
    if (isDesktop()) {
      const raw = await invoke("load_state");
      if (raw) state = Object.assign(state, JSON.parse(raw));
    } else {
      const raw = localStorage.getItem("posterhaven-state");
      if (raw) state = Object.assign(state, JSON.parse(raw));
    }
  } catch (e) { console.warn("load_state", e); }
  state.settings = PH.normalizeSettings(state.settings);
  if (!Array.isArray(state.customFonts)) state.customFonts = [];
  registerCustomFonts();
  if (!Array.isArray(state.projects)) state.projects = [];
  if (!Array.isArray(state.groups)) state.groups = [];
}
function persist(immediate, force) {
  // Autosave off pauses design autosaving only; settings/workspace always save.
  if (!immediate && !force && state.settings && state.settings.autosave === false) {
    const el = $("#saveState"); if (el) el.textContent = "Autosave off — Ctrl+S to save";
    return;
  }
  const write = async () => {
    if (state.settings.restoreWorkspace)
      state.workspace = tabs.filter((t) => !t.home)
        .map((t) => ({ projectId: t.projectId, pinned: t.pinned, group: t.group }));
    const raw = JSON.stringify(state);
    try {
      if (isDesktop()) await invoke("save_state", { data: raw });
      else localStorage.setItem("posterhaven-state", raw);
      const el = $("#saveState"); if (el) el.textContent = "Saved ✓";
      const si = $("#settingsSaved"); if (si) si.lastChild.textContent = "Saved";
    } catch (e) {
      const el = $("#saveState"); if (el) el.textContent = "Save failed";
      toast("Could not save: " + e.message);
    }
  };
  const el = $("#saveState"); if (el) el.textContent = "Saving…";
  clearTimeout(saveTimer);
  if (immediate) return write();
  saveTimer = setTimeout(write, 450);
}
function projectById(id) { return state.projects.find((p) => p.id === id); }
function touchProject(p) { p.updatedAt = Date.now(); persist(); }

/* ---------- theme ---------- */
const osDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const { scheme, style } = PH.resolveTheme(state.settings, osDarkQuery.matches);
  const r = document.documentElement.style;
  r.setProperty("--bg", style.bg); r.setProperty("--surface", style.surface);
  r.setProperty("--surface2", style.surface2); r.setProperty("--text", style.text);
  r.setProperty("--muted", style.muted); r.setProperty("--border", style.border);
  r.setProperty("--accent", style.accent);
  r.setProperty("--on-accent", style.onAccent || "#ffffff");
  document.body.classList.toggle("no-anim", state.settings.animations === false);
  r.setProperty("--app-font", `'${state.settings.appFont}',sans-serif`);
  document.documentElement.dataset.scheme = scheme;
  document.body.style.background = style.bg;
  /* Mirror the applied theme so prepaint.js can paint it before the
     first frame next launch — no dark/light flash at startup. */
  try {
    localStorage.setItem("posterhaven-theme", JSON.stringify({
      scheme, bg: style.bg, surface: style.surface, surface2: style.surface2,
      text: style.text, muted: style.muted, border: style.border,
      accent: style.accent, onAccent: style.onAccent || "#ffffff",
      appFont: state.settings.appFont,
    }));
  } catch (e) {}
  if (isDesktop()) {
    invoke("set_frame_theme", {
      scheme, titlebar: style.surface, border: style.border, text: style.text, bg: style.bg,
    }).catch(() => {});
  }
}
/* Only the Device card follows the system; a picked theme stays put. */
osDarkQuery.addEventListener("change", () => {
  if (PH.selectedThemeId(state.settings) === PH.DEVICE_PICK) applyTheme();
});
function allFonts() {
  return [...PH.FONTS, ...(state.customFonts || []).map((f) => f.name)];
}
function registerCustomFonts() {
  (state.customFonts || []).forEach((f) => {
    try {
      const face = new FontFace(f.name, `url(${f.dataUrl})`);
      face.load().then((loaded) => document.fonts.add(loaded)).catch(() => {});
    } catch (e) {}
  });
}
function applyTraySetting() {
  if (isDesktop()) invoke("set_tray_visible", { visible: !!state.settings.trayIcon }).catch(() => {});
}

/* ---------- canvas rendering (thumbnails + export share this) ---------- */
const imgCache = {};
function loadImage(src) {
  if (!imgCache[src]) {
    imgCache[src] = new Promise((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src;
    });
  }
  return imgCache[src];
}
function bgFill(ctx, bg, w, h) {
  if (!bg || bg.kind === "solid") { ctx.fillStyle = (bg && bg.color) || "#fff"; ctx.fillRect(0, 0, w, h); return; }
  if (bg.kind === "gradient") {
    const a = (bg.angle || 40) * Math.PI / 180;
    const g = ctx.createLinearGradient(0, 0, Math.cos(a) * w, Math.sin(a) * h);
    g.addColorStop(0, bg.from); g.addColorStop(1, bg.to);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); return;
  }
  if (bg.kind === "pattern") {
    ctx.fillStyle = bg.color || "#fff"; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = bg.patternColor || "#ff6b4a"; ctx.strokeStyle = bg.patternColor || "#ff6b4a";
    const step = Math.max(28, w / 22);
    if (bg.pattern === "dots") {
      for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) {
        ctx.beginPath(); ctx.arc(x, y, step * 0.14, 0, 7); ctx.fill();
      }
    } else if (bg.pattern === "grid") {
      ctx.lineWidth = 2;
      for (let x = 0; x <= w; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y <= h; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    } else if (bg.pattern === "stripes") {
      ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(-0.5);
      for (let x = -w; x < w; x += step * 1.6) ctx.fillRect(x, -h, step * 0.7, h * 2);
      ctx.restore();
    } else if (bg.pattern === "rings") {
      ctx.lineWidth = 4;
      for (let y = 0; y < h + step; y += step * 1.6) for (let x = 0; x < w + step; x += step * 1.6) {
        ctx.beginPath(); ctx.arc(x, y, step * 0.42, 0, 7); ctx.stroke();
      }
    } else if (bg.pattern === "cross") {
      ctx.lineWidth = 4;
      for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) {
        const s = step * 0.22;
        ctx.beginPath(); ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); ctx.moveTo(x, y - s); ctx.lineTo(x, y + s); ctx.stroke();
      }
    } else { // confetti, deterministic
      let seed = 42; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
      const cols = [bg.patternColor || "#ff6b4a", "#ffd23f", "#2ec4b6", "#8b5cf6"];
      for (let i = 0; i < 260; i++) {
        ctx.fillStyle = cols[i % 4];
        ctx.save(); ctx.translate(rnd() * w, rnd() * h); ctx.rotate(rnd() * 3);
        ctx.fillRect(0, 0, step * 0.34, step * 0.13); ctx.restore();
      }
    }
  }
}
function wrapText(ctx, text, maxW) {
  const lines = [];
  String(text).split("\n").forEach((para) => {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(""); return; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      if (ctx.measureText(line + " " + words[i]).width <= maxW) line += " " + words[i];
      else { lines.push(line); line = words[i]; }
    }
    lines.push(line);
  });
  return lines;
}
async function drawPage(ctx, proj, page, scale, animT) {
  const w = proj.w * scale, h = proj.h * scale;
  ctx.save(); ctx.scale(scale, scale);
  bgFill(ctx, page.bg, proj.w, proj.h);
  let animIdx = 0;
  for (const l of page.layers) {
    if (l.hidden) continue;
    ctx.save();
    let alpha = l.opacity ?? 1, dx = 0, dy = 0, sc = 1, rot = 0;
    if (l.anim && l.anim !== "none") {
      // Static render (animT null) shows the finished state. Animated
      // export staggers each animated layer in over the first 65%.
      const t = animT == null ? 1
        : PH.clamp((animT - animIdx * 0.07) / 0.6, 0, 1);
      const st = VIP.animState(l.anim, t);
      alpha *= st.alpha; dx = st.dx; dy = st.dy; sc = st.scale; rot = st.rot || 0;
      animIdx++;
    }
    ctx.globalAlpha = alpha;
    ctx.translate(l.x + l.w / 2 + dx, l.y + l.h / 2 + dy);
    ctx.rotate(((l.rotation || 0) + rot) * Math.PI / 180);
    ctx.scale(sc, sc);
    ctx.translate(-l.w / 2, -l.h / 2);
    await drawLayerContent(ctx, l);
    ctx.restore();
  }
  ctx.restore();
  return { w, h };
}
async function renderThumb(proj, pageIdx, maxW, maxH) {
  const scale = Math.min(maxW / proj.w, maxH / proj.h);
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(proj.w * scale)); c.height = Math.max(2, Math.round(proj.h * scale));
  await drawPage(c.getContext("2d"), proj, proj.pages[pageIdx || 0], scale);
  return c;
}
let fontsEnsured = null;
async function ensureFonts() {
  /* Load every bundled family/weight for real (not just fonts already
     used on screen), so thumbnails, canvas and PNG/PDF/GIF export
     render each design font in its own face instead of silently
     falling back. Cached: this runs once per launch. */
  if (!fontsEnsured) {
    fontsEnsured = (async () => {
      const jobs = [];
      for (const f of allFonts())
        for (const w of PH.fontWeights(f))
          jobs.push(document.fonts.load(`${w} 32px "${f}"`, "AaBbCc 123").catch(() => {}));
      await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 2500))]);
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 900))]);
    })().catch(() => {});
  }
  return fontsEnsured;
}

/* ---------- activity (local only) ---------- */
function bumpActivity(templateId, kind) {
  if (!templateId || !state.settings.personalization) return;
  const a = state.activity[templateId] || (state.activity[templateId] = { opens: 0, exports: 0, searches: 0 });
  a[kind] = (a[kind] || 0) + 1;
  persist();
}

/* ---------- tabs ---------- */
function editorFor(tabId) {
  if (!editors[tabId]) editors[tabId] = {
    pageIdx: 0, selected: [], undo: [], redo: [], zoom: 0, tool: "templates",
    grid: !!state.settings.gridDefault,
  };
  return editors[tabId];
}
function activeTab() { return tabs.find((t) => t.id === activeTabId); }
function activeProject() {
  const t = activeTab();
  return t && !t.home ? projectById(t.projectId) : null;
}
function openProjectTab(projectId, opts) {
  opts = opts || {};
  let tab = tabs.find((t) => t.projectId === projectId);
  if (!tab) {
    tab = { id: PH.uid("tab"), projectId, pinned: false, group: opts.group || null, sleeping: false };
    const insertAt = opts.afterActive ? tabs.findIndex((t) => t.id === activeTabId) + 1 : tabs.length;
    tabs.splice(insertAt, 0, tab);
  }
  tab.sleeping = false;
  switchTab(tab.id);
  const p = projectById(projectId);
  if (p && p.templateId) bumpActivity(p.templateId, "opens");
  return tab;
}
function switchTab(id) {
  activeTabId = id;
  const tab = activeTab();
  if (tab) { tab.sleeping = false; tab.lastActive = Date.now(); }
  if (state.settings.restoreWorkspace) persist(false, true);
  renderTabs();
  if (!tab || tab.home) { showHome(); }
  else {
    const p = projectById(tab.projectId);
    if (!p) { closeTab(id, true); return; }
    showEditor(p);
  }
}
function closeTab(id, silent) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0 || tabs[i].home) return;
  const [removed] = tabs.splice(i, 1);
  if (!silent) closedTabs.push(removed.projectId);
  delete editors[id];
  if (splitTabId === id) splitTabId = null;
  if (activeTabId === id) switchTab(tabs[Math.max(0, i - 1)].id);
  else renderTabs();
}
function renderTabs() {
  const wrap = $("#tabs"); wrap.innerHTML = "";
  const q = ($("#tabSearch").value || "").toLowerCase();
  tabs.forEach((tab) => {
    const p = tab.home ? null : projectById(tab.projectId);
    const name = tab.home ? "Home" : (p ? p.name : "Design");
    if (q && !name.toLowerCase().includes(q)) return;
    const el = document.createElement("div");
    el.className = "tab" + (tab.id === activeTabId ? " active" : "");
    el.draggable = !tab.home;
    el.dataset.tabId = tab.id;
    const group = state.groups.find((g) => g.id === tab.group);
    el.innerHTML = `${tab.home ? '<img src="assets/logo.png" width="16" height="16" alt="">' : ""}
      ${tab.pinned && !tab.home ? '<span class="pin-dot" title="Pinned">●</span>' : ""}
      ${group ? `<span class="pin-dot" style="color:${esc(group.color)}" title="${esc(group.name)}">●</span>` : ""}
      <span class="tab-name">${esc(name)}</span>
      ${tab.sleeping ? '<span class="sleep-tag">sleeping</span>' : ""}
      ${tab.home ? "" : '<button class="tab-x" title="Close tab (Ctrl+W)" aria-label="Close tab">×</button>'}`;
    el.addEventListener("click", (e) => { if (!e.target.closest(".tab-x")) switchTab(tab.id); });
    const x = el.querySelector(".tab-x");
    if (x) x.addEventListener("click", () => closeTab(tab.id));
    el.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!tab.home) showTabMenu(tab, e.clientX, e.clientY); });
    el.addEventListener("mouseenter", () => showTabPreview(tab, el));
    el.addEventListener("mouseleave", () => { $("#tabPreview").hidden = true; });
    el.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/tab", tab.id));
    el.addEventListener("dragover", (e) => e.preventDefault());
    el.addEventListener("drop", (e) => {
      e.preventDefault();
      const dragId = e.dataTransfer.getData("text/tab");
      const from = tabs.findIndex((t) => t.id === dragId);
      const to = tabs.findIndex((t) => t.id === tab.id);
      if (from > 0 && to > 0) { const [m] = tabs.splice(from, 1); tabs.splice(to, 0, m); renderTabs(); }
    });
    wrap.appendChild(el);
  });
}
async function showTabPreview(tab, anchor) {
  if (tab.home) return;
  const p = projectById(tab.projectId);
  if (!p) return;
  const box = $("#tabPreview");
  const thumb = await renderThumb(p, 0, 220, 160);
  box.innerHTML = "";
  box.appendChild(thumb);
  const label = document.createElement("div");
  label.textContent = `${p.name} · ${p.w}×${p.h} · ${p.pages.length} page${p.pages.length > 1 ? "s" : ""}`;
  label.style.cssText = "font-size:12px;color:var(--muted);margin-top:6px;max-width:220px";
  box.appendChild(label);
  const r = anchor.getBoundingClientRect();
  box.style.left = Math.min(r.left, innerWidth - 250) + "px";
  box.style.top = (r.bottom + 6) + "px";
  box.hidden = false;
}
function showMenu(menu, x, y, items) {
  menu.innerHTML = "";
  items.forEach((it) => {
    if (it.head) { const h = document.createElement("div"); h.className = "menu-head"; h.textContent = it.head; menu.appendChild(h); return; }
    const b = document.createElement("button");
    b.textContent = it.label;
    b.addEventListener("click", () => { menu.hidden = true; it.fn(); });
    menu.appendChild(b);
  });
  menu.style.left = Math.min(x, innerWidth - 240) + "px";
  menu.style.top = Math.min(y, innerHeight - items.length * 38 - 30) + "px";
  menu.hidden = false;
}
function showTabMenu(tab, x, y) {
  const p = projectById(tab.projectId);
  showMenu($("#tabMenu"), x, y, [
    { label: tab.pinned ? "Unpin tab" : "Pin tab", fn: () => { tab.pinned = !tab.pinned; renderTabs(); } },
    { label: "Duplicate design", fn: () => { if (p) { const c = PH.duplicateProject(p); state.projects.unshift(c); persist(true); openProjectTab(c.id); } } },
    { label: "Split view with this design", fn: () => { splitTabId = tab.id; if (activeTabId === tab.id) toast("Open another design, this one stays in split view"); renderStage(); } },
    { label: tab.sleeping ? "Wake tab" : "Sleep tab (save RAM)", fn: () => sleepTab(tab) },
    { head: "Move to group" },
    ...state.groups.map((g) => ({ label: "● " + g.name, fn: () => { tab.group = g.id; renderTabs(); } })),
    { label: "New group…", fn: () => createGroup((g) => { tab.group = g.id; renderTabs(); }) },
    { label: "Remove from group", fn: () => { tab.group = null; renderTabs(); } },
    { label: "Close tab", fn: () => closeTab(tab.id) },
    { label: "Reopen closed tab", fn: reopenClosedTab },
  ]);
}
function sleepTab(tab) {
  // State is autosaved in the library; sleeping drops undo history + thumbnails.
  persist(true);
  delete editors[tab.id];
  tab.sleeping = true;
  if (activeTabId === tab.id) switchTab("home");
  renderTabs();
  toast("Tab sleeping — design is saved, click it to wake instantly");
}
function reopenClosedTab() {
  const pid = closedTabs.pop();
  if (pid && projectById(pid)) openProjectTab(pid);
  else toast("No closed tab to reopen");
}
function createGroup(cb) {
  openDialog("New tab group", `
    <div class="prop-row"><label>Name</label><input type="text" id="groupName" placeholder="e.g. YouTube work"></div>
    <div class="prop-row"><label>Color</label><input type="color" id="groupColor" value="#ff6b4a"></div>
    <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button>
    <button class="primary-btn" id="groupCreate">Create group</button></div>`);
  $("#groupCreate").addEventListener("click", () => {
    const name = $("#groupName").value.trim() || "Group";
    const g = { id: PH.uid("group"), name, color: $("#groupColor").value };
    state.groups.push(g); persist();
    closeDialog();
    if (cb) cb(g);
    toast("Group “" + name + "” created");
  });
}
function saveWorkspace() {
  const open = tabs.filter((t) => !t.home).map((t) => ({ projectId: t.projectId, pinned: t.pinned, group: t.group }));
  state.workspace = open; persist(true);
  toast("Workspace saved — these tabs restore next launch");
}

/* ---------- dialogs ---------- */
function openDialog(title, html) {
  $("#dialogTitle").textContent = title;
  $("#dialogBody").innerHTML = html;
  $("#dialogOverlay").hidden = false;
  $$("[data-close]", $("#dialogBody")).forEach((b) => b.addEventListener("click", closeDialog));
}
function closeDialog() { $("#dialogOverlay").hidden = true; }

/* ---------- space guard ---------- */
async function freeSpaceBytes() {
  if (window.__phTestFreeSpace != null) return window.__phTestFreeSpace;
  if (isDesktop()) { try { return await invoke("free_space"); } catch (e) { return null; } }
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      return (e.quota || 0) - (e.usage || 0);
    }
  } catch (e) {}
  return null;
}
/* Returns true to proceed. Blocks with plain words when not enough space. */
async function spaceGuard(neededBytes, what) {
  const free = await freeSpaceBytes();
  const check = PH.checkSpace(free, neededBytes);
  if (!check.warn) return true;
  return new Promise((resolve) => {
    openDialog(check.ok ? "Space is low" : "Not enough space", `
      <p style="line-height:1.55">${esc(check.message)}</p>
      <p style="color:var(--muted)">${esc(what || "")} Nothing was written yet, so no partial file is left behind.</p>
      <div class="dialog-actions">
        <button class="ghost-btn" id="spaceCancel">${check.ok ? "Cancel" : "OK"}</button>
        ${check.ok ? '<button class="primary-btn" id="spaceGo">Continue anyway</button>' : ""}
      </div>`);
    $("#spaceCancel").addEventListener("click", () => { closeDialog(); resolve(false); });
    const go = $("#spaceGo");
    if (go) go.addEventListener("click", () => { closeDialog(); resolve(true); });
  });
}

/* ---------- home ---------- */
function showHome() {
  $("#homeView").hidden = false;
  $("#editorView").hidden = true;
  renderHome();
}
async function templateCard(t, rank) {
  const card = document.createElement("div");
  card.className = rank ? "card rank-card" : "card";
  const installedId = state.installed[t.id];
  const installed = installedId && projectById(installedId);
  card.innerHTML = `
    <div class="thumb">${rank ? `<span class="rank-badge">#${rank}</span>` : ""}${t.vip ? '<span class="vip-tag card-vip">VIP</span>' : ""}</div>
    <div class="card-body">
      <b>${esc(t.name)}</b>
      <div class="meta">${esc(t.category)} · ${t.w}×${t.h}</div>
      <div class="card-actions">
        ${installed
          ? `<button class="primary-btn" data-act="open">Open</button><button class="ghost-btn" data-act="fresh">New copy</button>`
          : `<button class="primary-btn" data-act="download">Download template</button>`}
      </div>
      <div class="progress" hidden><i style="width:0%"></i></div>
      <div class="dl-error" style="color:#f87171;font-size:12px;margin-top:6px" hidden></div>
    </div>`;
  const proj = PH.createProject(t.name, t.w, t.h, t);
  const thumb = await renderThumb(proj, 0, 460, 300);
  thumb.style.maxHeight = "190px";
  card.querySelector(".thumb").appendChild(thumb);
  card.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.act === "open") openProjectTab(installedId);
    else if (b.dataset.act === "fresh") downloadTemplate(t, card, true);
    else downloadTemplate(t, card, false);
  }));
  return card;
}
async function downloadTemplate(t, card, forceNew) {
  const existing = state.installed[t.id];
  if (existing && projectById(existing) && !forceNew) { openProjectTab(existing); return; }
  const bar = card.querySelector(".progress");
  const fill = bar.querySelector("i");
  const errBox = card.querySelector(".dl-error");
  errBox.hidden = true; bar.hidden = false;
  try {
    // Real install: build the editable copy, verify it, save it to the library.
    const steps = [18, 42, 68, 88, 100];
    let proj = null;
    for (const pct of steps) {
      fill.style.width = pct + "%";
      await new Promise((r) => setTimeout(r, 90));
      if (pct === 42) proj = PH.createProject(t.name, t.w, t.h, t);
      if (pct === 68) {
        if (!proj.pages.length || !proj.pages[0].layers.length) throw new Error("Template copy came out empty");
        await renderThumb(proj, 0, 200, 200); // prove it renders
      }
    }
    state.projects.unshift(proj);
    if (!forceNew) state.installed[t.id] = proj.id;
    await persist(true);
    bumpActivity(t.id, "opens");
    bar.hidden = true;
    toast("Template downloaded to your library");
    renderHome();
    openProjectTab(proj.id);
  } catch (e) {
    bar.hidden = true;
    errBox.textContent = "Download failed: " + e.message + " — tap Download template to retry.";
    errBox.hidden = false;
  }
}
async function projectCard(p) {
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `
    <div class="thumb"></div>
    <div class="card-body">
      <b>${esc(p.name)}</b>
      <div class="meta">${p.w}×${p.h} · ${p.pages.length} page${p.pages.length > 1 ? "s" : ""} · ${new Date(p.updatedAt).toLocaleDateString()}</div>
      <div class="card-actions">
        <button class="primary-btn" data-act="open">Open</button>
        <button class="ghost-btn" data-act="rename" title="Rename">Rename</button>
        <button class="ghost-btn" data-act="dup" title="Duplicate">Copy</button>
        <button class="ghost-btn" data-act="del" title="Delete">Delete</button>
      </div>
    </div>`;
  const thumb = await renderThumb(p, 0, 460, 300);
  thumb.style.maxHeight = "190px";
  card.querySelector(".thumb").appendChild(thumb);
  card.querySelector('[data-act="open"]').addEventListener("click", () => openProjectTab(p.id));
  card.querySelector('[data-act="dup"]').addEventListener("click", () => {
    state.projects.unshift(PH.duplicateProject(p)); persist(true); renderHome(); toast("Duplicated");
  });
  card.querySelector('[data-act="rename"]').addEventListener("click", () => {
    openDialog("Rename design", `
      <div class="prop-row"><label>Name</label><input type="text" id="renameInput" value="${esc(p.name)}"></div>
      <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button>
      <button class="primary-btn" id="renameGo">Rename</button></div>`);
    $("#renameGo").addEventListener("click", () => {
      p.name = $("#renameInput").value.trim() || p.name;
      touchProject(p); closeDialog(); renderHome(); renderTabs();
    });
  });
  card.querySelector('[data-act="del"]').addEventListener("click", () => {
    openDialog("Delete design?", `
      <p>Delete “${esc(p.name)}” from this PC? This cannot be undone.</p>
      <div class="dialog-actions"><button class="ghost-btn" data-close>Keep it</button>
      <button class="primary-btn" id="delGo">Delete</button></div>`);
    $("#delGo").addEventListener("click", () => {
      state.projects = state.projects.filter((x) => x.id !== p.id);
      Object.keys(state.installed).forEach((k) => { if (state.installed[k] === p.id) delete state.installed[k]; });
      tabs.filter((t) => t.projectId === p.id).forEach((t) => closeTab(t.id, true));
      persist(true); closeDialog(); renderHome(); renderTabs();
      toast("Deleted");
    });
  });
  return card;
}
let homeRenderSeq = 0;
async function renderHome() {
  const seq = ++homeRenderSeq;
  await ensureFonts();
  if (seq !== homeRenderSeq) return; // a newer render owns the home view
  // sizes
  const sizeRow = $("#sizeRow"); sizeRow.innerHTML = "";
  PH.SIZES.forEach((s) => {
    const b = document.createElement("button");
    b.className = "size-card";
    const scale = Math.min(64 / s.w, 44 / s.h);
    b.innerHTML = `<div class="size-shape" style="width:${Math.max(18, s.w * scale)}px;height:${Math.max(14, s.h * scale)}px"></div>
      <b>${esc(s.name)}</b><span>${s.w} × ${s.h} px</span>`;
    b.addEventListener("click", () => {
      const p = PH.createProject("Untitled " + s.name.toLowerCase(), s.w, s.h);
      state.projects.unshift(p); persist(true); openProjectTab(p.id);
    });
    sizeRow.appendChild(b);
  });
  // recent
  const recent = [...state.projects].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8);
  const rg = $("#recentGrid"); rg.innerHTML = "";
  $("#recentEmpty").hidden = recent.length > 0;
  for (const p of recent) { const c = await projectCard(p); if (seq !== homeRenderSeq) return; rg.appendChild(c); }
  // explore
  $("#catalogCount").textContent = PH.TEMPLATES.length + " original templates (" +
    PH.TEMPLATES.filter((t) => t.vip).length + " VIP), all free and fully editable. Search finds every one.";
  const pop = $("#popularRow"); pop.innerHTML = "";
  const popular = PH.mostPopularTemplates(8);
  for (let i = 0; i < popular.length; i++) { const c = await templateCard(popular[i], i + 1); if (seq !== homeRenderSeq) return; pop.appendChild(c); }
  const forYou = state.settings.personalization ? PH.popularForYou(state.activity, 8) : [];
  $("#forYouWrap").hidden = !state.settings.personalization;
  const fy = $("#forYouRow"); fy.innerHTML = "";
  $("#forYouEmpty").hidden = forYou.length > 0;
  for (let i = 0; i < forYou.length; i++) { const c = await templateCard(forYou[i], i + 1); if (seq !== homeRenderSeq) return; fy.appendChild(c); }
  // categories + all templates
  const catRow = $("#categoryRow"); catRow.innerHTML = "";
  PH.CATEGORIES.forEach((c) => {
    const b = document.createElement("button");
    b.className = "chip" + (c === homeCategory ? " on" : "");
    b.textContent = c === "all" ? "All" : c;
    b.addEventListener("click", () => { homeCategory = c; renderHome(); });
    catRow.appendChild(b);
  });
  const list = PH.searchTemplates(homeQuery, homeCategory);
  if (homeQuery) list.forEach((t) => bumpActivity(t.id, "searches"));
  const grid = $("#templateGrid"); grid.innerHTML = "";
  $("#templateEmpty").hidden = list.length > 0;
  for (const t of list) { const c = await templateCard(t, 0); if (seq !== homeRenderSeq) return; grid.appendChild(c); }
  renderBrandHome();
}
function renderBrandHome() {
  const box = $("#brandKitHome");
  box.innerHTML = `
    <div class="prop-row"><label>Brand colors</label>
      <div class="swatches" id="brandSwatches"></div>
      <input type="color" id="brandColorPick" value="#ff6b4a">
      <button class="ghost-btn" id="brandAddColor">Add color</button>
    </div>
    <div class="prop-row"><label>Brand font</label>
      <select id="brandFont">${PH.FONTS.map((f) => `<option ${f === state.brand.font ? "selected" : ""}>${f}</option>`).join("")}</select>
    </div>
    <div class="prop-row"><label>Brand logo</label>
      ${state.brand.logo ? `<img src="${state.brand.logo}" style="height:40px;border-radius:8px">` : '<span style="color:var(--muted)">No logo yet</span>'}
      <button class="ghost-btn" id="brandLogoBtn">Upload logo</button>
      ${state.brand.logo ? '<button class="ghost-btn" id="brandLogoClear">Remove</button>' : ""}
    </div>`;
  const sw = $("#brandSwatches");
  state.brand.colors.forEach((c, i) => {
    const b = document.createElement("button");
    b.className = "swatch"; b.style.background = c; b.title = c + " (click to remove)";
    b.addEventListener("click", () => { state.brand.colors.splice(i, 1); persist(); renderBrandHome(); });
    sw.appendChild(b);
  });
  $("#brandAddColor").addEventListener("click", () => {
    state.brand.colors.push($("#brandColorPick").value); persist(); renderBrandHome();
  });
  $("#brandFont").addEventListener("change", (e) => { state.brand.font = e.target.value; persist(); toast("Brand font saved"); });
  $("#brandLogoBtn").addEventListener("click", () => pickFile("image/*", (dataUrl) => {
    state.brand.logo = dataUrl; persist(true); renderBrandHome(); toast("Brand logo saved");
  }));
  const clear = $("#brandLogoClear");
  if (clear) clear.addEventListener("click", () => { state.brand.logo = ""; persist(); renderBrandHome(); });
}
function pickFile(accept, cb) {
  const input = $("#filePicker");
  input.accept = accept; input.value = "";
  input.onchange = () => {
    const f = input.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => cb(reader.result, f);
    reader.readAsDataURL(f);
  };
  input.click();
}

/* ---------- editor ---------- */
const TOOLS = [
  { id: "templates", label: "Templates", icon: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>' },
  { id: "text", label: "Text", icon: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>' },
  { id: "elements", label: "Elements", icon: '<path d="M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z"/>' },
  { id: "images", label: "Images", icon: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M3 17l5-5 4 4 3-3 6 6"/>' },
  { id: "background", label: "Background", icon: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 15c4-4 7 2 11-2 3-3 5-1 7 1"/>' },
  { id: "brand", label: "Brand", icon: '<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1.6"/><circle cx="15.5" cy="10" r="1.6"/><circle cx="12" cy="16" r="1.6"/>' },
  { id: "vip", label: "VIP", icon: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-1.6 10H4.6z"/>' },
  { id: "layers", label: "Layers", icon: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>' },
];
function showEditor(p) {
  $("#homeView").hidden = true;
  $("#editorView").hidden = false;
  $("#projectName").value = p.name;
  const ed = editorFor(activeTabId);
  if (ed.pageIdx >= p.pages.length) ed.pageIdx = 0;
  renderRail(); renderPanel(); renderStage(); renderProps(); renderPageBar();
  $("#gridBtn").classList.toggle("on", ed.grid);
}
function curPage() { const p = activeProject(); return p ? p.pages[editorFor(activeTabId).pageIdx] : null; }
function pushUndo() {
  const p = activeProject(); if (!p) return;
  const ed = editorFor(activeTabId);
  ed.undo.push(JSON.stringify(p.pages));
  if (ed.undo.length > 60) ed.undo.shift();
  ed.redo = [];
}
function undo() {
  const p = activeProject(), ed = editorFor(activeTabId);
  if (!p || !ed.undo.length) return;
  ed.redo.push(JSON.stringify(p.pages));
  p.pages = JSON.parse(ed.undo.pop());
  ed.selected = []; touchProject(p); renderStage(); renderProps(); renderPageBar(); renderPanel();
}
function redo() {
  const p = activeProject(), ed = editorFor(activeTabId);
  if (!p || !ed.redo.length) return;
  ed.undo.push(JSON.stringify(p.pages));
  p.pages = JSON.parse(ed.redo.pop());
  ed.selected = []; touchProject(p); renderStage(); renderProps(); renderPageBar(); renderPanel();
}
function stageScale(p) {
  const ed = editorFor(activeTabId);
  if (ed.zoom > 0) return ed.zoom;
  const wrap = $("#stageScroll");
  const availW = Math.max(300, wrap.clientWidth - (splitTabId ? 420 : 90));
  const availH = Math.max(300, wrap.clientHeight - 90);
  return Math.min(availW / p.w, availH / p.h, 1.4);
}
function bgCss(bg) {
  if (!bg || bg.kind === "solid") return (bg && bg.color) || "#fff";
  if (bg.kind === "gradient") return `linear-gradient(${90 + (bg.angle || 40)}deg, ${bg.from}, ${bg.to})`;
  return bg.color || "#fff";
}
async function renderStage() {
  const p = activeProject();
  const stage = $("#stage");
  if (!p) { stage.innerHTML = ""; return; }
  await ensureFonts(); // canvas text: never draw in a fallback face
  if (activeProject() !== p) return;
  const ed = editorFor(activeTabId);
  const page = p.pages[ed.pageIdx];
  const scale = stageScale(p);
  ed._scale = scale;
  $("#zoomLabel").textContent = Math.round(scale * 100) + "%";
  stage.style.width = p.w * scale + "px";
  stage.style.height = p.h * scale + "px";
  stage.innerHTML = "";
  // background via canvas so patterns match export exactly
  const bgCanvas = document.createElement("canvas");
  bgCanvas.width = p.w; bgCanvas.height = p.h;
  bgCanvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
  bgFill(bgCanvas.getContext("2d"), page.bg, p.w, p.h);
  stage.appendChild(bgCanvas);
  if (ed.grid) {
    const g = document.createElement("div");
    g.className = "grid-overlay";
    const step = Math.max(20, p.w / 24) * scale;
    g.style.backgroundSize = step + "px " + step + "px";
    stage.appendChild(g);
  }
  page.layers.forEach((l) => {
    if (l.hidden) return;
    const el = document.createElement("div");
    el.className = "layer-el";
    el.dataset.layerId = l.id;
    el.style.left = l.x * scale + "px"; el.style.top = l.y * scale + "px";
    el.style.width = l.w * scale + "px"; el.style.height = l.h * scale + "px";
    el.style.transform = `rotate(${l.rotation || 0}deg)`;
    el.style.opacity = l.opacity ?? 1;
    if (l.locked) el.style.cursor = "not-allowed";
    const c = document.createElement("canvas");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.max(2, Math.round(l.w * scale * dpr));
    c.height = Math.max(2, Math.round(l.h * scale * dpr));
    c.style.cssText = "width:100%;height:100%;display:block;pointer-events:none";
    el.appendChild(c);
    const cctx = c.getContext("2d");
    cctx.scale(scale * dpr, scale * dpr);
    drawLayerContent(cctx, l).catch(() => {});
    if (l.type === "text") el.addEventListener("dblclick", () => editTextInline(l, el));
    el.addEventListener("pointerdown", (e) => startDrag(e, l));
    stage.appendChild(el);
  });
  renderSelection();
  renderSplit();
}
async function renderSplit() {
  const box = $("#splitStage");
  if (!splitTabId || splitTabId === activeTabId) { box.hidden = true; return; }
  const tab = tabs.find((t) => t.id === splitTabId);
  const p = tab && projectById(tab.projectId);
  if (!p) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<div class="split-label">${esc(p.name)} — click to edit this one</div>`;
  const thumb = await renderThumb(p, 0, 520, 640);
  thumb.style.cursor = "pointer";
  thumb.addEventListener("click", () => { const cur = activeTabId; splitTabId = cur; switchTab(tab.id); });
  box.appendChild(thumb);
}
function renderSelection() {
  const p = activeProject(); if (!p) return;
  const ed = editorFor(activeTabId);
  const scale = ed._scale || stageScale(p);
  $$(".sel-box,.sel-handle", $("#stage")).forEach((e) => e.remove());
  const page = curPage();
  ed.selected.forEach((id) => {
    const l = page.layers.find((x) => x.id === id);
    if (!l || l.hidden) return;
    const box = document.createElement("div");
    box.className = "sel-box";
    box.style.left = l.x * scale + "px"; box.style.top = l.y * scale + "px";
    box.style.width = l.w * scale + "px"; box.style.height = l.h * scale + "px";
    box.style.transform = `rotate(${l.rotation || 0}deg)`;
    $("#stage").appendChild(box);
    if (ed.selected.length === 1 && !l.locked) {
      const mk = (cls, x, y, cursor, fn) => {
        const h = document.createElement("div");
        h.className = "sel-handle " + cls;
        h.style.left = `calc(${x}px - 7px)`; h.style.top = `calc(${y}px - 7px)`;
        h.style.cursor = cursor;
        h.addEventListener("pointerdown", (e) => { e.stopPropagation(); fn(e, l); });
        $("#stage").appendChild(h);
      };
      mk("se", (l.x + l.w) * scale, (l.y + l.h) * scale, "nwse-resize", startResize);
      mk("e", (l.x + l.w) * scale, (l.y + l.h / 2) * scale, "ew-resize", (e, layer) => startResize(e, layer, "x"));
      mk("s", (l.x + l.w / 2) * scale, (l.y + l.h) * scale, "ns-resize", (e, layer) => startResize(e, layer, "y"));
      const rot = document.createElement("div");
      rot.className = "sel-handle";
      rot.title = "Drag to rotate";
      rot.style.cssText = `left:calc(${(l.x + l.w / 2) * scale}px - 7px);top:calc(${l.y * scale - 34}px - 7px);border-radius:50%;cursor:grab`;
      rot.addEventListener("pointerdown", (e) => { e.stopPropagation(); startRotate(e, l); });
      $("#stage").appendChild(rot);
    }
  });
}
function selectLayer(id, additive) {
  const ed = editorFor(activeTabId);
  if (additive) {
    ed.selected = ed.selected.includes(id) ? ed.selected.filter((x) => x !== id) : [...ed.selected, id];
  } else ed.selected = id ? [id] : [];
  renderSelection(); renderProps();
  if (["layers", "vip", "images"].includes(ed.tool)) renderPanel();
}
function startDrag(e, layer) {
  if (e.button !== 0) return;
  const ed = editorFor(activeTabId);
  if (!ed.selected.includes(layer.id)) selectLayer(layer.id, e.shiftKey);
  else if (e.shiftKey) { selectLayer(layer.id, true); return; }
  if (layer.locked) return;
  e.preventDefault();
  const p = activeProject(), page = curPage(), scale = ed._scale || 1;
  const sel = page.layers.filter((l) => ed.selected.includes(l.id) && !l.locked);
  const start = sel.map((l) => ({ l, x: l.x, y: l.y }));
  const sx = e.clientX, sy = e.clientY;
  let moved = false;
  const move = (ev) => {
    const dx = (ev.clientX - sx) / scale, dy = (ev.clientY - sy) / scale;
    if (!moved && Math.abs(dx) + Math.abs(dy) > 2) { pushUndo(); moved = true; }
    if (!moved) return;
    let nx = start[0].x + dx, ny = start[0].y + dy;
    $$(".guide", $("#stage")).forEach((g) => g.remove());
    if (state.settings.snap && sel.length === 1) {
      const others = page.layers.filter((l) => l.id !== layer.id && !l.hidden);
      const snapped = PH.snapPosition(layer, nx, ny, others, p.w, p.h, 8 / scale);
      nx = snapped.x; ny = snapped.y;
      snapped.guides.forEach((g) => {
        const el = document.createElement("div");
        el.className = "guide";
        if (g.axis === "x") el.style.cssText = `left:${g.at * scale}px;top:0;width:1px;height:100%`;
        else el.style.cssText = `top:${g.at * scale}px;left:0;height:1px;width:100%`;
        $("#stage").appendChild(el);
      });
    }
    const ddx = nx - start[0].x, ddy = ny - start[0].y;
    start.forEach(({ l, x, y }) => { l.x = Math.round(x + ddx); l.y = Math.round(y + ddy); });
    renderStageSoft();
  };
  const up = () => {
    removeEventListener("pointermove", move); removeEventListener("pointerup", up);
    $$(".guide", $("#stage")).forEach((g) => g.remove());
    if (moved) { touchProject(p); renderStage(); renderProps(); }
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up);
}
/* cheap reposition without full rebuild */
function renderStageSoft() {
  const p = activeProject(), ed = editorFor(activeTabId), scale = ed._scale || 1;
  const page = curPage();
  $$(".layer-el", $("#stage")).forEach((el) => {
    const l = page.layers.find((x) => x.id === el.dataset.layerId);
    if (!l) return;
    el.style.left = l.x * scale + "px"; el.style.top = l.y * scale + "px";
    el.style.width = l.w * scale + "px"; el.style.height = l.h * scale + "px";
    el.style.transform = `rotate(${l.rotation || 0}deg)`;
  });
  renderSelection();
}
function startResize(e, layer, axis) {
  e.preventDefault();
  const ed = editorFor(activeTabId), scale = ed._scale || 1, p = activeProject();
  const sx = e.clientX, sy = e.clientY, ow = layer.w, oh = layer.h, osize = layer.size;
  pushUndo();
  const move = (ev) => {
    const dx = (ev.clientX - sx) / scale, dy = (ev.clientY - sy) / scale;
    if (axis !== "y") layer.w = Math.max(20, Math.round(ow + dx));
    if (axis !== "x") layer.h = Math.max(16, Math.round(oh + dy));
    if (layer.type === "text" && !axis) layer.size = Math.max(8, Math.round(osize * layer.w / ow));
    renderStageSoft();
  };
  const up = () => {
    removeEventListener("pointermove", move); removeEventListener("pointerup", up);
    touchProject(p); renderStage(); renderProps();
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up);
}
function startRotate(e, layer) {
  e.preventDefault();
  const ed = editorFor(activeTabId), scale = ed._scale || 1, p = activeProject();
  const stageRect = $("#stage").getBoundingClientRect();
  const cx = stageRect.left + (layer.x + layer.w / 2) * scale;
  const cy = stageRect.top + (layer.y + layer.h / 2) * scale;
  pushUndo();
  const move = (ev) => {
    let deg = Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180 / Math.PI + 90;
    if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
    layer.rotation = Math.round(deg);
    renderStageSoft();
  };
  const up = () => {
    removeEventListener("pointermove", move); removeEventListener("pointerup", up);
    touchProject(p); renderStage(); renderProps();
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up);
}
function editTextInline(layer, el) {
  const p = activeProject(), ed = editorFor(activeTabId), scale = ed._scale || 1;
  const ta = document.createElement("textarea");
  ta.value = layer.text;
  ta.style.cssText = `position:absolute;left:${layer.x * scale}px;top:${layer.y * scale}px;
    width:${layer.w * scale}px;height:${Math.max(60, layer.h * scale)}px;z-index:60;
    font-family:'${layer.font}';font-size:${layer.size * scale}px;font-weight:${layer.bold ? 700 : 400};
    color:${layer.color};background:rgba(255,255,255,.92);border:2px solid var(--accent);
    border-radius:8px;padding:4px;resize:none;outline:none`;
  $("#stage").appendChild(ta);
  ta.focus(); ta.select();
  let done = false;
  const finish = () => {
    if (done) return; done = true;
    pushUndo();
    layer.text = ta.value.replace(/\n+$/, "");
    layer.name = layer.text.slice(0, 28) || "Text";
    ta.remove();
    touchProject(p); renderStage(); renderProps();
  };
  ta.addEventListener("blur", finish);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Escape") ta.blur();
    e.stopPropagation();
  });
}

function renderRail() {
  const rail = $("#toolRail"); rail.innerHTML = "";
  const ed = editorFor(activeTabId);
  TOOLS.forEach((t) => {
    const b = document.createElement("button");
    b.className = "rail-btn" + (ed.tool === t.id ? " on" : "");
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${t.icon}</svg>${t.label}${t.id === "vip" ? '<span class="vip-tag rail-vip">VIP</span>' : ""}`;
    b.addEventListener("click", () => { ed.tool = t.id; renderRail(); renderPanel(); });
    rail.appendChild(b);
  });
}
function addLayer(layer) {
  const p = activeProject(), page = curPage();
  pushUndo();
  page.layers.push(layer);
  touchProject(p);
  selectLayer(layer.id);
  renderStage(); renderProps();
  if (editorFor(activeTabId).tool === "layers") renderPanel();
}
function centerXY(p, w, h) { return { x: Math.round((p.w - w) / 2), y: Math.round((p.h - h) / 2) }; }

async function renderPanel() {
  const panel = $("#toolPanel");
  const ed = editorFor(activeTabId);
  const p = activeProject();
  if (!p) { panel.innerHTML = ""; return; }
  const page = curPage();
  if (ed.tool === "templates") {
    panel.innerHTML = `<h3>Templates</h3>
      <input class="panel-search" id="panelTemplateSearch" placeholder="Search templates…">
      <div id="panelTemplates"></div>`;
    const draw = async (q) => {
      const box = $("#panelTemplates"); box.innerHTML = "";
      for (const t of PH.searchTemplates(q, "all").slice(0, 14)) {
        const b = document.createElement("button");
        b.className = "text-preset";
        b.innerHTML = `<b>${esc(t.name)}</b><br><span style="color:var(--muted);font-size:12px;text-transform:capitalize">${esc(t.category)} · ${t.w}×${t.h} — replaces this design</span>`;
        b.addEventListener("click", () => {
          openDialog("Use this template?", `<p>Replace “${esc(p.name)}” with the “${esc(t.name)}” template? Undo can bring it back.</p>
            <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button>
            <button class="primary-btn" id="applyTpl">Use template</button></div>`);
          $("#applyTpl").addEventListener("click", () => {
            pushUndo();
            const fresh = PH.createProject(t.name, t.w, t.h, t);
            p.w = fresh.w; p.h = fresh.h; p.pages = fresh.pages; p.templateId = t.id;
            ed.pageIdx = 0; ed.selected = [];
            touchProject(p); closeDialog(); showEditor(p);
          });
        });
        box.appendChild(b);
      }
    };
    $("#panelTemplateSearch").addEventListener("input", (e) => draw(e.target.value));
    draw("");
  }
  else if (ed.tool === "text") {
    const presets = [
      { label: "Add a heading", font: "Anton", size: 120, text: "Add a heading" },
      { label: "Add a subheading", font: "Montserrat", size: 56, text: "Add a subheading" },
      { label: "Add body text", font: "Inter", size: 36, text: "Add a little bit of body text" },
      { label: "Handwritten note", font: "Caveat", size: 72, text: "handwritten note" },
      { label: "Elegant title", font: "Playfair Display", size: 84, text: "Elegant title" },
    ];
    panel.innerHTML = `<h3>Text</h3>` + presets.map((x, i) =>
      `<button class="text-preset" data-preset="${i}" style="font-family:'${x.font}';font-size:${Math.min(30, x.size / 4)}px">${esc(x.label)}</button>`).join("")
      + `<h4>Fonts (${allFonts().length}) — tap to apply to selected text</h4><div id="fontList"></div>
         <p class="empty-note">Anton, Bebas Neue and Pacifico have one weight, so Bold there is a made bold. Italic is a slant — no bundled font ships a true italic.</p>
         <button class="text-preset" id="ownFontBtn"><b>Upload your own font</b> <span class="vip-tag">VIP</span></button>
         <p class="empty-note">Text effects (curve, neon, glitch…) are in the right panel when text is selected.</p>`;
    $$("[data-preset]", panel).forEach((b) => b.addEventListener("click", () => {
      const x = presets[+b.dataset.preset];
      const w = Math.min(p.w - 120, 900);
      const { x: cx, y: cy } = centerXY(p, w, x.size * 1.4);
      addLayer(PH.textLayer(x.text, cx, cy, w, { font: x.font, size: x.size, h: x.size * 1.5, color: "#111827", align: "center" }));
    }));
    const fl = $("#fontList");
    const sel = selectedLayers().find((l) => l.type === "text");
    allFonts().forEach((f, fi) => {
      const b = document.createElement("button");
      b.className = "font-row" + (sel && sel.font === f ? " on" : "");
      const vip = fi >= PH.FONTS.length || ["Pacifico", "Playfair Display", "Anton", "Caveat"].includes(f);
      b.innerHTML = `<span style="font-family:'${esc(f)}';font-size:17px;line-height:1.35;white-space:nowrap">${esc(f)}</span><span style="display:flex;gap:6px;align-items:center">${vip ? '<span class="vip-tag">VIP</span>' : ""}<span style="font-family:'${esc(f)}';color:var(--muted);font-size:14px;line-height:1.35;white-space:nowrap">AaBb 123</span></span>`;
      b.addEventListener("click", () => {
        const target = selectedLayers().filter((l) => l.type === "text");
        if (!target.length) { toast("Select a text layer first, or add text above"); return; }
        pushUndo(); target.forEach((l) => { l.font = f; });
        touchProject(p); renderStage(); renderPanel(); renderProps();
      });
      fl.appendChild(b);
    });
    $("#ownFontBtn").addEventListener("click", uploadOwnFont);
  }
  else if (ed.tool === "vip") { renderVipPanel(panel, p); }
  else if (ed.tool === "elements") {
    panel.innerHTML = `<h3>Elements</h3>
      <input class="panel-search" id="elementSearch" placeholder="Search shapes, arrows, badges…">
      <div class="element-grid" id="elementGrid"></div>
      <h4>Color palettes</h4><div id="paletteBox"></div>
      <p class="empty-note">All ${PH.SHAPES.length} elements unlocked <span class="vip-tag">VIP</span> — charts, QR, tables and collages live in the VIP panel.</p>`;
    const draw = (q) => {
      const grid = $("#elementGrid"); grid.innerHTML = "";
      PH.SHAPES.filter((s) => !q || (s.name + " " + s.tags).toLowerCase().includes(q.toLowerCase()))
        .forEach((s) => {
          const b = document.createElement("button");
          b.className = "element-btn"; b.title = s.name;
          b.innerHTML = `<svg viewBox="0 0 100 100"><path d="${s.d}" fill="var(--accent)" fill-rule="evenodd"/></svg>`;
          b.addEventListener("click", () => {
            const size = Math.round(Math.min(p.w, p.h) * 0.28);
            const { x, y } = centerXY(p, size, size);
            addLayer(PH.shapeLayer(s.id, x, y, size, size, { fill: state.brand.colors[0] || "#ff6b4a" }));
          });
          grid.appendChild(b);
        });
      if (!grid.children.length) grid.innerHTML = '<p class="empty-note">No elements match.</p>';
    };
    $("#elementSearch").addEventListener("input", (e) => draw(e.target.value));
    draw("");
    const pb = $("#paletteBox");
    PH.PALETTES.forEach((pal) => {
      const row = document.createElement("div");
      row.className = "prop-row";
      row.innerHTML = `<label>${esc(pal.name)}</label><div class="swatches">${pal.colors.map((c) =>
        `<button class="swatch" data-color="${c}" style="background:${c}" title="${c}"></button>`).join("")}</div>`;
      $$(".swatch", row).forEach((b) => b.addEventListener("click", () => applyColorToSelection(b.dataset.color)));
      pb.appendChild(row);
    });
  }
  else if (ed.tool === "images") {
    panel.innerHTML = `<h3>Images</h3>
      <button class="primary-btn" id="uploadImgBtn" style="width:100%">Upload image</button>
      <p class="empty-note">Or drag &amp; drop an image onto the canvas, or paste one (Ctrl+V).</p>
      <h4>Photo magic <span class="vip-tag">VIP</span></h4>
      <button class="text-preset" id="imgBgRemove"><b>Background remover</b><br><span class="preset-sub">Transparent cut-out, on your PC</span></button>
      <button class="text-preset" id="imgEraser"><b>Magic eraser</b><br><span class="preset-sub">Brush away anything</span></button>
      <button class="text-preset" id="imgExpand"><b>Magic expand</b><br><span class="preset-sub">Grow the photo with fill</span></button>
      <button class="text-preset" id="imgSvg"><b>Import SVG</b><br><span class="preset-sub">Vector art layer</span></button>`;
    $("#uploadImgBtn").addEventListener("click", () => pickFile("image/*", (dataUrl) => addImageLayer(dataUrl)));
    $("#imgBgRemove").addEventListener("click", () => { if (vipNeedImage()) openBgRemove(selectedImage()); });
    $("#imgEraser").addEventListener("click", () => { if (vipNeedImage()) openMagicErase(selectedImage()); });
    $("#imgExpand").addEventListener("click", () => { if (vipNeedImage()) openMagicExpand(selectedImage()); });
    $("#imgSvg").addEventListener("click", importSvg);
  }
  else if (ed.tool === "background") {
    panel.innerHTML = `<h3>Background</h3>
      <h4>Solid colors</h4><div class="bg-grid" id="bgSolids"></div>
      <div class="prop-row" style="margin-top:10px"><label>Custom</label><input type="color" id="bgCustom" value="#ffffff">
      <button class="ghost-btn" id="bgCustomGo">Apply</button></div>
      <h4>Gradients</h4><div class="bg-grid" id="bgGrads"></div>
      <h4>Patterns</h4><div id="bgPatterns"></div>
      <div class="prop-row"><label>Pattern color</label><input type="color" id="patternColor" value="#ff6b4a"></div>`;
    const solids = ["#ffffff", "#111827", "#ff6b4a", "#ffd23f", "#2ec4b6", "#8b5cf6", "#ec4899", "#0ea5e9", "#fef3c7", "#ecfdf5", "#fdf4ff", "#1e3a8a"];
    solids.forEach((c) => {
      const b = document.createElement("button");
      b.className = "bg-btn"; b.style.background = c; b.title = c;
      b.addEventListener("click", () => setBackground({ kind: "solid", color: c }));
      $("#bgSolids").appendChild(b);
    });
    $("#bgCustomGo").addEventListener("click", () => setBackground({ kind: "solid", color: $("#bgCustom").value }));
    PH.GRADIENTS.forEach((g) => {
      const b = document.createElement("button");
      b.className = "bg-btn"; b.title = g.name;
      b.style.background = `linear-gradient(135deg, ${g.from}, ${g.to})`;
      b.addEventListener("click", () => setBackground({ kind: "gradient", from: g.from, to: g.to, angle: g.angle }));
      $("#bgGrads").appendChild(b);
    });
    PH.PATTERNS.forEach((pat) => {
      const b = document.createElement("button");
      b.className = "text-preset"; b.textContent = pat.name;
      b.addEventListener("click", () => setBackground({
        kind: "pattern", pattern: pat.id, color: "#ffffff",
        patternColor: $("#patternColor").value,
      }));
      $("#bgPatterns").appendChild(b);
    });
  }
  else if (ed.tool === "brand") {
    panel.innerHTML = `<h3>Brand kit</h3>
      <h4>Colors — tap to apply</h4>
      <div class="swatches">${state.brand.colors.map((c) => `<button class="swatch" data-brand-color="${c}" style="background:${c}" title="${c}"></button>`).join("") || '<span class="empty-note">No brand colors yet — add them on Home.</span>'}</div>
      <h4>Font</h4>
      <button class="text-preset" id="brandFontApply" style="font-family:'${esc(state.brand.font)}';font-size:20px">Apply ${esc(state.brand.font)} to selected text</button>
      <h4>Logo</h4>
      ${state.brand.logo ? `<img src="${state.brand.logo}" style="max-width:100%;border-radius:10px"><button class="ghost-btn" id="brandLogoAdd" style="margin-top:8px">Add logo to design</button>`
        : '<p class="empty-note">No brand logo yet — upload one on Home.</p>'}`;
    $$("[data-brand-color]", panel).forEach((b) => b.addEventListener("click", () => applyColorToSelection(b.dataset.brandColor)));
    $("#brandFontApply").addEventListener("click", () => {
      const target = selectedLayers().filter((l) => l.type === "text");
      if (!target.length) { toast("Select a text layer first"); return; }
      pushUndo(); target.forEach((l) => { l.font = state.brand.font; });
      touchProject(p); renderStage(); renderProps();
    });
    const add = $("#brandLogoAdd");
    if (add) add.addEventListener("click", () => addImageLayer(state.brand.logo));
  }
  else if (ed.tool === "layers") {
    panel.innerHTML = `<h3>Layers</h3><div id="layerList"></div>
      <p class="empty-note">Top of the list = front. Shift-click on canvas for multi-select.</p>`;
    const list = $("#layerList");
    [...page.layers].reverse().forEach((l) => {
      const row = document.createElement("div");
      row.className = "layer-row" + (ed.selected.includes(l.id) ? " on" : "");
      row.innerHTML = `<span>${{ text: "T", image: "▦", shape: "◆", chart: "📊", table: "▤", qr: "▩", draw: "✎", mockup: "▭" }[l.type] || "◆"}</span>
        <span class="lname">${esc(l.name)}</span>
        <button class="icon-btn" data-a="up" title="Bring forward">↑</button>
        <button class="icon-btn" data-a="down" title="Send backward">↓</button>
        <button class="icon-btn ${l.locked ? "on" : ""}" data-a="lock" title="Lock">${l.locked ? "🔒" : "🔓"}</button>
        <button class="icon-btn ${l.hidden ? "on" : ""}" data-a="hide" title="Hide/show">${l.hidden ? "🙈" : "👁"}</button>`;
      row.addEventListener("click", (e) => { if (!e.target.closest("[data-a]")) selectLayer(l.id, e.shiftKey); });
      $$("[data-a]", row).forEach((b) => b.addEventListener("click", () => {
        pushUndo();
        if (b.dataset.a === "up") PH.moveLayer(page.layers, l.id, 1);
        if (b.dataset.a === "down") PH.moveLayer(page.layers, l.id, -1);
        if (b.dataset.a === "lock") l.locked = !l.locked;
        if (b.dataset.a === "hide") l.hidden = !l.hidden;
        touchProject(p); renderStage(); renderPanel(); renderProps();
      }));
      list.appendChild(row);
    });
    if (!page.layers.length) list.innerHTML = '<p class="empty-note">No layers yet. Add text or an element.</p>';
  }
}
function setBackground(bg) {
  pushUndo();
  curPage().bg = bg;
  touchProject(activeProject());
  renderStage(); renderPageBar();
}
function selectedLayers() {
  const page = curPage(); if (!page) return [];
  const ed = editorFor(activeTabId);
  return page.layers.filter((l) => ed.selected.includes(l.id));
}
function applyColorToSelection(color) {
  const sel = selectedLayers();
  if (!sel.length) { setBackground({ kind: "solid", color }); toast("No layer selected — set as background"); return; }
  pushUndo();
  sel.forEach((l) => {
    if (l.type === "text" || l.type === "chart" || l.type === "qr" || l.type === "draw") l.color = color;
    if (l.type === "shape") l.fill = color;
    if (l.type === "table") l.headerColor = color;
    if (l.type === "mockup") l.frameColor = color;
  });
  touchProject(activeProject()); renderStage(); renderProps();
}
async function addImageLayer(dataUrl) {
  const p = activeProject();
  try {
    const img = await loadImage(dataUrl);
    const maxW = p.w * 0.7, maxH = p.h * 0.7;
    const s = Math.min(maxW / img.width, maxH / img.height, 1);
    const w = Math.round(img.width * s), h = Math.round(img.height * s);
    const { x, y } = centerXY(p, w, h);
    addLayer(PH.imageLayer(dataUrl, x, y, w, h));
  } catch (e) { toast("That image could not be loaded"); }
}
async function renderPageBar() {
  const p = activeProject(); if (!p) return;
  const ed = editorFor(activeTabId);
  const bar = $("#pageBar"); bar.innerHTML = "";
  for (let i = 0; i < p.pages.length; i++) {
    const b = document.createElement("button");
    b.className = "page-thumb" + (i === ed.pageIdx ? " on" : "");
    b.title = "Page " + (i + 1);
    b.appendChild(await renderThumb(p, i, 96, 64));
    b.addEventListener("click", () => { ed.pageIdx = i; ed.selected = []; renderStage(); renderProps(); renderPageBar(); renderPanel(); });
    bar.appendChild(b);
  }
  const mk = (label, title, fn) => {
    const b = document.createElement("button");
    b.className = "ghost-btn"; b.textContent = label; b.title = title;
    b.addEventListener("click", fn); bar.appendChild(b);
  };
  mk("+ Page", "Add page", () => {
    pushUndo();
    p.pages.splice(ed.pageIdx + 1, 0, PH.page(PH.clone(curPage().bg), []));
    ed.pageIdx++; touchProject(p); renderStage(); renderPageBar(); renderProps();
  });
  mk("Duplicate page", "Duplicate page", () => {
    pushUndo();
    const copy = PH.clone(curPage()); copy.id = PH.uid("page");
    copy.layers.forEach((l) => { l.id = PH.uid("layer"); });
    p.pages.splice(ed.pageIdx + 1, 0, copy);
    ed.pageIdx++; touchProject(p); renderStage(); renderPageBar();
  });
  mk("← Move", "Move page left", () => {
    if (ed.pageIdx === 0) return;
    pushUndo();
    [p.pages[ed.pageIdx - 1], p.pages[ed.pageIdx]] = [p.pages[ed.pageIdx], p.pages[ed.pageIdx - 1]];
    ed.pageIdx--; touchProject(p); renderPageBar();
  });
  mk("Move →", "Move page right", () => {
    if (ed.pageIdx >= p.pages.length - 1) return;
    pushUndo();
    [p.pages[ed.pageIdx + 1], p.pages[ed.pageIdx]] = [p.pages[ed.pageIdx], p.pages[ed.pageIdx + 1]];
    ed.pageIdx++; touchProject(p); renderPageBar();
  });
  mk("Delete page", "Delete page", () => {
    if (p.pages.length === 1) { toast("A design needs at least one page"); return; }
    pushUndo();
    p.pages.splice(ed.pageIdx, 1);
    ed.pageIdx = Math.max(0, ed.pageIdx - 1);
    touchProject(p); renderStage(); renderPageBar(); renderProps();
  });
  const label = document.createElement("span");
  label.style.color = "var(--muted)";
  label.textContent = `Page ${ed.pageIdx + 1} of ${p.pages.length} · ${p.w}×${p.h}`;
  bar.appendChild(label);
}

function renderProps() {
  const panel = $("#propsPanel");
  const p = activeProject();
  if (!p) { panel.innerHTML = ""; return; }
  const sel = selectedLayers();
  if (!sel.length) {
    panel.innerHTML = `<h3>Design</h3>
      <p class="empty-note">Click a layer to edit it. Double-click text to type. Shift-click for multi-select.</p>
      <div class="prop-row"><label>Size</label><span>${p.w} × ${p.h} px</span></div>
      <div class="prop-row"><label>Pages</label><span>${p.pages.length}</span></div>
      <button class="ghost-btn" id="propsResize" style="width:100%">Resize design…</button>
      <h4 style="margin:18px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Shortcuts</h4>
      <button class="ghost-btn" id="propsShortcuts" style="width:100%">Keyboard shortcuts</button>`;
    $("#propsResize").addEventListener("click", openResizeDialog);
    $("#propsShortcuts").addEventListener("click", openShortcuts);
    return;
  }
  const l = sel[0];
  const multi = sel.length > 1;
  let html = `<h3>${multi ? sel.length + " layers selected" : esc(l.name)}</h3>
    <div class="prop-grid">
      <button class="ghost-btn" id="propDup">Duplicate</button>
      <button class="ghost-btn" id="propDel">Delete</button>
      <button class="ghost-btn" id="propFront">Bring forward</button>
      <button class="ghost-btn" id="propBack">Send backward</button>
    </div>
    <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Align</h4>
    <div class="prop-grid">
      ${["left", "centerX", "right", "top", "centerY", "bottom"].map((m) =>
        `<button class="ghost-btn" data-align="${m}">${{ left: "← Left", centerX: "↔ Center", right: "Right →", top: "↑ Top", centerY: "↕ Middle", bottom: "Bottom ↓" }[m]}</button>`).join("")}
    </div>`;
  if (!multi) {
    html += `
    <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Position &amp; size</h4>
    <div class="prop-grid">
      <div class="prop-row"><label>X</label><input type="number" id="ppX" value="${Math.round(l.x)}"></div>
      <div class="prop-row"><label>Y</label><input type="number" id="ppY" value="${Math.round(l.y)}"></div>
      <div class="prop-row"><label>Width</label><input type="number" id="ppW" value="${Math.round(l.w)}"></div>
      <div class="prop-row"><label>Height</label><input type="number" id="ppH" value="${Math.round(l.h)}"></div>
    </div>
    <div class="prop-row"><label>Rotation</label><input type="range" id="ppRot" min="-180" max="180" value="${l.rotation || 0}"><span>${l.rotation || 0}°</span></div>
    <div class="prop-row"><label>Opacity</label><input type="range" id="ppOp" min="5" max="100" value="${Math.round((l.opacity ?? 1) * 100)}"></div>
    <div class="prop-row"><label>Locked</label><button class="toggle ${l.locked ? "on" : ""}" id="ppLock" aria-label="Locked"></button></div>`;
    if (l.type === "text") {
      html += `
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Text</h4>
      <textarea id="ppText" rows="3" style="width:100%;background:var(--surface2);border:1px solid var(--border);border-radius:9px;padding:8px">${esc(l.text)}</textarea>
      <div class="prop-row"><label>Font</label><select id="ppFont">${allFonts().map((f) => `<option ${f === l.font ? "selected" : ""} style="font-family:'${esc(f)}'">${esc(f)}</option>`).join("")}</select></div>
      <div class="prop-row"><label>Size</label><input type="range" id="ppSize" min="10" max="300" value="${l.size}"><span>${Math.round(l.size)}</span></div>
      <div class="prop-row"><label>Color</label><input type="color" id="ppColor" value="${l.color}">
        <button class="tool-btn ${l.bold ? "on" : ""}" id="ppBold"><b>B</b></button>
        <button class="tool-btn ${l.italic ? "on" : ""}" id="ppItalic"><i>I</i></button></div>
      <div class="prop-row"><label>Align</label><div class="seg" style="flex:1">
        ${["left", "center", "right"].map((a) => `<button data-talign="${a}" class="${l.align === a ? "on" : ""}">${a}</button>`).join("")}
      </div></div>
      <div class="prop-row"><label>Line spacing</label><input type="range" id="ppLine" min="80" max="200" value="${Math.round(l.lineHeight * 100)}"></div>
      <div class="prop-row"><label>Letter spacing</label><input type="range" id="ppLetter" min="-2" max="30" value="${l.letterSpacing || 0}"></div>
      <div class="prop-row"><label>Outline</label><input type="color" id="ppOutline" value="${l.outline || "#ffffff"}">
        <input type="range" id="ppOutlineW" min="0" max="24" value="${l.outlineWidth || 0}"></div>
      <div class="prop-row"><label>Shadow</label><button class="toggle ${l.shadow ? "on" : ""}" id="ppShadow" aria-label="Shadow"></button></div>
      <div class="prop-row"><label>Background pill</label><input type="color" id="ppPill" value="${l.pill || "#ffd23f"}">
        <button class="ghost-btn" id="ppPillOn">${l.pill ? "Remove" : "Add"}</button></div>
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Text effects <span class="vip-tag">VIP</span></h4>
      <div class="prop-grid">
        ${[["none", "None"], ["curve", "Curve"], ["neon", "Neon"], ["glow", "Glow"],
           ["glitch", "Glitch"], ["outline", "Outline"], ["shadow", "Shadow"]]
          .map(([v, label]) => `<button class="ghost-btn ${(l.effect || "none") === v ? "on-btn" : ""}" data-teffect="${v}">${label}</button>`).join("")}
      </div>
      <div class="prop-row" style="margin-top:10px"><label>Effect color</label>
        <input type="color" id="ppEffectColor" value="${l.effectColor || "#22d3ee"}"></div>
      <div class="prop-row"><label>Curve amount</label>
        <input type="range" id="ppCurve" min="-100" max="100" value="${l.curve || 45}"></div>`;
    }
    if (l.type === "shape") {
      html += `
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Shape</h4>
      <div class="prop-row"><label>Fill</label><input type="color" id="ppFill" value="${l.fill}">
        <input type="color" id="ppFill2" value="${l.fill2 || "#8b5cf6"}"></div>
      <div class="prop-row"><label>Gradient fill</label><button class="toggle ${l.gradient ? "on" : ""}" id="ppGrad" aria-label="Gradient fill"></button></div>`;
    }
    if (l.type === "image") {
      html += `
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Image</h4>
      <div class="prop-row"><label>Fit</label><div class="seg" style="flex:1">
        ${["cover", "contain", "fill"].map((f) => `<button data-fit="${f}" class="${l.fit === f ? "on" : ""}">${f}</button>`).join("")}
      </div></div>
      <div class="prop-grid">
        <button class="ghost-btn" id="ppFlipX">Flip ↔</button>
        <button class="ghost-btn" id="ppFlipY">Flip ↕</button>
      </div>
      <div class="prop-row"><label>Corner radius</label><input type="range" id="ppRadius" min="0" max="200" value="${l.radius}"></div>
      <div class="prop-row"><label>Brightness</label><input type="range" id="ppBright" min="20" max="200" value="${l.brightness}"></div>
      <div class="prop-row"><label>Contrast</label><input type="range" id="ppContrast" min="20" max="200" value="${l.contrast}"></div>
      <div class="prop-row"><label>Saturation</label><input type="range" id="ppSat" min="0" max="250" value="${l.saturation}"></div>
      <div class="prop-row"><label>Blur</label><input type="range" id="ppBlur" min="0" max="20" value="${l.blur}"></div>
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Crop (%)</h4>
      <div class="prop-grid">
        <div class="prop-row"><label>Left</label><input type="number" id="ppCropX" min="0" max="90" value="${l.cropX}"></div>
        <div class="prop-row"><label>Top</label><input type="number" id="ppCropY" min="0" max="90" value="${l.cropY}"></div>
        <div class="prop-row"><label>Width</label><input type="number" id="ppCropW" min="10" max="100" value="${l.cropW}"></div>
        <div class="prop-row"><label>Height</label><input type="number" id="ppCropH" min="10" max="100" value="${l.cropH}"></div>
      </div>
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Photo magic <span class="vip-tag">VIP</span></h4>
      <div class="prop-grid">
        <button class="ghost-btn" id="ppBgRemove">Remove background</button>
        <button class="ghost-btn" id="ppEraser">Magic eraser</button>
        <button class="ghost-btn" id="ppExpand">Magic expand</button>
        <button class="ghost-btn" id="ppPalette">Colors from photo</button>
        <button class="ghost-btn" id="ppReplace">Replace image</button>
      </div>
      <div class="prop-row" style="margin-top:10px"><label>Photo effect</label>
        <select id="ppImgEffect">
          ${[["none", "None"], ["duotone", "Duotone"], ["vignette", "Vignette"], ["blur-bg", "Blur background"]]
            .map(([v, label]) => `<option value="${v}" ${(l.effect || "none") === v ? "selected" : ""}>${label}</option>`).join("")}
        </select></div>
      <div class="prop-row"><label>Duotone</label>
        <input type="color" id="ppDuoDark" value="${l.duoDark || "#1e1b4b"}">
        <input type="color" id="ppDuoLight" value="${l.duoLight || "#f0abfc"}"></div>
      <div class="prop-row"><label>Frame mask</label>
        <select id="ppMask">
          ${[["none", "None"], ["circle", "Circle"], ["blob", "Blob"], ["arch", "Arch"]]
            .map(([v, label]) => `<option value="${v}" ${(l.mask || "none") === v ? "selected" : ""}>${label}</option>`).join("")}
        </select></div>`;
    }
    if (l.type === "chart") {
      html += `
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Chart <span class="vip-tag">VIP</span></h4>
      <div class="prop-row"><label>Type</label><div class="seg" style="flex:1">
        ${["bar", "line", "pie"].map((t) => `<button data-charttype="${t}" class="${l.chartType === t ? "on" : ""}">${t}</button>`).join("")}
      </div></div>
      <div class="prop-row"><label>Title</label><input type="text" id="ppChartTitle" value="${esc(l.title || "")}"></div>
      <label style="color:var(--muted);font-size:12px">Data — one per line, Label: value</label>
      <textarea id="ppChartData" rows="5" style="width:100%;background:var(--surface2);border:1px solid var(--border);border-radius:9px;padding:8px;margin:6px 0 10px">${esc(l.data)}</textarea>
      <div class="prop-row"><label>Bar color</label><input type="color" id="ppChartColor" value="${l.color}">
        <label style="width:auto">Multi</label><button class="toggle ${l.multiColor ? "on" : ""}" id="ppChartMulti" aria-label="Multi color"></button></div>
      <div class="prop-row"><label>Text</label><input type="color" id="ppChartText" value="${l.textColor}">
        <label style="width:auto">Back</label><input type="color" id="ppChartBg" value="${l.bg}"></div>
      <div class="prop-row"><label>Font size</label><input type="range" id="ppChartFs" min="14" max="64" value="${l.fontSize}"></div>`;
    }
    if (l.type === "table") {
      html += `
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Table <span class="vip-tag">VIP</span></h4>
      <label style="color:var(--muted);font-size:12px">Cells — commas between, one row per line. First row is the header.</label>
      <textarea id="ppTableData" rows="6" style="width:100%;background:var(--surface2);border:1px solid var(--border);border-radius:9px;padding:8px;margin:6px 0 10px">${esc(l.data)}</textarea>
      <div class="prop-row"><label>Header</label><input type="color" id="ppTableHead" value="${l.headerColor}">
        <label style="width:auto">Text</label><input type="color" id="ppTableText" value="${l.textColor}"></div>
      <div class="prop-row"><label>Font size</label><input type="range" id="ppTableFs" min="14" max="64" value="${l.fontSize}"></div>`;
    }
    if (l.type === "qr") {
      html += `
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">QR code <span class="vip-tag">VIP</span></h4>
      <div class="prop-row"><label>Link / text</label><input type="text" id="ppQrText" value="${esc(l.text)}"></div>
      <div class="prop-row"><label>Code</label><input type="color" id="ppQrColor" value="${l.color}">
        <label style="width:auto">Back</label><input type="color" id="ppQrBg" value="${l.bg}"></div>
      <p class="empty-note">Keep strong contrast so phones can scan it.</p>`;
    }
    if (l.type === "draw") {
      html += `
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Drawing <span class="vip-tag">VIP</span></h4>
      <div class="prop-row"><label>Stroke</label><input type="color" id="ppDrawColor" value="${l.color}"></div>
      <div class="prop-row"><label>Thickness</label><input type="range" id="ppDrawW" min="2" max="80" value="${l.strokeWidth}"></div>
      <button class="ghost-btn" id="ppDrawMore" style="width:100%">Draw another stroke</button>`;
    }
    if (l.type === "mockup") {
      html += `
      <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Mockup <span class="vip-tag">VIP</span></h4>
      <div class="prop-row"><label>Device</label><div class="seg" style="flex:1">
        ${["phone", "laptop"].map((t) => `<button data-mockkind="${t}" class="${l.kind === t ? "on" : ""}">${t}</button>`).join("")}
      </div></div>
      <div class="prop-row"><label>Frame</label><input type="color" id="ppMockFrame" value="${l.frameColor}"></div>
      <div class="prop-grid">
        <button class="ghost-btn" id="ppMockReplace">Replace image</button>
        <button class="ghost-btn" id="ppMockSnap">Use this design</button>
      </div>`;
    }
    html += `
    <h4 style="margin:16px 0 8px;font-size:12px;text-transform:uppercase;color:var(--muted)">Animation <span class="vip-tag">VIP</span></h4>
    <div class="prop-row"><label>Entrance</label>
      <select id="ppAnim">
        ${[["none", "None"], ["fade", "Fade in"], ["slide", "Slide up"], ["slide-left", "Slide from left"],
           ["pop", "Pop"], ["spin-in", "Spin in"]]
          .map(([v, label]) => `<option value="${v}" ${(l.anim || "none") === v ? "selected" : ""}>${label}</option>`).join("")}
      </select></div>
    <button class="ghost-btn" id="ppAnimPreview" style="width:100%">Preview + export GIF/WebM</button>`;
  }
  panel.innerHTML = html;
  const commit = (fn, rebuild) => { pushUndo(); fn(); touchProject(p); renderStage(); if (rebuild) renderProps(); };
  $("#propDup").addEventListener("click", duplicateSelected);
  $("#propDel").addEventListener("click", deleteSelected);
  $("#propFront").addEventListener("click", () => commit(() => sel.forEach((x) => PH.moveLayer(curPage().layers, x.id, 1))));
  $("#propBack").addEventListener("click", () => commit(() => sel.forEach((x) => PH.moveLayer(curPage().layers, x.id, -1))));
  $$("[data-align]", panel).forEach((b) => b.addEventListener("click", () =>
    commit(() => PH.alignLayers(curPage().layers, sel.map((x) => x.id), b.dataset.align, p.w, p.h))));
  if (multi) return;
  const bindNum = (id, fn) => { const el = $(id); if (el) el.addEventListener("change", () => commit(() => fn(+el.value))); };
  const bindRange = (id, fn) => { const el = $(id); if (el) el.addEventListener("input", () => { fn(+el.value); renderStageSoft(); touchProject(p); }); };
  bindNum("#ppX", (v) => { l.x = v; }); bindNum("#ppY", (v) => { l.y = v; });
  bindNum("#ppW", (v) => { l.w = Math.max(10, v); }); bindNum("#ppH", (v) => { l.h = Math.max(10, v); });
  bindRange("#ppRot", (v) => { l.rotation = v; });
  bindRange("#ppOp", (v) => { l.opacity = v / 100; });
  const lock = $("#ppLock");
  if (lock) lock.addEventListener("click", () => commit(() => { l.locked = !l.locked; }, true));
  if (l.type === "text") {
    $("#ppText").addEventListener("change", (e) => commit(() => { l.text = e.target.value; l.name = l.text.slice(0, 28) || "Text"; }));
    $("#ppFont").addEventListener("change", (e) => commit(() => { l.font = e.target.value; }));
    bindRange("#ppSize", (v) => { l.size = v; renderStage(); });
    $("#ppColor").addEventListener("input", (e) => { l.color = e.target.value; renderStage(); touchProject(p); });
    $("#ppBold").addEventListener("click", () => commit(() => { l.bold = !l.bold; }, true));
    $("#ppItalic").addEventListener("click", () => commit(() => { l.italic = !l.italic; }, true));
    $$("[data-talign]", panel).forEach((b) => b.addEventListener("click", () => commit(() => { l.align = b.dataset.talign; }, true)));
    bindRange("#ppLine", (v) => { l.lineHeight = v / 100; renderStage(); });
    bindRange("#ppLetter", (v) => { l.letterSpacing = v; renderStage(); });
    $("#ppOutline").addEventListener("input", (e) => { l.outline = e.target.value; if (!l.outlineWidth) l.outlineWidth = 6; renderStage(); touchProject(p); });
    bindRange("#ppOutlineW", (v) => { l.outlineWidth = v; if (v && !l.outline) l.outline = "#ffffff"; renderStage(); });
    $("#ppShadow").addEventListener("click", () => commit(() => { l.shadow = !l.shadow; }, true));
    $("#ppPillOn").addEventListener("click", () => commit(() => { l.pill = l.pill ? "" : $("#ppPill").value; }, true));
    $("#ppPill").addEventListener("input", (e) => { if (l.pill) { l.pill = e.target.value; renderStage(); touchProject(p); } });
  }
  if (l.type === "shape") {
    $("#ppFill").addEventListener("input", (e) => { l.fill = e.target.value; renderStage(); touchProject(p); });
    $("#ppFill2").addEventListener("input", (e) => { l.fill2 = e.target.value; renderStage(); touchProject(p); });
    $("#ppGrad").addEventListener("click", () => commit(() => { l.gradient = !l.gradient; if (!l.fill2) l.fill2 = "#8b5cf6"; }, true));
  }
  if (l.type === "image") {
    $$("[data-fit]", panel).forEach((b) => b.addEventListener("click", () => commit(() => { l.fit = b.dataset.fit; }, true)));
    $("#ppFlipX").addEventListener("click", () => commit(() => { l.flipX = !l.flipX; }));
    $("#ppFlipY").addEventListener("click", () => commit(() => { l.flipY = !l.flipY; }));
    bindRange("#ppRadius", (v) => { l.radius = v; renderStage(); });
    bindRange("#ppBright", (v) => { l.brightness = v; renderStage(); });
    bindRange("#ppContrast", (v) => { l.contrast = v; renderStage(); });
    bindRange("#ppSat", (v) => { l.saturation = v; renderStage(); });
    bindRange("#ppBlur", (v) => { l.blur = v; renderStage(); });
    bindNum("#ppCropX", (v) => { l.cropX = PH.clamp(v, 0, 90); });
    bindNum("#ppCropY", (v) => { l.cropY = PH.clamp(v, 0, 90); });
    bindNum("#ppCropW", (v) => { l.cropW = PH.clamp(v, 10, 100); });
    bindNum("#ppCropH", (v) => { l.cropH = PH.clamp(v, 10, 100); });
  }
  // VIP bindings
  if (!multi) {
    const animSel = $("#ppAnim");
    if (animSel) animSel.addEventListener("change", (e) => commit(() => { l.anim = e.target.value; }));
    const animPrev = $("#ppAnimPreview");
    if (animPrev) animPrev.addEventListener("click", openAnimateDialog);
    if (l.type === "text") {
      $$("[data-teffect]", panel).forEach((b) => b.addEventListener("click", () =>
        commit(() => {
          l.effect = b.dataset.teffect;
          if (l.effect === "curve" && !l.curve) l.curve = 45;
        }, true)));
      const ec = $("#ppEffectColor");
      if (ec) ec.addEventListener("input", (e) => { l.effectColor = e.target.value; renderStage(); touchProject(p); });
      bindRange("#ppCurve", (v) => { l.curve = v; if (l.effect !== "curve") l.effect = "curve"; renderStage(); });
    }
    if (l.type === "image") {
      const on = (id, fn) => { const el = $(id); if (el) el.addEventListener("click", fn); };
      on("#ppBgRemove", () => openBgRemove(l));
      on("#ppEraser", () => openMagicErase(l));
      on("#ppExpand", () => openMagicExpand(l));
      on("#ppPalette", () => extractPaletteFromLayer(l));
      on("#ppReplace", () => pickFile("image/*", (dataUrl) => replaceImageData(l, dataUrl)));
      const eff = $("#ppImgEffect");
      if (eff) eff.addEventListener("change", (e) => commit(() => { l.effect = e.target.value; }, true));
      const mask = $("#ppMask");
      if (mask) mask.addEventListener("change", (e) => commit(() => { l.mask = e.target.value; }, true));
      [["#ppDuoDark", "duoDark"], ["#ppDuoLight", "duoLight"]].forEach(([id, key]) => {
        const el = $(id);
        if (el) el.addEventListener("input", (e) => { l[key] = e.target.value; renderStage(); touchProject(p); });
      });
    }
    if (l.type === "chart") {
      $$("[data-charttype]", panel).forEach((b) => b.addEventListener("click", () =>
        commit(() => { l.chartType = b.dataset.charttype; }, true)));
      $("#ppChartTitle").addEventListener("change", (e) => commit(() => { l.title = e.target.value; l.name = e.target.value || "Chart"; }));
      $("#ppChartData").addEventListener("change", (e) => commit(() => { l.data = e.target.value; }));
      [["#ppChartColor", "color"], ["#ppChartText", "textColor"], ["#ppChartBg", "bg"]].forEach(([id, key]) => {
        const el = $(id);
        if (el) el.addEventListener("input", (e) => { l[key] = e.target.value; renderStage(); touchProject(p); });
      });
      const multiBtn = $("#ppChartMulti");
      if (multiBtn) multiBtn.addEventListener("click", () => commit(() => { l.multiColor = !l.multiColor; }, true));
      bindRange("#ppChartFs", (v) => { l.fontSize = v; renderStage(); });
    }
    if (l.type === "table") {
      $("#ppTableData").addEventListener("change", (e) => commit(() => { l.data = e.target.value; }));
      [["#ppTableHead", "headerColor"], ["#ppTableText", "textColor"]].forEach(([id, key]) => {
        const el = $(id);
        if (el) el.addEventListener("input", (e) => { l[key] = e.target.value; renderStage(); touchProject(p); });
      });
      bindRange("#ppTableFs", (v) => { l.fontSize = v; renderStage(); });
    }
    if (l.type === "qr") {
      $("#ppQrText").addEventListener("change", (e) => commit(() => { l.text = e.target.value; }));
      [["#ppQrColor", "color"], ["#ppQrBg", "bg"]].forEach(([id, key]) => {
        const el = $(id);
        if (el) el.addEventListener("input", (e) => { l[key] = e.target.value; renderStage(); touchProject(p); });
      });
    }
    if (l.type === "draw") {
      const dc = $("#ppDrawColor");
      if (dc) dc.addEventListener("input", (e) => { l.color = e.target.value; renderStage(); touchProject(p); });
      bindRange("#ppDrawW", (v) => { l.strokeWidth = v; renderStage(); });
      const more = $("#ppDrawMore");
      if (more) more.addEventListener("click", startDrawMode);
    }
    if (l.type === "mockup") {
      $$("[data-mockkind]", panel).forEach((b) => b.addEventListener("click", () =>
        commit(() => { l.kind = b.dataset.mockkind; l.name = b.dataset.mockkind === "laptop" ? "Laptop mockup" : "Phone mockup"; }, true)));
      const mf = $("#ppMockFrame");
      if (mf) mf.addEventListener("input", (e) => { l.frameColor = e.target.value; renderStage(); touchProject(p); });
      const mr = $("#ppMockReplace");
      if (mr) mr.addEventListener("click", () => pickFile("image/*", (dataUrl) =>
        commit(() => { l.src = dataUrl; })));
      const ms = $("#ppMockSnap");
      if (ms) ms.addEventListener("click", async () => {
        const { canvas } = await pageToBlob(p, editorFor(activeTabId).pageIdx, "png", 0.5);
        commit(() => { l.src = canvas.toDataURL("image/png"); });
        toast("Mockup now shows this design");
      });
    }
  }
}
function duplicateSelected() {
  const p = activeProject(), page = curPage(), sel = selectedLayers();
  if (!sel.length) return;
  pushUndo();
  const ids = [];
  sel.forEach((l) => {
    const c = PH.clone(l); c.id = PH.uid("layer"); c.x += 28; c.y += 28; c.locked = false;
    page.layers.push(c); ids.push(c.id);
  });
  editorFor(activeTabId).selected = ids;
  touchProject(p); renderStage(); renderProps();
}
function deleteSelected() {
  const p = activeProject(), page = curPage(), sel = selectedLayers();
  if (!sel.length) return;
  pushUndo();
  const ids = new Set(sel.map((l) => l.id));
  page.layers = page.layers.filter((l) => !ids.has(l.id));
  editorFor(activeTabId).selected = [];
  touchProject(p); renderStage(); renderProps();
  if (editorFor(activeTabId).tool === "layers") renderPanel();
}
function openShortcuts() {
  const rows = [
    ["Ctrl+T", "New design tab"], ["Ctrl+W", "Close tab"], ["Ctrl+Tab", "Next tab"],
    ["Ctrl+Shift+T", "Reopen closed tab"], ["Ctrl+Z / Ctrl+Y", "Undo / redo"],
    ["Ctrl+D", "Duplicate layer"], ["Delete", "Delete layer"],
    ["Arrow keys", "Nudge layer (Shift = bigger)"], ["Ctrl+S", "Save now"],
    ["Ctrl+E", "Export"], ["Double-click text", "Edit text"], ["Esc", "Close popup / deselect"],
  ];
  openDialog("Keyboard shortcuts",
    `<table class="shortcut-table">${rows.map((r) => `<tr><td><span class="kbd">${r[0]}</span></td><td>${r[1]}</td></tr>`).join("")}</table>
     <div class="dialog-actions"><button class="primary-btn" data-close>Done</button></div>`);
}

/* ---------- export ---------- */
async function pageToBlob(p, pageIdx, format, scale) {
  const { w, h } = PH.exportSize(p.w, p.h, scale);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  await ensureFonts();
  await drawPage(c.getContext("2d"), p, p.pages[pageIdx], scale);
  const mime = format === "jpg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
  const blob = await new Promise((r) => c.toBlob(r, mime, (state.settings.exportQuality || 92) / 100));
  return { blob, w, h, canvas: c };
}
async function saveBytes(bytes, filename, mime) {
  if (isDesktop()) {
    const t = tauri();
    let path = null;
    if (t.dialog && t.dialog.save) {
      path = await t.dialog.save({ defaultPath: filename });
      if (!path) return null;
    }
    const b64 = bytesToBase64(bytes);
    await invoke("write_file", { path, base64: b64 });
    return path;
  }
  const blob = new Blob([bytes], { type: mime || "application/octet-stream" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return filename;
}
function bytesToBase64(bytes) {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}
function openExportDialog() {
  const p = activeProject(); if (!p) return;
  const ed = editorFor(activeTabId);
  openDialog("Export design", `
    <p style="color:var(--muted);margin-top:0">No watermark, ever. ${p.w}×${p.h} px at 1x.</p>
    <div class="prop-row"><label>Format</label><div class="seg" style="flex:1" id="expFormat">
      ${["png", "jpg", "webp", "pdf", "gif", "webm"].map((f) => `<button data-f="${f}" class="${state.settings.exportFormat === f ? "on" : ""}">${f.toUpperCase()}</button>`).join("")}
    </div></div>
    <p class="empty-note" id="expAnimNote" hidden>GIF/WebM export this page as an animation — set layer entrances in the right panel (VIP). MP4 is not offered: this build cannot encode it honestly on every PC.</p>
    <div class="prop-row"><label>Size</label><div class="seg" style="flex:1" id="expScale">
      <button data-s="1" class="${state.settings.exportScale === 1 ? "on" : ""}">1x</button>
      <button data-s="2" class="${state.settings.exportScale === 2 ? "on" : ""}">2x</button>
    </div></div>
    <div class="prop-row"><label>Pages</label><div class="seg" style="flex:1" id="expPages">
      <button data-p="current" class="on">This page</button>
      <button data-p="all">All ${p.pages.length} pages</button>
    </div></div>
    <p id="expInfo" style="color:var(--muted)"></p>
    <div class="dialog-actions">
      <button class="ghost-btn" id="expCopy">Copy image</button>
      <button class="ghost-btn" data-close>Cancel</button>
      <button class="primary-btn" id="expGo">Export</button>
    </div>`);
  let format = state.settings.exportFormat || "png", scale = state.settings.exportScale || 1, pages = "current";
  const segWire = (id, attr, fn) => $$(`#${id} button`).forEach((b) => b.addEventListener("click", () => {
    $$(`#${id} button`).forEach((x) => x.classList.remove("on")); b.classList.add("on"); fn(b.dataset[attr]); info();
  }));
  const info = () => {
    const { w, h } = PH.exportSize(p.w, p.h, scale);
    $("#expAnimNote").hidden = !(format === "gif" || format === "webm");
    $("#expInfo").textContent = format === "pdf"
      ? `PDF with ${pages === "all" ? p.pages.length : 1} page(s), each ${w}×${h} px.`
      : (format === "gif" || format === "webm")
        ? `Animated ${format.toUpperCase()} of this page (max 720px wide so it stays shareable).`
        : `${format.toUpperCase()} at ${w}×${h} px${pages === "all" && p.pages.length > 1 ? ", one file per page" : ""}.`;
  };
  segWire("expFormat", "f", (v) => { format = v; });
  segWire("expScale", "s", (v) => { scale = +v; });
  segWire("expPages", "p", (v) => { pages = v; });
  info();
  $("#expCopy").addEventListener("click", async () => {
    try {
      const { blob } = await pageToBlob(p, ed.pageIdx, "png", scale);
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      toast("Image copied — paste it anywhere");
      closeDialog();
    } catch (e) { toast("Copy failed: " + e.message); }
  });
  $("#expGo").addEventListener("click", async () => {
    if (format === "gif" || format === "webm") { closeDialog(); exportAnimated(format); return; }
    const btn = $("#expGo"); btn.disabled = true; btn.textContent = "Exporting…";
    try {
      const pageIdxs = pages === "all" ? p.pages.map((_, i) => i) : [ed.pageIdx];
      const estBytes = pageIdxs.length * p.w * p.h * scale * scale * 0.6;
      if (!(await spaceGuard(estBytes, "Exporting this design."))) { btn.disabled = false; btn.textContent = "Export"; return; }
      const safe = p.name.replace(/[^\w\- ]+/g, "").trim() || "posterhaven";
      if (format === "pdf") {
        const jpgs = [];
        for (const i of pageIdxs) {
          const { blob, w, h } = await pageToBlob(p, i, "jpg", scale);
          jpgs.push({ bytes: new Uint8Array(await blob.arrayBuffer()), w, h });
        }
        const pdf = PH.buildPdf(jpgs);
        const saved = await saveBytes(pdf, safe + ".pdf", "application/pdf");
        if (saved) toast("PDF exported: " + saved);
      } else {
        for (const i of pageIdxs) {
          const { blob, w, h } = await pageToBlob(p, i, format, scale);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const name = safe + (pageIdxs.length > 1 ? "-page-" + (i + 1) : "") + "." + format;
          const saved = await saveBytes(bytes, name, blob.type);
          if (saved) toast(`Exported ${w}×${h} ${format.toUpperCase()}: ${saved}`);
        }
      }
      if (p.templateId) bumpActivity(p.templateId, "exports");
      closeDialog();
    } catch (e) {
      toast("Export failed: " + e.message);
      btn.disabled = false; btn.textContent = "Export";
    }
  });
}
function openResizeDialog() {
  const p = activeProject(); if (!p) return;
  openDialog("Resize design", `
    <p style="color:var(--muted);margin-top:0">Free magic resize: every layer scales to the new size. Current: ${p.w}×${p.h}.</p>
    <div class="size-row" id="resizeSizes"></div>
    <div class="prop-row" style="margin-top:14px"><label>Custom</label>
      <input type="number" id="resizeW" value="${p.w}" min="50" max="8000"> ×
      <input type="number" id="resizeH" value="${p.h}" min="50" max="8000">
      <button class="primary-btn" id="resizeCustomGo">Resize</button></div>
    <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button></div>`);
  PH.SIZES.forEach((s) => {
    const b = document.createElement("button");
    b.className = "size-card";
    b.innerHTML = `<b>${esc(s.name)}</b><span>${s.w} × ${s.h}</span>`;
    b.addEventListener("click", () => applyResize(s.w, s.h));
    $("#resizeSizes").appendChild(b);
  });
  $("#resizeCustomGo").addEventListener("click", () =>
    applyResize(PH.clamp(+$("#resizeW").value || p.w, 50, 8000), PH.clamp(+$("#resizeH").value || p.h, 50, 8000)));
  function applyResize(w, h) {
    pushUndo();
    const resized = PH.resizeProject(p, w, h);
    p.w = resized.w; p.h = resized.h; p.pages = resized.pages;
    editorFor(activeTabId).zoom = 0;
    touchProject(p); closeDialog(); showEditor(p);
    toast(`Resized to ${w}×${h} — layers scaled`);
  }
}
function openCustomSize() {
  openDialog("Custom size", `
    <div class="prop-row"><label>Name</label><input type="text" id="csName" value="Untitled design"></div>
    <div class="prop-row"><label>Width (px)</label><input type="number" id="csW" value="1280" min="50" max="8000"></div>
    <div class="prop-row"><label>Height (px)</label><input type="number" id="csH" value="720" min="50" max="8000"></div>
    <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button>
    <button class="primary-btn" id="csGo">Create</button></div>`);
  $("#csGo").addEventListener("click", () => {
    const p = PH.createProject($("#csName").value.trim() || "Untitled design",
      PH.clamp(+$("#csW").value || 1280, 50, 8000), PH.clamp(+$("#csH").value || 720, 50, 8000));
    state.projects.unshift(p); persist(true); closeDialog(); openProjectTab(p.id);
  });
}

/* ---------- settings (circular-gear popup, section nav + swatch grid) ---------- */
let settingsSection = "appearance";
function openSettings(section) {
  if (section) settingsSection = section;
  renderSettings();
  $("#settingsOverlay").hidden = false;
}
function closeSettings() { $("#settingsOverlay").hidden = true; }

/* Settings icons: original inline SVGs, one stroke style, currentColor
   so every theme repaints them (muted tile, accent on hover/active). */
const SET_ICONS = {
  palette: '<path d="M12 21a9 9 0 1 1 9-9c0 2-1.5 3-3.5 3H15a2.5 2.5 0 0 0-2 4c.3.6-.5 2-1 2Z"/><circle cx="7.5" cy="10.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="7.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="16.5" cy="10.5" r="1.1" fill="currentColor" stroke="none"/>',
  app: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 12h16M12 4v16"/>',
  editor: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  storage: '<ellipse cx="12" cy="5.5" rx="7" ry="2.5"/><path d="M5 5.5v13c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-13"/><path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/>',
  updates: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M21 3v5h-5"/>',
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r="1.1" fill="currentColor" stroke="none"/>',
  type: '<path d="M4 7V4h16v3M12 4v16M9 20h6"/>',
  upload: '<path d="M12 16V4"/><path d="m6 10 6-6 6 6"/><path d="M3 16v3a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/>',
  sparkles: '<path d="M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8Z"/><path d="M18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z"/>',
  trending: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  eraser: '<path d="m7 21-4.3-4.3c-.6-.6-.6-1.5 0-2.1L15 2.4a2 2 0 0 1 2.8 0l3.8 3.8a2 2 0 0 1 0 2.8L13 17.6"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  moon: '<path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5Z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  tray: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1Z"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  save: '<path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M8 3v5h8V3"/><path d="M8 21v-7h8v7"/>',
  magnet: '<path d="M6 3v9a6 6 0 0 0 12 0V3"/><path d="M6 3h4v5H6zM14 3h4v5h-4z"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  format: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><circle cx="10" cy="13" r="1.6"/><path d="m6 19 3.5-3.5 2.5 2.5 2-2 3 3"/>',
  expand: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>',
  sliders: '<path d="M4 7h9M19 7h1M4 12h3M13 12h7M4 17h11M21 17h-1"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  book: '<path d="M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2Z"/><path d="M12 6v14"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9"/><path d="M10 13h4"/>',
  pie: '<path d="M12 3a9 9 0 1 0 9 9h-9Z"/><path d="M14.5 2.8A9 9 0 0 1 21.2 9.5h-6.7Z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3"/><path d="m6 7 1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/><path d="M10 11v6M14 11v6"/>',
  download: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V15M8.8 11.8 12 15l3.2-3.2"/>',
  autoCheck: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5.5"/>',
  crown: '<path d="m3 8 4.5 4L12 5l4.5 7L21 8l-1.6 9.5H4.6Z"/><path d="M5 21h14"/>',
  shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6Z"/><path d="m9 12 2 2 4-4"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
};
function setIcon(name) {
  return `<span class="set-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SET_ICONS[name] || ""}</svg></span>`;
}
function rowLabel(icon, html) {
  return `<div class="settings-label">${setIcon(icon)}<div class="settings-label-text">${html}</div></div>`;
}
const SETTINGS_SECTIONS = [
  ["appearance", "Appearance", "palette"], ["app", "App", "app"], ["editor", "Editor", "editor"],
  ["storage", "Storage", "storage"], ["updates", "Updates", "updates"], ["about", "About", "about"],
];
function toggleRow(key, label, desc, icon) {
  const s = state.settings;
  return `<div class="settings-row">${rowLabel(icon, `${label}<div class="desc">${desc}</div>`)}
    <button class="toggle ${s[key] ? "on" : ""}" data-toggle="${key}" aria-label="${label}" aria-pressed="${!!s[key]}"></button></div>`;
}
async function renderSettings() {
  const s = state.settings;
  const selectedPick = PH.selectedThemeId(s); // the ONE selected card
  const body = $("#settingsBody");
  const nav = `<nav class="settings-nav" aria-label="Settings sections">
    ${SETTINGS_SECTIONS.map(([id, label, icon]) =>
      `<button class="settings-nav-btn ${settingsSection === id ? "on" : ""}" data-section="${id}" aria-pressed="${settingsSection === id}">${setIcon(icon)}<span>${label}</span></button>`).join("")}
    <div class="settings-nav-foot"><span id="settingsSaved"><span class="saved-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${SET_ICONS.check}</svg></span>Saved</span></div>
  </nav>`;
  let content = "";
  if (settingsSection === "appearance") {
    /* The themes themselves are the picker: one grid, exactly one card
       selected. Device is a card in the same grid (half dark / half
       light, previewing the remembered dark + light themes); there is
       no separate Dark/Light/Device control above it. */
    const darkStyle = PH.STYLES.find((x) => x.id === s.styleDark) || PH.STYLES[0];
    const lightStyle = PH.STYLES.find((x) => x.id === s.styleLight) || PH.STYLES[8];
    const deviceCard = `
          <button class="style-chip ${selectedPick === PH.DEVICE_PICK ? "on" : ""}" data-style="${PH.DEVICE_PICK}"
            title="Device (follows your system: ${esc(darkStyle.name)} / ${esc(lightStyle.name)})"
            aria-pressed="${selectedPick === PH.DEVICE_PICK}">
            <span class="style-preview" style="border-color:${darkStyle.border}">
              <span class="sp-half sp-half-dark" style="background:${darkStyle.bg}">
                <i style="background:${darkStyle.surface}"></i><i class="short" style="background:${darkStyle.accent}"></i>
              </span>
              <span class="sp-half sp-half-light" style="background:${lightStyle.bg}">
                <i style="background:${lightStyle.surface2}"></i><i class="short" style="background:${lightStyle.accent}"></i>
              </span>
            </span>
            <span class="style-chip-name">Device
              <span class="style-chip-scheme">follows your system</span></span>
          </button>`;
    content = `
      <h3 class="settings-h">Appearance</h3>
      <h4 class="settings-sub settings-sub-first">Style · Optional</h4>
      <div class="style-grid">${deviceCard}
        ${PH.STYLES.map((st) => `
          <button class="style-chip ${st.id === selectedPick ? "on" : ""}" data-style="${st.id}"
            title="${esc(st.name)} (${st.scheme})" aria-pressed="${st.id === selectedPick}">
            <span class="style-preview" style="background:${st.bg};border-color:${st.border}">
              <span class="sp-bar" style="background:${st.surface}"></span>
              <span class="sp-bar short" style="background:${st.surface2}"></span>
              <span class="sp-dot" style="background:${st.accent}"></span>
            </span>
            <span class="style-chip-name">${esc(st.name)}${st.isNew ? ' <span class="new-tag">NEW</span>' : ""}
              <span class="style-chip-scheme">${st.scheme}</span></span>
          </button>`).join("")}
      </div>
      <h4 class="settings-sub">App font</h4>
      <div class="settings-row">${rowLabel("type", `Whole-app font<div class="desc">Applies everywhere — home, editor, settings, dialogs. Posterhaven Sans is Posterhaven's own default.</div>`)}
        <select id="setAppFont">${allFonts().map((f) => `<option value="${esc(f)}" ${f === s.appFont ? "selected" : ""} style="font-family:'${esc(f)}'">${esc(f)}${f === PH.DEFAULT_APP_FONT ? " (default)" : ""}</option>`).join("")}</select>
      </div>
      <div class="font-preview" id="fontPreview" style="font-family:'${esc(s.appFont)}'">Posterhaven&nbsp; AaBbCc&nbsp; 123&nbsp; —&nbsp; design something great<span class="fp-small">The quick brown fox jumps over the lazy dog. 0123456789</span></div>
      <div class="settings-row">${rowLabel("upload", `Your own font <span class="vip-tag">VIP</span><div class="desc">Upload a .ttf/.woff2 and use it everywhere.</div>`)}
        <button class="ghost-btn" id="setOwnFont">Upload font</button></div>
      ${toggleRow("animations", "Animations", "Smooth hover, popup and panel motion. Off = reduced motion everywhere.", "sparkles")}`;
  } else if (settingsSection === "app") {
    content = `
      <h3 class="settings-h">App</h3>
      ${toggleRow("personalization", "Popular for you", "Template row ranked locally by what you open, search and export. Stored only on this PC.", "trending")}
      <div class="settings-row">${rowLabel("eraser", `Reset personalization<div class="desc">Forget what the Popular for you row learned.</div>`)}
        <button class="ghost-btn" id="resetActivity">Reset</button></div>
      ${toggleRow("sleepInactiveTabs", "Sleep inactive tabs", "Design tabs you have not touched for 10 minutes sleep to save RAM. Clicking wakes them instantly; nothing is lost.", "moon")}
      ${toggleRow("restoreWorkspace", "Reopen designs on launch", "Your open design tabs come back next time you start Posterhaven.", "history")}
      ${toggleRow("trayIcon", "Tray icon", "Show the Posterhaven icon in the system tray / menu bar.", "tray")}
      <div class="settings-row">${rowLabel("keyboard", `Keyboard shortcuts<div class="desc">Every shortcut in one list.</div>`)}
        <button class="ghost-btn" id="setShortcuts">View shortcuts</button></div>`;
  } else if (settingsSection === "editor") {
    content = `
      <h3 class="settings-h">Editor</h3>
      ${toggleRow("autosave", "Autosave", "Save designs automatically on this PC. Off = save yourself with Ctrl+S.", "save")}
      ${toggleRow("snap", "Snap guides", "Layers snap to centers, edges and each other while dragging.", "magnet")}
      ${toggleRow("gridDefault", "Grid on by default", "Show the alignment grid when a design opens.", "grid")}
      <h4 class="settings-sub">Export defaults</h4>
      <div class="settings-row">${rowLabel("format", `Default format`)}
        <div class="seg" id="setExportFormat">
          ${["png", "jpg", "webp", "pdf"].map((f) => `<button data-f="${f}" class="${s.exportFormat === f ? "on" : ""}">${f.toUpperCase()}</button>`).join("")}
        </div></div>
      <div class="settings-row">${rowLabel("expand", `Default export size`)}
        <div class="seg" id="setExportScale">
          <button data-s="1" class="${s.exportScale === 1 ? "on" : ""}">1x</button>
          <button data-s="2" class="${s.exportScale === 2 ? "on" : ""}">2x</button>
        </div></div>
      <div class="settings-row">${rowLabel("sliders", `Image quality<div class="desc">For JPG/WebP exports. PNG is always lossless.</div>`)}
        <span class="quality-wrap"><input type="range" id="setQuality" min="40" max="100" value="${s.exportQuality}">
        <b id="setQualityVal">${s.exportQuality}%</b></span></div>`;
  } else if (settingsSection === "storage") {
    const projectsBytes = PH.estimateBytes(state.projects);
    const fontsBytes = PH.estimateBytes(state.customFonts || []);
    const free = await freeSpaceBytes();
    content = `
      <h3 class="settings-h">Storage</h3>
      <div class="settings-row">${rowLabel("folder", `Designs on this PC<div class="desc">${state.projects.length} design(s), stored locally only</div>`)}<b>${PH.formatBytes(projectsBytes)}</b></div>
      <div class="settings-row">${rowLabel("book", `Your fonts<div class="desc">${(state.customFonts || []).length} uploaded font(s)</div>`)}<b>${PH.formatBytes(fontsBytes)}</b></div>
      ${(state.customFonts || []).map((f) => `
        <div class="settings-row">${rowLabel("type", `<span style="font-family:'${esc(f.name)}'">${esc(f.name)}</span>`)}
        <button class="ghost-btn" data-remove-font="${esc(f.name)}">Remove</button></div>`).join("")}
      <div class="settings-row">${rowLabel("archive", `Cache<div class="desc">Thumbnails and temp files, auto-trimmed.</div>`)}<b>${PH.formatBytes(state.cacheBytes || 0)}</b></div>
      <div class="settings-row">${rowLabel("pie", `Free space on this PC`)}<b>${free == null ? "unknown" : PH.formatBytes(free)}</b></div>
      <div class="settings-row">${rowLabel("trash", `Clear cache<div class="desc">Designs and fonts are not touched.</div>`)}
        <button class="ghost-btn" id="clearCache">Clear cache</button></div>
      <p class="empty-note">Posterhaven warns before big exports, imports and updates when space is low, and blocks with plain words when there is not enough.</p>`;
  } else if (settingsSection === "updates") {
    content = `
      <h3 class="settings-h">Updates</h3>
      <div class="settings-row">${rowLabel("download", `Posterhaven 1.0.0<div class="desc" id="updateStatus">Check for a newer version on GitHub.</div>`)}
        <button class="ghost-btn" id="checkUpdateBtn">Check for updates</button></div>
      <div class="progress" id="updateProgress" hidden><i style="width:0%"></i></div>
      ${toggleRow("autoCheckUpdates", "Check automatically", "Look for a new version when Posterhaven starts. Installing always asks you first and installs silently.", "autoCheck")}
      <p class="empty-note">Updates download the exact installer for your PC, verify its size, install silently with no wizard, and relaunch. If that cannot run, Posterhaven says so plainly.</p>`;
  } else {
    content = `
      <h3 class="settings-h">About</h3>
      <div class="settings-row"><div style="display:flex;gap:14px;align-items:center">
        <img src="assets/logo.png" width="52" height="52" alt="">
        <div><b>Posterhaven 1.0.0</b><div class="desc">Free &amp; open-source design maker (MIT). Original templates, no watermark, your work stays on your PC.</div></div>
      </div></div>
      <div class="settings-row">${rowLabel("crown", `VIP <span class="vip-tag">VIP</span><div class="desc">Background remover, magic eraser/expand, charts, QR, bulk create, animated export and premium templates — all unlocked free, no paywall.</div>`)}</div>
      <div class="settings-row">${rowLabel("type", `Fonts<div class="desc">${PH.FONTS.length} bundled open-license fonts (SIL OFL), plus any you upload. The whole-app font, Posterhaven Sans, is a customized version of Bricolage Grotesque (Copyright 2022 The Bricolage Grotesque Project Authors, SIL OFL) — renamed and instanced for Posterhaven, not an original typeface.</div>`)}</div>
      <div class="settings-row">${rowLabel("shield", `Privacy<div class="desc">Designs, personalization and photo tools run on this PC. Nothing is uploaded.</div>`)}</div>`;
  }
  body.innerHTML = `<div class="settings-layout">${nav}<div class="settings-content">${content}</div></div>`;
  // wiring
  $$("[data-section]", body).forEach((b) => b.addEventListener("click", () => {
    settingsSection = b.dataset.section; renderSettings();
  }));
  $$("[data-style]", body).forEach((b) => b.addEventListener("click", () => {
    state.settings = PH.pickStyle(state.settings, b.dataset.style);
    persist(false, true); applyTheme(); renderSettings();
  }));
  const fontSel = $("#setAppFont", body);
  if (fontSel) fontSel.addEventListener("change", (e) => {
    state.settings.appFont = e.target.value; state.settings.appFontPicked = true;
    persist(false, true); applyTheme();
    const prev = $("#fontPreview", body);
    if (prev) prev.style.fontFamily = `'${e.target.value}'`;
    toast("App font: " + e.target.value);
  });
  const ownFont = $("#setOwnFont", body);
  if (ownFont) ownFont.addEventListener("click", uploadOwnFont);
  $$("[data-toggle]", body).forEach((b) => b.addEventListener("click", () => {
    const key = b.dataset.toggle;
    state.settings[key] = !state.settings[key];
    b.classList.toggle("on", state.settings[key]);
    b.setAttribute("aria-pressed", !!state.settings[key]);
    persist(true);
    if (key === "personalization" && activeTab().home) renderHome();
    if (key === "animations") applyTheme();
    if (key === "trayIcon") applyTraySetting();
    if (key === "gridDefault" && activeProject()) {
      editorFor(activeTabId).grid = state.settings.gridDefault;
      $("#gridBtn").classList.toggle("on", state.settings.gridDefault);
      renderStage();
    }
  }));
  $$("#setExportScale button", body).forEach((b) => b.addEventListener("click", () => {
    state.settings.exportScale = +b.dataset.s; persist(false, true); renderSettings();
  }));
  $$("#setExportFormat button", body).forEach((b) => b.addEventListener("click", () => {
    state.settings.exportFormat = b.dataset.f; persist(false, true); renderSettings();
  }));
  const quality = $("#setQuality", body);
  if (quality) quality.addEventListener("input", (e) => {
    state.settings.exportQuality = +e.target.value;
    $("#setQualityVal", body).textContent = e.target.value + "%";
    persist(false, true);
  });
  const reset = $("#resetActivity", body);
  if (reset) reset.addEventListener("click", () => {
    state.activity = {}; persist(true); toast("Personalization reset");
    if (activeTab().home) renderHome();
  });
  const shortcuts = $("#setShortcuts", body);
  if (shortcuts) shortcuts.addEventListener("click", () => { closeSettings(); openShortcuts(); });
  const clear = $("#clearCache", body);
  if (clear) clear.addEventListener("click", async () => {
    if (isDesktop()) { try { await invoke("clear_cache"); } catch (e) {} }
    Object.keys(imgCache).forEach((k) => delete imgCache[k]);
    processedImgCache.clear();
    state.cacheBytes = 0; persist(false, true); renderSettings(); toast("Cache cleared");
  });
  $$("[data-remove-font]", body).forEach((b) => b.addEventListener("click", () => {
    state.customFonts = state.customFonts.filter((f) => f.name !== b.dataset.removeFont);
    if (state.settings.appFont === b.dataset.removeFont) {
      state.settings.appFont = PH.DEFAULT_APP_FONT; state.settings.appFontPicked = false; applyTheme();
    }
    persist(true); renderSettings(); toast("Font removed");
  }));
  const check = $("#checkUpdateBtn", body);
  if (check) check.addEventListener("click", checkForUpdates);
}
async function checkForUpdates() {
  const status = $("#updateStatus");
  const btn = $("#checkUpdateBtn");
  btn.disabled = true; status.textContent = "Checking GitHub for the latest release…";
  try {
    if (!isDesktop()) throw new Error("Updates need the desktop app.");
    const info = await invoke("check_update");
    if (!info.available) {
      status.textContent = info.message || "You are on the latest version.";
    } else {
      status.innerHTML = `Version ${esc(info.version)} is available (${PH.formatBytes(info.size)}). `;
      const go = document.createElement("button");
      go.className = "primary-btn"; go.textContent = "Download & install silently";
      go.addEventListener("click", async () => {
        if (!(await spaceGuard(info.size * 2, "Downloading the update."))) return;
        const bar = $("#updateProgress"); bar.hidden = false;
        status.textContent = "Downloading update…";
        try {
          await invoke("download_and_install_update", { url: info.url, size: info.size, digest: info.digest || null });
          status.textContent = "Installing… Posterhaven will restart itself.";
        } catch (e) {
          status.textContent = "Update failed: " + e.message + " Your current version is untouched.";
          bar.hidden = true;
        }
      });
      status.appendChild(go);
    }
  } catch (e) {
    status.textContent = "Could not check for updates: " + e.message;
  }
  btn.disabled = false;
}

/* ---------- wiring ---------- */
function wire() {
  $("#gearBtn").addEventListener("click", () => openSettings());
  $("#settingsClose").addEventListener("click", closeSettings);
  $("#settingsOverlay").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeSettings(); });
  $("#dialogClose").addEventListener("click", closeDialog);
  $("#dialogOverlay").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeDialog(); });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".menu") && !e.target.closest("#groupsBtn") && !e.target.closest(".tab")) {
      $("#tabMenu").hidden = true; $("#groupsMenu").hidden = true;
    }
  });
  // window controls
  const win = () => tauri() && tauri().window ? tauri().window.getCurrentWindow() : null;
  $("#winMin").addEventListener("click", () => { const w = win(); if (w) w.minimize(); });
  $("#winMax").addEventListener("click", async () => { const w = win(); if (w) (await w.isMaximized()) ? w.unmaximize() : w.maximize(); });
  $("#winClose").addEventListener("click", async () => { await persist(true); const w = win(); if (w) w.close(); });
  // tabs
  $("#newTabBtn").addEventListener("click", newDesignTab);
  $("#tabSearch").addEventListener("input", renderTabs);
  $("#groupsBtn").addEventListener("click", (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    showMenu($("#groupsMenu"), r.left - 120, r.bottom + 6, [
      { head: "Tab groups / workspaces" },
      ...state.groups.map((g) => ({
        label: `● ${g.name} (${tabs.filter((t) => t.group === g.id).length} tabs)`,
        fn: () => {
          const first = tabs.find((t) => t.group === g.id);
          if (first) switchTab(first.id); else toast("No open tabs in “" + g.name + "” yet — right-click a tab to add it");
        },
      })),
      { label: "New group…", fn: () => createGroup(null) },
      { label: "Save workspace (restore tabs next launch)", fn: saveWorkspace },
      { label: "Reopen closed tab", fn: reopenClosedTab },
    ]);
  });
  $("#splitBtn").addEventListener("click", () => {
    if (splitTabId) { splitTabId = null; renderStage(); toast("Split view off"); return; }
    const other = tabs.find((t) => !t.home && t.id !== activeTabId);
    if (!other) { toast("Open a second design first, then split"); return; }
    splitTabId = other.id;
    if (activeTab().home) switchTab(tabs.find((t) => !t.home).id);
    else renderStage();
    toast("Split view: two designs side by side");
  });
  // home
  $("#customSizeBtn").addEventListener("click", openCustomSize);
  $("#importProjectBtn").addEventListener("click", importProject);
  $("#templateSearch").addEventListener("input", (e) => { homeQuery = e.target.value; renderHome(); });
  $("#globalSearch").addEventListener("input", (e) => {
    homeQuery = e.target.value;
    $("#templateSearch").value = homeQuery;
    if (!activeTab().home) switchTab("home"); else renderHome();
  });
  // editor toolbar
  $("#backHomeBtn").addEventListener("click", () => switchTab("home"));
  $("#projectName").addEventListener("change", (e) => {
    const p = activeProject(); if (!p) return;
    p.name = e.target.value.trim() || p.name;
    touchProject(p); renderTabs();
  });
  $("#undoBtn").addEventListener("click", undo);
  $("#redoBtn").addEventListener("click", redo);
  $("#gridBtn").addEventListener("click", () => {
    const ed = editorFor(activeTabId);
    ed.grid = !ed.grid; $("#gridBtn").classList.toggle("on", ed.grid); renderStage();
  });
  $("#zoomInBtn").addEventListener("click", () => zoomBy(1.2));
  $("#zoomOutBtn").addEventListener("click", () => zoomBy(0.83));
  $("#fitBtn").addEventListener("click", () => { editorFor(activeTabId).zoom = 0; renderStage(); });
  $("#resizeBtn").addEventListener("click", openResizeDialog);
  $("#exportBtn").addEventListener("click", openExportDialog);
  $("#exportProjectBtn").addEventListener("click", async () => {
    const p = activeProject(); if (!p) return;
    const bytes = new TextEncoder().encode(PH.serializeProject(p));
    if (!(await spaceGuard(bytes.length, "Exporting the project file."))) return;
    const saved = await saveBytes(bytes, (p.name.replace(/[^\w\- ]+/g, "") || "design") + ".posterhaven.json", "application/json");
    if (saved) toast("Project file exported: " + saved);
  });
  $("#stage").addEventListener("pointerdown", (e) => {
    if (e.target === e.currentTarget || e.target.tagName === "CANVAS") selectLayer(null);
  });
  // drag & drop + paste images
  const stageWrap = $("#stageWrap");
  stageWrap.addEventListener("dragover", (e) => e.preventDefault());
  stageWrap.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/"));
    if (f && activeProject()) {
      const r = new FileReader();
      r.onload = () => addImageLayer(r.result);
      r.readAsDataURL(f);
    }
  });
  document.addEventListener("paste", (e) => {
    if (!activeProject()) return;
    const item = [...(e.clipboardData || {}).items || []].find((i) => i.type.startsWith("image/"));
    if (item) {
      const r = new FileReader();
      r.onload = () => addImageLayer(r.result);
      r.readAsDataURL(item.getAsFile());
    }
  });
  document.addEventListener("keydown", onKey);
  window.addEventListener("resize", () => { if (activeProject()) renderStage(); });
  if (isDesktop() && tauri().event) {
    tauri().event.listen("update-progress", (e) => {
      const bar = $("#updateProgress");
      if (bar) { bar.hidden = false; bar.querySelector("i").style.width = (e.payload || 0) + "%"; }
    }).catch(() => {});
  }
}
function zoomBy(f) {
  const p = activeProject(); if (!p) return;
  const ed = editorFor(activeTabId);
  ed.zoom = PH.clamp((ed.zoom || stageScale(p)) * f, 0.05, 4);
  renderStage();
}
function newDesignTab() {
  const p = PH.createProject("Untitled design", 1280, 720);
  state.projects.unshift(p); persist(true);
  openProjectTab(p.id, { afterActive: true });
}
async function importProject() {
  pickFile(".json,application/json", async (dataUrl, file) => {
    try {
      if (!(await spaceGuard(file.size * 2, "Importing this project."))) return;
      const text = await file.text();
      const proj = PH.parseProjectFile(text);
      state.projects.unshift(proj);
      await persist(true);
      openProjectTab(proj.id);
      toast("Project imported");
    } catch (e) { toast("Import failed: " + e.message); }
  });
}
function onKey(e) {
  const tag = (document.activeElement || {}).tagName;
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ||
    (document.activeElement && document.activeElement.isContentEditable);
  if (e.key === "Escape") {
    if (!$("#settingsOverlay").hidden) closeSettings();
    else if (!$("#dialogOverlay").hidden) closeDialog();
    else if (activeProject()) selectLayer(null);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "t" && !e.shiftKey) { e.preventDefault(); newDesignTab(); return; }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "t") { e.preventDefault(); reopenClosedTab(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "w") {
    e.preventDefault();
    if (!activeTab().home) closeTab(activeTabId);
    return;
  }
  if (e.ctrlKey && e.key === "Tab") {
    e.preventDefault();
    const i = tabs.findIndex((t) => t.id === activeTabId);
    switchTab(tabs[(i + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length].id);
    return;
  }
  if (typing) return;
  const p = activeProject();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); persist(true).then(() => toast("Saved")); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e" && p) { e.preventDefault(); openExportDialog(); return; }
  if (!p) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") { e.preventDefault(); duplicateSelected(); return; }
  if (e.key === "Delete" || e.key === "Backspace") { deleteSelected(); return; }
  const step = e.shiftKey ? 10 : 1;
  const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (moves[e.key]) {
    const sel = selectedLayers().filter((l) => !l.locked);
    if (sel.length) {
      e.preventDefault();
      sel.forEach((l) => { l.x += moves[e.key][0]; l.y += moves[e.key][1]; });
      renderStageSoft(); touchProject(p);
    }
  }
}


/* ---------- VIP canvas drawing (editor + export share this) ---------- */
const processedImgCache = new Map();
async function processedImage(l, img) {
  if (!l.effect || l.effect === "none" || l.effect === "blur-bg") return img;
  const key = [l.effect, l.duoDark, l.duoLight, l.src.length, l.src.slice(-48)].join("|");
  if (processedImgCache.has(key)) return processedImgCache.get(key);
  const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(img.width * scale));
  c.height = Math.max(2, Math.round(img.height * scale));
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const id = ctx.getImageData(0, 0, c.width, c.height);
  const out = l.effect === "duotone"
    ? VIP.duotone(id.data, l.duoDark || "#1e1b4b", l.duoLight || "#f0abfc")
    : VIP.vignette(id.data, c.width, c.height, 0.6);
  id.data.set(out); ctx.putImageData(id, 0, 0);
  if (processedImgCache.size > 24) processedImgCache.clear();
  processedImgCache.set(key, c);
  return c;
}
function maskPath(ctx, l) {
  ctx.beginPath();
  if (l.mask === "circle") ctx.ellipse(l.w / 2, l.h / 2, l.w / 2, l.h / 2, 0, 0, 7);
  else if (l.mask === "arch") {
    const r = l.w / 2;
    ctx.moveTo(0, l.h); ctx.lineTo(0, r); ctx.arc(r, r, r, Math.PI, 0); ctx.lineTo(l.w, l.h); ctx.closePath();
  } else if (l.mask === "blob") {
    const w = l.w, h = l.h;
    ctx.moveTo(w * 0.5, h * 0.03);
    ctx.bezierCurveTo(w * 0.86, 0, w * 1.0, h * 0.3, w * 0.95, h * 0.58);
    ctx.bezierCurveTo(w * 0.9, h * 0.86, w * 0.66, h * 1.0, w * 0.42, h * 0.96);
    ctx.bezierCurveTo(w * 0.16, h * 0.92, 0, h * 0.72, w * 0.04, h * 0.44);
    ctx.bezierCurveTo(w * 0.08, h * 0.18, w * 0.2, h * 0.05, w * 0.5, h * 0.03);
    ctx.closePath();
  } else if (l.radius) ctx.roundRect(0, 0, l.w, l.h, Math.min(l.radius, l.w / 2, l.h / 2));
  else ctx.rect(0, 0, l.w, l.h);
}
function drawImageFit(ctx, img, l, inset) {
  const x0 = inset || 0, y0 = inset || 0, w = l.w - x0 * 2, h = l.h - y0 * 2;
  const sx = img.width * (l.cropX || 0) / 100, sy = img.height * (l.cropY || 0) / 100;
  const sw = img.width * (l.cropW || 100) / 100, sh = img.height * (l.cropH || 100) / 100;
  ctx.save();
  ctx.translate(l.flipX ? l.w : 0, l.flipY ? l.h : 0);
  ctx.scale(l.flipX ? -1 : 1, l.flipY ? -1 : 1);
  if (l.fit === "contain" && !inset) {
    const s = Math.min(w / sw, h / sh);
    ctx.drawImage(img, sx, sy, sw, sh, x0 + (w - sw * s) / 2, y0 + (h - sh * s) / 2, sw * s, sh * s);
  } else if (l.fit === "fill" && !inset) {
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, l.w, l.h);
  } else {
    const s = Math.max(w / sw, h / sh), dw = sw * s, dh = sh * s;
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
    ctx.drawImage(img, sx, sy, sw, sh, x0 + (w - dw) / 2, y0 + (h - dh) / 2, dw, dh);
    ctx.restore();
  }
  ctx.restore();
}
async function drawImageLayer(ctx, l) {
  const img = await loadImage(l.src);
  ctx.save();
  maskPath(ctx, l); ctx.clip();
  ctx.filter = `brightness(${l.brightness}%) contrast(${l.contrast}%) saturate(${l.saturation}%) blur(${l.blur}px)`;
  if (l.effect === "blur-bg") {
    ctx.save();
    ctx.filter = `brightness(75%) saturate(130%) blur(${Math.max(8, l.w * 0.03)}px)`;
    drawImageFit(ctx, img, l, 0);
    ctx.restore();
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = 30; ctx.shadowOffsetY = 10;
    const inset = Math.min(l.w, l.h) * 0.09;
    ctx.beginPath(); ctx.roundRect(inset, inset, l.w - inset * 2, l.h - inset * 2, 18); ctx.clip();
    drawImageFit(ctx, img, l, inset);
    ctx.restore();
  } else {
    drawImageFit(ctx, await processedImage(l, img), l, 0);
  }
  ctx.restore();
}
function drawTextLayer(ctx, l) {
  ctx.font = `${l.italic ? "italic " : ""}${l.bold ? "700" : "400"} ${l.size}px '${l.font}'`;
  try { ctx.letterSpacing = (l.letterSpacing || 0) + "px"; } catch (e) {}
  const lines = wrapText(ctx, l.text, l.w);
  const lh = l.size * (l.lineHeight || 1.08);
  if (l.pill) {
    const widest = Math.max(...lines.map((t) => ctx.measureText(t).width), 10);
    const pw = Math.min(l.w, widest + l.size * 0.7), ph = lines.length * lh + l.size * 0.45;
    const px = l.align === "center" ? (l.w - pw) / 2 : l.align === "right" ? l.w - pw : 0;
    ctx.fillStyle = l.pill;
    ctx.beginPath(); ctx.roundRect(px, -l.size * 0.18, pw, ph, ph / 2); ctx.fill();
  }
  ctx.textBaseline = "top";
  const effect = l.effect || "none";
  const paintLine = (line, tx, ty, align) => {
    ctx.textAlign = align;
    if (effect === "glitch") {
      ctx.fillStyle = "#22d3ee"; ctx.fillText(line, tx - l.size * 0.045, ty);
      ctx.fillStyle = "#f0abfc"; ctx.fillText(line, tx + l.size * 0.045, ty + l.size * 0.02);
    }
    if (effect === "neon" || effect === "glow") {
      ctx.save();
      ctx.shadowColor = l.effectColor || "#22d3ee";
      ctx.shadowBlur = l.size * (effect === "neon" ? 0.42 : 0.22);
      ctx.fillStyle = l.color;
      ctx.fillText(line, tx, ty); ctx.fillText(line, tx, ty);
      ctx.restore();
    }
    if (l.shadow || effect === "shadow") {
      ctx.save();
      ctx.shadowColor = effect === "shadow" ? (l.effectColor || "rgba(0,0,0,.5)") : "rgba(0,0,0,.45)";
      ctx.shadowBlur = l.size * 0.12; ctx.shadowOffsetY = l.size * 0.06;
      ctx.fillStyle = l.color; ctx.fillText(line, tx, ty);
      ctx.restore();
    }
    if ((l.outline && l.outlineWidth) || effect === "outline") {
      ctx.strokeStyle = effect === "outline" ? (l.effectColor || "#ffffff") : l.outline;
      ctx.lineWidth = effect === "outline" ? Math.max(2, l.size * 0.14) : l.outlineWidth;
      ctx.lineJoin = "round";
      ctx.strokeText(line, tx, ty);
    }
    ctx.fillStyle = l.color;
    ctx.fillText(line, tx, ty);
  };
  if (effect === "curve" && l.curve) {
    // Letters follow an arc; curve -100..100 (sign = bend direction).
    lines.forEach((line, li) => {
      const chars = [...line];
      const widths = chars.map((c) => ctx.measureText(c).width);
      const total = widths.reduce((a, b) => a + b, 0);
      const radius = Math.max(total * 0.7, (total * 160) / Math.abs(l.curve));
      const dir = l.curve > 0 ? 1 : -1;
      let angle = -(total / radius) / 2;
      const cx = l.w / 2, cy = li * lh + (dir > 0 ? radius : -radius + l.size);
      chars.forEach((c, i) => {
        const a = angle + (widths[i] / 2) / radius;
        ctx.save();
        ctx.translate(cx + Math.sin(a) * radius, cy - dir * Math.cos(a) * radius + (dir > 0 ? 0 : 0));
        ctx.rotate(dir * a);
        paintLine(c, 0, dir > 0 ? 0 : -l.size, "center");
        ctx.restore();
        angle += widths[i] / radius;
      });
    });
    return;
  }
  const tx = l.align === "center" ? l.w / 2 : l.align === "right" ? l.w : 0;
  lines.forEach((line, i) => paintLine(line, tx, i * lh, l.align || "left"));
}
function drawChartLayer(ctx, l) {
  const rows = VIP.parseChartData(l.data);
  const fs = l.fontSize || 30;
  ctx.save();
  ctx.fillStyle = l.bg || "#ffffff";
  ctx.beginPath(); ctx.roundRect(0, 0, l.w, l.h, 18); ctx.fill();
  ctx.fillStyle = l.textColor || "#111827";
  ctx.font = `700 ${fs * 1.15}px 'Posterhaven Sans'`;
  ctx.textAlign = "left"; ctx.textBaseline = "top";
  if (l.title) ctx.fillText(l.title, 28, 22);
  const top = l.title ? 34 + fs * 1.3 : 30, bottom = l.h - fs * 1.9;
  const left = 34, right = l.w - 30;
  if (!rows.length) {
    ctx.font = `400 ${fs}px 'Posterhaven Sans'`;
    ctx.fillText("Add data like  Jan: 42", left, top);
    ctx.restore(); return;
  }
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  ctx.font = `400 ${fs * 0.82}px 'Posterhaven Sans'`;
  if (l.chartType === "pie") {
    const total = rows.reduce((s, r) => s + Math.abs(r.value), 0) || 1;
    const cx = l.w * 0.36, cy = (top + bottom) / 2 + 10;
    const radius = Math.min(l.w * 0.3, (bottom - top) / 2);
    let a = -Math.PI / 2;
    rows.forEach((r, i) => {
      const sweep = Math.abs(r.value) / total * Math.PI * 2;
      ctx.fillStyle = VIP.CHART_COLORS[i % VIP.CHART_COLORS.length];
      ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, a, a + sweep); ctx.closePath(); ctx.fill();
      a += sweep;
    });
    rows.forEach((r, i) => {
      const y = top + i * fs * 1.35;
      ctx.fillStyle = VIP.CHART_COLORS[i % VIP.CHART_COLORS.length];
      ctx.beginPath(); ctx.roundRect(l.w * 0.7, y + 4, fs * 0.8, fs * 0.8, 5); ctx.fill();
      ctx.fillStyle = l.textColor || "#111827";
      ctx.fillText(`${r.label}  ${r.value}`, l.w * 0.7 + fs * 1.05, y);
    });
  } else if (l.chartType === "line") {
    ctx.strokeStyle = "rgba(128,128,128,.35)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(left, bottom); ctx.lineTo(right, bottom); ctx.stroke();
    const px = (i) => left + (rows.length === 1 ? (right - left) / 2 : i * (right - left) / (rows.length - 1));
    const py = (v) => bottom - (v / max) * (bottom - top);
    ctx.strokeStyle = l.color; ctx.lineWidth = Math.max(3, fs * 0.14);
    ctx.lineJoin = "round"; ctx.beginPath();
    rows.forEach((r, i) => i ? ctx.lineTo(px(i), py(r.value)) : ctx.moveTo(px(i), py(r.value)));
    ctx.stroke();
    rows.forEach((r, i) => {
      ctx.fillStyle = l.color;
      ctx.beginPath(); ctx.arc(px(i), py(r.value), fs * 0.22, 0, 7); ctx.fill();
      ctx.fillStyle = l.textColor || "#111827"; ctx.textAlign = "center";
      ctx.fillText(String(r.value), px(i), py(r.value) - fs * 1.05);
      ctx.fillText(r.label, px(i), bottom + 8);
    });
  } else { // bar
    ctx.strokeStyle = "rgba(128,128,128,.35)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(left, bottom); ctx.lineTo(right, bottom); ctx.stroke();
    const slot = (right - left) / rows.length;
    rows.forEach((r, i) => {
      const bh = Math.abs(r.value) / max * (bottom - top);
      const x = left + i * slot + slot * 0.18, bw = slot * 0.64;
      ctx.fillStyle = rows.length > 1 && l.multiColor
        ? VIP.CHART_COLORS[i % VIP.CHART_COLORS.length] : l.color;
      ctx.beginPath(); ctx.roundRect(x, bottom - bh, bw, bh, [8, 8, 0, 0]); ctx.fill();
      ctx.fillStyle = l.textColor || "#111827"; ctx.textAlign = "center";
      ctx.fillText(String(r.value), x + bw / 2, bottom - bh - fs * 1.05);
      ctx.fillText(r.label, x + bw / 2, bottom + 8);
    });
  }
  ctx.restore();
}
function drawTableLayer(ctx, l) {
  const rows = VIP.parseTableData(l.data);
  if (!rows.length) return;
  const cols = Math.max(...rows.map((r) => r.length));
  const fs = l.fontSize || 30;
  const rowH = l.h / rows.length, colW = l.w / cols;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(0, 0, l.w, l.h, 16); ctx.clip();
  rows.forEach((row, ri) => {
    ctx.fillStyle = ri === 0 ? l.headerColor : (ri % 2 ? l.altColor : l.rowColor);
    ctx.fillRect(0, ri * rowH, l.w, rowH);
    ctx.font = `${ri === 0 ? "700" : "400"} ${fs}px 'Posterhaven Sans'`;
    ctx.fillStyle = ri === 0 ? l.headerText : l.textColor;
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    row.forEach((cell, ci) => {
      let text = cell;
      while (text.length > 1 && ctx.measureText(text).width > colW - 28) text = text.slice(0, -1);
      if (text !== cell) text += "…";
      ctx.fillText(text, ci * colW + 16, ri * rowH + rowH / 2);
    });
  });
  ctx.strokeStyle = "rgba(128,128,128,.3)"; ctx.lineWidth = 1.5;
  for (let i = 1; i < rows.length; i++) { ctx.beginPath(); ctx.moveTo(0, i * rowH); ctx.lineTo(l.w, i * rowH); ctx.stroke(); }
  for (let i = 1; i < cols; i++) { ctx.beginPath(); ctx.moveTo(i * colW, 0); ctx.lineTo(i * colW, l.h); ctx.stroke(); }
  ctx.restore();
}
function drawQrLayer(ctx, l) {
  ctx.save();
  ctx.fillStyle = l.bg || "#ffffff";
  ctx.beginPath(); ctx.roundRect(0, 0, l.w, l.h, Math.min(l.w, l.h) * 0.05); ctx.fill();
  try {
    const qr = VIP.qrMatrix(l.text || "");
    const quiet = 2, cell = Math.min(l.w, l.h) / (qr.size + quiet * 2);
    const ox = (l.w - cell * qr.size) / 2, oy = (l.h - cell * qr.size) / 2;
    ctx.fillStyle = l.color || "#111827";
    qr.modules.forEach((row, y) => row.forEach((v, x) => {
      if (v) ctx.fillRect(ox + x * cell, oy + y * cell, Math.ceil(cell), Math.ceil(cell));
    }));
  } catch (e) {
    ctx.fillStyle = "#b91c1c"; ctx.font = `700 ${Math.max(16, l.w * 0.07)}px 'Posterhaven Sans'`;
    ctx.textAlign = "center"; ctx.fillText("QR text too long", l.w / 2, l.h / 2);
  }
  ctx.restore();
}
function drawDrawLayer(ctx, l) {
  if (!l.points || l.points.length < 2) return;
  ctx.save();
  ctx.strokeStyle = l.color; ctx.lineWidth = l.strokeWidth || 10;
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.beginPath();
  l.points.forEach((pt, i) => {
    const x = pt[0] * l.w, y = pt[1] * l.h;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke();
  ctx.restore();
}
async function drawMockupLayer(ctx, l) {
  ctx.save();
  const frame = l.frameColor || "#111827";
  let sx, sy, sw, sh, radius;
  if (l.kind === "laptop") {
    const screenH = l.h * 0.86;
    ctx.fillStyle = frame;
    ctx.beginPath(); ctx.roundRect(l.w * 0.06, 0, l.w * 0.88, screenH, 18); ctx.fill();
    sx = l.w * 0.06 + 14; sy = 14; sw = l.w * 0.88 - 28; sh = screenH - 28; radius = 8;
    ctx.fillStyle = frame;
    ctx.beginPath();
    ctx.moveTo(l.w * 0.02, l.h); ctx.lineTo(l.w * 0.1, screenH);
    ctx.lineTo(l.w * 0.9, screenH); ctx.lineTo(l.w * 0.98, l.h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.25)";
    ctx.beginPath(); ctx.roundRect(l.w * 0.42, screenH + (l.h - screenH) * 0.25, l.w * 0.16, 7, 4); ctx.fill();
  } else {
    ctx.fillStyle = frame;
    ctx.beginPath(); ctx.roundRect(0, 0, l.w, l.h, l.w * 0.11); ctx.fill();
    const bezel = Math.max(8, l.w * 0.035);
    sx = bezel; sy = bezel; sw = l.w - bezel * 2; sh = l.h - bezel * 2; radius = l.w * 0.085;
  }
  ctx.save();
  ctx.beginPath(); ctx.roundRect(sx, sy, sw, sh, radius); ctx.clip();
  if (l.src) {
    try {
      const img = await loadImage(l.src);
      const s = Math.max(sw / img.width, sh / img.height);
      ctx.drawImage(img, sx + (sw - img.width * s) / 2, sy + (sh - img.height * s) / 2,
        img.width * s, img.height * s);
    } catch (e) { ctx.fillStyle = "#e5e7eb"; ctx.fillRect(sx, sy, sw, sh); }
  } else {
    const g = ctx.createLinearGradient(sx, sy, sx + sw, sy + sh);
    g.addColorStop(0, "#ff6b4a"); g.addColorStop(1, "#8b5cf6");
    ctx.fillStyle = g; ctx.fillRect(sx, sy, sw, sh);
    ctx.fillStyle = "#ffffff"; ctx.textAlign = "center";
    ctx.font = `700 ${Math.max(18, sw * 0.09)}px 'Posterhaven Sans'`;
    ctx.fillText("Your design", sx + sw / 2, sy + sh / 2);
  }
  ctx.restore();
  if (l.kind !== "laptop") { // notch / camera pill
    ctx.fillStyle = frame;
    ctx.beginPath(); ctx.roundRect(l.w * 0.36, Math.max(6, l.h * 0.012), l.w * 0.28, Math.max(14, l.h * 0.028),
      Math.max(7, l.h * 0.014)); ctx.fill();
  }
  ctx.restore();
}
async function drawLayerContent(ctx, l) {
  if (l.type === "shape") {
    const path = new Path2D(PH.shapeById(l.shape).d);
    ctx.save(); ctx.scale(l.w / 100, l.h / 100);
    if (l.gradient && l.fill2) {
      const g = ctx.createLinearGradient(0, 0, 100, 100);
      g.addColorStop(0, l.fill); g.addColorStop(1, l.fill2); ctx.fillStyle = g;
    } else ctx.fillStyle = l.fill;
    ctx.fill(path, "evenodd"); ctx.restore();
  } else if (l.type === "image") {
    try { await drawImageLayer(ctx, l); }
    catch (e) { ctx.fillStyle = "#e5e7eb"; ctx.fillRect(0, 0, l.w, l.h); }
  } else if (l.type === "text") drawTextLayer(ctx, l);
  else if (l.type === "chart") drawChartLayer(ctx, l);
  else if (l.type === "table") drawTableLayer(ctx, l);
  else if (l.type === "qr") drawQrLayer(ctx, l);
  else if (l.type === "draw") drawDrawLayer(ctx, l);
  else if (l.type === "mockup") await drawMockupLayer(ctx, l);
}


/* ---------- VIP panel + tools (all free, unlocked, on-device) ---------- */
const vipBadge = () => '<span class="vip-tag" title="VIP — free and unlocked in Posterhaven">VIP</span>';
function selectedImage() { return selectedLayers().find((l) => l.type === "image"); }
function vipNeedImage() {
  if (selectedImage()) return true;
  toast("Select an image layer first — upload one in Images, or tap a photo in your design");
  return false;
}
function renderVipPanel(panel, p) {
  const img = selectedImage();
  const vipTemplates = PH.TEMPLATES.filter((t) => t.vip).length;
  panel.innerHTML = `<h3>VIP ${vipBadge()}</h3>
    <p class="empty-note" style="margin-top:0">Everything a paid plan would lock is free here — no paywall, works on your PC.</p>
    <h4>Photo magic ${vipBadge()}</h4>
    <button class="text-preset" data-vip="bgremove"><b>Background remover</b><br><span class="preset-sub">${img ? "Cut out “" + esc(img.name) + "”" : "Select an image first"}</span></button>
    <button class="text-preset" data-vip="eraser"><b>Magic eraser</b><br><span class="preset-sub">Brush over anything to heal it away</span></button>
    <button class="text-preset" data-vip="expand"><b>Magic expand</b><br><span class="preset-sub">Grow the photo with sensible fill</span></button>
    <button class="text-preset" data-vip="palette"><b>Colors from photo</b><br><span class="preset-sub">Extract a palette into your brand kit</span></button>
    <h4>Create ${vipBadge()}</h4>
    <div class="prop-grid">
      <button class="ghost-btn" data-vip="chart-bar">Bar chart</button>
      <button class="ghost-btn" data-vip="chart-line">Line chart</button>
      <button class="ghost-btn" data-vip="chart-pie">Pie chart</button>
      <button class="ghost-btn" data-vip="table">Table</button>
      <button class="ghost-btn" data-vip="qr">QR code</button>
      <button class="ghost-btn" data-vip="draw">Draw brush</button>
    </div>
    <h4>Frames &amp; collage ${vipBadge()}</h4>
    <div class="prop-grid">
      <button class="ghost-btn" data-vip="collage-duo">Collage · 2</button>
      <button class="ghost-btn" data-vip="collage-trio">Collage · 3</button>
      <button class="ghost-btn" data-vip="collage-quad">Collage · 4</button>
      <button class="ghost-btn" data-vip="collage-strip">Collage · strip</button>
      <button class="ghost-btn" data-vip="mockup-phone">Phone mockup</button>
      <button class="ghost-btn" data-vip="mockup-laptop">Laptop mockup</button>
    </div>
    <p class="empty-note">Image frames (circle, blob, arch) and photo effects are in the right panel when an image is selected.</p>
    <h4>Text &amp; fonts ${vipBadge()}</h4>
    <button class="text-preset" data-vip="texteffects"><b>Text effects</b><br><span class="preset-sub">Curve, neon, glitch, outline, shadow — select text, then use the right panel</span></button>
    <button class="text-preset" data-vip="ownfont"><b>Upload your own font</b><br><span class="preset-sub">${allFonts().length} fonts ready, all unlocked</span></button>
    <button class="text-preset" data-vip="svg"><b>Import SVG</b><br><span class="preset-sub">Vector art as a crisp layer</span></button>
    <h4>Power tools ${vipBadge()}</h4>
    <button class="text-preset" data-vip="bulk"><b>Bulk create</b><br><span class="preset-sub">CSV rows → design variations ({{name}} placeholders)</span></button>
    <button class="text-preset" data-vip="animate"><b>Animate &amp; export GIF</b><br><span class="preset-sub">Fade, slide, pop per layer — export a playing GIF/WebM</span></button>
    <button class="text-preset" data-vip="viptemplates"><b>VIP templates</b><br><span class="preset-sub">${vipTemplates} premium-style templates, unlocked free</span></button>`;
  $$("[data-vip]", panel).forEach((b) => b.addEventListener("click", () => vipAction(b.dataset.vip)));
}
function vipAction(action) {
  const p = activeProject(); if (!p) return;
  if (action === "bgremove") { if (vipNeedImage()) openBgRemove(selectedImage()); }
  else if (action === "eraser") { if (vipNeedImage()) openMagicErase(selectedImage()); }
  else if (action === "expand") { if (vipNeedImage()) openMagicExpand(selectedImage()); }
  else if (action === "palette") { if (vipNeedImage()) extractPaletteFromLayer(selectedImage()); }
  else if (action.startsWith("chart-")) {
    const w = Math.min(p.w - 160, 860), h = Math.round(w * 0.62);
    const { x, y } = centerXY(p, w, h);
    addLayer(PH.chartLayer(x, y, w, h, { chartType: action.slice(6) }));
  } else if (action === "table") {
    const w = Math.min(p.w - 160, 860), h = Math.round(w * 0.5);
    const { x, y } = centerXY(p, w, h);
    addLayer(PH.tableLayer(x, y, w, h));
  } else if (action === "qr") openQrDialog();
  else if (action === "draw") startDrawMode();
  else if (action.startsWith("collage-")) addCollage(action.slice(8));
  else if (action.startsWith("mockup-")) addMockup(action.slice(7));
  else if (action === "texteffects") {
    const t = selectedLayers().find((l) => l.type === "text");
    if (!t) { toast("Select a text layer first — effects are in the right panel"); return; }
    renderProps(); toast("Text effects are in the right panel, under VIP");
  } else if (action === "ownfont") uploadOwnFont();
  else if (action === "svg") importSvg();
  else if (action === "bulk") openBulkCreate();
  else if (action === "animate") openAnimateDialog();
  else if (action === "viptemplates") {
    switchTab("home");
    setTimeout(() => {
      const el = $("#templateGrid"); if (el) el.scrollIntoView({ block: "start" });
      toast(PH.TEMPLATES.filter((t) => t.vip).length + " VIP templates — look for the VIP badge, all free");
    }, 350);
  }
}

/* ----- image helpers ----- */
async function imageCanvas(src, maxDim) {
  const img = await loadImage(src);
  const scale = Math.min(1, (maxDim || 1600) / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(img.width * scale));
  c.height = Math.max(2, Math.round(img.height * scale));
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c;
}
function replaceImageData(l, dataUrl, aspect) {
  pushUndo();
  l.src = dataUrl;
  if (aspect) l.h = Math.round(l.w / aspect);
  l.cropX = 0; l.cropY = 0; l.cropW = 100; l.cropH = 100;
  touchProject(activeProject()); renderStage(); renderProps(); renderPageBar();
}
const checkerCss = "background:repeating-conic-gradient(#cbd5e1 0% 25%, #f8fafc 0% 50%) 0 0/18px 18px";

async function openBgRemove(l) {
  openDialog("Background remover — VIP", `<p style="color:var(--muted);margin-top:0">
    Runs on your PC, no upload, no model download. Works best when the subject stands out from the background.</p>
    <div class="before-after">
      <figure><img id="bgBefore" src="${l.src}" alt=""><figcaption>Before</figcaption></figure>
      <figure><div class="checker"><img id="bgAfter" alt=""></div><figcaption>After — transparent</figcaption></figure>
    </div>
    <div class="prop-row"><label>Sensitivity</label>
      <input type="range" id="bgTol" min="14" max="90" value="42"><span id="bgTolVal">42</span></div>
    <p class="empty-note" id="bgInfo">Working…</p>
    <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button>
    <button class="primary-btn" id="bgApply">Use cut-out</button></div>`);
  const canvas = await imageCanvas(l.src, 1400);
  const ctx = canvas.getContext("2d");
  const original = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let resultUrl = "";
  const run = () => {
    const tol = +$("#bgTol").value;
    $("#bgTolVal").textContent = tol;
    const res = VIP.removeBackground(original.data, canvas.width, canvas.height, { tolerance: tol });
    const out = document.createElement("canvas");
    out.width = canvas.width; out.height = canvas.height;
    const octx = out.getContext("2d");
    const id = octx.createImageData(canvas.width, canvas.height);
    id.data.set(res.data); octx.putImageData(id, 0, 0);
    resultUrl = out.toDataURL("image/png");
    const after = $("#bgAfter"); if (after) after.src = resultUrl;
    const info = $("#bgInfo");
    if (info) info.textContent = `Removed ${Math.round(res.removedRatio * 100)}% as background (color ${res.bgColor}). ` +
      (res.removedRatio < 0.03 ? "Very little matched — raise sensitivity." :
       res.removedRatio > 0.9 ? "Almost everything matched — lower sensitivity." : "Looks like a clean cut-out.");
  };
  run();
  $("#bgTol").addEventListener("input", run);
  $("#bgApply").addEventListener("click", () => {
    replaceImageData(l, resultUrl, canvas.width / canvas.height);
    closeDialog(); toast("Background removed — transparent PNG layer");
  });
}

async function openMagicErase(l) {
  openDialog("Magic eraser — VIP", `<p style="color:var(--muted);margin-top:0">
    Paint over what you want gone. Posterhaven heals the area from the pixels around it, on your PC.</p>
    <div class="erase-wrap"><canvas id="eraseCanvas"></canvas><canvas id="eraseMask"></canvas></div>
    <div class="prop-row"><label>Brush size</label>
      <input type="range" id="eraseBrush" min="8" max="120" value="42"></div>
    <div class="dialog-actions">
      <button class="ghost-btn" id="eraseClear">Clear paint</button>
      <button class="ghost-btn" data-close>Cancel</button>
      <button class="primary-btn" id="eraseApply">Erase it</button></div>`);
  const src = await imageCanvas(l.src, 1100);
  const view = $("#eraseCanvas"), maskC = $("#eraseMask");
  const dispW = Math.min(500, src.width), dispScale = dispW / src.width;
  [view, maskC].forEach((c) => { c.width = src.width; c.height = src.height;
    c.style.width = dispW + "px"; c.style.height = Math.round(src.height * dispScale) + "px"; });
  view.getContext("2d").drawImage(src, 0, 0);
  const mctx = maskC.getContext("2d");
  mctx.strokeStyle = "rgba(255,46,136,.75)"; mctx.lineCap = "round"; mctx.lineJoin = "round";
  let painting = false, last = null;
  const pos = (e) => {
    const r = maskC.getBoundingClientRect();
    return [(e.clientX - r.left) / dispScale, (e.clientY - r.top) / dispScale];
  };
  maskC.addEventListener("pointerdown", (e) => {
    painting = true; last = pos(e); maskC.setPointerCapture(e.pointerId);
    mctx.lineWidth = +$("#eraseBrush").value / dispScale;
    mctx.beginPath(); mctx.moveTo(last[0], last[1]); mctx.lineTo(last[0] + 0.1, last[1]); mctx.stroke();
  });
  maskC.addEventListener("pointermove", (e) => {
    if (!painting) return;
    const pt = pos(e);
    mctx.lineWidth = +$("#eraseBrush").value / dispScale;
    mctx.beginPath(); mctx.moveTo(last[0], last[1]); mctx.lineTo(pt[0], pt[1]); mctx.stroke();
    last = pt;
  });
  maskC.addEventListener("pointerup", () => { painting = false; });
  $("#eraseClear").addEventListener("click", () => mctx.clearRect(0, 0, maskC.width, maskC.height));
  $("#eraseApply").addEventListener("click", async () => {
    const btn = $("#eraseApply"); btn.disabled = true; btn.textContent = "Healing…";
    await new Promise((r) => setTimeout(r, 30));
    const sctx = src.getContext("2d");
    const id = sctx.getImageData(0, 0, src.width, src.height);
    const mdata = mctx.getImageData(0, 0, src.width, src.height).data;
    const mask = new Uint8Array(src.width * src.height);
    let painted = 0;
    for (let i = 0; i < mask.length; i++) if (mdata[i * 4 + 3] > 20) { mask[i] = 1; painted++; }
    if (!painted) { btn.disabled = false; btn.textContent = "Erase it"; toast("Paint over the part to erase first"); return; }
    const healed = VIP.magicErase(id.data, src.width, src.height, mask);
    id.data.set(healed); sctx.putImageData(id, 0, 0);
    replaceImageData(l, src.toDataURL("image/png"), src.width / src.height);
    closeDialog(); toast("Erased and healed");
  });
  // Demo hook: pre-paint a stroke so screenshots show the tool mid-use.
  if (window.__phEraseDemo) {
    mctx.lineWidth = src.width * 0.16;
    mctx.beginPath();
    mctx.moveTo(src.width * 0.36, src.height * 0.52);
    mctx.lineTo(src.width * 0.64, src.height * 0.52);
    mctx.stroke();
  }
}

async function openMagicExpand(l) {
  openDialog("Magic expand — VIP", `<p style="color:var(--muted);margin-top:0">
    Grow the photo beyond its edges. Mirror reflects the scene (seamless for most photos),
    Edge stretch extends the border colors, Gradient fades them out, Blur fills with a soft backdrop.</p>
    <div class="before-after single"><figure><img id="expAfter" alt=""><figcaption>Preview</figcaption></figure></div>
    <div class="prop-row"><label>Fill</label><div class="seg" style="flex:1" id="expMode">
      ${[["mirror", "Mirror"], ["edge", "Edge stretch"], ["gradient", "Gradient"], ["blur", "Blur"]]
        .map(([v, label], i) => `<button data-v="${v}" class="${i === 0 ? "on" : ""}">${label}</button>`).join("")}
    </div></div>
    <div class="prop-row"><label>Expand by</label>
      <input type="range" id="expAmt" min="10" max="80" value="35"><span id="expAmtVal">35%</span></div>
    <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button>
    <button class="primary-btn" id="expApply">Expand photo</button></div>`);
  const src = await imageCanvas(l.src, 1200);
  const sctx = src.getContext("2d");
  const original = sctx.getImageData(0, 0, src.width, src.height);
  let mode = "mirror", result = null;
  const run = () => {
    const pct = +$("#expAmt").value;
    $("#expAmtVal").textContent = pct + "%";
    const padX = Math.round(src.width * pct / 200), padY = Math.round(src.height * pct / 200);
    const out = document.createElement("canvas");
    out.width = src.width + padX * 2; out.height = src.height + padY * 2;
    const octx = out.getContext("2d");
    if (mode === "blur") {
      octx.save();
      octx.filter = `blur(${Math.max(10, out.width * 0.03)}px) brightness(85%)`;
      octx.drawImage(src, -padX, -padY, out.width + padX * 2, out.height + padY * 2);
      octx.restore();
      octx.drawImage(src, padX, padY);
    } else {
      const res = VIP.magicExpand(original.data, src.width, src.height, padX, padY, mode);
      const id = octx.createImageData(out.width, out.height);
      id.data.set(res.data); octx.putImageData(id, 0, 0);
    }
    result = out;
    const img = $("#expAfter"); if (img) img.src = out.toDataURL("image/png");
  };
  run();
  $$("#expMode button").forEach((b) => b.addEventListener("click", () => {
    $$("#expMode button").forEach((x) => x.classList.remove("on"));
    b.classList.add("on"); mode = b.dataset.v; run();
  }));
  $("#expAmt").addEventListener("input", run);
  $("#expApply").addEventListener("click", () => {
    const grow = result.width / src.width;
    pushUndo();
    l.x -= Math.round(l.w * (grow - 1) / 2); l.y -= Math.round(l.h * (result.height / src.height - 1) / 2);
    l.w = Math.round(l.w * grow); l.h = Math.round(l.h * result.height / src.height);
    l.src = result.toDataURL("image/png");
    l.cropX = 0; l.cropY = 0; l.cropW = 100; l.cropH = 100;
    touchProject(activeProject()); renderStage(); renderProps(); renderPageBar();
    closeDialog(); toast("Photo expanded");
  });
}

async function extractPaletteFromLayer(l) {
  const c = await imageCanvas(l.src, 500);
  const id = c.getContext("2d").getImageData(0, 0, c.width, c.height);
  const colors = VIP.extractPalette(id.data, c.width, c.height, 6);
  if (!colors.length) { toast("No colors found in that image"); return; }
  openDialog("Colors from photo — VIP", `
    <p style="color:var(--muted);margin-top:0">Pulled from your photo on this PC. Tap one to apply it, or save the set to your brand kit.</p>
    <div class="swatches" style="margin:14px 0">${colors.map((c) =>
      `<button class="swatch big-swatch" data-pal="${c}" style="background:${c}" title="${c}"></button>`).join("")}</div>
    <p class="empty-note">${colors.join("  ")}</p>
    <div class="dialog-actions"><button class="ghost-btn" data-close>Close</button>
    <button class="primary-btn" id="palSave">Save to brand kit</button></div>`);
  $$("[data-pal]").forEach((b) => b.addEventListener("click", () => {
    applyColorToSelection(b.dataset.pal); toast("Applied " + b.dataset.pal);
  }));
  $("#palSave").addEventListener("click", () => {
    colors.forEach((c) => { if (!state.brand.colors.includes(c)) state.brand.colors.push(c); });
    persist(true); closeDialog(); toast("Palette saved to brand kit");
  });
}

/* ----- create tools ----- */
function openQrDialog() {
  openDialog("QR code — VIP", `
    <div class="prop-row"><label>Link or text</label>
      <input type="text" id="qrText" value="https://example.com" style="flex:1"></div>
    <div class="qr-preview"><canvas id="qrPreview" width="220" height="220"></canvas></div>
    <p class="empty-note">Real scannable QR, generated on your PC. Up to about 210 characters.</p>
    <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button>
    <button class="primary-btn" id="qrAdd">Add to design</button></div>`);
  const draw = () => {
    const c = $("#qrPreview"), ctx = c.getContext("2d");
    ctx.clearRect(0, 0, 220, 220);
    const layer = PH.qrLayer($("#qrText").value || " ", 0, 0, 220);
    ctx.save(); drawQrLayer(ctx, layer); ctx.restore();
  };
  draw();
  $("#qrText").addEventListener("input", draw);
  $("#qrAdd").addEventListener("click", () => {
    const p = activeProject();
    const size = Math.round(Math.min(p.w, p.h) * 0.34);
    const { x, y } = centerXY(p, size, size);
    closeDialog();
    addLayer(PH.qrLayer($("#qrText").value.trim() || "https://example.com", x, y, size));
    toast("QR code added — edit it any time in the right panel");
  });
}
function placeholderImage(label, hue) {
  const c = document.createElement("canvas"); c.width = 640; c.height = 480;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 640, 480);
  g.addColorStop(0, `hsl(${hue} 75% 62%)`); g.addColorStop(1, `hsl(${hue + 50} 75% 42%)`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, 640, 480);
  ctx.fillStyle = "rgba(255,255,255,.92)";
  ctx.font = "700 44px 'Posterhaven Sans'"; ctx.textAlign = "center";
  ctx.fillText(label, 320, 232);
  ctx.font = "400 28px 'Posterhaven Sans'";
  ctx.fillText("Select → Replace image", 320, 282);
  return c.toDataURL("image/png");
}
function addCollage(kind) {
  const p = activeProject();
  const margin = Math.round(Math.min(p.w, p.h) * 0.06);
  const rects = VIP.collageLayout(kind, p.w - margin * 2, p.h - margin * 2);
  pushUndo();
  const hues = [16, 200, 280, 130];
  rects.forEach((r, i) => {
    curPage().layers.push(PH.imageLayer(placeholderImage("Photo " + (i + 1), hues[i % 4]),
      r.x + margin, r.y + margin, r.w, r.h, { name: "Collage photo " + (i + 1), radius: 18 }));
  });
  touchProject(p); renderStage(); renderProps(); renderPageBar();
  toast("Collage added — select a slot, then Replace image in the right panel");
}
async function addMockup(kind) {
  const p = activeProject();
  // Snapshot the current page so the mockup shows this design right away.
  let src = "";
  try {
    const { canvas } = await pageToBlob(p, editorFor(activeTabId).pageIdx, "png", 0.5);
    src = canvas.toDataURL("image/png");
  } catch (e) {}
  const h = Math.round(p.h * 0.72);
  const w = kind === "laptop" ? Math.round(h * 1.45) : Math.round(h * 0.5);
  const { x, y } = centerXY(p, w, h);
  addLayer(PH.mockupLayer(kind, src, x, y, w, h));
  toast((kind === "laptop" ? "Laptop" : "Phone") + " mockup added with your design inside");
}
function uploadOwnFont() {
  pickFile(".ttf,.otf,.woff,.woff2,font/*", async (dataUrl, file) => {
    const name = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "My font";
    if (!(await spaceGuard(file.size * 2, "Saving your font on this PC."))) return;
    try {
      const face = new FontFace(name, `url(${dataUrl})`);
      await face.load();
      document.fonts.add(face);
    } catch (e) { toast("That font file could not be read — try a .ttf or .woff2"); return; }
    state.customFonts = (state.customFonts || []).filter((f) => f.name !== name);
    state.customFonts.push({ name, dataUrl });
    await persist(true);
    toast("Font “" + name + "” added — it is in every font list now");
    if (activeProject()) { renderPanel(); renderProps(); }
  });
}
function importSvg() {
  pickFile(".svg,image/svg+xml", async (dataUrl, file) => {
    try {
      let text = await file.text();
      if (!/<svg[\s>]/i.test(text)) throw new Error("not an SVG");
      // Give it explicit size so canvas rendering is crisp and correct.
      if (!/<svg[^>]*\swidth=/i.test(text))
        text = text.replace(/<svg/i, '<svg width="800" height="800"');
      const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
      const img = await loadImage(url);
      const p = activeProject();
      const s = Math.min(p.w * 0.5 / img.width, p.h * 0.5 / img.height, 2);
      const w = Math.round(img.width * s), h = Math.round(img.height * s);
      const { x, y } = centerXY(p, w, h);
      addLayer(PH.imageLayer(url, x, y, w, h, { name: file.name.replace(/\.svg$/i, ""), fit: "contain" }));
      toast("SVG imported as a crisp layer");
    } catch (e) { toast("That SVG could not be imported: " + e.message); }
  });
}
let drawMode = null;
function startDrawMode() {
  const p = activeProject(), ed = editorFor(activeTabId), scale = ed._scale || stageScale(p);
  openDialog("Draw brush — VIP", `
    <div class="prop-row"><label>Brush color</label><input type="color" id="drawColor" value="#ff6b4a"></div>
    <div class="prop-row"><label>Brush size</label><input type="range" id="drawSize" min="2" max="60" value="12"></div>
    <p class="empty-note">Then draw right on the canvas. Each stroke becomes its own layer you can move and recolor.</p>
    <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button>
    <button class="primary-btn" id="drawGo">Start drawing</button></div>`);
  $("#drawGo").addEventListener("click", () => {
    const color = $("#drawColor").value, size = +$("#drawSize").value;
    closeDialog();
    const stage = $("#stage");
    const overlay = document.createElement("canvas");
    overlay.className = "draw-overlay";
    overlay.width = p.w; overlay.height = p.h;
    overlay.style.cssText = `position:absolute;inset:0;width:${p.w * scale}px;height:${p.h * scale}px;z-index:55;cursor:crosshair;touch-action:none`;
    stage.appendChild(overlay);
    const ctx = overlay.getContext("2d");
    ctx.strokeStyle = color; ctx.lineWidth = size; ctx.lineCap = "round"; ctx.lineJoin = "round";
    let pts = [], drawing = false;
    const pos = (e) => {
      const r = overlay.getBoundingClientRect();
      return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale];
    };
    const finish = () => {
      overlay.remove();
      drawMode = null;
      if (pts.length < 2) { toast("Draw a stroke on the canvas"); return; }
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      const pad = size;
      const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
      const w = Math.max(20, Math.max(...xs) - Math.min(...xs) + pad * 2);
      const h = Math.max(20, Math.max(...ys) - Math.min(...ys) + pad * 2);
      const rel = pts.map((q) => [(q[0] - x0) / w, (q[1] - y0) / h]);
      addLayer(PH.drawLayer(rel, Math.round(x0), Math.round(y0), Math.round(w), Math.round(h),
        { color, strokeWidth: size }));
      toast("Stroke added as a layer — VIP → Draw brush for another");
    };
    overlay.addEventListener("pointerdown", (e) => {
      drawing = true; pts = [pos(e)]; overlay.setPointerCapture(e.pointerId);
      ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    });
    overlay.addEventListener("pointermove", (e) => {
      if (!drawing) return;
      const pt = pos(e); pts.push(pt); ctx.lineTo(pt[0], pt[1]); ctx.stroke();
    });
    overlay.addEventListener("pointerup", () => { if (drawing) { drawing = false; finish(); } });
    drawMode = overlay;
    toast("Draw on the canvas now");
  });
}

/* ----- bulk create ----- */
function openBulkCreate() {
  const p = activeProject();
  openDialog("Bulk create — VIP", `
    <p style="color:var(--muted);margin-top:0">Put <b>{{column}}</b> placeholders in your text layers,
    paste CSV below, and Posterhaven makes one page per row. Example text: <b>{{name}} — {{price}}</b></p>
    <textarea id="bulkCsv" rows="7" style="width:100%;background:var(--surface2);border:1px solid var(--border);border-radius:10px;padding:10px"
      placeholder="name,price&#10;Summer Sale,50% off&#10;Winter Sale,30% off"></textarea>
    <div class="prop-row" style="margin-top:10px">
      <button class="ghost-btn" id="bulkFile">Load CSV file…</button>
      <span class="empty-note" id="bulkInfo">First row = column names.</span></div>
    <div class="dialog-actions"><button class="ghost-btn" data-close>Cancel</button>
    <button class="primary-btn" id="bulkGo">Create variations</button></div>`);
  const info = () => {
    const { headers, rows } = VIP.parseCSV($("#bulkCsv").value);
    $("#bulkInfo").textContent = rows.length
      ? `${rows.length} variation(s) · columns: ${headers.join(", ")}`
      : "First row = column names.";
    return { headers, rows };
  };
  $("#bulkCsv").addEventListener("input", info);
  $("#bulkFile").addEventListener("click", () => pickFile(".csv,text/csv", async (dataUrl, file) => {
    $("#bulkCsv").value = await file.text(); info();
  }));
  $("#bulkGo").addEventListener("click", async () => {
    const { rows } = info();
    if (!rows.length) { toast("Paste CSV with a header row and at least one data row"); return; }
    if (rows.length > 100) { toast("That is over 100 rows — split it into smaller batches"); return; }
    const est = rows.length * PH.estimateBytes(curPage());
    if (!(await spaceGuard(est * 3, `Creating ${rows.length} design variations.`))) return;
    pushUndo();
    const { pages } = VIP.bulkPages(curPage(), $("#bulkCsv").value, PH.clone, PH.uid);
    const at = editorFor(activeTabId).pageIdx;
    p.pages.splice(at + 1, 0, ...pages);
    editorFor(activeTabId).pageIdx = at + 1;
    touchProject(p); closeDialog(); renderStage(); renderProps(); renderPageBar();
    toast(rows.length + " variations created as pages — Export → All pages saves them all");
  });
}

/* ----- animation ----- */
function openAnimateDialog() {
  const p = activeProject();
  const animated = curPage().layers.filter((l) => l.anim && l.anim !== "none").length;
  openDialog("Animate — VIP", `
    <p style="color:var(--muted);margin-top:0">Select any layer and pick its animation in the right panel
    (fade, slide, pop, spin-in). ${animated} layer(s) on this page are animated now.</p>
    <canvas id="animPreview" style="width:100%;border-radius:12px;border:1px solid var(--border)"></canvas>
    <div class="dialog-actions" style="justify-content:space-between">
      <button class="ghost-btn" id="animPlay">▶ Preview</button>
      <span>
        <button class="ghost-btn" data-close>Close</button>
        <button class="primary-btn" id="animGif">Export GIF</button>
        <button class="primary-btn" id="animWebm">Export WebM</button>
      </span></div>
    <p class="empty-note">GIF plays everywhere. WebM is smaller and smoother where supported.
    MP4 is not offered because this build cannot encode it honestly on every PC.</p>`);
  const drawAt = async (t) => {
    const c = $("#animPreview"); if (!c) return;
    const scale = Math.min(640 / p.w, 400 / p.h);
    c.width = Math.round(p.w * scale); c.height = Math.round(p.h * scale);
    await drawPage(c.getContext("2d"), p, curPage(), scale, t);
  };
  drawAt(1);
  $("#animPlay").addEventListener("click", async () => {
    const t0 = performance.now();
    const step = async () => {
      const t = Math.min(1, (performance.now() - t0) / 1800);
      await drawAt(t);
      if (t < 1 && $("#animPreview")) requestAnimationFrame(step);
    };
    step();
  });
  $("#animGif").addEventListener("click", () => exportAnimated("gif"));
  $("#animWebm").addEventListener("click", () => exportAnimated("webm"));
}
async function exportAnimated(format) {
  const p = activeProject(), page = curPage();
  const scale = Math.min(1, 720 / p.w, 720 / p.h);
  const w = Math.max(2, Math.round(p.w * scale)), h = Math.max(2, Math.round(p.h * scale));
  const frames = 24, est = w * h * frames;
  if (!(await spaceGuard(est, "Exporting the animated design."))) return;
  toast("Rendering animation…");
  try {
    if (format === "gif") {
      const frameData = [];
      for (let i = 0; i < frames; i++) {
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        const ctx = c.getContext("2d");
        await drawPage(ctx, p, page, scale, i / (frames - 1));
        frameData.push(ctx.getImageData(0, 0, w, h).data);
      }
      // Hold the finished frame a little longer by repeating it.
      frameData.push(frameData[frameData.length - 1], frameData[frameData.length - 1]);
      const gif = VIP.encodeGIF(frameData, w, h, 8);
      const saved = await saveBytes(gif, (p.name.replace(/[^\w\- ]+/g, "") || "posterhaven") + ".gif", "image/gif");
      if (saved) toast(`Animated GIF exported (${w}×${h}): ${saved}`);
    } else {
      if (typeof MediaRecorder === "undefined") {
        toast("WebM recording is not supported in this webview — GIF export works everywhere");
        return;
      }
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      const stream = c.captureStream(30);
      const mime = ["video/webm;codecs=vp9", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
      if (!mime) { toast("WebM is not supported here — use GIF"); return; }
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
      const chunks = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      const done = new Promise((r) => { rec.onstop = r; });
      rec.start();
      const t0 = performance.now();
      await new Promise((resolve) => {
        const step = async () => {
          const t = Math.min(1, (performance.now() - t0) / 2000);
          await drawPage(ctx, p, page, scale, t);
          if (t < 1) requestAnimationFrame(step); else resolve();
        };
        step();
      });
      await new Promise((r) => setTimeout(r, 450)); // hold final frame
      rec.stop(); await done;
      const blob = new Blob(chunks, { type: "video/webm" });
      const saved = await saveBytes(new Uint8Array(await blob.arrayBuffer()),
        (p.name.replace(/[^\w\- ]+/g, "") || "posterhaven") + ".webm", "video/webm");
      if (saved) toast(`Animated WebM exported (${w}×${h}): ${saved}`);
    }
    closeDialog();
  } catch (e) { toast("Animation export failed: " + e.message); }
}

/* Sample photo for proof/demo: sky gradient, sun, hills, a subject figure.
   The background is a real gradient, so the remover has to work for it. */
function samplePhotoDataUrl() {
  const c = document.createElement("canvas"); c.width = 900; c.height = 650;
  const ctx = c.getContext("2d");
  // Studio-style backdrop: one smooth gradient, so the subject is the story.
  const bg = ctx.createLinearGradient(0, 0, 900, 650);
  bg.addColorStop(0, "#134e4a"); bg.addColorStop(0.55, "#0f766e"); bg.addColorStop(1, "#115e59");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 900, 650);
  ctx.fillStyle = "rgba(0,0,0,.28)";
  ctx.beginPath(); ctx.ellipse(450, 585, 240, 34, 0, 0, 7); ctx.fill();
  // subject: a poster-style rocket with a clear outline
  ctx.save(); ctx.translate(450, 320); ctx.rotate(0.42);
  ctx.lineJoin = "round";
  ctx.fillStyle = "#dc2626"; ctx.strokeStyle = "#450a0a"; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(-70, 60); ctx.lineTo(-165, 205); ctx.lineTo(-40, 175); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(70, 60); ctx.lineTo(165, 205); ctx.lineTo(40, 175); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath(); ctx.moveTo(-36, 185); ctx.lineTo(0, 305); ctx.lineTo(36, 185); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#f8fafc";
  ctx.beginPath(); ctx.ellipse(0, 0, 82, 198, 0, 0, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#dc2626";
  ctx.beginPath(); ctx.ellipse(0, -152, 54, 64, 0, 0, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#38bdf8"; ctx.beginPath(); ctx.arc(0, -42, 36, 0, 7); ctx.fill();
  ctx.strokeStyle = "#334155"; ctx.lineWidth = 9; ctx.stroke();
  ctx.fillStyle = "#e2e8f0"; ctx.beginPath(); ctx.arc(-12, -54, 11, 0, 7); ctx.fill();
  ctx.restore();
  return c.toDataURL("image/png");
}

/* ---------- demo seeding (screenshots/video of the real app) ---------- */
async function runDemo(mode) {
  if (!state.projects.length) {
    const t1 = PH.TEMPLATES.find((t) => t.id === "thumb-shock");
    const t2 = PH.TEMPLATES.find((t) => t.id === "sale-big");
    const p1 = PH.createProject("My first thumbnail", t1.w, t1.h, t1);
    const p2 = PH.createProject("Weekend sale", t2.w, t2.h, t2);
    state.projects.push(p1, p2);
    state.installed[t1.id] = p1.id;
    state.activity = { "thumb-shock": { opens: 4, exports: 2, searches: 1 }, "sale-big": { opens: 2, exports: 1, searches: 0 }, "event-festival": { opens: 1, exports: 0, searches: 2 } };
    await persist(true);
  }
  const first = state.projects[0];
  /* Proof captures are deterministic whatever the capture machine's
     system scheme is: Haven Coral picked, unless the mode asks for a
     light theme or the Device card. Real fresh installs pick Device. */
  if (mode === "settings-device") state.settings = PH.pickStyle(state.settings, PH.DEVICE_PICK);
  else if (mode === "light" || mode === "settings-light") state.settings = PH.pickStyle(state.settings, "paper");
  else if (mode !== "settings-strong") state.settings = PH.pickStyle(state.settings, "haven");
  applyTheme();
  const vipModes = ["vip", "bgremove", "eraser", "expand", "charts", "texteffects"];
  if (vipModes.includes(mode)) {
    openProjectTab(first.id);
    const ed = editorFor(activeTabId);
    const page = curPage();
    if (mode === "charts") {
      page.layers.push(
        PH.chartLayer(60, 60, 560, 350, { chartType: "bar", title: "Views this week" }),
        PH.chartLayer(660, 60, 560, 350, { chartType: "pie", title: "Traffic share" }),
        PH.qrLayer("https://example.com/posterhaven", 90, 450, 230),
        PH.tableLayer(380, 450, 560, 230, {}),
      );
      ed.tool = "vip"; renderRail(); renderPanel(); renderStage(); renderProps();
      selectLayer(page.layers[page.layers.length - 4].id);
    } else if (mode === "texteffects") {
      const t = page.layers.find((l) => l.type === "text");
      if (t) { t.effect = "neon"; t.effectColor = "#22d3ee"; }
      page.layers.push(PH.textLayer("CURVED TITLE", 240, 590, 800,
        { font: "Anton", size: 72, color: "#312040", align: "center", effect: "curve", curve: 55 }));
      ed.tool = "vip"; renderRail(); renderPanel(); renderStage();
      if (t) selectLayer(t.id);
    } else {
      const img = PH.imageLayer(samplePhotoDataUrl(), 240, 70, 800, 578, { name: "Rocket photo" });
      page.layers.push(img);
      ed.tool = "vip"; renderRail(); renderPanel(); renderStage();
      selectLayer(img.id);
      if (mode === "bgremove") setTimeout(() => openBgRemove(img), 600);
      if (mode === "eraser") { window.__phEraseDemo = true; setTimeout(() => openMagicErase(img), 600); }
      if (mode === "expand") setTimeout(() => openMagicExpand(img), 600);
    }
    touchProject(first);
  } else if (mode === "editor" || mode === "text" || mode === "export" || mode === "light" || mode === "space" || mode === "tabs") {
    openProjectTab(first.id);
    if (state.projects[1]) {
      const t2 = { id: PH.uid("tab"), projectId: state.projects[1].id, pinned: false, group: null, sleeping: false };
      tabs.push(t2);
    }
    renderTabs();
    const ed = editorFor(activeTabId);
    if (mode === "text") { ed.tool = "text"; renderRail(); renderPanel(); }
    const title = curPage().layers.find((l) => l.type === "text");
    if (title) selectLayer(title.id);
    if (mode === "export") setTimeout(openExportDialog, 500);
    if (mode === "light") setTimeout(openSettings, 500);
    if (mode === "space") {
      window.__phTestFreeSpace = 12 * 1024 * 1024;
      setTimeout(() => spaceGuard(80 * 1024 * 1024, "Exporting this design at 2x."), 500);
    }
  } else if (mode === "home" || mode === "explore") {
    await renderHome();
    if (mode === "explore") {
      const el = document.querySelector("#popularRow");
      if (el) el.scrollIntoView({ block: "start" });
      $("#homeView").scrollTop -= 120;
    }
  } else if (mode.startsWith("settings")) {
    const section = mode.split("-")[1] || "appearance";
    if (section === "light" || section === "device") {
      setTimeout(() => openSettings("appearance"), 500);
    } else if (section === "strong") {
      state.settings = PH.pickStyle(state.settings, "sunset"); applyTheme();
      setTimeout(() => openSettings("appearance"), 500);
    } else setTimeout(() => openSettings(section), 500);
  } else if (mode === "fontcompare") {
    // Old-vs-new whole-app font, same words/sizes, in the real app UI.
    setTimeout(() => {
      const panel = (title, font, note) => `
        <div style="border:1px solid var(--border);border-radius:14px;padding:18px 20px;background:var(--surface2)">
          <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin-bottom:10px">${title}</div>
          <div style="font-family:'${font}';font-weight:700;font-size:34px;line-height:1.25">Posterhaven</div>
          <div style="font-family:'${font}';font-size:21px;line-height:1.55;margin-top:8px">Posterhaven&nbsp; AaBbCc&nbsp; 123&nbsp; —&nbsp; design something great</div>
          <div style="font-family:'${font}';font-size:14px;line-height:1.6;margin-top:8px">Home · Explore templates · Settings · Whole-app font · Export design</div>
          <div style="font-family:'${font}';font-weight:600;font-size:14px;line-height:1.6">AaBbCcDdEeFfGgQqRr 0123456789 — the quick brown fox</div>
          <div style="font-size:12px;color:var(--muted);margin-top:10px">${note}</div>
        </div>`;
      openDialog("Whole-app font — old vs new", `
        <div style="display:grid;gap:14px">
          ${panel("Old — Plus Jakarta Sans", "Plus Jakarta Sans", "Was the default. It is PurgeUninstaller's font, so Posterhaven needed its own.")}
          ${panel("New — Posterhaven Sans (default)", "Posterhaven Sans", "Customized from Bricolage Grotesque (SIL OFL), credited in About. Used everywhere in the app now.")}
        </div>
        <div class="dialog-actions"><button class="primary-btn" data-close>Done</button></div>`);
      $("#dialogBox").classList.add("wide-dialog");
    }, 500);
  } else if (mode === "themes") {
    // Contact sheet of every theme, rendered with the real theme colors.
    setTimeout(() => {
      openDialog("Every Posterhaven theme", `<div class="theme-sheet">
        ${PH.STYLES.map((st) => `
          <div class="theme-cell" style="background:${st.bg};color:${st.text};border-color:${st.border}">
            <div class="theme-cell-head" style="background:${st.surface};border-color:${st.border}">
              <b>${esc(st.name)}</b>${st.isNew ? ' <span class="new-tag">NEW</span>' : ""}
              <span style="color:${st.muted}">${st.scheme}</span></div>
            <p style="color:${st.muted};margin:8px 0">Muted text stays readable.</p>
            <button style="background:${st.accent};color:${st.onAccent};border:0;border-radius:8px;padding:7px 14px;font-weight:700">Export</button>
            <span style="color:${st.accent};font-weight:700;margin-left:8px">Accent</span>
          </div>`).join("")}
        </div>
        <div class="dialog-actions"><button class="primary-btn" data-close>Done</button></div>`);
      $("#dialogBox").classList.add("wide-dialog");
    }, 500);
  } else if (mode === "video") {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(1200);
    openSettings("appearance");
    await wait(1800);
    settingsSection = "app"; renderSettings();
    await wait(1500);
    settingsSection = "editor"; renderSettings();
    await wait(1500);
    closeSettings();
    await wait(600);
    const t = PH.TEMPLATES.find((x) => x.id === "thumb-gaming");
    const card = document.createElement("div");
    card.innerHTML = '<div class="progress"><i></i></div><div class="dl-error" hidden></div>';
    await downloadTemplate(t, card, false);
    await wait(1600);
    const title = curPage().layers.find((l) => l.type === "text");
    if (title) {
      selectLayer(title.id);
      pushUndo();
      title.text = "EPIC WIN!";
      touchProject(activeProject()); renderStage(); renderProps();
    }
    await wait(1600);
    const ed = editorFor(activeTabId);
    ed.tool = "elements"; renderRail(); renderPanel();
    await wait(1200);
    const size = 240;
    addLayer(PH.shapeLayer("star", 980, 420, size, size, { fill: "#ffd23f", rotation: 12 }));
    await wait(1600);
    // VIP background remover, actually working on a sample photo.
    const ed2 = editorFor(activeTabId);
    const img = PH.imageLayer(samplePhotoDataUrl(), 240, 70, 800, 578, { name: "Rocket photo" });
    curPage().layers.push(img);
    ed2.tool = "vip"; renderRail(); renderPanel(); renderStage();
    selectLayer(img.id);
    await wait(1400);
    await openBgRemove(img);
    await wait(2600);
    $("#bgApply").click();
    await wait(2000);
    openExportDialog();
    await wait(2200);
    closeDialog();
    switchTab("home");
  }
}

/* ---------- init ---------- */
(async function init() {
  const t0 = performance.now();
  await loadState();
  applyTheme();
  applyTraySetting();
  wire();
  // Sleep inactive tabs (setting): check every minute, sleep after 10.
  setInterval(() => {
    if (!state.settings.sleepInactiveTabs) return;
    const now = Date.now();
    tabs.forEach((t) => {
      if (!t.home && !t.sleeping && t.id !== activeTabId && t.lastActive &&
          now - t.lastActive > 10 * 60 * 1000) {
        delete editors[t.id]; t.sleeping = true; renderTabs();
      }
    });
  }, 60000);
  if (state.settings.autoCheckUpdates && isDesktop()) {
    setTimeout(async () => {
      try {
        const info = await invoke("check_update");
        if (info && info.available)
          toast(`Posterhaven ${info.version} is available — Settings → Updates to install`, 6000);
      } catch (e) { /* silent: auto-check never nags on failure */ }
    }, 4000);
  }
  // restore workspace tabs
  if (state.settings.restoreWorkspace && Array.isArray(state.workspace)) {
    state.workspace.forEach((w) => {
      if (projectById(w.projectId) && !tabs.some((t) => t.projectId === w.projectId)) {
        tabs.push({ id: PH.uid("tab"), projectId: w.projectId, pinned: !!w.pinned, group: w.group || null, sleeping: true });
      }
    });
  }
  renderTabs();
  showHome();
  window.__posterhaven = { state, tabs, PH, VIP, startupMs: Math.round(performance.now() - t0), desktop: isDesktop() };
  const demo = window.__PH_DEMO || new URLSearchParams(location.search).get("demo");
  if (demo) runDemo(demo);
})();
