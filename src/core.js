/* Posterhaven core logic — pure, testable, no DOM. Original code. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PH = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  let uidCounter = 0;
  const uid = (p) => (p || "id") + "-" + Date.now().toString(36) + "-" + (++uidCounter).toString(36) + Math.random().toString(36).slice(2, 7);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* Posterhaven Sans is the app's own whole-app font: a customized
     version of Bricolage Grotesque (SIL OFL, credited in About/README),
     instanced at a UI optical size and renamed — not an original
     typeface, and visibly different from the fonts of Haidar's other
     apps. It is first in every font list and the default everywhere.
     Plus Jakarta Sans stays only as one design-font choice among many;
     it is no longer the app font or any default. */
  const DEFAULT_APP_FONT = "Posterhaven Sans";
  const FONTS = [
    "Posterhaven Sans", "Inter", "Poppins", "Montserrat", "Playfair Display", "Lora",
    "Bebas Neue", "Oswald", "Space Grotesk", "Nunito", "Raleway", "Merriweather",
    "Pacifico", "Caveat", "JetBrains Mono", "Anton", "Rubik", "DM Sans",
    "Plus Jakarta Sans",
  ];
  /* Real bundled weights per font. Anton/Bebas Neue/Pacifico ship one
     weight, so bold there is a browser-made bold; no bundled font has
     a true italic file, so italic is an honest slant. Posterhaven Sans
     is the only family with real 500/600/800 for the app UI. */
  const FONT_WEIGHTS = { "Posterhaven Sans": [400, 500, 600, 700, 800],
    "Anton": [400], "Bebas Neue": [400], "Pacifico": [400] };
  const fontWeights = (f) => FONT_WEIGHTS[f] || [400, 700];
  const fontSlug = (f) => f.toLowerCase().replace(/ /g, "-");

  const SIZES = [
    { id: "yt-thumb", name: "YouTube thumbnail", w: 1280, h: 720 },
    { id: "ig-post", name: "Instagram post", w: 1080, h: 1080 },
    { id: "story", name: "Story / Reel", w: 1080, h: 1920 },
    { id: "fb-cover", name: "Facebook cover", w: 1640, h: 924 },
    { id: "x-post", name: "X post", w: 1600, h: 900 },
    { id: "poster", name: "Poster", w: 1240, h: 1748 },
    { id: "presentation", name: "Presentation", w: 1920, h: 1080 },
    { id: "logo", name: "Logo", w: 1024, h: 1024 },
    { id: "flyer", name: "Flyer", w: 1240, h: 1748 },
    { id: "pin", name: "Pinterest pin", w: 1000, h: 1500 },
  ];

  /* Original SVG shapes, 100x100 viewBox paths. */
  const SHAPES = [
    { id: "rect", name: "Rectangle", tags: "box square block", d: "M2 2 H98 V98 H2 Z" },
    { id: "roundrect", name: "Rounded rectangle", tags: "box card pill", d: "M18 2 H82 Q98 2 98 18 V82 Q98 98 82 98 H18 Q2 98 2 82 V18 Q2 2 18 2 Z" },
    { id: "circle", name: "Circle", tags: "round dot ball", d: "M50 2 A48 48 0 1 1 49.9 2 Z" },
    { id: "ellipse", name: "Ellipse", tags: "oval round", d: "M50 12 A48 38 0 1 1 49.9 12 Z" },
    { id: "triangle", name: "Triangle", tags: "play wedge", d: "M50 4 L97 94 H3 Z" },
    { id: "diamond", name: "Diamond", tags: "gem rhombus", d: "M50 2 L96 50 L50 98 L4 50 Z" },
    { id: "star", name: "Star", tags: "rating sparkle", d: "M50 2 L62 36 L98 37 L69 59 L80 95 L50 73 L20 95 L31 59 L2 37 L38 36 Z" },
    { id: "heart", name: "Heart", tags: "love like", d: "M50 92 C20 68 4 50 4 30 C4 14 16 4 30 4 C40 4 47 9 50 16 C53 9 60 4 70 4 C84 4 96 14 96 30 C96 50 80 68 50 92 Z" },
    { id: "hexagon", name: "Hexagon", tags: "badge hive", d: "M50 2 L93 26 V74 L50 98 L7 74 V26 Z" },
    { id: "pentagon", name: "Pentagon", tags: "badge home", d: "M50 3 L97 38 L79 95 H21 L3 38 Z" },
    { id: "arrow-right", name: "Arrow right", tags: "arrow next pointer", d: "M4 38 H62 V16 L97 50 L62 84 V62 H4 Z" },
    { id: "arrow-up", name: "Arrow up", tags: "arrow growth pointer", d: "M38 96 V38 H16 L50 3 L84 38 H62 V96 Z" },
    { id: "arrow-curve", name: "Curved arrow", tags: "arrow swoosh", d: "M8 88 C30 40 60 22 88 24 L78 8 L98 30 L74 40 L80 24 C56 26 34 46 20 92 Z" },
    { id: "burst", name: "Burst badge", tags: "sale sticker explosion", d: "M50 0 L58 16 L74 6 L76 24 L94 18 L90 36 L100 44 L88 55 L98 68 L82 73 L86 90 L68 86 L62 100 L50 88 L38 100 L32 86 L14 90 L18 73 L2 68 L12 55 L0 44 L10 36 L6 18 L24 24 L26 6 L42 16 Z" },
    { id: "blob", name: "Blob", tags: "organic wave", d: "M50 4 C78 2 98 24 96 52 C94 80 74 98 46 96 C18 94 2 74 5 46 C8 20 24 6 50 4 Z" },
    { id: "arch", name: "Arch", tags: "haven door rainbow", d: "M6 98 V52 A44 44 0 0 1 94 52 V98 H72 V52 A22 22 0 0 0 28 52 V98 Z" },
    { id: "wave", name: "Wave", tags: "sea curve divider", d: "M0 55 C18 30 34 78 52 55 C70 32 84 72 100 50 V100 H0 Z" },
    { id: "ribbon", name: "Ribbon banner", tags: "banner label tag", d: "M14 22 H86 V66 H14 Z M14 22 L2 44 L14 66 M86 22 L98 44 L86 66" },
    { id: "speech", name: "Speech bubble", tags: "chat talk quote", d: "M14 6 H86 Q97 6 97 17 V62 Q97 73 86 73 H42 L22 94 V73 H14 Q3 73 3 62 V17 Q3 6 14 6 Z" },
    { id: "crown", name: "Crown", tags: "king royal winner", d: "M6 82 L12 30 L36 52 L50 18 L64 52 L88 30 L94 82 Z M10 88 H90 V96 H10 Z" },
    { id: "lightning", name: "Lightning bolt", tags: "energy fast power", d: "M56 2 L18 56 H44 L36 98 L82 40 H54 Z" },
    { id: "sun", name: "Sun", tags: "summer bright day", d: "M50 24 A26 26 0 1 1 49.9 24 Z M46 0 H54 V14 H46 Z M46 86 H54 V100 H46 Z M0 46 H14 V54 H0 Z M86 46 H100 V54 H86 Z M12 16 L18 10 L27 20 L21 26 Z M73 80 L79 74 L88 84 L82 90 Z M82 10 L88 16 L79 26 L73 20 Z M21 74 L27 80 L18 90 L12 84 Z" },
    { id: "moon", name: "Moon", tags: "night sleep", d: "M66 4 A46 46 0 1 0 96 66 A37 37 0 0 1 66 4 Z" },
    { id: "check-badge", name: "Check badge", tags: "done verified ok", d: "M50 2 A48 48 0 1 1 49.9 2 Z M30 52 L44 66 L72 34 L64 27 L44 50 L37 44 Z" },
    { id: "play", name: "Play button", tags: "video youtube watch", d: "M50 2 A48 48 0 1 1 49.9 2 Z M40 30 L72 50 L40 70 Z" },
    { id: "music-note", name: "Music note", tags: "song audio beat", d: "M38 78 A14 11 0 1 1 37.9 78 Z M50 78 V14 L86 6 V62 A14 11 0 1 1 85.9 62 Z M50 14 L86 6 V22 L50 30 Z" },
    { id: "flame", name: "Flame", tags: "hot fire trending", d: "M50 2 C58 22 82 34 82 62 A32 32 0 1 1 18 62 C18 44 30 34 36 22 C40 32 44 36 48 38 C46 24 46 12 50 2 Z" },
    { id: "sparkle", name: "Sparkle", tags: "magic shine star", d: "M50 0 C55 32 68 45 100 50 C68 55 55 68 50 100 C45 68 32 55 0 50 C32 45 45 32 50 0 Z" },
    { id: "leaf", name: "Leaf", tags: "nature eco plant", d: "M88 8 C50 10 16 30 12 74 C11 84 14 90 14 90 C14 90 22 88 32 84 C68 70 88 44 88 8 Z M20 84 C34 58 56 36 80 20 C60 44 40 66 24 86 Z" },
    { id: "camera", name: "Camera", tags: "photo picture", d: "M8 26 H30 L38 14 H62 L70 26 H92 Q98 26 98 34 V82 Q98 90 90 90 H10 Q2 90 2 82 V34 Q2 26 8 26 Z M50 36 A17 17 0 1 1 49.9 36 Z" },
    { id: "trophy", name: "Trophy", tags: "win award champion", d: "M28 6 H72 V34 A22 22 0 0 1 28 34 Z M28 12 H10 A18 18 0 0 0 30 34 L28 24 A10 10 0 0 1 18 18 H28 Z M72 12 H90 A18 18 0 0 1 70 34 L72 24 A10 10 0 0 0 82 18 H72 Z M44 56 H56 V72 H72 V84 H28 V72 H44 Z" },
    { id: "tag", name: "Price tag", tags: "sale price offer", d: "M6 6 H52 L96 50 L52 94 L6 50 Z M24 20 A7 7 0 1 1 23.9 20 Z" },
  ];
  const shapeById = (id) => SHAPES.find((s) => s.id === id) || SHAPES[0];

  const GRADIENTS = [
    { id: "sunset", name: "Sunset", from: "#ff7a59", to: "#c026d3", angle: 35 },
    { id: "ocean", name: "Ocean", from: "#0ea5e9", to: "#1e3a8a", angle: 40 },
    { id: "meadow", name: "Meadow", from: "#34d399", to: "#065f46", angle: 40 },
    { id: "grape", name: "Grape", from: "#8b5cf6", to: "#312e81", angle: 45 },
    { id: "peach", name: "Peach", from: "#fde68a", to: "#fb7185", angle: 30 },
    { id: "ink", name: "Ink night", from: "#1f2937", to: "#030712", angle: 50 },
    { id: "lemon", name: "Lemon pop", from: "#facc15", to: "#f97316", angle: 35 },
    { id: "rose", name: "Rose", from: "#fda4af", to: "#be123c", angle: 40 },
    { id: "mint", name: "Mint fresh", from: "#a7f3d0", to: "#0d9488", angle: 40 },
    { id: "sky", name: "Soft sky", from: "#bae6fd", to: "#818cf8", angle: 45 },
    { id: "ember", name: "Ember", from: "#7c2d12", to: "#dc2626", angle: 40 },
    { id: "paper", name: "Warm paper", from: "#fff7ed", to: "#fed7aa", angle: 40 },
  ];
  const PATTERNS = [
    { id: "dots", name: "Dots" }, { id: "grid", name: "Grid" }, { id: "stripes", name: "Stripes" },
    { id: "confetti", name: "Confetti" }, { id: "rings", name: "Rings" }, { id: "cross", name: "Crosses" },
  ];
  const PALETTES = [
    { name: "Poster pop", colors: ["#111827", "#ff5a3c", "#ffd23f", "#2ec4b6", "#ffffff"] },
    { name: "Calm studio", colors: ["#1e293b", "#64748b", "#e2e8f0", "#38bdf8", "#f8fafc"] },
    { name: "Berry", colors: ["#4a044e", "#c026d3", "#f0abfc", "#fdf4ff", "#701a75"] },
    { name: "Forest", colors: ["#052e16", "#16a34a", "#bbf7d0", "#fef9c3", "#14532d"] },
    { name: "Retro", colors: ["#7c2d12", "#ea580c", "#fbbf24", "#fef3c7", "#431407"] },
    { name: "Mono", colors: ["#000000", "#404040", "#a3a3a3", "#e5e5e5", "#ffffff"] },
  ];

  /* ---- layer factories ---- */
  function textLayer(text, x, y, w, opts) {
    const layer = Object.assign({
      id: uid("layer"), type: "text", name: (text || "Text").slice(0, 28), text: text || "Text",
      x, y, w, h: 80, rotation: 0, opacity: 1, locked: false, hidden: false,
      font: DEFAULT_APP_FONT, size: 64, color: "#111827", bold: true, italic: false,
      align: "left", lineHeight: 1.08, letterSpacing: 0, outline: "", outlineWidth: 0,
      shadow: false, pill: "", effect: "none", effectColor: "#22d3ee", curve: 0, anim: "none",
    }, opts || {});
    if (!opts || !opts.h) layer.h = Math.round(layer.size * 1.35 * String(text || "").split("\n").length);
    return layer;
  }
  function shapeLayer(shape, x, y, w, h, opts) {
    return Object.assign({
      id: uid("layer"), type: "shape", name: shapeById(shape).name, shape,
      x, y, w, h, rotation: 0, opacity: 1, locked: false, hidden: false,
      fill: "#ff5a3c", fill2: "", gradient: false, anim: "none",
    }, opts || {});
  }
  function imageLayer(src, x, y, w, h, opts) {
    return Object.assign({
      id: uid("layer"), type: "image", name: "Image", src,
      x, y, w, h, rotation: 0, opacity: 1, locked: false, hidden: false,
      flipX: false, flipY: false, radius: 0, fit: "cover",
      brightness: 100, contrast: 100, saturation: 100, blur: 0,
      cropX: 0, cropY: 0, cropW: 100, cropH: 100,
      effect: "none", mask: "none", duoDark: "#1e1b4b", duoLight: "#f0abfc", anim: "none",
    }, opts || {});
  }
  /* VIP layer factories (charts, tables, QR, freehand, mockups) */
  function chartLayer(x, y, w, h, opts) {
    return Object.assign({
      id: uid("layer"), type: "chart", name: "Chart", chartType: "bar",
      x, y, w, h, rotation: 0, opacity: 1, locked: false, hidden: false, anim: "none",
      title: "My chart", data: "Jan: 42\nFeb: 68\nMar: 55\nApr: 90",
      color: "#ff6b4a", textColor: "#111827", bg: "#ffffff", fontSize: 30,
    }, opts || {});
  }
  function tableLayer(x, y, w, h, opts) {
    return Object.assign({
      id: uid("layer"), type: "table", name: "Table",
      x, y, w, h, rotation: 0, opacity: 1, locked: false, hidden: false, anim: "none",
      data: "Plan, Price, Seats\nStarter, Free, 1\nPro, $9, 5\nTeam, $29, 20",
      headerColor: "#312040", headerText: "#ffffff", rowColor: "#ffffff",
      altColor: "#f3e7d7", textColor: "#111827", fontSize: 30,
    }, opts || {});
  }
  function qrLayer(text, x, y, size, opts) {
    return Object.assign({
      id: uid("layer"), type: "qr", name: "QR code", text: text || "https://example.com",
      x, y, w: size, h: size, rotation: 0, opacity: 1, locked: false, hidden: false, anim: "none",
      color: "#111827", bg: "#ffffff",
    }, opts || {});
  }
  function drawLayer(points, x, y, w, h, opts) {
    return Object.assign({
      id: uid("layer"), type: "draw", name: "Drawing", points: points || [],
      x, y, w, h, rotation: 0, opacity: 1, locked: false, hidden: false, anim: "none",
      color: "#ff6b4a", strokeWidth: 10,
    }, opts || {});
  }
  function mockupLayer(kind, src, x, y, w, h, opts) {
    return Object.assign({
      id: uid("layer"), type: "mockup", name: kind === "laptop" ? "Laptop mockup" : "Phone mockup",
      kind: kind || "phone", src: src || "",
      x, y, w, h, rotation: 0, opacity: 1, locked: false, hidden: false, anim: "none",
      frameColor: "#111827",
    }, opts || {});
  }
  const LAYER_TYPES = ["text", "shape", "image", "chart", "table", "qr", "draw", "mockup"];
  function page(bg, layers) {
    return { id: uid("page"), bg: bg || { kind: "solid", color: "#ffffff" }, layers: layers || [] };
  }
  const gradBg = (id) => { const g = GRADIENTS.find((x) => x.id === id) || GRADIENTS[0]; return { kind: "gradient", from: g.from, to: g.to, angle: g.angle }; };
  const solidBg = (color) => ({ kind: "solid", color });

  /* ---- 28 original editable templates ---- */
  function T(id, name, cat, w, h, bg, layers, pop) {
    return { id, name, category: cat, w, h, popularity: pop, pages: [page(bg, layers)] };
  }
  const TEMPLATES = [
    T("thumb-shock", "Big Reaction Thumbnail", "thumbnail", 1280, 720, gradBg("lemon"), [
      shapeLayer("burst", 880, 60, 330, 330, { fill: "#dc2626", rotation: 12 }),
      textLayer("WOW!", 925, 170, 260, { font: "Anton", size: 92, color: "#ffffff", align: "center" }),
      textLayer("I TRIED IT", 60, 120, 780, { font: "Anton", size: 128, color: "#111827", outline: "#ffffff", outlineWidth: 10 }),
      textLayer("FOR 30 DAYS", 64, 290, 780, { font: "Anton", size: 128, color: "#dc2626", outline: "#ffffff", outlineWidth: 10 }),
      shapeLayer("arrow-curve", 620, 470, 300, 200, { fill: "#111827" }),
      textLayer("full results inside →", 64, 560, 600, { font: DEFAULT_APP_FONT, size: 44, color: "#111827" }),
    ], 98),
    T("thumb-tutorial", "Clean Tutorial Thumbnail", "thumbnail", 1280, 720, solidBg("#0f172a"), [
      shapeLayer("roundrect", 56, 56, 1168, 608, { fill: "#1e293b" }),
      shapeLayer("play", 90, 110, 150, 150, { fill: "#38bdf8" }),
      textLayer("HOW TO", 90, 300, 900, { font: "Montserrat", size: 72, color: "#7dd3fc", letterSpacing: 6 }),
      textLayer("Edit like a pro", 86, 385, 1050, { font: "Montserrat", size: 118, color: "#ffffff" }),
      textLayer("beginner friendly · 2026 guide", 92, 545, 900, { font: "Inter", size: 40, color: "#cbd5e1", bold: false }),
    ], 91),
    T("thumb-gaming", "Neon Gaming Thumbnail", "gaming", 1280, 720, gradBg("grape"), [
      shapeLayer("lightning", 980, 70, 220, 380, { fill: "#facc15", rotation: 8 }),
      textLayer("FINAL BOSS", 60, 110, 900, { font: "Bebas Neue", size: 190, color: "#ffffff", shadow: true }),
      textLayer("NO DAMAGE RUN", 64, 320, 900, { font: "Bebas Neue", size: 120, color: "#f0abfc", shadow: true }),
      shapeLayer("roundrect", 64, 540, 430, 84, { fill: "#facc15" }),
      textLayer("PART 12 · LIVE", 84, 556, 400, { font: "Oswald", size: 46, color: "#312e81", align: "center" }),
    ], 94),
    T("sale-big", "Big Sale Poster", "sale", 1080, 1080, solidBg("#fff7ed"), [
      shapeLayer("burst", 640, 60, 380, 380, { fill: "#dc2626", rotation: -10 }),
      textLayer("-50%", 690, 180, 290, { font: "Anton", size: 110, color: "#ffffff", align: "center", rotation: -10 }),
      textLayer("BIG", 70, 90, 600, { font: "Anton", size: 230, color: "#111827" }),
      textLayer("SALE", 66, 320, 700, { font: "Anton", size: 230, color: "#ea580c" }),
      textLayer("Everything must go. This weekend only, in store and online.", 76, 610, 820, { font: "Inter", size: 46, color: "#44403c", bold: false, lineHeight: 1.3 }),
      shapeLayer("roundrect", 76, 830, 420, 110, { fill: "#111827" }),
      textLayer("SHOP NOW", 96, 858, 380, { font: "Montserrat", size: 52, color: "#ffffff", align: "center" }),
    ], 96),
    T("sale-minimal", "Minimal Store Sale", "sale", 1080, 1350, solidBg("#fafaf9"), [
      shapeLayer("arch", 290, 90, 500, 640, { fill: "#e7e5e4" }),
      textLayer("the quiet sale", 140, 780, 800, { font: "Playfair Display", size: 96, color: "#1c1917", align: "center", italic: true }),
      textLayer("UP TO 40% OFF · ENDS SUNDAY", 140, 920, 800, { font: "Inter", size: 34, color: "#78716c", align: "center", letterSpacing: 4 }),
      shapeLayer("rect", 440, 1010, 200, 6, { fill: "#1c1917" }),
      textLayer("yourstore.example", 140, 1070, 800, { font: "Inter", size: 36, color: "#44403c", align: "center", bold: false }),
    ], 72),
    T("event-festival", "Summer Festival Poster", "event", 1240, 1748, gradBg("sunset"), [
      shapeLayer("sun", 820, 90, 330, 330, { fill: "#fde68a" }),
      textLayer("SUMMER", 80, 150, 1000, { font: "Anton", size: 210, color: "#ffffff", shadow: true }),
      textLayer("SOUND FEST", 80, 370, 1080, { font: "Anton", size: 210, color: "#fff7ed", shadow: true }),
      textLayer("Three stages · Food trucks · Night market", 86, 650, 1000, { font: "Poppins", size: 48, color: "#ffffff", bold: false }),
      shapeLayer("wave", 0, 1230, 1240, 518, { fill: "#7e22ce", opacity: 0.55 }),
      textLayer("AUG 14–16", 80, 1330, 900, { font: "Montserrat", size: 110, color: "#ffffff" }),
      textLayer("Riverside Park · Tickets at the gate", 86, 1480, 1000, { font: "Poppins", size: 44, color: "#fae8ff", bold: false }),
    ], 89),
    T("event-workshop", "Workshop Announcement", "event", 1080, 1080, solidBg("#ecfeff"), [
      shapeLayer("circle", 760, -140, 460, 460, { fill: "#a5f3fc" }),
      shapeLayer("circle", -120, 760, 380, 380, { fill: "#fde68a" }),
      textLayer("FREE WORKSHOP", 80, 90, 800, { font: "Space Grotesk", size: 40, color: "#0e7490", letterSpacing: 5 }),
      textLayer("Design basics\nfor beginners", 76, 160, 920, { font: "Space Grotesk", size: 104, color: "#164e63", lineHeight: 1.05 }),
      textLayer("Saturday · 10 AM · Community Hall\nBring a laptop, leave with a poster.", 82, 520, 880, { font: "Inter", size: 44, color: "#155e75", bold: false, lineHeight: 1.35 }),
      shapeLayer("roundrect", 80, 790, 400, 104, { fill: "#0e7490" }),
      textLayer("SAVE MY SEAT", 100, 818, 360, { font: "Montserrat", size: 44, color: "#ffffff", align: "center" }),
    ], 68),
    T("quote-bold", "Bold Quote Post", "quote", 1080, 1080, solidBg("#111827"), [
      shapeLayer("sparkle", 860, 80, 140, 140, { fill: "#facc15" }),
      textLayer("“Make it simple,\nbut make it\nunforgettable.”", 90, 200, 900, { font: "Playfair Display", size: 104, color: "#f9fafb", lineHeight: 1.15 }),
      shapeLayer("rect", 96, 720, 160, 8, { fill: "#facc15" }),
      textLayer("— YOUR NAME HERE", 96, 770, 800, { font: "Inter", size: 36, color: "#d1d5db", letterSpacing: 4 }),
    ], 85),
    T("quote-soft", "Soft Morning Quote", "quote", 1080, 1350, gradBg("peach"), [
      shapeLayer("arch", 240, 120, 600, 760, { fill: "#ffffff", opacity: 0.5 }),
      textLayer("slow mornings,\nstrong coffee,\nkind words.", 140, 380, 800, { font: "Caveat", size: 120, color: "#7c2d12", align: "center", lineHeight: 1.1 }),
      textLayer("@yourhandle", 140, 1080, 800, { font: "Nunito", size: 40, color: "#9a3412", align: "center" }),
    ], 74),
    T("social-food", "Food Promo Post", "social", 1080, 1080, solidBg("#fef3c7"), [
      shapeLayer("circle", 540, 90, 460, 460, { fill: "#f59e0b" }),
      shapeLayer("flame", 680, 170, 180, 260, { fill: "#dc2626" }),
      textLayer("NEW", 80, 100, 500, { font: "Anton", size: 90, color: "#b45309", letterSpacing: 8 }),
      textLayer("Spicy\nBurger", 76, 200, 620, { font: "Anton", size: 170, color: "#451a03", lineHeight: 0.98 }),
      textLayer("Double smashed, secret sauce, brioche bun.", 82, 590, 760, { font: "Poppins", size: 44, color: "#78350f", bold: false, lineHeight: 1.3 }),
      shapeLayer("roundrect", 80, 800, 380, 110, { fill: "#dc2626" }),
      textLayer("ONLY $8.99", 100, 828, 340, { font: "Montserrat", size: 50, color: "#ffffff", align: "center" }),
    ], 88),
    T("social-fitness", "Fitness Challenge Story", "social", 1080, 1920, gradBg("ink"), [
      shapeLayer("lightning", 760, 120, 220, 360, { fill: "#a3e635" }),
      textLayer("30 DAY", 70, 220, 900, { font: "Anton", size: 200, color: "#ffffff" }),
      textLayer("CHALLENGE", 70, 430, 950, { font: "Anton", size: 170, color: "#a3e635" }),
      textLayer("No gym needed.\n10 minutes a day.\nReal results.", 76, 700, 880, { font: "Inter", size: 58, color: "#e5e7eb", bold: false, lineHeight: 1.4 }),
      shapeLayer("roundrect", 70, 1250, 940, 130, { fill: "#a3e635" }),
      textLayer("START DAY 1 →", 90, 1282, 900, { font: "Montserrat", size: 60, color: "#111827", align: "center" }),
      textLayer("swipe up to join", 70, 1700, 940, { font: "Inter", size: 42, color: "#9ca3af", align: "center", bold: false }),
    ], 90),
    T("social-travel", "Travel Story", "social", 1080, 1920, gradBg("ocean"), [
      shapeLayer("sun", 90, 110, 190, 190, { fill: "#fde68a" }),
      shapeLayer("wave", 0, 1380, 1080, 540, { fill: "#0c4a6e", opacity: 0.8 }),
      textLayer("hello,\ncoastline", 80, 560, 920, { font: "Pacifico", size: 150, color: "#ffffff", lineHeight: 1.15 }),
      textLayer("WEEKEND TRIP · DAY ONE", 86, 1020, 900, { font: "Inter", size: 38, color: "#bae6fd", letterSpacing: 5 }),
      textLayer("📍 add your place", 86, 1640, 900, { font: "Poppins", size: 46, color: "#e0f2fe", bold: false }),
    ], 79),
    T("pres-title", "Presentation Title", "presentation", 1920, 1080, solidBg("#0b1220"), [
      shapeLayer("circle", 1420, -260, 760, 760, { fill: "#1d4ed8", opacity: 0.5 }),
      shapeLayer("circle", 1620, 620, 520, 520, { fill: "#7c3aed", opacity: 0.45 }),
      textLayer("Q3 REVIEW", 120, 170, 900, { font: "Space Grotesk", size: 44, color: "#93c5fd", letterSpacing: 8 }),
      textLayer("Growing with\npurpose", 114, 250, 1400, { font: "Space Grotesk", size: 150, color: "#ffffff", lineHeight: 1.02 }),
      textLayer("Your name · Team · Date", 122, 700, 1000, { font: "Inter", size: 44, color: "#cbd5e1", bold: false }),
      shapeLayer("rect", 122, 820, 220, 10, { fill: "#38bdf8" }),
    ], 83),
    T("pres-stats", "Stats Slide", "presentation", 1920, 1080, solidBg("#ffffff"), [
      textLayer("The numbers", 110, 80, 1200, { font: "Montserrat", size: 92, color: "#111827" }),
      textLayer("What changed this quarter, at a glance.", 114, 205, 1300, { font: "Inter", size: 42, color: "#6b7280", bold: false }),
      shapeLayer("roundrect", 110, 340, 520, 520, { fill: "#eff6ff" }),
      shapeLayer("roundrect", 700, 340, 520, 520, { fill: "#fef3c7" }),
      shapeLayer("roundrect", 1290, 340, 520, 520, { fill: "#ecfdf5" }),
      textLayer("+48%", 160, 430, 430, { font: "Anton", size: 130, color: "#2563eb", align: "center" }),
      textLayer("12k", 750, 430, 430, { font: "Anton", size: 130, color: "#d97706", align: "center" }),
      textLayer("4.9★", 1340, 430, 430, { font: "Anton", size: 130, color: "#059669", align: "center" }),
      textLayer("revenue growth", 160, 620, 430, { font: "Inter", size: 40, color: "#374151", align: "center", bold: false }),
      textLayer("new customers", 750, 620, 430, { font: "Inter", size: 40, color: "#374151", align: "center", bold: false }),
      textLayer("average rating", 1340, 620, 430, { font: "Inter", size: 40, color: "#374151", align: "center", bold: false }),
    ], 77),
    T("pres-agenda", "Agenda Slide", "presentation", 1920, 1080, gradBg("mint"), [
      textLayer("Today", 120, 90, 900, { font: "Poppins", size: 120, color: "#064e3b" }),
      textLayer("01   Where we are", 130, 330, 1500, { font: "Poppins", size: 64, color: "#065f46" }),
      textLayer("02   What we learned", 130, 470, 1500, { font: "Poppins", size: 64, color: "#065f46" }),
      textLayer("03   Next steps", 130, 610, 1500, { font: "Poppins", size: 64, color: "#065f46" }),
      textLayer("04   Questions", 130, 750, 1500, { font: "Poppins", size: 64, color: "#065f46" }),
      shapeLayer("sparkle", 1600, 760, 200, 200, { fill: "#ffffff", opacity: 0.8 }),
    ], 65),
    T("invite-birthday", "Birthday Invitation", "invitation", 1240, 1748, solidBg("#fdf4ff"), [
      shapeLayer("burst", 880, 90, 270, 270, { fill: "#facc15", rotation: 14 }),
      shapeLayer("heart", 90, 120, 150, 150, { fill: "#ec4899" }),
      textLayer("You're invited!", 120, 340, 1000, { font: "Pacifico", size: 120, color: "#86198f", align: "center" }),
      textLayer("MIA TURNS", 120, 560, 1000, { font: "Montserrat", size: 64, color: "#a21caf", align: "center", letterSpacing: 10 }),
      textLayer("10", 320, 650, 600, { font: "Anton", size: 420, color: "#ec4899", align: "center" }),
      textLayer("Saturday · 3 PM\n123 Party Lane\nCake, games & music", 220, 1220, 800, { font: "Nunito", size: 56, color: "#701a75", align: "center", bold: false, lineHeight: 1.4 }),
      textLayer("RSVP to Sam · 555-0100", 220, 1550, 800, { font: "Nunito", size: 44, color: "#a21caf", align: "center" }),
    ], 87),
    T("invite-wedding", "Elegant Invitation", "invitation", 1240, 1748, solidBg("#fffdf7"), [
      shapeLayer("arch", 270, 110, 700, 1150, { fill: "#f5efe2" }),
      shapeLayer("leaf", 520, 220, 200, 200, { fill: "#a3a380" }),
      textLayer("Together with their families", 220, 500, 800, { font: "Cormorant Garamond", font2: null, size: 44, color: "#78716c", align: "center", bold: false, italic: true }),
      textLayer("Ava & Noah", 170, 580, 900, { font: "Playfair Display", size: 130, color: "#44403c", align: "center" }),
      textLayer("SATURDAY, JUNE 12 · 4 PM", 220, 790, 800, { font: "Inter", size: 40, color: "#78716c", align: "center", letterSpacing: 5 }),
      textLayer("The Garden Hall\nReception to follow", 320, 900, 600, { font: "Lora", size: 48, color: "#57534e", align: "center", bold: false, lineHeight: 1.4 }),
    ], 81),
    T("music-single", "Music Single Cover", "music", 1080, 1080, gradBg("ember"), [
      shapeLayer("circle", 240, 140, 600, 600, { fill: "#111827", opacity: 0.85 }),
      shapeLayer("circle", 440, 340, 200, 200, { fill: "#f97316" }),
      shapeLayer("music-note", 470, 380, 140, 140, { fill: "#ffffff" }),
      textLayer("MIDNIGHT DRIVE", 90, 810, 900, { font: "Bebas Neue", size: 110, color: "#ffffff", align: "center", letterSpacing: 4 }),
      textLayer("THE PAPER MOONS", 90, 945, 900, { font: "Inter", size: 38, color: "#fed7aa", align: "center", letterSpacing: 8 }),
    ], 84),
    T("music-gig", "Live Gig Poster", "music", 1240, 1748, solidBg("#18181b"), [
      shapeLayer("rect", 0, 0, 1240, 26, { fill: "#facc15" }),
      textLayer("LIVE", 80, 110, 700, { font: "Anton", size: 260, color: "#facc15" }),
      textLayer("AT THE\nBASEMENT", 80, 390, 1000, { font: "Anton", size: 190, color: "#fafafa", lineHeight: 0.98 }),
      textLayer("THE PAPER MOONS + GUESTS", 86, 850, 1050, { font: "Oswald", size: 62, color: "#e4e4e7", letterSpacing: 3 }),
      shapeLayer("rect", 86, 980, 1068, 6, { fill: "#3f3f46" }),
      textLayer("FRI NOV 8 · DOORS 8 PM\nTickets $15 at the door", 86, 1040, 1050, { font: "Inter", size: 54, color: "#a1a1aa", bold: false, lineHeight: 1.45 }),
      shapeLayer("burst", 900, 1330, 300, 300, { fill: "#dc2626", rotation: -12 }),
      textLayer("18+", 960, 1435, 180, { font: "Anton", size: 84, color: "#ffffff", align: "center", rotation: -12 }),
    ], 76),
    T("gaming-stream", "Stream Starting Soon", "gaming", 1920, 1080, gradBg("grape"), [
      shapeLayer("hexagon", 1500, 90, 300, 300, { fill: "#f0abfc", opacity: 0.5 }),
      shapeLayer("play", 130, 130, 170, 170, { fill: "#ffffff" }),
      textLayer("STARTING SOON", 120, 380, 1500, { font: "Anton", size: 170, color: "#ffffff", shadow: true }),
      textLayer("Grab a drink — we go live in a few minutes.", 128, 590, 1400, { font: "Inter", size: 50, color: "#e9d5ff", bold: false }),
      shapeLayer("roundrect", 128, 740, 560, 96, { fill: "#ffffff" }),
      textLayer("@yourchannel", 148, 762, 520, { font: "Montserrat", size: 48, color: "#581c87", align: "center" }),
    ], 82),
    T("gaming-tournament", "Tournament Poster", "gaming", 1240, 1748, solidBg("#0c1222"), [
      shapeLayer("trophy", 420, 110, 400, 400, { fill: "#facc15" }),
      textLayer("CHAMPIONSHIP", 70, 580, 1100, { font: "Anton", size: 130, color: "#ffffff", align: "center" }),
      textLayer("WINNER TAKES $1,000", 70, 740, 1100, { font: "Oswald", size: 64, color: "#facc15", align: "center", letterSpacing: 4 }),
      textLayer("128 players · Single elimination\nSign up before Friday", 170, 900, 900, { font: "Inter", size: 52, color: "#cbd5e1", align: "center", bold: false, lineHeight: 1.45 }),
      shapeLayer("roundrect", 340, 1220, 560, 120, { fill: "#2563eb" }),
      textLayer("ENTER NOW", 370, 1252, 500, { font: "Montserrat", size: 56, color: "#ffffff", align: "center" }),
    ], 71),
    T("business-card", "Business Promo Post", "business", 1080, 1080, solidBg("#ffffff"), [
      shapeLayer("rect", 0, 0, 1080, 300, { fill: "#1e3a8a" }),
      shapeLayer("arch", 80, 70, 170, 170, { fill: "#facc15" }),
      textLayer("Northwind Studio", 290, 110, 700, { font: "Montserrat", size: 62, color: "#ffffff" }),
      textLayer("BRANDING · WEB · PRINT", 294, 195, 700, { font: "Inter", size: 32, color: "#bfdbfe", letterSpacing: 4 }),
      textLayer("We help small\nbrands look big.", 80, 400, 920, { font: "Montserrat", size: 96, color: "#111827", lineHeight: 1.05 }),
      textLayer("Book a free 20-minute intro call this week.", 84, 660, 900, { font: "Inter", size: 44, color: "#4b5563", bold: false }),
      shapeLayer("roundrect", 80, 810, 430, 104, { fill: "#1e3a8a" }),
      textLayer("BOOK A CALL", 100, 838, 390, { font: "Montserrat", size: 44, color: "#ffffff", align: "center" }),
    ], 69),
    T("business-hiring", "We're Hiring Post", "business", 1080, 1080, gradBg("meadow"), [
      shapeLayer("speech", 720, 80, 280, 280, { fill: "#ffffff", opacity: 0.9 }),
      textLayer("WE'RE", 80, 120, 800, { font: "Anton", size: 150, color: "#ffffff" }),
      textLayer("HIRING!", 80, 280, 900, { font: "Anton", size: 210, color: "#fef9c3", shadow: true }),
      textLayer("Designer · Remote · Full-time", 86, 560, 920, { font: "Poppins", size: 52, color: "#ecfdf5" }),
      textLayer("Send your portfolio to jobs@yourcompany.example", 86, 660, 920, { font: "Inter", size: 40, color: "#d1fae5", bold: false, lineHeight: 1.35 }),
      shapeLayer("roundrect", 80, 840, 460, 104, { fill: "#ffffff" }),
      textLayer("APPLY TODAY", 100, 868, 420, { font: "Montserrat", size: 46, color: "#065f46", align: "center" }),
    ], 73),
    T("social-podcast", "Podcast Cover", "social", 1080, 1080, solidBg("#27272a"), [
      shapeLayer("circle", 290, 110, 500, 500, { fill: "#f97316" }),
      shapeLayer("speech", 430, 230, 220, 220, { fill: "#ffffff" }),
      textLayer("THE DAILY\nSTACK", 90, 670, 900, { font: "Anton", size: 120, color: "#ffffff", align: "center", lineHeight: 1.0 }),
      textLayer("new episodes every Tuesday", 90, 950, 900, { font: "Inter", size: 38, color: "#a1a1aa", align: "center", bold: false }),
    ], 67),
    T("event-market", "Market Day Flyer", "event", 1240, 1748, solidBg("#fffbeb"), [
      shapeLayer("sun", 90, 90, 210, 210, { fill: "#f59e0b" }),
      shapeLayer("leaf", 940, 100, 200, 200, { fill: "#65a30d" }),
      textLayer("MARKET\nDAY", 120, 300, 1000, { font: "Anton", size: 240, color: "#365314", align: "center", lineHeight: 0.98 }),
      textLayer("Local makers · Fresh food · Live music", 120, 860, 1000, { font: "Poppins", size: 50, color: "#4d7c0f", align: "center", bold: false }),
      shapeLayer("rect", 420, 990, 400, 8, { fill: "#f59e0b" }),
      textLayer("EVERY SATURDAY\n9 AM – 2 PM\nTown Square", 220, 1060, 800, { font: "Montserrat", size: 64, color: "#3f3f46", align: "center", lineHeight: 1.35 }),
    ], 64),
    T("quote-mono", "Typewriter Quote", "quote", 1080, 1080, solidBg("#f5f5f4"), [
      shapeLayer("rect", 90, 90, 900, 900, { fill: "#ffffff" }),
      textLayer("> small steps,\n> every day,\n> beat big plans\n> someday.", 160, 240, 800, { font: "JetBrains Mono", size: 72, color: "#1c1917", bold: false, lineHeight: 1.35 }),
      textLayer("— notes to self", 160, 820, 800, { font: "JetBrains Mono", size: 40, color: "#78716c", bold: false }),
    ], 62),
    T("thumb-review", "Review Thumbnail", "thumbnail", 1280, 720, solidBg("#ffffff"), [
      shapeLayer("roundrect", 56, 56, 520, 608, { fill: "#e0e7ff" }),
      shapeLayer("star", 170, 180, 290, 290, { fill: "#f59e0b" }),
      textLayer("4.5 / 5", 116, 510, 400, { font: "Anton", size: 84, color: "#3730a3", align: "center" }),
      textLayer("HONEST", 640, 120, 580, { font: "Anton", size: 110, color: "#111827" }),
      textLayer("REVIEW", 640, 240, 580, { font: "Anton", size: 110, color: "#4f46e5" }),
      textLayer("worth it in 2026?", 644, 400, 560, { font: "Poppins", size: 52, color: "#4b5563", bold: false }),
      shapeLayer("check-badge", 640, 520, 110, 110, { fill: "#16a34a" }),
      textLayer("no sponsors", 770, 548, 420, { font: "Inter", size: 44, color: "#374151" }),
    ], 86),
    T("sale-flash", "Flash Sale Story", "sale", 1080, 1920, gradBg("rose"), [
      shapeLayer("lightning", 800, 110, 200, 340, { fill: "#fde68a" }),
      textLayer("FLASH", 70, 240, 900, { font: "Anton", size: 230, color: "#ffffff", shadow: true }),
      textLayer("SALE", 70, 470, 900, { font: "Anton", size: 230, color: "#fff1f2", shadow: true }),
      textLayer("24 HOURS ONLY", 76, 760, 900, { font: "Montserrat", size: 72, color: "#ffe4e6", letterSpacing: 4 }),
      shapeLayer("roundrect", 70, 1050, 940, 150, { fill: "#ffffff" }),
      textLayer("USE CODE: FLASH30", 90, 1092, 900, { font: "JetBrains Mono", size: 62, color: "#be123c", align: "center" }),
      textLayer("tap to shop ↑", 70, 1620, 940, { font: "Poppins", size: 52, color: "#ffffff", align: "center" }),
    ], 93),
    T("business-menu", "Café Menu Board", "business", 1240, 1748, solidBg("#1c1917"), [
      textLayer("— MENU —", 220, 90, 800, { font: "Playfair Display", size: 84, color: "#fde68a", align: "center", letterSpacing: 6 }),
      textLayer("Espresso .......... 3.50", 150, 330, 940, { font: "Lora", size: 58, color: "#fafaf9", bold: false }),
      textLayer("Cappuccino ...... 4.75", 150, 460, 940, { font: "Lora", size: 58, color: "#fafaf9", bold: false }),
      textLayer("Matcha latte ..... 5.25", 150, 590, 940, { font: "Lora", size: 58, color: "#fafaf9", bold: false }),
      textLayer("Croissant ......... 4.00", 150, 720, 940, { font: "Lora", size: 58, color: "#fafaf9", bold: false }),
      textLayer("Banana bread .... 4.50", 150, 850, 940, { font: "Lora", size: 58, color: "#fafaf9", bold: false }),
      shapeLayer("arch", 470, 1080, 300, 300, { fill: "#f59e0b" }),
      textLayer("baked fresh daily", 220, 1460, 800, { font: "Caveat", size: 76, color: "#fde68a", align: "center" }),
    ], 70),
    T("invite-party", "Party Invite Story", "invitation", 1080, 1920, solidBg("#312e81"), [
      shapeLayer("sparkle", 110, 130, 130, 130, { fill: "#facc15" }),
      shapeLayer("sparkle", 840, 300, 100, 100, { fill: "#f0abfc" }),
      shapeLayer("moon", 780, 90, 190, 190, { fill: "#fde68a" }),
      textLayer("rooftop", 90, 520, 900, { font: "Pacifico", size: 170, color: "#f0abfc", align: "center" }),
      textLayer("PARTY", 90, 740, 900, { font: "Anton", size: 240, color: "#ffffff", align: "center", letterSpacing: 10 }),
      textLayer("FRIDAY · 9 PM · BRING A FRIEND", 90, 1060, 900, { font: "Inter", size: 42, color: "#c7d2fe", align: "center", letterSpacing: 4 }),
      shapeLayer("roundrect", 240, 1300, 600, 120, { fill: "#facc15" }),
      textLayer("I'M IN →", 270, 1332, 540, { font: "Montserrat", size: 56, color: "#312e81", align: "center" }),
    ], 78),
  ];
  // Fix any template font not bundled (honest fonts only)
  TEMPLATES.forEach((t) => t.pages.forEach((p) => p.layers.forEach((l) => {
    if (l.type === "text" && !FONTS.includes(l.font)) l.font = "Lora";
    delete l.font2;
  })));
  /* VIP templates: premium-style, but unlocked free for everyone. */
  ["thumb-gaming", "sale-big", "event-festival", "quote-soft", "social-travel",
   "pres-stats", "music-single", "business-card", "invite-party", "thumb-shock",
   "gaming-stream", "invite-wedding"]
    .forEach((id) => { const t = TEMPLATES.find((x) => x.id === id); if (t) t.vip = true; });
  const CATEGORIES = ["all", "thumbnail", "sale", "event", "quote", "social", "presentation", "invitation", "music", "gaming", "business"];

  function searchTemplates(query, category) {
    const q = (query || "").trim().toLowerCase();
    return TEMPLATES.filter((t) =>
      (!category || category === "all" || t.category === category) &&
      (!q || (t.name + " " + t.category).toLowerCase().includes(q)));
  }
  function mostPopularTemplates(n) {
    return [...TEMPLATES].sort((a, b) => b.popularity - a.popularity).slice(0, n || 8);
  }
  /* Local-only personalization: scores from opens/searches/exports. */
  function popularForYou(activity, n) {
    const scores = {};
    const act = activity || {};
    Object.entries(act).forEach(([id, a]) => {
      scores[id] = (a.opens || 0) * 3 + (a.exports || 0) * 5 + (a.searches || 0) * 1;
    });
    const catBoost = {};
    TEMPLATES.forEach((t) => { if (scores[t.id]) catBoost[t.category] = (catBoost[t.category] || 0) + scores[t.id]; });
    return [...TEMPLATES]
      .map((t) => ({ t, s: (scores[t.id] || 0) * 10 + (catBoost[t.category] || 0) + t.popularity / 100 }))
      .filter((x) => x.s > 1)
      .sort((a, b) => b.s - a.s)
      .slice(0, n || 8)
      .map((x) => x.t);
  }

  /* ---- projects ---- */
  function createProject(name, w, h, template) {
    const now = Date.now();
    const proj = {
      id: uid("proj"), name: name || "Untitled design", w, h,
      pages: [page(solidBg("#ffffff"), [])],
      createdAt: now, updatedAt: now, templateId: null,
    };
    if (template) {
      proj.w = template.w; proj.h = template.h;
      proj.pages = clone(template.pages);
      proj.pages.forEach((p) => { p.id = uid("page"); p.layers.forEach((l) => { l.id = uid("layer"); }); });
      proj.templateId = template.id;
      if (!name) proj.name = template.name;
    }
    return proj;
  }
  function duplicateProject(proj) {
    const c = clone(proj);
    c.id = uid("proj"); c.name = proj.name + " copy";
    c.createdAt = c.updatedAt = Date.now();
    c.pages.forEach((p) => { p.id = uid("page"); p.layers.forEach((l) => { l.id = uid("layer"); }); });
    return c;
  }
  function serializeProject(proj) { return JSON.stringify({ app: "Posterhaven", kind: "project", version: 1, project: proj }, null, 2); }
  function parseProjectFile(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error("That file is not a Posterhaven project (invalid JSON)."); }
    const proj = data && data.project ? data.project : data;
    if (!proj || !Array.isArray(proj.pages) || !proj.w || !proj.h) throw new Error("That file is not a Posterhaven project.");
    proj.id = uid("proj");
    proj.name = String(proj.name || "Imported design").slice(0, 120);
    proj.pages.forEach((p) => {
      p.id = uid("page");
      if (!p.bg) p.bg = solidBg("#ffffff");
      p.layers = (p.layers || []).filter((l) => l && LAYER_TYPES.includes(l.type));
      p.layers.forEach((l) => { l.id = uid("layer"); });
    });
    if (!proj.pages.length) proj.pages = [page(solidBg("#ffffff"), [])];
    proj.createdAt = proj.updatedAt = Date.now();
    return proj;
  }
  /* Magic resize: scale every layer to the new canvas. */
  function resizeProject(proj, newW, newH) {
    const sx = newW / proj.w, sy = newH / proj.h;
    const s = Math.min(sx, sy);
    const c = clone(proj);
    c.pages.forEach((p) => p.layers.forEach((l) => {
      l.x = Math.round((l.x * sx + (newW - proj.w * sx) / 2) * 10) / 10;
      l.y = Math.round((l.y * sy + (newH - proj.h * sy) / 2) * 10) / 10;
      l.w = Math.round(l.w * sx * 10) / 10;
      l.h = Math.round(l.h * sy * 10) / 10;
      if (l.type === "text") l.size = Math.max(8, Math.round(l.size * s * 10) / 10);
      if (l.fontSize) l.fontSize = Math.max(8, Math.round(l.fontSize * s * 10) / 10);
      if (l.strokeWidth) l.strokeWidth = Math.max(1, Math.round(l.strokeWidth * s * 10) / 10);
    }));
    c.w = newW; c.h = newH; c.updatedAt = Date.now();
    return c;
  }

  /* ---- layer ops ---- */
  function moveLayer(layers, id, dir) { // dir +1 = toward front
    const i = layers.findIndex((l) => l.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= layers.length) return false;
    [layers[i], layers[j]] = [layers[j], layers[i]];
    return true;
  }
  function alignLayers(layers, ids, mode, canvasW, canvasH) {
    const sel = layers.filter((l) => ids.includes(l.id) && !l.locked);
    if (!sel.length) return;
    const minX = Math.min(...sel.map((l) => l.x)), maxX = Math.max(...sel.map((l) => l.x + l.w));
    const minY = Math.min(...sel.map((l) => l.y)), maxY = Math.max(...sel.map((l) => l.y + l.h));
    const single = sel.length === 1;
    sel.forEach((l) => {
      if (mode === "left") l.x = single ? 0 : minX;
      if (mode === "centerX") l.x = single ? (canvasW - l.w) / 2 : (minX + maxX) / 2 - l.w / 2;
      if (mode === "right") l.x = single ? canvasW - l.w : maxX - l.w;
      if (mode === "top") l.y = single ? 0 : minY;
      if (mode === "centerY") l.y = single ? (canvasH - l.h) / 2 : (minY + maxY) / 2 - l.h / 2;
      if (mode === "bottom") l.y = single ? canvasH - l.h : maxY - l.h;
    });
  }
  /* Snap a moving layer to canvas center/edges and other layers. Returns guides. */
  function snapPosition(layer, x, y, others, canvasW, canvasH, threshold) {
    const t = threshold || 8;
    const guides = [];
    const xTargets = [0, canvasW / 2, canvasW];
    const yTargets = [0, canvasH / 2, canvasH];
    (others || []).forEach((o) => {
      xTargets.push(o.x, o.x + o.w / 2, o.x + o.w);
      yTargets.push(o.y, o.y + o.h / 2, o.y + o.h);
    });
    const snapAxis = (pos, size, targets, axis) => {
      const points = [pos, pos + size / 2, pos + size];
      for (const target of targets) {
        for (let i = 0; i < 3; i++) {
          if (Math.abs(points[i] - target) <= t) {
            guides.push({ axis, at: target });
            return pos + (target - points[i]);
          }
        }
      }
      return pos;
    };
    return { x: snapAxis(x, layer.w, xTargets, "x"), y: snapAxis(y, layer.h, yTargets, "y"), guides };
  }

  /* ---- settings / themes ---- */
  /* Theme audit 2027-01-01: every style checked for text/muted contrast
     (>=4.5 on bg+surface), a readable on-accent color for filled buttons,
     borders that visibly repaint, light styles truly light, dark truly
     dark, names matching the look. Light muted text and pale borders were
     darkened; white text on bright accents (Graphite worst) is fixed by
     per-theme onAccent. Four new styles are tagged NEW. */
  const STYLES = [
    { id: "haven", name: "Haven Coral", scheme: "dark", accent: "#ff6b4a", onAccent: "#2b1008", bg: "#171310", surface: "#221c17", surface2: "#2c241d", text: "#f7efe8", muted: "#c4ae9c", border: "#5a4636" },
    { id: "midnight", name: "Midnight Ink", scheme: "dark", accent: "#38bdf8", onAccent: "#06202f", bg: "#0b1220", surface: "#121c30", surface2: "#1a2742", text: "#e8f1fb", muted: "#a3b8d4", border: "#35507c" },
    { id: "violet", name: "Violet Stage", scheme: "dark", accent: "#c084fc", onAccent: "#2a0a45", bg: "#170f26", surface: "#221638", surface2: "#2e1e4a", text: "#f3eafd", muted: "#c0a9e6", border: "#5b418c" },
    { id: "forest", name: "Forest Night", scheme: "dark", accent: "#4ade80", onAccent: "#062b14", bg: "#0c1710", surface: "#14241a", surface2: "#1c3224", text: "#e9f7ec", muted: "#aac6b2", border: "#38604a" },
    { id: "crimson", name: "Crimson Poster", scheme: "dark", accent: "#fb4d6d", onAccent: "#33060f", bg: "#1c0d12", surface: "#2a141c", surface2: "#381b26", text: "#fdeef1", muted: "#d3aab6", border: "#71364a" },
    { id: "graphite", name: "Graphite", scheme: "dark", accent: "#d4d4d8", onAccent: "#141414", bg: "#141414", surface: "#1f1f1f", surface2: "#2a2a2a", text: "#f5f5f5", muted: "#b5b5b5", border: "#4d4d4d" },
    { id: "ocean", name: "Ocean Deep", scheme: "dark", accent: "#2dd4bf", onAccent: "#04241f", bg: "#07201f", surface: "#0d2f2d", surface2: "#143f3c", text: "#e6f7f4", muted: "#9fc9c2", border: "#22665e", isNew: true },
    { id: "sunset", name: "Sunset Glow", scheme: "dark", accent: "#fbbf24", onAccent: "#2e1d02", bg: "#22101e", surface: "#2f1830", surface2: "#3f2140", text: "#fdf0e3", muted: "#d8b4c4", border: "#6b3a63", isNew: true },
    { id: "paper", name: "Warm Paper", scheme: "light", accent: "#c2410c", onAccent: "#ffffff", bg: "#faf3ea", surface: "#fffaf3", surface2: "#f3e7d7", text: "#2b1d12", muted: "#6f5540", border: "#d9bd97" },
    { id: "sky", name: "Soft Sky", scheme: "light", accent: "#0277bd", onAccent: "#ffffff", bg: "#eef6fd", surface: "#ffffff", surface2: "#e1eefb", text: "#12283c", muted: "#47657f", border: "#9ec3e6" },
    { id: "rose", name: "Rose Studio", scheme: "light", accent: "#d81b4e", onAccent: "#ffffff", bg: "#fdf1f3", surface: "#ffffff", surface2: "#fbe3e8", text: "#3c1220", muted: "#7d4a5a", border: "#e8a7b8" },
    { id: "ice", name: "Ice", scheme: "light", accent: "#07809e", onAccent: "#ffffff", bg: "#eefbfd", surface: "#ffffff", surface2: "#dcf3f8", text: "#0e2b33", muted: "#40636e", border: "#8fc9d9" },
    { id: "mint", name: "Mint Fresh", scheme: "light", accent: "#0b7a54", onAccent: "#ffffff", bg: "#edf8f1", surface: "#ffffff", surface2: "#d9f0e2", text: "#10291d", muted: "#43685a", border: "#93c9ac", isNew: true },
    { id: "lavender", name: "Lavender Mist", scheme: "light", accent: "#7c5cd6", onAccent: "#ffffff", bg: "#f3f0fc", surface: "#ffffff", surface2: "#e6def9", text: "#241a3d", muted: "#5d5180", border: "#bdaee8", isNew: true },
  ];
  /* The themes themselves are the picker (2027-01-01): themePick is the
     ONE selected card in Settings → Appearance — either a style id, or
     "device" (the Device card in the same grid, following the system).
     There is no separate Dark/Light/Device mode control. styleDark /
     styleLight only remember which dark and light themes the Device
     card applies as the system scheme changes. */
  const DEVICE_PICK = "device";
  const DEFAULT_SETTINGS = {
    themePick: DEVICE_PICK, styleDark: "haven", styleLight: "paper", appFont: DEFAULT_APP_FONT, appFontPicked: false,
    gridDefault: false, snap: true, autosave: true, personalization: true,
    exportScale: 1, exportFormat: "png", exportQuality: 92,
    animations: true, sleepInactiveTabs: true, trayIcon: true,
    autoCheckUpdates: false, restoreWorkspace: true,
  };
  const STYLE_RENAMES = {}; // old id -> new id, migrated on load
  function normalizeSettings(s) {
    const out = Object.assign({}, DEFAULT_SETTINGS, s || {});
    const darkIds = STYLES.filter((x) => x.scheme === "dark").map((x) => x.id);
    const lightIds = STYLES.filter((x) => x.scheme === "light").map((x) => x.id);
    if (STYLE_RENAMES[out.styleDark]) out.styleDark = STYLE_RENAMES[out.styleDark];
    if (STYLE_RENAMES[out.styleLight]) out.styleLight = STYLE_RENAMES[out.styleLight];
    if (!darkIds.includes(out.styleDark)) out.styleDark = "haven";
    if (!lightIds.includes(out.styleLight)) out.styleLight = "paper";
    if (STYLE_RENAMES[out.themePick]) out.themePick = STYLE_RENAMES[out.themePick];
    const pickValid = out.themePick === DEVICE_PICK || STYLES.some((x) => x.id === out.themePick);
    if (!pickValid || !(s && s.themePick != null)) {
      /* Migrate the old mode+style model: the card that was applied
         becomes the one selected card, so the current look is kept. */
      const legacy = s && s.mode;
      if (legacy === "device") out.themePick = DEVICE_PICK;
      else if (legacy === "light") out.themePick = out.styleLight;
      else if (legacy === "dark") out.themePick = out.styleDark;
      else if (!pickValid) out.themePick = DEVICE_PICK;
    }
    delete out.mode; // the old separate mode picker is gone for good
    // A picked theme is also the remembered one for its scheme, so the
    // Device card later applies the themes the user actually chose.
    const picked = STYLES.find((x) => x.id === out.themePick);
    if (picked) {
      if (picked.scheme === "dark") out.styleDark = picked.id;
      else out.styleLight = picked.id;
    }
    // Bundled fonts plus the user's own uploaded fonts (kept by name).
    if (typeof out.appFont !== "string" || !out.appFont.trim() || out.appFont.length > 80)
      out.appFont = DEFAULT_APP_FONT;
    /* Migration: Plus Jakarta Sans was the old whole-app default (it is
       PurgeUninstaller's font). A saved Plus Jakarta choice with no
       explicit-pick marker was that default, so it becomes Posterhaven
       Sans. Any other saved font was picked on purpose and is kept,
       and picking Plus Jakarta now sets appFontPicked so it sticks. */
    out.appFontPicked = !!(s && s.appFontPicked);
    if (out.appFont === "Plus Jakarta Sans" && !out.appFontPicked)
      out.appFont = DEFAULT_APP_FONT;
    if (s && s.reduceMotion != null && s.animations == null) out.animations = !s.reduceMotion;
    delete out.reduceMotion;
    ["gridDefault", "snap", "autosave", "personalization", "animations",
     "sleepInactiveTabs", "trayIcon", "autoCheckUpdates", "restoreWorkspace"]
      .forEach((k) => { out[k] = !!out[k]; });
    if (![1, 2].includes(out.exportScale)) out.exportScale = 1;
    if (!["png", "jpg", "webp", "pdf"].includes(out.exportFormat)) out.exportFormat = "png";
    out.exportQuality = clamp(Math.round(out.exportQuality) || 92, 40, 100);
    return out;
  }
  /* Exactly one selected card (selected) and one resolved style. The
     Device card resolves through the remembered dark/light themes as
     the OS scheme changes; a theme card resolves to itself, so dark
     themes make the app dark and light themes make it light. */
  function resolveTheme(settings, osDark) {
    const s = normalizeSettings(settings);
    if (s.themePick === DEVICE_PICK) {
      const scheme = osDark ? "dark" : "light";
      const styleId = scheme === "dark" ? s.styleDark : s.styleLight;
      const style = STYLES.find((x) => x.id === styleId) || STYLES[0];
      return { scheme, style, selected: DEVICE_PICK };
    }
    const style = STYLES.find((x) => x.id === s.themePick) || STYLES[0];
    return { scheme: style.scheme, style, selected: style.id };
  }
  /* Clicking a card selects and applies it instantly. Clicking any
     theme card leaves Device; clicking the Device card follows the
     system again with the remembered dark/light themes. */
  function pickStyle(settings, styleId) {
    const s = normalizeSettings(settings);
    if (styleId === DEVICE_PICK) { s.themePick = DEVICE_PICK; return s; }
    const style = STYLES.find((x) => x.id === styleId);
    if (!style) return s;
    if (style.scheme === "dark") s.styleDark = styleId; else s.styleLight = styleId;
    s.themePick = styleId;
    return s;
  }
  function selectedThemeId(settings) { return normalizeSettings(settings).themePick; }

  /* ---- export ---- */
  function exportSize(w, h, scale) { return { w: Math.round(w * scale), h: Math.round(h * scale) }; }
  /* Build a real multi-page PDF embedding JPEG page images. */
  function buildPdf(jpegPages) { // [{bytes:Uint8Array,w,h}]
    const enc = new TextEncoder();
    const chunks = []; let len = 0;
    const push = (c) => { const b = typeof c === "string" ? enc.encode(c) : c; chunks.push(b); len += b.length; };
    const offsets = [];
    push("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
    const n = jpegPages.length;
    const pageObj = (i) => 3 + i * 3, contentObj = (i) => 4 + i * 3, imageObj = (i) => 5 + i * 3;
    const total = 3 + n * 3;
    const obj = (num, body) => { offsets[num] = len; push(num + " 0 obj\n"); push(body); push("\nendobj\n"); };
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, "<< /Type /Pages /Kids [" + jpegPages.map((_, i) => pageObj(i) + " 0 R").join(" ") + "] /Count " + n + " >>");
    jpegPages.forEach((p, i) => {
      const pw = Math.round(p.w * 72 / 96), ph = Math.round(p.h * 72 / 96);
      obj(pageObj(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im${i} ${imageObj(i)} 0 R >> >> /Contents ${contentObj(i)} 0 R >>`);
      const stream = `q ${pw} 0 0 ${ph} 0 0 cm /Im${i} Do Q`;
      obj(contentObj(i), `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      offsets[imageObj(i)] = len;
      push(`${imageObj(i)} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`);
      push(p.bytes);
      push("\nendstream\nendobj\n");
    });
    const xrefAt = len;
    let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let i = 1; i < total; i++) xref += String(offsets[i] || 0).padStart(10, "0") + " 00000 n \n";
    push(xref + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
    const out = new Uint8Array(len);
    let at = 0; chunks.forEach((c) => { out.set(c, at); at += c.length; });
    return out;
  }

  /* ---- storage / space ---- */
  function estimateBytes(obj) { return new Blob([typeof obj === "string" ? obj : JSON.stringify(obj)]).size; }
  function formatBytes(n) {
    if (n == null || isNaN(n)) return "unknown";
    if (n < 1024) return n + " B";
    if (n < 1024 ** 2) return (n / 1024).toFixed(1) + " KB";
    if (n < 1024 ** 3) return (n / 1024 ** 2).toFixed(1) + " MB";
    return (n / 1024 ** 3).toFixed(2) + " GB";
  }
  /* Returns {ok, warn, message}. Blocks when free < needed; warns when low. */
  function checkSpace(freeBytes, neededBytes) {
    if (freeBytes == null) return { ok: true, warn: false, message: "" };
    if (freeBytes < neededBytes) {
      return { ok: false, warn: true, message: `Not enough space: only ${formatBytes(freeBytes)} free, this needs about ${formatBytes(neededBytes)}. Free up space and try again.` };
    }
    if (freeBytes - neededBytes < 200 * 1024 * 1024) {
      return { ok: true, warn: true, message: `Space is low: ${formatBytes(freeBytes)} free, this needs about ${formatBytes(neededBytes)}. You can continue.` };
    }
    return { ok: true, warn: false, message: "" };
  }

  /* ---- updates ---- */
  function compareVersions(a, b) {
    const pa = String(a).replace(/^v/, "").split(".").map(Number);
    const pb = String(b).replace(/^v/, "").split(".").map(Number);
    for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
    return 0;
  }
  function pickUpdateAsset(assets, platform, arch) {
    const list = assets || [];
    const find = (re) => list.find((a) => re.test(a.name));
    if (platform === "windows") {
      if (arch === "x86") return find(/x86.*(setup|\.exe$)/i) && !/x64/i.test(find(/x86.*(setup|\.exe$)/i).name) ? find(/x86/i) : find(/x86/i);
      return find(/x64.*setup.*\.exe$/i) || find(/x64.*\.exe$/i) || find(/setup.*\.exe$/i);
    }
    if (platform === "macos") {
      return arch === "arm64" ? (find(/arm64.*\.dmg$/i) || find(/aarch64.*\.dmg$/i)) : (find(/x64.*\.dmg$/i) || find(/x86_64.*\.dmg$/i) || find(/\.dmg$/i));
    }
    return find(/\.AppImage$/i) || find(/\.deb$/i);
  }

  return {
    uid, clone, clamp, FONTS, DEFAULT_APP_FONT, FONT_WEIGHTS, fontWeights, fontSlug, SIZES, SHAPES, shapeById, GRADIENTS, PATTERNS, PALETTES,
    textLayer, shapeLayer, imageLayer, chartLayer, tableLayer, qrLayer,
    drawLayer, mockupLayer, LAYER_TYPES, page, gradBg, solidBg,
    TEMPLATES, CATEGORIES, searchTemplates, mostPopularTemplates, popularForYou,
    createProject, duplicateProject, serializeProject, parseProjectFile, resizeProject,
    moveLayer, alignLayers, snapPosition,
    STYLES, DEVICE_PICK, DEFAULT_SETTINGS, normalizeSettings, resolveTheme, pickStyle, selectedThemeId,
    exportSize, buildPdf, estimateBytes, formatBytes, checkSpace,
    compareVersions, pickUpdateAsset,
  };
});
