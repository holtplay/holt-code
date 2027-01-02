// Holt Code as one tsn program: window and input from tsn:window, the GPU from tsn:gpu, glyphs from tsn:text.
// Everything on screen is drawn by @holtjs/stage.
import { Game, Scene, WEBGPU } from '@holtjs/stage';
import '@holtjs/stage/webgpu';
import { open as openGpu, readPixels, resize as resizeGpu } from 'tsn:gpu';
import { copyText, createWindow, pickPath, readImage, type Menu, type Window, type WindowEvent } from 'tsn:window';
import { rasterize, setFont, type FontKind, type FontMetrics, type Glyph } from 'tsn:text';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { App, CMD_BACK, CMD_CUT, CMD_FORWARD, CMD_NEXT_CHANGE, CMD_PREVIOUS_CHANGE, CMD_TOGGLE_CHANGES, CMD_PASTE, CMD_REDO, CMD_SAVE, CMD_UNDO, CMD_GO_TO_FILE, CMD_GO_TO_LINE, CMD_GO_TO_DEFINITION, CMD_GO_TO_NAME, CMD_GO_TO_SYMBOL, CMD_NEXT_TAB, CMD_PREVIOUS_TAB, CMD_SEARCH, CMD_COPY, CMD_FIND, CMD_FIND_CASE, CMD_FIND_NEXT, CMD_FIND_PREVIOUS, CMD_FIND_WORD, CMD_SELECT_ALL, CMD_SWITCH_PROJECT, CMD_TOGGLE_PREVIEW, CMD_TOGGLE_SIDEBAR, CMD_TOGGLE_WRAP, CMD_ZOOM_IN, CMD_ZOOM_OUT, CMD_ZOOM_RESET, type HostApp } from './app.ts';
import { createStubCanvas } from './dom.ts';
import { GlyphAtlas, type HostText } from './paint.ts';

const CMD_OPEN = 10;
const CMD_CLOSE = 11;
const CMD_NEW_WINDOW = 12;
const CMD_CLOSE_WINDOW = 21;
const CMD_LOOK_AUTO = 23;
const CMD_LOOK_LIGHT = 24;
const CMD_LOOK_DARK = 25;
const FONT_KINDS: FontKind[] = ['mono', 'ui', 'ui-semibold', 'mono-semibold', 'ui-italic'];
const CURSORS = ['default', 'pointer', 'col-resize', 'text'];
const POINTER_KIND: Record<string, number> = { move: 0, down: 1, up: 2, leave: 3 };

// ---- text: tsn:text rasterizes at once, so a glyph is in the atlas the moment it is first asked for ----------------
const metrics: FontMetrics[] = [];
let lastGlyph: Glyph | null = null;
const hostText: HostText = {
  fontSetup(font, kind, px) { metrics[font] = setFont(font, FONT_KINDS[kind] ?? 'mono', px); },
  fontMetric(font, which) {
    const m = metrics[font];
    return which === 0 ? m.ascent : which === 1 ? m.descent : which === 2 ? m.cell : m.padding;
  },
  glyphRequest(font, cp) {
    lastGlyph = rasterize(font, cp);
    return lastGlyph.advance;
  },
  takePixels() { return lastGlyph; },
};

// ---- remembering the last folder ------------------------------------------------------------------------------------
const stateDir = join(homedir(), 'Library', 'Application Support', 'Holt Code');
const stateFile = join(stateDir, 'last-path');
function remember(path: string): void {
  try { mkdirSync(stateDir, { recursive: true }); writeFileSync(stateFile, path); } catch { /* not worth failing over */ }
}
function remembered(): string {
  try { const p = readFileSync(stateFile, 'utf8').trim(); return p && existsSync(p) ? p : ''; } catch { return ''; }
}

