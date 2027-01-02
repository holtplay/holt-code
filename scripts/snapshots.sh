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
shot find-choices "$ROOT/src/app.ts" --do command=7 --do type=scroll --do command=29 --do command=8
shot find-words "$ROOT/scripts/sample-find.txt" --do command=7 --do type=total --do command=29
shot cut "$ROOT/scripts/sample-a-file-whose-name-is-too-long-for-its-tab-and-for-the-side-of-the-window.txt" --do command=16 --do type=sample-a --do wait=8
shot drop "$ROOT" --do drop=1
shot image "$ROOT/docs/screenshot.png"
shot image-zoom "$ROOT/docs/screenshot.png" --do command=1 --do command=1 --do command=1 --do command=1 --do command=1 --do command=1 --do command=1 --do wheel=300,200
shot welcome-recent --do "recent=$ROOT" --do "recent=$ROOT/src" --do "recent=$HOME"
shot switcher "$ROOT" --do "recent=$ROOT/src" --do "recent=$HOME" --do command=13 --do key=ArrowDown
shot tree "$ROOT/src/icons.ts"
shot go-to-file "$ROOT" --do command=16 --do type=sna --do wait=5
shot search "$ROOT" --do command=17 --do type=scroll --do wait=40 --do key=ArrowDown --do key=ArrowDown
shot search-taken "$ROOT" --do command=17 --do type=glyphRequest --do wait=40 --do key=Enter
shot search-choices "$ROOT" --do command=17 --do type=scroll --do command=29 --do wait=40 --do key=ArrowDown
shot search-choices-taken "$ROOT" --do command=17 --do type=Scroll --do command=28 --do command=29 --do wait=40 --do key=ArrowDown --do key=Enter
shot tabs "$ROOT" --do command=16 --do type=app.ts --do wait=8 --do key=Enter --do command=16 --do type=paint.ts --do wait=8 --do key=Enter --do command=16 --do type=icons.ts --do wait=8 --do key=Enter --do command=16 --do type=syntax.ts --do wait=8 --do key=Enter --do key=ArrowDown --do move=1090,36
shot tabs-close "$ROOT" --do command=16 --do type=app.ts --do wait=8 --do key=Enter --do command=16 --do type=paint.ts --do wait=8 --do key=Enter --do command=16 --do type=icons.ts --do wait=8 --do key=Enter --do cmdkey=1 --do close= --do move=1560,36
shot tabs-many "$ROOT" --do command=16 --do type=app.ts --do wait=8 --do key=Enter --do command=16 --do type=paint.ts --do wait=8 --do key=Enter --do command=16 --do type=icons.ts --do wait=8 --do key=Enter --do command=16 --do type=syntax.ts --do wait=8 --do key=Enter --do command=16 --do type=files.ts --do wait=8 --do key=Enter --do command=16 --do type=dom.ts --do wait=8 --do key=Enter --do command=16 --do type=native.ts --do wait=8 --do key=Enter --do command=16 --do type=README.md --do wait=8 --do key=Enter --do command=16 --do type=AGENTS.md --do wait=8 --do key=Enter --do command=16 --do type=package.json --do wait=8 --do key=Enter --do command=16 --do type=tsconfig.json --do wait=8 --do key=Enter --do command=16 --do type=bundle.sh --do wait=8 --do key=Enter --do command=16 --do type=snapshots.sh --do wait=8 --do key=Enter
shot go-to-line "$ROOT/src/app.ts" --do command=20 --do type=640
shot go-to-file-line "$ROOT" --do command=16 --do type=syntax.ts:120 --do wait=8 --do key=Enter
shot menu-tree "$ROOT" --do menu=200,466 --do move=270,520
shot menu-tab "$ROOT" --do command=16 --do type=app.ts --do wait=8 --do key=Enter --do command=16 --do type=paint.ts --do wait=8 --do key=Enter --do menu=640,40 --do move=700,100
shot menu-code "$ROOT/src/app.ts" --do down=900,400 --do move=1500,640 --do up=1500,640 --do menu=1300,700
shot word-echo "$ROOT/src/app.ts" --do dblclick=700,241
shot names "$ROOT" --do command=30 --do type=draw --do wait=80 --do key=ArrowDown --do key=ArrowDown
shot names-taken "$ROOT" --do command=30 --do type=wordGoesOn --do wait=80 --do key=Enter
shot light-names "$ROOT" --do look=light --do command=30 --do type=outline --do wait=80
shot define "$ROOT/src/app.ts" --do cmdclick=885,841 --do wait=80
shot define-list "$ROOT/src/app.ts" --do cmdclick=2215,561 --do wait=80
shot define-value "$ROOT/scripts/sample-define.ts" --do cmdclick=1169,441 --do wait=80
shot define-member "$ROOT/scripts/sample-define.ts" --do cmdclick=1060,441 --do wait=80
shot define-arrow "$ROOT/scripts/sample-define.ts" --do cmdclick=871,841 --do wait=80
shot define-wrapped "$ROOT/scripts/sample-define.ts" --do cmdclick=1103,841 --do wait=80
shot define-enum "$ROOT/scripts/sample-define.ts" --do cmdclick=1089,1201 --do wait=80
shot symbols "$ROOT/src/app.ts" --do wheel=0,9000 --do command=27
shot symbols-typed "$ROOT/src/app.ts" --do command=27 --do type=draw --do key=ArrowDown
shot light-symbols "$ROOT/src/files.ts" --do look=light --do command=27 --do key=ArrowDown --do key=ArrowDown
shot page-symbols "$ROOT/README.md" --do preview=1 --do command=27 --do key=ArrowDown --do key=ArrowDown
shot light-word-echo "$ROOT/src/app.ts" --do look=light --do dblclick=700,241
shot pair "$ROOT/src/app.ts" --do click=790,361
shot light-pair "$ROOT/src/app.ts" --do look=light --do click=838,961
shot binary "$ROOT/build/holt-code"
shot wrap "$ROOT/AGENTS.md" --do command=22
shot wrap-code "$ROOT/scripts/snapshots.sh" --do command=22 --do wheel=0,600 --do down=900,500 --do move=1700,700 --do up=1700,700
shot wrap-find "$ROOT/README.md" --do command=22 --do command=7 --do type=the
shot light "$ROOT/src/app.ts" --do look=light --do wheel=0,2400 --do down=900,400 --do move=1500,640 --do up=1500,640
shot light-wrap "$ROOT/AGENTS.md" --do look=light --do command=22
shot light-tabs "$ROOT" --do look=light --do command=16 --do type=app.ts --do wait=8 --do key=Enter --do command=16 --do type=paint.ts --do wait=8 --do key=Enter --do command=16 --do type=icons.ts --do wait=8 --do key=Enter --do menu=1080,40 --do move=1140,100
shot light-search "$ROOT" --do look=light --do command=17 --do type=scroll --do wait=40 --do key=ArrowDown
shot light-search-choices "$ROOT" --do look=light --do command=17 --do type=Scroll --do command=28 --do wait=40 --do key=ArrowDown
shot light-find "$ROOT/src/app.ts" --do look=light --do command=7 --do type=scroll --do command=8
shot light-find-choices "$ROOT/src/app.ts" --do look=light --do command=7 --do type=Scroll --do command=28
shot light-welcome --do look=light --do "recent=$ROOT" --do "recent=$ROOT/src" --do "recent=$HOME"
shot light-image "$ROOT/docs/screenshot.png" --do look=light
shot find-compose "$ROOT/AGENTS.md" --do command=7 --do text=界面 --do "compose=wen zi"
shot search-text "$ROOT" --do command=17 --do text=查找 --do wait=40
shot tab-carry "$ROOT" --do command=16 --do type=app.ts --do wait=8 --do key=Enter --do command=16 --do type=paint.ts --do wait=8 --do key=Enter --do command=16 --do type=icons.ts --do wait=8 --do key=Enter --do command=16 --do type=syntax.ts --do wait=8 --do key=Enter --do down=640,36 --do move=1230,36
shot light-tab-carry "$ROOT" --do look=light --do command=16 --do type=app.ts --do wait=8 --do key=Enter --do command=16 --do type=paint.ts --do wait=8 --do key=Enter --do command=16 --do type=icons.ts --do wait=8 --do key=Enter --do down=1080,36 --do move=700,36
shot page "$ROOT/scripts/sample.md" --do preview=1
shot page-end "$ROOT/scripts/sample.md" --do preview=1 --do click=2200,1400 --do key=End
shot page-find "$ROOT/scripts/sample.md" --do preview=1 --do command=7 --do type=item
shot page-readme "$ROOT/README.md" --do preview=1
shot page-narrow "$ROOT/scripts/sample.md" --size 1300x1520 --do preview=1 --do wheel=0,900
shot page-source "$ROOT/scripts/sample.md" --do move=2330,106
shot light-page "$ROOT/scripts/sample.md" --do look=light --do preview=1
shot light-page-end "$ROOT/scripts/sample.md" --do look=light --do preview=1 --do click=2200,1400 --do key=End
shot page-select "$ROOT/scripts/sample.md" --do preview=1 --do down=1100,338 --do move=900,1002
shot light-page-select "$ROOT/scripts/sample.md" --do look=light --do preview=1 --do click=2200,1400 --do key=End --do down=760,372 --do move=1300,1150
# Changing a file: a copy is typed into, pasted into and saved, and what is on disk is compared.
EDIT="$ROOT/build/edit"
rm -rf "$EDIT"; mkdir -p "$EDIT"
cp "$ROOT/scripts/sample-define.ts" "$EDIT/sample.ts"
printf '粘贴的字' | pbcopy
shot edit "$EDIT/sample.ts" --do click=1200,300 --do cmdkey=ArrowUp --do "type=// typed " --do command=36 --do key=Enter --do type=abc
cmp "$EDIT/sample.ts" "$ROOT/scripts/sample-define.ts"   # not saved: the file is as it was
shot edit-asks "$EDIT/sample.ts" --do click=1200,300 --do type=abc --do close
shot light-edit "$EDIT/sample.ts" --do look=light --do click=1200,300 --do cmdkey=ArrowUp --do modkey=ArrowDown,1 --do modkey=ArrowDown,1 --do compose=zhong
shot edit-saved "$EDIT/sample.ts" --do click=1200,300 --do cmdkey=ArrowUp --do "type=// typed " --do command=36 --do key=Enter --do command=32
{ printf '// typed 粘贴的字\n'; cat "$ROOT/scripts/sample-define.ts"; } | cmp - "$EDIT/sample.ts"
# What differs from the last commit: a small repository with a file changed, one new and one gone.
REPO="$ROOT/build/repo"
rm -rf "$REPO"; mkdir -p "$REPO/src"
cp "$ROOT/scripts/sample-define.ts" "$REPO/src/sample.ts"
cp "$ROOT/scripts/sample-find.txt" "$REPO/notes.txt"
printf 'to be removed\n' > "$REPO/old.txt"
git -C "$REPO" init -q
git -C "$REPO" add -A
git -C "$REPO" -c user.name=shots -c user.email=shots@example.com commit -q -m first
sed -i '' -e '3s/300/500/' -e '9,10d' "$REPO/src/sample.ts"
printf '\nexport const added = 1;\nexport const more = 2;\n' >> "$REPO/src/sample.ts"
printf 'export const fresh = true;\n' > "$REPO/src/fresh.ts"
rm "$REPO/old.txt"
shot changes "$REPO" --do poll --do command=37 --do key=ArrowDown --do key=ArrowDown --do key=ArrowDown --do key=Enter
shot changes-tree "$REPO/src/sample.ts" --do poll --do command=38 --do command=38
shot light-changes "$REPO" --do look=light --do poll --do command=37 --do key=ArrowDown --do key=ArrowDown --do key=ArrowDown --do key=Enter --do move=200,70
ls -l "$OUT"
