# Posterhaven

![Posterhaven](docs/images/hero.png)

A free, open-source design maker for your desktop. Make YouTube thumbnails,
posters, social posts and presentations from editable templates — every
feature free, every export without a watermark, and your designs stay on
your PC.

## What you can do

- **Explore templates** — ranked "Most popular templates" plus a
  "Popular for you" row that learns locally from what you open, search and
  export (only on your PC, with a toggle and reset in Settings).
- **Download template → Open** — one click installs a real editable copy
  into your library; repeat clicks never make duplicates.
- **Design tabs** — open several designs in one window, pin, group,
  search, sleep and split-view them; switching never loses edits.
- **Full editor** — multiple pages, layers, drag/resize/rotate, snap
  guides, align, undo/redo, zoom, grid and keyboard shortcuts.
- **Text** — 19 bundled open-license fonts, outlines, shadows, background
  pills, spacing controls. The whole-app font is Posterhaven Sans by
  default (selectable in Settings, applies everywhere).
- **Elements & images** — original shapes, arrows, badges, gradients,
  patterns and palettes; upload, drag-and-drop or paste images with crop,
  flip, filters and corner radius.
- **VIP, all unlocked free** — background remover, magic eraser, magic
  expand, text effects (curve/neon/glitch), photo effects and frames,
  collages, charts, tables, QR codes, draw brush, upload your own font,
  colors-from-photo, SVG import, phone/laptop mockups, CSV bulk create,
  and animated GIF/WebM export. No paywall, everything runs on your PC.
- **Brand kit** — save your colors, font and logo once, apply anywhere.
- **Magic resize** — resize a design to another size, layers scale free.
- **Export** — PNG, JPG, WebP, PDF and animated GIF/WebM at 1x/2x,
  no watermark, plus copy-to-clipboard and project file export/import.
- **Honest space warnings** — Posterhaven checks real free space before
  big exports, imports and updates, and blocks with plain words when
  there is not enough room.

## Settings

One main window with a circular gear button opening a settings popup:
Appearance / App / Editor / Storage / Updates / About sections. The
themes themselves are the picker: a compact "Style · Optional" swatch
grid where exactly one card is selected — dark themes make the app
dark, light themes make it light, and the Device card in the same grid
follows your system. Every toggle does something real and persists.
The window frame follows your theme.

## Updates

Posterhaven checks GitHub for the latest release, downloads the right
installer with progress, verifies its size and digest, installs silently
and relaunches. If silent install cannot run on your platform, it says
so plainly and opens the installer as a fallback.

## Build from source

Needs Node 24+ and Rust stable.

```bash
npm install
npm test
npm run dist        # installers for your platform
```

Built with Tauri v2 (Rust + system webview) for a small download and
fast startup. Fonts are bundled under the SIL Open Font License.
Posterhaven Sans, the whole-app font, is a customized version of
Bricolage Grotesque (Copyright 2022 The Bricolage Grotesque Project
Authors, https://github.com/ateliertriay/bricolage, SIL OFL 1.1):
static weights (400/500/600/700/800) instanced at a UI optical size,
renamed and latin-subset — not an original typeface. Rebuild it with
`scripts/build-posterhaven-sans.py`.

## License

MIT — see [LICENSE](LICENSE).
