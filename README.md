# Holt Code

A code viewer for macOS with basic editing: a file tree on the left, syntax-highlighted source on the right. It is written entirely in TypeScript. Everything on screen is drawn by [`@holtjs/stage`](https://holt.js.org/stage/) on the GPU, and the program is compiled to a native executable by [tsn](https://github.com/typenoon/tsn). There is no browser, no web view and no C host.

![Holt Code showing its own source](docs/screenshot.png)

## What it does

- Opens a folder or a single file (menu, drag and drop, or a path on the command line).
- File tree with an icon per kind of file, folders that expand and collapse, a draggable divider; the sidebar can be hidden.
- The folders that were open before are listed at start, and from the tree's header to switch between projects.
- Tabs: one press in the tree shows a file in the tab that is not kept, two presses (or opening it by name) keep its tab. Cmd+W closes the tab, Shift+Cmd+] and Shift+Cmd+[ or Cmd+1…9 move between them; the middle button closes a tab.
- A project opens with the tabs it had when it was open last.
- The secondary button opens a menu on a tree row, a tab or the code: copy the path, show in the Finder, close the other tabs.
- Go to a line (Cmd+L, or `name:120` in go to file).
- Go to a file by typing part of its name (Cmd+P); search every file of the project (Shift+Cmd+F), with the same two choices as find in file; all of these leave out what `.gitignore` names.
- Back and forward through the files that were shown (Cmd+[ and Cmd+]).
- Go to what the file declares (Cmd+R): its functions and types, a Markdown file's headings, the keys and sections of a configuration file. The list stands beside the code, which moves to what is chosen.
- Go to what any file of the project declares (Cmd+T): type part of a name, and the functions and types of the code that fit are listed with their file and line.
- Go to where a name is declared: hold Command and press the name in the code (or Cmd+D on the name selected). Declared in one place, that place is shown; in several, they are listed. A constant, a variable, a member of a class or what a function takes is found too, by how its line is written: in the file shown, the nearest one above.
- A press on a bracket marks it and the one that goes with it; two presses select all that the pair holds.
- The open file and the tree follow changes on disk.
- What differs from the last commit (in a folder that is a git repository): the header of the tree shows how many files changed, and its button (Shift+Cmd+B) turns the tree into the list of them, each with the lines that came and went; a row opens the file at its first change. Beside the line numbers the lines put in, changed and taken out are marked; Cmd+E and Shift+Cmd+E go to the next and the previous change, on into the next changed file. It only looks: git is asked every two seconds at most, takes no lock, fetches nothing, writes nothing of its own (git-lfs, where the repository uses it, keeps its copy of a changed file as it does whenever git looks), and runs no program a repository names: none of its hooks, and its own settings are read first, and a repository with a setting not known to start nothing (a filter other than git-lfs, a repository that holds only part of its files) is left alone and shows no list.
- Image files are shown as pictures (fit to the pane, zoomable).
- Markdown files can be read as pages (Shift+Cmd+V, or the button in the bar): find, go to line and the place in the file carry over; links open files of the project; text can be selected and copied as it reads; pictures of the project are shown.
- The fields take text from the system's input methods; tabs can be dragged along the strip.
- Syntax highlighting, line numbers, text selection and copy (a selected word is marked wherever else it stands in view), find in file (telling capitals apart or taking only whole words, by the two marks in its field or the Edit menu), zoom, scrolling in both directions.
- Long lines can be folded to the width of the pane (显示 → 自动换行); the rows that follow keep the line's indentation.
- Dark and light: it follows the system's appearance, or the one chosen in the 显示 menu.
- Basic editing: a press in the code puts the caret there, and what is typed goes in (also through the system's input methods); cut, copy, paste, undo and redo; Cmd+S saves, with the line ends the file had. Until the code is pressed, and again after Escape, the keys only move the view. A tab with changes that are not saved shows a dot, is never replaced or read again from disk, and asks before it closes; when something else wrote the file meanwhile the dot turns red, and saving asks whether to write over that or read it. Nothing is written to a file unless it is saved.

## Build

Requirements: macOS 14 or later on Apple silicon, Node.js (for `npm install` only), and a tsn build that has the built-in modules `tsn:gpu`, `tsn:window` and `tsn:text`. Those modules are proposed in [typenoon/tsn#49](https://github.com/typenoon/tsn/pull/49); until it is merged, build tsn from that branch.

```sh
npm install
mkdir -p build
tsn build src/native.ts -o build/holt-code     # a few minutes the first time
./scripts/bundle.sh                             # wraps it into build/Holt Code.app and a zip
```

Run `build/holt-code <path>` directly, or open the app. The app is ad-hoc signed, so the first launch needs right click → Open.

To render one frame to a file without opening a window:

```sh
build/holt-code --snapshot out.bmp --size 1180x760 --scale 2 <path>
```

## Layout

| File | Role |
| --- | --- |
| `src/native.ts` | Entry point: window, input, GPU device and glyphs from tsn's built-in modules |
| `src/app.ts` | The application: layout, tree, code view, selection, scrolling, commands |
| `src/paint.ts` | Glyph atlas and the quad layers everything is drawn with |
| `src/syntax.ts` | Line tokenizer for highlighting |
| `src/wrap.ts` | Folding lines to the width of the pane: where each breaks, which row each starts on |
| `src/files.ts` | Folder tree and document loading |
| `src/dom.ts` | The small canvas stand-in the engine expects |

## Known limits

- macOS only.
- While the window edge is being dragged, the content is re-laid out only when the drag ends.