// ---- the folders that were open before ---------------------------------------------------------------------------------
// One path per line, the latest first. Every window is its own process, so the file is read again whenever the list
// is needed and before it is changed. Snapshot mode keeps the list in memory and leaves the disk alone.
const recentFile = join(stateDir, 'recent');
const RECENT_MAX = 20;
let persist = false;
let recentList: string[] = [];
function isFolder(p: string): boolean {
  try { return statSync(p).isDirectory(); } catch { return false; }
}
/** Every remembered folder, also those that are not there right now (a disk that is not attached comes back). */
function recentLines(): string[] {
  let lines: string[] = [];
  try { lines = readFileSync(recentFile, 'utf8').split('\n'); } catch { /* none yet */ }
  if (lines.length === 0) {
    // Before this list existed only the last path was kept.
    const last = remembered();
    if (last) lines = [isFolder(last) ? last : dirname(last)];
  }
  return lines.filter((p, i) => p.length > 0 && lines.indexOf(p) === i);
}
function recent(): string[] {
  if (persist) recentList = recentLines().filter(isFolder);
  return recentList;
}
function opened(folder: string): void {
  if (!persist) {
    recentList = [folder, ...recentList.filter((p) => p !== folder)];
    return;
  }
  remember(folder);
  if (folder.includes('\n')) return;   // one path per line
  const all = [folder, ...recentLines().filter((p) => p !== folder)].slice(0, RECENT_MAX);
  try {
    // Written beside the file and moved over it, so that another window never reads half a list.
    mkdirSync(stateDir, { recursive: true });
    const draft = `${recentFile}.${process.pid}`;
    writeFileSync(draft, all.join('\n') + '\n');
    renameSync(draft, recentFile);
  } catch { /* not worth failing over */ }
}

// ---- what was chosen in the 显示 menu ------------------------------------------------------------------------------------
// A line per choice. Every window reads it when it starts; a choice made in one window reaches the others when they
// start next.
type Look = 'auto' | 'light' | 'dark';
const choiceFile = join(stateDir, 'view');
let wrapLines = false;
/** How find matches, as the menu shows it checked (App.findOptions). */
let findChoices = 0;
let pages = false;
let look: Look = 'auto';
function readChoices(): void {
  try {
    for (const line of readFileSync(choiceFile, 'utf8').split('\n')) {
      if (line === 'wrap=1') wrapLines = true;
      if (line === 'preview=1') pages = true;
      else if (line === 'look=light' || line === 'look=dark') look = line.slice(5) as Look;
    }
  } catch { /* nothing chosen yet */ }
}
function writeChoices(): void {
  if (!persist) return;
  try {
    mkdirSync(stateDir, { recursive: true });
    const draft = `${choiceFile}.${process.pid}`;
    writeFileSync(draft, `wrap=${wrapLines ? 1 : 0}\nlook=${look}\npreview=${pages ? 1 : 0}\n`);
    renameSync(draft, choiceFile);
  } catch { /* not worth failing over */ }
}

// ---- the tabs that were open in each folder -----------------------------------------------------------------------------
// One small file per folder, named by a hash of its path; the path is its first line, so that two folders with the same
// hash do not get each other's tabs.
const sessionDir = join(stateDir, 'sessions');
function sessionFile(folder: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < folder.length; i++) h = Math.imul(h ^ folder.charCodeAt(i), 0x01000193);
  return join(sessionDir, (h >>> 0).toString(16));
}
function session(folder: string): string {
  if (!persist) return '';
  try {
    const text = readFileSync(sessionFile(folder), 'utf8');
    const nl = text.indexOf('\n');
    return nl >= 0 && text.slice(0, nl) === folder ? text.slice(nl + 1) : '';
  } catch { return ''; }
}
let sessionSaved = '';
/**
 * Write the window's tabs down. The regular check writes only what is not what this window wrote last; `always`
 * is for the moments that count (closing, leaving the folder), when another window may have written since.
 */
function saveSession(always = false): void {
  if (!persist || !app) return;
  const folder = app.sessionFolder;
  if (!folder || folder.includes('\n')) return;
  const text = folder + '\n' + app.session();
  if (!always && text === sessionSaved) return;
  try {
    mkdirSync(sessionDir, { recursive: true });
    const file = sessionFile(folder);
    const draft = `${file}.${process.pid}`;
    writeFileSync(draft, text);
    renameSync(draft, file);
    sessionSaved = text;
  } catch { /* not worth failing over */ }
}

// ---- the stage ------------------------------------------------------------------------------------------------------
let app: App | null = null;
let atlas: GlyphAtlas | null = null;
let win: Window | null = null;
let wantPick = false;
let startW = 1, startH = 1, startScale = 1, startDark = true;

