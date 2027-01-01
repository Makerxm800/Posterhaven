/* Pre-paint theme: runs in <head> before first paint so startup never
   flashes the wrong scheme. app.js mirrors the applied theme into
   localStorage on every applyTheme(); a fresh install (no mirror yet,
   Device card picked by default) follows the system scheme here. */
(function () {
  "use strict";
  var hex = /^#[0-9a-f]{6}$/i;
  var vars = {
    bg: "--bg", surface: "--surface", surface2: "--surface2", text: "--text",
    muted: "--muted", border: "--border", accent: "--accent", onAccent: "--on-accent",
  };
  function apply(theme) {
    var root = document.documentElement;
    for (var key in vars) {
      if (hex.test(theme[key] || "")) root.style.setProperty(vars[key], theme[key]);
    }
    if (hex.test(theme.bg || "")) root.style.background = theme.bg;
    /* Whole-app font too, so startup never flashes the wrong face.
       Plain family names only — nothing that can break out of the value. */
    if (typeof theme.appFont === "string" && /^[\w \-]{1,60}$/.test(theme.appFont))
      root.style.setProperty("--app-font", "'" + theme.appFont + "',sans-serif");
    root.dataset.scheme = theme.scheme === "light" ? "light" : "dark";
  }
  try {
    var saved = JSON.parse(localStorage.getItem("posterhaven-theme") || "null");
    if (saved && hex.test(saved.bg || "")) { apply(saved); return; }
  } catch (e) { /* fall through to the system scheme */ }
  if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
    /* Warm Paper, the remembered light theme on a fresh install. */
    apply({
      scheme: "light", bg: "#faf3ea", surface: "#fffaf3", surface2: "#f3e7d7",
      text: "#2b1d12", muted: "#6f5540", border: "#d9bd97",
      accent: "#c2410c", onAccent: "#ffffff",
    });
  }
  /* System dark: the stylesheet defaults are already Haven Coral. */
})();
