#!/bin/bash
# Proof capture: launches the packaged binary under Xvfb in demo modes and
# screenshots the real window. Usage: scripts/capture.sh [binary]
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${1:-$ROOT/src-tauri/target/release/posterhaven}"
OUT="$ROOT/docs/images"
mkdir -p "$OUT"
export HOME="${PH_HOME:-/tmp/posterhaven-home}"
mkdir -p "$HOME"
Xvfb :97 -ac -screen 0 1600x1000x24 >/tmp/ph-xvfb.log 2>&1 &
XVFB=$!
sleep 2
export DISPLAY=:97
shot() {
  local mode="$1" file="$2" wait="${3:-7}"
  rm -rf "$HOME/.local/share/app.posterhaven.design" "$HOME/.config/app.posterhaven.design"
  WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1 POSTERHAVEN_DEMO="$mode" POSTERHAVEN_WINDOW=1500x920 "$BIN" >/tmp/ph-app.log 2>&1 &
  local pid=$!
  sleep "$wait"
  ffmpeg -y -f x11grab -video_size 1600x1000 -i :97 -frames:v 1 -vf crop=1500:920:0:0 "$OUT/$file" >/dev/null 2>&1
  kill $pid 2>/dev/null; wait $pid 2>/dev/null
  echo "captured $file ($(stat -c%s "$OUT/$file" 2>/dev/null) bytes)"
}
shot home screenshot-home.png 8
shot explore screenshot-explore.png 9
shot editor screenshot-editor.png 7
shot text screenshot-text.png 7
shot settings screenshot-settings.png 7
shot fontcompare font-compare-old-vs-new.png 7
shot settings-app screenshot-settings-app.png 7
shot settings-editor screenshot-settings-editor.png 7
shot settings-storage screenshot-settings-storage.png 7
shot settings-updates screenshot-settings-updates.png 7
shot settings-about screenshot-settings-about.png 7
shot settings-light screenshot-light.png 7
shot settings-device screenshot-settings-device.png 7
shot settings-strong screenshot-settings-strong.png 7
shot themes screenshot-themes.png 7
shot vip screenshot-vip.png 8
shot bgremove screenshot-bgremove.png 8
shot eraser screenshot-eraser.png 8
shot expand screenshot-expand.png 8
shot charts screenshot-charts.png 8
shot texteffects screenshot-texteffects.png 8
shot export screenshot-export.png 7
shot space screenshot-space-warning.png 7
# showcase video: template -> edit -> element -> export
rm -rf "$HOME/.local/share/app.posterhaven.design" "$HOME/.config/app.posterhaven.design"
WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1 POSTERHAVEN_DEMO=video POSTERHAVEN_WINDOW=1500x920 "$BIN" >/tmp/ph-app.log 2>&1 &
PID=$!
sleep 2
ffmpeg -y -f x11grab -video_size 1500x920 -framerate 24 -i :97+0,0 -t 24 -c:v libx264 -pix_fmt yuv420p -crf 20 "$OUT/showcase.mp4" >/tmp/ph-ffmpeg.log 2>&1
kill $PID 2>/dev/null; wait $PID 2>/dev/null
echo "video: $(stat -c%s "$OUT/showcase.mp4" 2>/dev/null) bytes"
kill $XVFB 2>/dev/null