let gitThere: boolean | null = null;
const hostApp: HostApp = {
  setTitle(title) { win?.setTitle(title); },
  pickFolder() { wantPick = true; },   // after the event that asked for it is done
  copy(text) { copyText(text); },
  paste() {
    try {
      // The system's own tool for it; told to answer in UTF-8, which it does not do by itself in a program started from the Finder.
      const r = spawnSync('/usr/bin/pbpaste', [], { env: { LANG: 'en_US.UTF-8', LC_CTYPE: 'en_US.UTF-8' }, maxBuffer: 64 * 1024 * 1024, timeout: 3000 });
      return r.status === 0 && r.stdout ? r.stdout.toString('utf8') : '';
    } catch {
      return '';
    }
  },
  git(args, cwd) {
    try {
      // Without the developer tools /usr/bin/git only asks to install them: it is not run then.
      if (gitThere === null) gitThere = spawnSync('/usr/bin/xcode-select', ['-p'], { timeout: 3000 }).status === 0;
      if (!gitThere) return null;
      // It only looks: it takes no lock that a git at work in the same folder would then find taken, and fetches
      // nothing. git-lfs, where there is one, is in one of the last two folders.
      const env = { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin', LANG: 'en_US.UTF-8', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' };
      const r = spawnSync('/usr/bin/git', ['-C', cwd, ...args], { env, maxBuffer: 32 * 1024 * 1024, timeout: 2000 });   // a git that takes longer is not waited for: the window stands still meanwhile
      return r.status === 0 && r.stdout ? r.stdout.toString('utf8') : null;
    } catch {
      return null;
    }
  },
  readImage(path) { return readImage(path, 4096); },
  setCursor(kind) { win?.setCursor(CURSORS[kind] ?? 'default'); },
  openLink(url) {
    if (!/^(https?:\/\/[^\s\u0000-\u001f\u007f]+|mailto:[^\s\u0000-\u001f\u007f]+)$/i.test(url)) return;
    const child = spawn('/usr/bin/open', [url], { detached: true, stdio: 'ignore' });
    child.on('error', () => { /* nowhere to say so */ });
    child.unref();
  },
  reveal(path) {
    const child = spawn('/usr/bin/open', ['-R', path], { detached: true, stdio: 'ignore' });
    child.on('error', () => { /* nothing to show it in */ });
    child.unref();
  },
  leaving() { saveSession(true); },
  session,
  recent,
  opened,
  home: homedir(),
};

class Viewer extends Scene {
  constructor() { super({ key: 'viewer' }); }
  create() {
    atlas = new GlyphAtlas(this, hostText);
    app = new App(this, atlas, hostApp, startW, startH, startScale);
    // Before the first frame is drawn, so that a light window never shows a dark one.
    app.setTheme(startDark);
    app.setWrap(wrapLines);
    app.setPreview(pages);
  }
  update() {
    if (!app || !atlas) return;
    atlas.missing = false;
    app.draw();
    atlas.flush();
  }
}

function start(layer: number, width: number, height: number, scale: number, dark = true): Game {
  startW = width; startH = height; startScale = scale; startDark = dark;
  const gpu = openGpu({ layer, width, height });
  return new Game({
    type: WEBGPU, canvas: createStubCanvas(width, height) as any, gpuDevice: gpu.device, gpuContext: gpu.context, gpuFormat: gpu.format,
    width, height, backgroundColor: dark ? '#0d1117' : '#ffffff', autoStart: false, scene: Viewer,
  } as any);
}

let lastMs = 0;
let frameFailed = false;
function frame(game: Game, timeMs: number): void {
  const dt = lastMs === 0 ? 16.7 : Math.min(100, timeMs - lastMs);
  lastMs = timeMs;
  try {
    game.step(timeMs, dt);
  } catch (e) {
    // A frame that fails leaves the window empty; say why, once.
    if (!frameFailed) console.error('frame failed: ' + (e instanceof Error ? e.stack ?? e.message : String(e)));
    frameFailed = true;
    throw e;
  }
}

function openPath(path: string): void {
  app?.openPath(path);
  // The folder, not the file it was opened by: the next start then brings back the folder's tabs as they were left.
  remember((app && app.sessionFolder) || path);
}

function keyName(key: string): string {
  return key === ' ' ? 'Space' : key;
}

