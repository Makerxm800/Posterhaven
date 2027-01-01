/* Posterhaven VIP — original on-device design tools. Pure pixel/data logic,
   no DOM, no network, no model download: background removal, magic eraser,
   magic expand, photo effects, palette extraction, charts/tables data,
   QR codes, CSV bulk create and animated GIF encoding all run locally. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PHVIP = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- color ---------- */
  function hexToRgb(hex) {
    const h = String(hex || "#000000").replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbToHex(r, g, b) {
    return "#" + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");
  }
  function luminance(hex) {
    const c = hexToRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrastRatio(a, b) {
    const x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  const colorDist = (d, i, r, g, b) => {
    const dr = d[i] - r, dg = d[i + 1] - g, db = d[i + 2] - b;
    return Math.sqrt(dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114);
  };

  /* ---------- background remover ----------
     Flood-fills inward from every border pixel, following colors close to
     the border color (adaptive: each step compares to its parent, so gentle
     gradients still clear) while enclosed subject colors survive. Edge
     pixels get feathered alpha by their distance from the background color,
     so cut-outs do not show a hard halo. Works on-device, no download. */
  function removeBackground(data, w, h, opts) {
    const o = Object.assign({ tolerance: 42, feather: 26 }, opts || {});
    const out = new Uint8ClampedArray(data);
    // Reference background color = median of the four corners' neighborhoods.
    const samples = [];
    const corner = (cx, cy) => {
      for (let y = cy; y < Math.min(h, cy + 6); y++)
        for (let x = cx; x < Math.min(w, cx + 6); x++) {
          const i = (y * w + x) * 4; samples.push([data[i], data[i + 1], data[i + 2]]);
        }
    };
    corner(0, 0); corner(w - 6, 0); corner(0, h - 6); corner(w - 6, h - 6);
    const med = (k) => samples.map((s) => s[k]).sort((a, b) => a - b)[samples.length >> 1];
    const bg = [med(0), med(1), med(2)];
    const removed = new Uint8Array(w * h);
    const queue = [];
    const seed = (x, y) => { const p = y * w + x; if (!removed[p]) { removed[p] = 1; queue.push(p); } };
    for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
    for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
    // Border pixels that are clearly NOT background (subject touching edge)
    // are un-seeded so the subject is not eaten from the frame.
    for (let q = queue.length - 1; q >= 0; q--) {
      const p = queue[q], i = p * 4;
      if (colorDist(data, i, bg[0], bg[1], bg[2]) > o.tolerance + o.feather) {
        removed[p] = 0; queue.splice(q, 1);
      }
    }
    let head = 0;
    while (head < queue.length) {
      const p = queue[head++], x = p % w, y = (p / w) | 0, i = p * 4;
      const nb = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
      for (const [nx, ny] of nb) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const np = ny * w + nx;
        if (removed[np]) continue;
        const ni = np * 4;
        // Close to the background color, or a gentle step from this pixel
        // (gradient skies / vignettes) without drifting far from bg overall.
        const dBg = colorDist(data, ni, bg[0], bg[1], bg[2]);
        const dStep = colorDist(data, ni, data[i], data[i + 1], data[i + 2]);
        if (dBg <= o.tolerance || (dStep <= 7 && dBg <= o.tolerance + o.feather)) {
          removed[np] = 1; queue.push(np);
        }
      }
    }
    let removedCount = 0;
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      if (removed[p]) { out[i + 3] = 0; removedCount++; continue; }
      // Feather: pixels next to removed area, close to bg color, go partial.
      const x = p % w, y = (p / w) | 0;
      const nearRemoved = (x > 0 && removed[p - 1]) || (x < w - 1 && removed[p + 1]) ||
        (y > 0 && removed[p - w]) || (y < h - 1 && removed[p + w]);
      if (nearRemoved) {
        const d = colorDist(data, i, bg[0], bg[1], bg[2]);
        if (d < o.tolerance + o.feather) {
          const t = clamp((d - o.tolerance) / o.feather, 0, 1);
          out[i + 3] = Math.round(out[i + 3] * (0.15 + 0.85 * t));
        }
      }
    }
    return { data: out, removedRatio: removedCount / (w * h), bgColor: rgbToHex(bg[0], bg[1], bg[2]) };
  }

  /* ---------- magic eraser (diffusion inpainting) ----------
     mask: Uint8Array w*h, 1 = erase. Fills by repeatedly averaging known
     neighbours inward from the hole edge — visibly heals sky, walls,
     gradients and textures at brush scale. */
  function magicErase(data, w, h, mask) {
    const out = new Float32Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data[i];
    const known = new Uint8Array(w * h);
    let remaining = 0;
    for (let p = 0; p < w * h; p++) { known[p] = mask[p] ? 0 : 1; if (!known[p]) remaining++; }
    if (!remaining || remaining === w * h) return new Uint8ClampedArray(data);
    let guard = 0;
    while (remaining > 0 && guard++ < w + h + 40) {
      const filled = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (known[p]) continue;
        let r = 0, g = 0, b = 0, n = 0;
        const nb = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1],
                    [x + 1, y + 1], [x - 1, y - 1], [x + 1, y - 1], [x - 1, y + 1]];
        for (const [nx, ny] of nb) {
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const np = ny * w + nx;
          if (!known[np]) continue;
          const i = np * 4; r += out[i]; g += out[i + 1]; b += out[i + 2]; n++;
        }
        if (n) filled.push([p, r / n, g / n, b / n]);
      }
      if (!filled.length) break;
      for (const [p, r, g, b] of filled) {
        const i = p * 4; out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = 255;
        known[p] = 1; remaining--;
      }
    }
    // A few smoothing passes inside the hole only, to hide diffusion seams.
    for (let pass = 0; pass < 3; pass++) {
      const src = new Float32Array(out);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        if (!mask[p]) continue;
        const i = p * 4;
        for (let c = 0; c < 3; c++)
          out[i + c] = (src[i + c] * 2 + src[i - 4 + c] + src[i + 4 + c] +
            src[i - w * 4 + c] + src[i + w * 4 + c]) / 6;
      }
    }
    return new Uint8ClampedArray(out);
  }

  /* ---------- magic expand ----------
     Grows the canvas by padX/padY each side. Modes: "mirror" (reflects the
     image, seamless for photos), "edge" (stretches edge pixels), "blur"
     is done at canvas level in the app; "gradient" fades edge colors out. */
  function magicExpand(data, w, h, padX, padY, mode) {
    const W = w + padX * 2, H = h + padY * 2;
    const out = new Uint8ClampedArray(W * H * 4);
    const srcAt = (x, y) => {
      let sx = x - padX, sy = y - padY;
      if (mode === "mirror") {
        const mx = ((sx % (2 * w)) + 2 * w) % (2 * w);
        const my = ((sy % (2 * h)) + 2 * h) % (2 * h);
        sx = mx < w ? mx : 2 * w - 1 - mx;
        sy = my < h ? my : 2 * h - 1 - my;
      } else {
        sx = clamp(sx, 0, w - 1); sy = clamp(sy, 0, h - 1);
      }
      return (sy * w + sx) * 4;
    };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const si = srcAt(x, y), di = (y * W + x) * 4;
      out[di] = data[si]; out[di + 1] = data[si + 1]; out[di + 2] = data[si + 2]; out[di + 3] = 255;
      if (mode === "gradient" && (x < padX || x >= padX + w || y < padY || y >= padY + h)) {
        const dx = x < padX ? padX - x : x - (padX + w - 1);
        const dy = y < padY ? padY - y : y - (padY + h - 1);
        const t = clamp(Math.max(dx, dy) / Math.max(padX, padY, 1), 0, 1) * 0.55;
        // fade toward the average edge tone (darker, calmer)
        out[di] = out[di] * (1 - t) + 24 * t;
        out[di + 1] = out[di + 1] * (1 - t) + 24 * t;
        out[di + 2] = out[di + 2] * (1 - t) + 32 * t;
      }
    }
    return { data: out, w: W, h: H };
  }

  /* ---------- photo effects (pixel level) ---------- */
  function duotone(data, darkHex, lightHex) {
    const d = hexToRgb(darkHex), l = hexToRgb(lightHex);
    const out = new Uint8ClampedArray(data);
    for (let i = 0; i < data.length; i += 4) {
      const t = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
      out[i] = d[0] + (l[0] - d[0]) * t;
      out[i + 1] = d[1] + (l[1] - d[1]) * t;
      out[i + 2] = d[2] + (l[2] - d[2]) * t;
    }
    return out;
  }
  function vignette(data, w, h, strength) {
    const out = new Uint8ClampedArray(data);
    const cx = w / 2, cy = h / 2, maxD = Math.sqrt(cx * cx + cy * cy);
    const s = strength == null ? 0.55 : strength;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) / maxD;
      const f = 1 - s * Math.max(0, d - 0.45) / 0.55;
      const i = (y * w + x) * 4;
      out[i] *= f; out[i + 1] *= f; out[i + 2] *= f;
    }
    return out;
  }

  /* ---------- palette extraction ---------- */
  function extractPalette(data, w, h, count) {
    const buckets = new Map();
    const step = Math.max(1, Math.floor(Math.sqrt(w * h / 20000)));
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 200) continue;
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      const b = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
      b.n++; b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2];
      buckets.set(key, b);
    }
    const sorted = [...buckets.values()].sort((a, b) => b.n - a.n);
    const picked = [];
    for (const b of sorted) {
      const hex = rgbToHex(b.r / b.n, b.g / b.n, b.b / b.n);
      // keep the palette varied, not five near-identical blues
      if (picked.every((p) => {
        const q = hexToRgb(p), c = hexToRgb(hex);
        return Math.abs(q[0] - c[0]) + Math.abs(q[1] - c[1]) + Math.abs(q[2] - c[2]) > 70;
      })) picked.push(hex);
      if (picked.length >= (count || 6)) break;
    }
    return picked;
  }

  /* ---------- charts / tables data ---------- */
  const CHART_COLORS = ["#ff6b4a", "#38bdf8", "#ffd23f", "#4ade80", "#c084fc", "#fb4d6d", "#2ec4b6", "#f59e0b"];
  function parseChartData(text) {
    const rows = [];
    String(text || "").split("\n").forEach((line) => {
      const m = line.split(/[:,\t]/).map((s) => s.trim()).filter(Boolean);
      if (m.length >= 2 && !isNaN(parseFloat(m[m.length - 1])))
        rows.push({ label: m.slice(0, -1).join(" "), value: parseFloat(m[m.length - 1]) });
      else if (m.length === 1 && !isNaN(parseFloat(m[0])))
        rows.push({ label: "Item " + (rows.length + 1), value: parseFloat(m[0]) });
    });
    return rows;
  }
  function parseTableData(text) {
    return String(text || "").split("\n").map((l) => l.split(/[,\t|]/).map((s) => s.trim()))
      .filter((r) => r.some((c) => c !== ""));
  }

  /* ---------- CSV + bulk create ---------- */
  function parseCSV(text) {
    const rows = [];
    let row = [], cell = "", quoted = false;
    const s = String(text || "").replace(/\r\n/g, "\n");
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ",") { row.push(cell.trim()); cell = ""; }
      else if (c === "\n") { row.push(cell.trim()); cell = ""; rows.push(row); row = []; }
      else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell.trim()); rows.push(row); }
    const clean = rows.filter((r) => r.some((c) => c !== ""));
    if (clean.length < 2) return { headers: clean[0] || [], rows: [] };
    const headers = clean[0];
    return {
      headers,
      rows: clean.slice(1).map((r) => {
        const o = {}; headers.forEach((hd, i) => { o[hd] = r[i] != null ? r[i] : ""; }); return o;
      }),
    };
  }
  /* One cloned page per CSV row; {{column}} in any text layer is replaced. */
  function bulkPages(page, csvText, cloneFn, uidFn) {
    const { headers, rows } = parseCSV(csvText);
    const pages = rows.map((row) => {
      const p = cloneFn(page);
      p.id = uidFn("page");
      p.layers.forEach((l) => {
        l.id = uidFn("layer");
        if (l.type === "text") {
          l.text = String(l.text).replace(/\{\{\s*([^}]+?)\s*\}\}/g,
            (m, key) => (row[key] != null ? row[key] : m));
          l.name = l.text.slice(0, 28) || "Text";
        }
      });
      return p;
    });
    return { headers, count: rows.length, pages };
  }

  /* ---------- collage layouts ---------- */
  function collageLayout(kind, w, h, gap) {
    const g = gap == null ? Math.round(Math.min(w, h) * 0.02) : gap;
    const R = (x, y, rw, rh) => ({ x: Math.round(x), y: Math.round(y), w: Math.round(rw), h: Math.round(rh) });
    if (kind === "duo") return [R(0, 0, w / 2 - g / 2, h), R(w / 2 + g / 2, 0, w / 2 - g / 2, h)];
    if (kind === "trio") return [R(0, 0, w * 0.62 - g / 2, h),
      R(w * 0.62 + g / 2, 0, w * 0.38 - g / 2, h / 2 - g / 2),
      R(w * 0.62 + g / 2, h / 2 + g / 2, w * 0.38 - g / 2, h / 2 - g / 2)];
    if (kind === "quad") return [0, 1].flatMap((r) => [0, 1].map((c) =>
      R(c * (w / 2 + g / 2), r * (h / 2 + g / 2), w / 2 - g / 2, h / 2 - g / 2)));
    if (kind === "strip") return [0, 1, 2].map((i) =>
      R(i * (w / 3 + g / 3), 0, w / 3 - g * 2 / 3, h));
    return [R(0, 0, w, h)];
  }

  /* ---------- element animation ---------- */
  /* t in [0,1] over the animation; returns transform/alpha for a layer. */
  function animState(type, t) {
    const e = 1 - Math.pow(1 - clamp(t, 0, 1), 3); // ease-out cubic
    if (type === "fade") return { alpha: e, dx: 0, dy: 0, scale: 1 };
    if (type === "slide") return { alpha: e, dx: 0, dy: (1 - e) * 90, scale: 1 };
    if (type === "slide-left") return { alpha: e, dx: (1 - e) * -110, dy: 0, scale: 1 };
    if (type === "pop") {
      const s = t >= 1 ? 1 : 0.55 + 0.55 * e - 0.1 * Math.sin(clamp(t, 0, 1) * Math.PI);
      return { alpha: Math.min(1, e * 1.6), dx: 0, dy: 0, scale: s };
    }
    if (type === "spin-in") return { alpha: e, dx: 0, dy: 0, scale: 0.7 + 0.3 * e, rot: (1 - e) * -14 };
    return { alpha: 1, dx: 0, dy: 0, scale: 1 };
  }

  /* ---------- animated GIF (GIF89a, 3-3-2 palette + LZW) ---------- */
  function encodeGIF(frames, w, h, delayCs) {
    // frames: array of RGBA Uint8ClampedArray (w*h*4)
    const bytes = [];
    const push = (...b) => bytes.push(...b);
    const pushStr = (s) => { for (const c of s) bytes.push(c.charCodeAt(0)); };
    pushStr("GIF89a");
    push(w & 255, w >> 8, h & 255, h >> 8, 0xf7, 0, 0); // 256-color global table
    for (let i = 0; i < 256; i++) push((i >> 5) * 36, ((i >> 2) & 7) * 36, (i & 3) * 85);
    push(0x21, 0xff, 11); pushStr("NETSCAPE2.0"); push(3, 1, 0, 0, 0); // loop forever
    for (const frame of frames) {
      push(0x21, 0xf9, 4, 0, delayCs & 255, delayCs >> 8, 0, 0); // GCE
      push(0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0); // image desc
      const idx = new Uint8Array(w * h);
      for (let p = 0, i = 0; p < w * h; p++, i += 4)
        idx[p] = ((frame[i] >> 5) << 5) | ((frame[i + 1] >> 5) << 2) | (frame[i + 2] >> 6);
      push(8); // LZW minimum code size
      const compressed = lzwEncode(idx, 8);
      for (let i = 0; i < compressed.length; i += 255) {
        const chunk = compressed.slice(i, i + 255);
        push(chunk.length, ...chunk);
      }
      push(0);
    }
    push(0x3b);
    return new Uint8Array(bytes);
  }
  function lzwEncode(indices, minCodeSize) {
    const clear = 1 << minCodeSize, eoi = clear + 1;
    let dict, nextCode, codeSize;
    const out = [];
    let bitBuf = 0, bitLen = 0;
    const emit = (code) => {
      bitBuf |= code << bitLen; bitLen += codeSize;
      while (bitLen >= 8) { out.push(bitBuf & 255); bitBuf >>= 8; bitLen -= 8; }
    };
    const reset = () => { dict = new Map(); nextCode = eoi + 1; codeSize = minCodeSize + 1; };
    reset();
    emit(clear);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = prefix * 256 + k;
      if (dict.has(key)) { prefix = dict.get(key); continue; }
      emit(prefix);
      if (nextCode < 4096) {
        dict.set(key, nextCode++);
        if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
      } else { emit(clear); reset(); }
      prefix = k;
    }
    emit(prefix); emit(eoi);
    if (bitLen > 0) out.push(bitBuf & 255);
    return out;
  }

  /* ---------- QR code (byte mode, EC level M, versions 1-10) ----------
     Original implementation of the QR standard: Reed-Solomon over GF(256),
     block interleaving, mask 0 with correct format information. */
  const QR_M = [ // [totalCodewords, ecPerBlock, [[blocks, dataPerBlock], ...]]
    null,
    [26, 10, [[1, 16]]], [44, 16, [[1, 28]]], [70, 26, [[1, 44]]],
    [100, 18, [[2, 32]]], [134, 24, [[2, 43]]], [172, 16, [[4, 27]]],
    [196, 18, [[4, 31]]], [242, 22, [[2, 38], [2, 39]]],
    [292, 22, [[3, 36], [2, 37]]], [346, 26, [[4, 43], [1, 44]]],
  ];
  const QR_ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const QR_REMAINDER = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];
  const GF_EXP = new Uint8Array(512), GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();
  const gfMul = (a, b) => (a && b) ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0;
  function rsGenerator(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= gfMul(poly[j], GF_EXP[i]);
        next[j + 1] ^= poly[j];
      }
      poly = next;
    }
    return poly.reverse(); // highest degree first
  }
  function rsRemainder(data, gen) {
    const res = new Array(gen.length - 1).fill(0);
    for (const b of data) {
      const factor = b ^ res.shift(); res.push(0);
      gen.slice(1).forEach((coef, i) => { res[i] ^= gfMul(coef, factor); });
    }
    return res;
  }
  function qrMatrix(text) {
    const bytes = [...new TextEncoder().encode(String(text || ""))];
    let version = 0;
    for (let v = 1; v <= 10; v++) {
      const dataCw = QR_M[v][2].reduce((s, [n, d]) => s + n * d, 0);
      const lenBits = v >= 10 ? 16 : 8;
      if (4 + lenBits + bytes.length * 8 <= dataCw * 8) { version = v; break; }
    }
    if (!version) throw new Error("Text too long for a QR code (max about 210 characters).");
    const [, ecPerBlock, groups] = QR_M[version];
    const dataCwTotal = groups.reduce((s, [n, d]) => s + n * d, 0);
    // bitstream: mode 0100, length, data, terminator, pad
    const bits = [];
    const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    put(0b0100, 4); put(bytes.length, version >= 10 ? 16 : 8);
    bytes.forEach((b) => put(b, 8));
    put(0, Math.min(4, dataCwTotal * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8)
      data.push(bits.slice(i, i + 8).reduce((s, b) => (s << 1) | b, 0));
    for (let pad = 0xec; data.length < dataCwTotal; pad ^= 0xec ^ 0x11) data.push(pad);
    // split into blocks, EC, interleave
    const blocks = []; let at = 0;
    const gen = rsGenerator(ecPerBlock);
    for (const [n, d] of groups) for (let i = 0; i < n; i++) {
      const block = data.slice(at, at + d); at += d;
      blocks.push({ data: block, ec: rsRemainder(block, gen) });
    }
    const finalBits = [];
    const maxData = Math.max(...blocks.map((b) => b.data.length));
    for (let i = 0; i < maxData; i++) for (const b of blocks)
      if (i < b.data.length) put2(finalBits, b.data[i]);
    for (let i = 0; i < ecPerBlock; i++) for (const b of blocks) put2(finalBits, b.ec[i]);
    for (let i = 0; i < QR_REMAINDER[version]; i++) finalBits.push(0);
    function put2(arr, byte) { for (let i = 7; i >= 0; i--) arr.push((byte >> i) & 1); }
    // module placement
    const size = version * 4 + 17;
    const mod = Array.from({ length: size }, () => new Array(size).fill(null));
    const set = (x, y, v) => { if (x >= 0 && x < size && y >= 0 && y < size) mod[y][x] = v; };
    const finder = (x0, y0) => {
      for (let dy = -1; dy < 8; dy++) for (let dx = -1; dx < 8; dx++) {
        const x = x0 + dx, y = y0 + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        set(x, y, ring === 3 || ring <= 1 ? 1 : 0);
      }
    };
    finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
    for (let i = 8; i < size - 8; i++) { set(i, 6, i % 2 === 0 ? 1 : 0); set(6, i, i % 2 === 0 ? 1 : 0); }
    for (const cy of QR_ALIGN[version]) for (const cx of QR_ALIGN[version]) {
      if (mod[cy][cx] !== null) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
        set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) === 1 ? 0 : 1);
    }
    set(8, size - 8, 1); // dark module
    // reserve format areas
    const reserve = (x, y) => { if (mod[y][x] === null) mod[y][x] = 0; };
    for (let i = 0; i < 9; i++) { reserve(i, 8); reserve(8, i); }
    for (let i = 0; i < 8; i++) { reserve(size - 1 - i, 8); reserve(8, size - 1 - i); }
    if (version >= 7) {
      for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
        reserve(size - 11 + j, i); reserve(i, size - 11 + j);
      }
    }
    // data zigzag with mask 0: (x + y) % 2 === 0 flips
    let bitAt = 0, upward = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let n = 0; n < size; n++) {
        const y = upward ? size - 1 - n : n;
        for (const x of [col, col - 1]) {
          if (mod[y][x] !== null) continue;
          let bit = bitAt < finalBits.length ? finalBits[bitAt++] : 0;
          if ((x + y) % 2 === 0) bit ^= 1;
          mod[y][x] = bit;
        }
      }
      upward = !upward;
    }
    // format information: EC level M = 00, mask 000, BCH(15,5), mask 0x5412
    const fmtData = 0b00000;
    let rem = fmtData;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >> 9) & 1) * 0x537);
    const fmt = ((fmtData << 10) | (rem & 0x3ff)) ^ 0x5412;
    const fbit = (i) => (fmt >> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, fbit(i));
    set(8, 7, fbit(6)); set(8, 8, fbit(7)); set(7, 8, fbit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, fbit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, fbit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, fbit(i));
    set(8, size - 8, 1);
    if (version >= 7) {
      let v = version;
      for (let i = 0; i < 12; i++) v = (v << 1) ^ (((v >> 11) & 1) * 0x1f25);
      const vbits = (version << 12) | (v & 0xfff);
      for (let i = 0; i < 18; i++) {
        const bit = (vbits >> i) & 1;
        set(size - 11 + (i % 3), Math.floor(i / 3), bit);
        set(Math.floor(i / 3), size - 11 + (i % 3), bit);
      }
    }
    return { size, version, modules: mod.map((row) => row.map((v) => v || 0)) };
  }

  return {
    hexToRgb, rgbToHex, luminance, contrastRatio,
    removeBackground, magicErase, magicExpand, duotone, vignette,
    extractPalette, CHART_COLORS, parseChartData, parseTableData,
    parseCSV, bulkPages, collageLayout, animState, encodeGIF, qrMatrix,
  };
});
