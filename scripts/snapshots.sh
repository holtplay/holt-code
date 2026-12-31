#!/bin/sh
# Render a fixed set of frames without a window, as PNG, into build/shots/. Used to review changes.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="$ROOT/build/holt-code"
OUT="$ROOT/build/shots"
mkdir -p "$OUT"
shot() {
  name="$1"; shift
  "$BIN" --snapshot "$OUT/$name.bmp" --size 2360x1520 --scale 2 "$@"
  sips -s format png "$OUT/$name.bmp" --out "$OUT/$name.png" >/dev/null
  rm "$OUT/$name.bmp"
}
shot welcome
shot folder "$ROOT"
shot code "$ROOT/src/app.ts"
shot select "$ROOT/src/app.ts" --do wheel=0,900 --do down=900,400 --do move=1500,640 --do up=1500,640
shot zoom "$ROOT/src/syntax.ts" --do command=1 --do command=1 --do command=1
shot no-sidebar "$ROOT/src/paint.ts" --do command=6
shot find "$ROOT/src/app.ts" --do command=7 --do type=scroll --do command=8
shot drop "$ROOT" --do drop=1
shot image "$ROOT/docs/screenshot.png"
shot image-zoom "$ROOT/docs/screenshot.png" --do command=1 --do command=1 --do command=1 --do command=1 --do command=1 --do command=1 --do command=1 --do wheel=300,200
shot binary "$ROOT/build/holt-code"
ls -l "$OUT"