// ---- snapshot mode: no window; replay a few events and write one frame as a BMP (how this app is tested unattended) --
function writeBmp(file: string, f: { width: number; height: number; data: Uint8Array }): void {
  const row = f.width * 3 + ((4 - ((f.width * 3) % 4)) % 4);
  const out = new Uint8Array(54 + row * f.height);
  const dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d; dv.setUint32(2, out.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true);
  dv.setInt32(18, f.width, true); dv.setInt32(22, -f.height, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true);
  for (let y = 0; y < f.height; y++) {
    let s = y * f.width * 4, d = 54 + y * row;
    for (let x = 0; x < f.width; x++, s += 4, d += 3) { out[d] = f.data[s + 2]; out[d + 1] = f.data[s + 1]; out[d + 2] = f.data[s]; }
  }
  writeFileSync(file, out);
}

function snapshot(out: string, width: number, height: number, scale: number, steps: string[]): void {
  // Folders named by `recent=` are in the list before the first frame.
  for (const step of steps) if (step.startsWith('recent=')) recentList.push(step.slice(7));
  const game = start(0, width, height, scale);
  let t = 0;
  const tick = () => { frame(game, (t += 16)); };
  tick();
  for (const step of steps) {
    const eq = step.indexOf('=');
    const k = eq < 0 ? step : step.slice(0, eq), v = eq < 0 ? '' : step.slice(eq + 1);
    const [a, b] = v.split(',').map(Number);
    if (!app) break;
    if (k === 'open') app.openPath(v);
    else if (k === 'click' || k === 'dblclick') {
      const n = k === 'click' ? 1 : 2;
      app.pointer(0, a, b, 0, 0, 0); app.pointer(1, a, b, 0, n, 0); app.pointer(2, a, b, 0, n, 0);
    } else if (k === 'cmdclick') { app.pointer(0, a, b, 0, 0, 8); app.pointer(1, a, b, 0, 1, 8); app.pointer(2, a, b, 0, 1, 8); }
    else if (k === 'move') app.pointer(0, a, b, 0, 0, 0);
    else if (k === 'down') app.pointer(1, a, b, 0, 1, 0);
    else if (k === 'menu') { app.pointer(0, a, b, 0, 0, 0); app.pointer(1, a, b, 1, 1, 0); app.pointer(2, a, b, 1, 1, 0); }
    else if (k === 'up') app.pointer(2, a, b, 0, 1, 0);
    else if (k === 'wheel') app.wheel(width * 0.7, height * 0.5, a, b);
    else if (k === 'key') app.key(v, 0);
    else if (k === 'modkey') { const cut = v.lastIndexOf(','); app.key(v.slice(0, cut), Number(v.slice(cut + 1))); }
    else if (k === 'cmdkey') app.key(v, 8);
    else if (k === 'close') app.closeTab();
    else if (k === 'type') { for (const ch of v) app.key(ch === ' ' ? 'Space' : ch, 0); }
    else if (k === 'text') app.text(v, true);
    else if (k === 'compose') app.text(v, false);
    else if (k === 'drop') app.setDropping(v === '1');
    else if (k === 'command') app.command(a);
    else if (k === 'look') app.setTheme(v !== 'light');
    else if (k === 'preview') app.setPreview(v !== '0');
    else if (k === 'poll') app.poll();
    else if (k === 'wait') { for (let i = 0; i < a; i++) tick(); }
    tick();
  }
  tick();
  writeBmp(out, readPixels());
}

// ---- another window ---------------------------------------------------------------------------------------------------
// Every window is its own process: a new window starts this program again. `--window N` tells it which one it is, so
// it opens empty and a little down and to the right of the one before.
let windowIndex = 0;
let windowsOpened = 0;
function openNewWindow(): void {
  const args = ['--window', String(windowIndex + ++windowsOpened)];
  const exe = process.execPath;
  const inApp = exe.indexOf('.app/Contents/MacOS/');
  const child = inApp >= 0
    ? spawn('/usr/bin/open', ['-n', exe.slice(0, inApp + 4), '--args', ...args], { detached: true, stdio: 'ignore' })
    : spawn(exe, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => { /* no new window; this one is unaffected */ });
  child.unref();
}

// ---- window mode ----------------------------------------------------------------------------------------------------
let inputSign = '';

function run(startPath: string): void {
  readChoices();
  const menus = (): Menu[] => [
    { title: 'Holt Code', items: [] },
    { title: '文件', items: [{ title: '新建窗口', key: 'n', id: CMD_NEW_WINDOW }, { title: '打开…', key: 'o', id: CMD_OPEN }, { title: '切换项目…', key: 'O', id: CMD_SWITCH_PROJECT }, null, { title: '保存', key: 's', id: CMD_SAVE }, null, { title: '关闭标签页', key: 'w', id: CMD_CLOSE }, { title: '关闭窗口', key: 'W', id: CMD_CLOSE_WINDOW }] },
    { title: '编辑', items: [{ title: '撤销', key: 'z', id: CMD_UNDO }, { title: '重做', key: 'Z', id: CMD_REDO },
      null, { title: '剪切', key: 'x', id: CMD_CUT }, { title: '拷贝', key: 'c', id: CMD_COPY }, { title: '粘贴', key: 'v', id: CMD_PASTE }, { title: '全选', key: 'a', id: CMD_SELECT_ALL },
      null, { title: '查找…', key: 'f', id: CMD_FIND }, { title: '查找下一个', key: 'g', id: CMD_FIND_NEXT }, { title: '查找上一个', key: 'G', id: CMD_FIND_PREVIOUS },
      { title: '区分大小写', id: CMD_FIND_CASE, checked: (findChoices & 1) !== 0 }, { title: '全字匹配', id: CMD_FIND_WORD, checked: (findChoices & 2) !== 0 },
      null, { title: '在项目中查找…', key: 'F', id: CMD_SEARCH },
    ] },
    { title: '前往', items: [
      { title: '前往文件…', key: 'p', id: CMD_GO_TO_FILE }, { title: '前往符号…', key: 'r', id: CMD_GO_TO_SYMBOL }, { title: '前往项目中的符号…', key: 't', id: CMD_GO_TO_NAME }, { title: '前往定义', key: 'd', id: CMD_GO_TO_DEFINITION }, { title: '前往行…', key: 'l', id: CMD_GO_TO_LINE },
      null, { title: '下一个标签页', key: '}', id: CMD_NEXT_TAB }, { title: '上一个标签页', key: '{', id: CMD_PREVIOUS_TAB },
      null, { title: '下一处改动', key: 'e', id: CMD_NEXT_CHANGE }, { title: '上一处改动', key: 'E', id: CMD_PREVIOUS_CHANGE },
      null, { title: '后退', key: '[', id: CMD_BACK }, { title: '前进', key: ']', id: CMD_FORWARD },
    ] },
    { title: '显示', items: [
      { title: '放大', key: '=', id: CMD_ZOOM_IN }, { title: '缩小', key: '-', id: CMD_ZOOM_OUT }, { title: '实际大小', key: '0', id: CMD_ZOOM_RESET },
      null, { title: '显示/隐藏文件树', key: 'b', id: CMD_TOGGLE_SIDEBAR }, { title: '文件树 / 改动的文件', key: 'B', id: CMD_TOGGLE_CHANGES }, { title: '自动换行', id: CMD_TOGGLE_WRAP, checked: wrapLines }, { title: '预览 Markdown', key: 'V', id: CMD_TOGGLE_PREVIEW, checked: pages },
      null, { title: '外观跟随系统', id: CMD_LOOK_AUTO, checked: look === 'auto' }, { title: '浅色', id: CMD_LOOK_LIGHT, checked: look === 'light' }, { title: '深色', id: CMD_LOOK_DARK, checked: look === 'dark' },
    ] },
  ];
  const w = createWindow({ width: 1180, height: 760, title: 'Holt Code', menus: menus() });
  // The title bar and the system's panels take the chosen look; the window then tells what it came to.
  if (look !== 'auto') w.setAppearance(look);
  win = w;
  persist = true;
  const game = start(w.layer, w.width, w.height, w.scale, w.dark);
  frame(game, performance.now());   // creates the scene, so `app` exists from here on
  if (windowIndex > 0) w.moveBy(28 * (windowIndex % 10), 28 * (windowIndex % 10));
  const first = startPath || (windowIndex > 0 ? '' : remembered());
  if (first) openPath(first);

  // The input method is on while a field takes text, and puts its candidates by that field's caret. Told after every
  // event, not only after a frame: the keys that follow the one that opened a field should already go through it.
  const syncInput = (): void => {
    const input = app ? app.input() : null;
    const sign = input ? `${input.field} ${input.x} ${input.y} ${input.h}` : '';
    if (sign === inputSign) return;
    if (inputSign && (!input || !inputSign.startsWith(input.field + ' '))) w.setTextInput(null);   // left that field: what was being composed in it goes
    if (input) w.setTextInput({ x: input.x, y: input.y, width: input.w, height: input.h });
    inputSign = sign;
  };
  w.onEvent = (e: WindowEvent) => {
    if (!app) return;
    handle(e);
    syncInput();
    // The choice of pages over source is also made in the window itself (the button in the bar).
    if (app.previewOn !== pages) {
      pages = app.previewOn;
      writeChoices();
      w.setMenus(menus());
    }
    // So are find's two choices (in its field, and in the field of the project's search).
    if (app.findOptions !== findChoices) {
      findChoices = app.findOptions;
      w.setMenus(menus());
    }
  };
  const handle = (e: WindowEvent): void => {
    if (!app) return;
    if (e.type === 'pointer') app.pointer(POINTER_KIND[e.kind], e.x, e.y, e.button, e.clicks, e.mods);
    else if (e.type === 'wheel') app.wheel(e.x, e.y, e.dx, e.dy);
    else if (e.type === 'key') app.key(keyName(e.key), e.mods);
    else if (e.type === 'text') app.text(e.text, true);
    else if (e.type === 'compose') app.text(e.text, false);
    else if (e.type === 'menu') {
      if (e.id === CMD_OPEN) wantPick = true;
      else if (e.id === CMD_CLOSE_WINDOW || (e.id === CMD_CLOSE && !app.closeTab())) {   // with no tab left, Cmd+W closes the window
        if (app.mayLeave()) { saveSession(true); w.close(); process.exit(0); }
      }
      else if (e.id === CMD_NEW_WINDOW) openNewWindow();
      else if (e.id === CMD_LOOK_AUTO || e.id === CMD_LOOK_LIGHT || e.id === CMD_LOOK_DARK) {
        look = e.id === CMD_LOOK_LIGHT ? 'light' : e.id === CMD_LOOK_DARK ? 'dark' : 'auto';
        w.setAppearance(look);   // comes back as an appearance event
        app.setTheme(w.dark);
        writeChoices();
        w.setMenus(menus());
      } else {
        app.command(e.id);
        if (e.id === CMD_TOGGLE_WRAP) {
          wrapLines = app.wrapping;
          writeChoices();
          w.setMenus(menus());
        }
      }
    }
    else if (e.type === 'resize') {
      resizeGpu(e.width, e.height);
      game.scale.resize(e.width, e.height);
      app.resize(e.width, e.height, e.scale);
    } else if (e.type === 'appearance') app.setTheme(w.dark);   // as it is now: the event may be older than a choice made since
    else if (e.type === 'drop') app.setDropping(e.over);
    else if (e.type === 'open') { app.setDropping(false); openPath(e.path); }
    else if (e.type === 'close') {
      if (app.mayLeave()) { saveSession(true); w.close(); process.exit(0); }
    }
    if (wantPick) {
      wantPick = false;
      const p = pickPath();
      if (p) openPath(p);
    }
  };
  // The window draws when something happens to it. Two things happen without it: the palette works through the
  // project a slice per frame, and files change on disk.
  w.onFrame = (t) => {
    frame(game, t);
    if (app && app.busy) w.requestFrame();
    syncInput();
  };
  setInterval(() => { if (app && app.poll()) w.requestFrame(); saveSession(); }, 1000);
  // A frame drawn before the window is on screen may never be shown, and nothing asks for another until there is
  // input: draw again a few times while the window comes up.
  for (const ms of [60, 250, 800]) setTimeout(() => w.requestFrame(), ms);
}

const args = process.argv.slice(2);
let shot = '', path = '', width = 2360, height = 1520, scale = 2;
const steps: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--snapshot') shot = args[++i];
  else if (a === '--size') { const [sw, sh] = args[++i].split('x').map(Number); width = sw; height = sh; }
  else if (a === '--scale') scale = Number(args[++i]);
  else if (a === '--do') steps.push(args[++i]);
  else if (a === '--window') windowIndex = Math.max(0, Number(args[++i]) | 0);
  else if (!a.startsWith('-')) path = resolve(a);
}
if (shot) {
  if (path) steps.unshift('open=' + path);
  snapshot(shot, width, height, scale, steps);
} else {
  run(path);
}
