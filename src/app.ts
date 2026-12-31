// Holt Code: a read-only code viewer. Every pixel in the window is laid out here and drawn by @holtjs/stage.

import type { Scene } from '@holtjs/stage';
import { Document, FileTree, isDirectory, parentOf, type TreeNode } from './files.ts';
import { FONT_CODE, FONT_UI, FONT_UI_BOLD, GlyphAtlas, Layer, PictureView, type Picture } from './paint.ts';
import {
  T_COMMENT, T_CONSTANT, T_FUNCTION, T_HEADING, T_KEYWORD, T_NUMBER, T_PROPERTY, T_PUNCT, T_STRING, T_TAG, T_TYPE,
} from './syntax.ts';

export interface HostApp {
  setTitle(title: string): void;
  pickFolder(): void;
  copy(text: string): void;
  /** Decode an image file, or null when it is not one. */
  readImage(path: string): Picture | null;
  /** 0 arrow, 1 pointing hand, 2 left-right resize, 3 text. */
  setCursor(kind: number): void;
}

export const POINTER_MOVE = 0;
export const POINTER_DOWN = 1;
export const POINTER_UP = 2;
export const POINTER_LEAVE = 3;

export const MOD_SHIFT = 1;
export const MOD_CMD = 8;

export const CMD_ZOOM_IN = 1;
export const CMD_ZOOM_OUT = 2;
export const CMD_ZOOM_RESET = 3;
export const CMD_COPY = 4;
export const CMD_SELECT_ALL = 5;
export const CMD_TOGGLE_SIDEBAR = 6;
export const CMD_FIND = 7;
export const CMD_FIND_NEXT = 8;
export const CMD_FIND_PREVIOUS = 9;

const C = {
  side: 0x161b22,
  sideHeader: 0x8b949e,
  code: 0x0d1117,
  bar: 0x11161d,
  line: 0x21262d,
  text: 0xc9d1d9,
  dim: 0x8b949e,
  faint: 0x6e7681,
  bright: 0xf0f6fc,
  accent: 0x2f81f7,
  hover: 0xb1bac4,
  selection: 0x264f78,
  folder: 0xd0d7de,
  match: 0xe3b341,
  field: 0x0d1117,
};

const TOKEN_COLOR: number[] = [];
TOKEN_COLOR[0] = C.text;
TOKEN_COLOR[T_KEYWORD] = 0xff7b72;
TOKEN_COLOR[T_STRING] = 0xa5d6ff;
TOKEN_COLOR[T_COMMENT] = 0x8b949e;
TOKEN_COLOR[T_NUMBER] = 0x79c0ff;
TOKEN_COLOR[T_TYPE] = 0xffa657;
TOKEN_COLOR[T_FUNCTION] = 0xd2a8ff;
TOKEN_COLOR[T_CONSTANT] = 0x79c0ff;
TOKEN_COLOR[T_PUNCT] = 0xc9d1d9;
TOKEN_COLOR[T_PROPERTY] = 0x7ee787;
TOKEN_COLOR[T_HEADING] = 0x58a6ff;
TOKEN_COLOR[T_TAG] = 0x7ee787;

const TAB = 4;

interface Pos { line: number; col: number }

type Drag = null | 'divider' | 'treeBar' | 'codeBarV' | 'codeBarH' | 'select';

export class App {
  private readonly atlas: GlyphAtlas;
  private readonly host: HostApp;
  private readonly side: Layer;
  private readonly codeL: Layer;
  private readonly gutterL: Layer;
  private readonly chrome: Layer;
  private readonly pictureView: PictureView;
  private pictureZoom = 1;

  private w = 1;
  private h = 1;
  private s = 1;
  private zoom = 1;

  private readonly tree = new FileTree();
  private doc: Document | null = null;
  private sideW = 0;
  private sideVisible = true;
  private treeScroll = 0;
  private treeCursor = -1;
  private scrollX = 0;
  private scrollY = 0;
  private focus: 'tree' | 'code' | 'find' = 'tree';
  private dropping = false;

  private findOpen = false;
  private findQuery = '';
  private matches: Pos[] = [];
  private matchIndex = -1;

  private hoverRow = -1;
  private hoverButton = false;
  private mx = -1;
  private my = -1;
  private drag: Drag = null;
  private dragOffset = 0;
  private selA: Pos | null = null;
  private selB: Pos | null = null;

  // Layout, recomputed in layout()
  private rowH = 0;
  private headH = 0;
  private barH = 0;
  private lineH = 0;
  private cell = 1;
  private gutterW = 0;
  private codeX = 0;
  private codeTop = 0;
  private scrollbar = 0;

  constructor(scene: Scene, atlas: GlyphAtlas, host: HostApp, w: number, h: number, scale: number) {
    this.atlas = atlas;
    this.host = host;
    this.side = new Layer(scene, atlas, 0);
    this.codeL = new Layer(scene, atlas, 1);
    this.gutterL = new Layer(scene, atlas, 2);
    this.chrome = new Layer(scene, atlas, 3);
    this.pictureView = new PictureView(scene, this.codeL);
    this.w = w;
    this.h = h;
    this.s = scale;
    this.sideW = Math.round(270 * scale);
    this.applyFonts();
  }

  private px(n: number): number {
    return Math.round(n * this.s);
  }

  private applyFonts(): void {
    this.atlas.reset();
    this.atlas.setFont(FONT_UI, 1, this.px(13));
    this.atlas.setFont(FONT_UI_BOLD, 2, this.px(11));
    this.atlas.setFont(FONT_CODE, 0, Math.round(13 * this.zoom * this.s));
  }

  resize(w: number, h: number, scale: number): void {
    const ratio = scale / this.s;
    this.w = w;
    this.h = h;
    if (ratio !== 1) {
      this.s = scale;
      this.sideW = Math.round(this.sideW * ratio);
      this.scrollX = Math.round(this.scrollX * ratio);
      this.scrollY = Math.round(this.scrollY * ratio);
      this.treeScroll = Math.round(this.treeScroll * ratio);
      this.applyFonts();
    }
  }

  // ---- opening things ------------------------------------------------------------------------------------------

  openPath(path: string): void {
    let clean = path;
    while (clean.length > 1 && clean.endsWith('/')) clean = clean.slice(0, -1);
    if (isDirectory(clean)) {
      this.tree.open(clean);
      this.doc = null;
      this.treeScroll = 0;
      this.treeCursor = -1;
      this.selA = this.selB = null;
      this.updateTitle();
      const readme = this.tree.rows.findIndex((n) => !n.dir && /^readme(\.|$)/i.test(n.name));
      if (readme >= 0) {
        this.treeCursor = readme;
        this.openFile(this.tree.rows[readme].path);
      } else {
        this.closeFind();
        this.focus = 'tree';
      }
      return;
    }
    const folder = parentOf(clean);
    if (!this.tree.root || !clean.startsWith(this.tree.root.path + '/')) this.tree.open(folder);
    this.openFile(clean);
    const row = this.tree.reveal(clean);
    if (row >= 0) {
      this.treeCursor = row;
      this.revealTreeRow(row);
    }
  }

  private openFile(path: string): void {
    this.doc = Document.open(path, (p) => this.host.readImage(p));
    this.pictureZoom = 1;
    this.scrollX = 0;
    this.scrollY = 0;
    this.selA = this.selB = null;
    this.updateTitle();
    if (!this.doc.isText) this.closeFind();
    else this.search(false);
  }

  /** Files are being dragged over the window (true) or have left it (false). */
  setDropping(over: boolean): void {
    this.dropping = over;
  }

  // ---- find ----------------------------------------------------------------------------------------------------

  private search(jump: boolean): void {
    this.matches = [];
    this.matchIndex = -1;
    const doc = this.doc;
    // Columns must stay those of the original text, so only fold case where folding keeps the length.
    const fold = (t: string) => { const low = t.toLowerCase(); return low.length === t.length ? low : t; };
    const q = fold(this.findQuery);
    if (!this.findOpen || !doc || !doc.isText || q.length === 0) return;
    for (let i = 0; i < doc.lines.length && this.matches.length < 20000; i++) {
      const line = fold(doc.lines[i]);
      for (let at = line.indexOf(q); at >= 0; at = line.indexOf(q, at + q.length)) this.matches.push({ line: i, col: at });
    }
    if (jump && this.matches.length > 0) {
      // Start from the first match at or below the top of the view, so typing does not throw the reader far away.
      const top = Math.floor(this.scrollY / (this.lineH || 1));
      const at = this.matches.findIndex((m) => m.line >= top);
      this.showMatch(at >= 0 ? at : 0);
    }
  }

  private showMatch(index: number): void {
    const n = this.matches.length;
    if (n === 0 || !this.doc) return;
    this.matchIndex = ((index % n) + n) % n;
    const m = this.matches[this.matchIndex];
    this.layout();
    const y = m.line * this.lineH;
    if (y < this.scrollY || y + this.lineH > this.scrollY + this.codeViewH()) this.scrollY = y - Math.round(this.codeViewH() / 3);
    const line = this.doc.lines[m.line];
    const x0 = this.colToX(line, m.col), x1 = this.colToX(line, m.col + this.findQuery.length);
    if (x0 < this.scrollX || x1 > this.scrollX + this.codeViewW() - this.px(40)) this.scrollX = x0 - this.px(80);
    this.clampScroll();
  }

  /** The next (1) or previous (-1) match; with none current, the first or the last. */
  private stepMatch(dir: number): void {
    if (this.matchIndex < 0) this.showMatch(dir > 0 ? 0 : this.matches.length - 1);
    else this.showMatch(this.matchIndex + dir);
  }

  private closeFind(): void {
    this.findOpen = false;
    this.matches = [];
    this.matchIndex = -1;
    if (this.focus === 'find') this.focus = 'code';
  }

  private findField(): { x: number; y: number; w: number; h: number } {
    const w = Math.min(this.px(280), Math.max(this.px(120), this.w - this.codeX - this.px(32)));
    const h = this.px(26);
    return { x: this.w - w - this.px(10), y: Math.round((this.barH - h) / 2), w, h };
  }

  private updateTitle(): void {
    const root = this.tree.root;
    if (!root) this.host.setTitle('Holt Code');
    else if (this.doc) this.host.setTitle(`${this.doc.name} — ${root.name}`);
    else this.host.setTitle(root.name);
  }

  private relativePath(): string[] {
    const root = this.tree.root;
    if (!this.doc) return [];
    if (root && this.doc.path.startsWith(root.path + '/')) return this.doc.path.slice(root.path.length + 1).split('/');
    return [this.doc.name];
  }

  // ---- layout --------------------------------------------------------------------------------------------------

  private layout(): void {
    this.rowH = this.px(26);
    this.headH = this.px(38);
    this.barH = this.px(38);
    this.scrollbar = this.px(12);
    const f = this.atlas.fonts[FONT_CODE];
    this.cell = f.cell;
    this.lineH = Math.round(f.px * 1.55);
    const min = this.px(160);
    const max = Math.max(min, this.w - this.px(240));
    this.sideW = Math.max(min, Math.min(max, this.sideW));
    this.codeX = this.tree.root && this.sideVisible ? this.sideW : 0;
    this.codeTop = this.doc ? this.barH : 0;
    const digits = Math.max(3, String(this.doc ? this.doc.lines.length : 0).length);
    this.gutterW = this.doc && this.doc.picture ? 0 : digits * this.cell + this.px(30);
    this.clampScroll();
  }

  private treeViewH(): number { return this.h - this.headH; }
  private treeContentH(): number { return this.tree.rows.length * this.rowH + this.px(12); }
  private codeViewW(): number { return this.w - this.codeX - this.gutterW; }
  private codeViewH(): number { return this.h - this.codeTop; }
  private codeContentH(): number {
    const box = this.pictureBox();
    if (box) return box.h + this.px(48);
    return (this.doc ? this.doc.lines.length : 0) * this.lineH + this.codeViewH() - this.lineH * 2;
  }
  private codeContentW(): number {
    const box = this.pictureBox();
    if (box) return box.w + this.px(48);
    return (this.doc ? this.doc.maxColumns : 0) * this.cell + this.px(80);
  }

  /** Size of the open picture on screen: its own size (in points) or smaller to fit the pane, times the zoom. */
  private pictureBox(): { w: number; h: number } | null {
    const pic = this.doc ? this.doc.picture : null;
    if (!pic) return null;
    const pad = this.px(48);
    const fit = Math.min((this.codeViewW() - pad) / pic.width, (this.codeViewH() - pad) / pic.height);
    const scale = Math.max(0.01, Math.min(fit, this.s)) * this.pictureZoom;
    return { w: Math.max(1, Math.round(pic.width * scale)), h: Math.max(1, Math.round(pic.height * scale)) };
  }

  private clampScroll(): void {
    this.treeScroll = Math.max(0, Math.min(this.treeScroll, this.treeContentH() - this.treeViewH()));
    this.scrollY = Math.max(0, Math.min(this.scrollY, this.codeContentH() - this.codeViewH()));
    this.scrollX = Math.max(0, Math.min(this.scrollX, this.codeContentW() - this.codeViewW()));
  }

  private revealTreeRow(row: number): void {
    this.layout();
    const top = row * this.rowH;
    if (top < this.treeScroll) this.treeScroll = top;
    else if (top + this.rowH > this.treeScroll + this.treeViewH()) this.treeScroll = top + this.rowH - this.treeViewH();
    this.clampScroll();
  }

  // ---- drawing -------------------------------------------------------------------------------------------------

  draw(): void {
    this.layout();
    const { w, h } = this;
    this.side.begin(0, 0, this.codeX, h);
    this.codeL.begin(this.codeX + this.gutterW, this.codeTop, this.codeViewW(), this.codeViewH());
    this.gutterL.begin(this.codeX, this.codeTop, this.gutterW, this.codeViewH());
    this.chrome.begin(0, 0, w, h);
    this.pictureView.hide();

    if (!this.tree.root) this.drawWelcome();
    else {
      if (this.sideVisible) this.drawTree();
      if (this.doc) this.drawCode();
      else this.drawEmpty();
    }

    if (this.dropping) {
      const t = this.px(3);
      const L = this.chrome;
      L.rect(0, 0, this.w, this.h, C.accent, 0.1);
      L.rect(0, 0, this.w, t, C.accent);
      L.rect(0, this.h - t, this.w, t, C.accent);
      L.rect(0, t, t, this.h - t * 2, C.accent);
      L.rect(this.w - t, t, t, this.h - t * 2, C.accent);
    }

    this.side.end();
    this.codeL.end();
    this.gutterL.end();
    this.chrome.end();
  }

  private uiTop(y: number, h: number, font: number): number {
    const f = this.atlas.fonts[font];
    return y + Math.round((h - f.ascent - f.descent) / 2);
  }

  private centered(layer: Layer, font: number, s: string, cx: number, y: number, color: number): void {
    const tw = layer.measure(font, s);
    layer.text(font, s, Math.round(cx - tw / 2), y, color);
  }

  private welcomeButton(): { x: number; y: number; w: number; h: number } {
    const bw = this.px(132), bh = this.px(40);
    return { x: Math.round((this.w - bw) / 2), y: Math.round((this.h - bh) / 2), w: bw, h: bh };
  }

  private drawWelcome(): void {
    const L = this.chrome;
    const cx = this.w / 2;
    const b = this.welcomeButton();
    L.rect(0, 0, this.w, this.h, C.code);
    L.rect(b.x, b.y, b.w, b.h, this.hoverButton ? 0x388bfd : C.accent, 1, this.px(8));
    this.centered(L, FONT_UI, '打开…', cx, this.uiTop(b.y, b.h, FONT_UI), 0xffffff);
  }

  private drawEmpty(): void {
    this.chrome.rect(this.codeX, 0, this.w - this.codeX, this.h, C.code);
    this.drawDivider();
  }

  private drawDivider(): void {
    if (!this.sideVisible) return;
    const hot = this.drag === 'divider' || this.overDivider(this.mx);
    this.chrome.rect(this.codeX - 1, 0, hot ? this.px(2) : 1, this.h, hot ? C.accent : C.line);
  }

  private drawTree(): void {
    const L = this.side;
    const root = this.tree.root!;
    const W = this.sideW;
    L.rect(0, 0, W, this.h, C.side);

    const rows = this.tree.rows;
    const top = this.headH;
    const first = Math.max(0, Math.floor(this.treeScroll / this.rowH));
    const last = Math.min(rows.length, Math.ceil((this.treeScroll + this.treeViewH()) / this.rowH));
    const indent = this.px(14);
    const padX = this.px(12);
    const openPath = this.doc ? this.doc.path : '';
    for (let i = first; i < last; i++) {
      const n = rows[i];
      const y = top + i * this.rowH - this.treeScroll;
      const selected = n.path === openPath;
      if (selected) L.rect(this.px(6), y + 1, W - this.px(12), this.rowH - 2, C.accent, 0.22, this.px(6));
      else if (i === this.hoverRow && !this.drag) L.rect(this.px(6), y + 1, W - this.px(12), this.rowH - 2, C.hover, 0.08, this.px(6));
      if (i === this.treeCursor && this.focus === 'tree' && !selected) {
        L.rect(this.px(6), y + 1, W - this.px(12), this.rowH - 2, C.hover, 0.12, this.px(6));
      }
      const x = padX + n.depth * indent;
      const ty = this.uiTop(y, this.rowH, FONT_UI);
      if (n.dir) L.text(FONT_UI, n.open ? '▾' : '▸', x, ty, C.faint);
      const color = selected ? C.bright : n.dir ? C.folder : n.name.startsWith('.') ? C.dim : C.text;
      L.text(FONT_UI, n.name, x + this.px(16), ty, color, 1, W);
    }

    // Header over the rows.
    L.rect(0, 0, W, this.headH, C.side);
    L.text(FONT_UI_BOLD, root.name.toUpperCase(), padX, this.uiTop(0, this.headH, FONT_UI_BOLD), C.sideHeader, 1, W - padX);
    L.rect(0, this.headH - 1, W, 1, C.line, this.treeScroll > 0 ? 1 : 0);

    const bar = this.treeBar();
    if (bar) L.rect(bar.x, bar.y, bar.w, bar.h, C.hover, this.drag === 'treeBar' ? 0.45 : 0.25, bar.w / 2);
    this.drawDivider();
  }

  private treeBar(): { x: number; y: number; w: number; h: number } | null {
    const view = this.treeViewH(), content = this.treeContentH();
    if (content <= view) return null;
    const bh = Math.max(this.px(28), Math.round((view * view) / content));
    const y = this.headH + Math.round(((view - bh) * this.treeScroll) / (content - view));
    const bw = this.px(6);
    return { x: this.sideW - bw - this.px(3), y, w: bw, h: bh };
  }

  private codeBarV(): { x: number; y: number; w: number; h: number } | null {
    const view = this.codeViewH(), content = this.codeContentH();
    if (!this.doc || content <= view) return null;
    const bh = Math.max(this.px(32), Math.round((view * view) / content));
    const y = this.codeTop + Math.round(((view - bh) * this.scrollY) / (content - view));
    const bw = this.px(8);
    return { x: this.w - bw - this.px(3), y, w: bw, h: bh };
  }

  private codeBarH(): { x: number; y: number; w: number; h: number } | null {
    const view = this.codeViewW(), content = this.codeContentW();
    if (!this.doc || content <= view) return null;
    const bw = Math.max(this.px(32), Math.round((view * view) / content));
    const x0 = this.codeX + this.gutterW;
    const x = x0 + Math.round(((view - bw) * this.scrollX) / (content - view));
    const bh = this.px(8);
    return { x, y: this.h - bh - this.px(3), w: bw, h: bh };
  }

  /** Selection with the earlier end first, or null. */
  private selection(): [Pos, Pos] | null {
    const a = this.selA, b = this.selB;
    if (!a || !b || (a.line === b.line && a.col === b.col)) return null;
    return a.line < b.line || (a.line === b.line && a.col < b.col) ? [a, b] : [b, a];
  }

  /** x offset (from the start of the text) of a character index in a line. */
  private colToX(line: string, col: number): number {
    let cells = 0;
    const cellW = this.cell;
    const end = Math.min(col, line.length);
    for (let k = 0; k < end; k++) {
      let cp = line.charCodeAt(k);
      if (cp === 9) { cells += TAB - (cells % TAB); continue; }
      if (cp >= 0xd800 && cp < 0xdc00 && k + 1 < line.length) { cp = line.codePointAt(k)!; k++; }
      if (cp < 32) continue;
      cells += this.atlas.get(FONT_CODE, cp).advance / cellW;
    }
    return cells * cellW;
  }

  private xToCol(line: string, x: number): number {
    let cells = 0;
    const cellW = this.cell;
    for (let k = 0; k < line.length; k++) {
      let cp = line.charCodeAt(k);
      let width: number;
      let extra = 0;
      if (cp === 9) width = TAB - (cells % TAB);
      else {
        if (cp >= 0xd800 && cp < 0xdc00 && k + 1 < line.length) { cp = line.codePointAt(k)!; extra = 1; }
        width = cp < 32 ? 0 : this.atlas.get(FONT_CODE, cp).advance / cellW;
      }
      if (x < (cells + width / 2) * cellW) return k;
      cells += width;
      k += extra;
    }
    return line.length;
  }

  private drawCode(): void {
    const doc = this.doc!;
    const L = this.codeL;
    const G = this.gutterL;
    const x0 = this.codeX;
    const textLeft = x0 + this.gutterW;
    const viewW = this.codeViewW();
    const right = this.w;

    L.rect(textLeft, this.codeTop, viewW, this.codeViewH(), C.code);
    G.rect(x0, this.codeTop, this.gutterW, this.codeViewH(), C.code);

    const box = this.pictureBox();
    if (box && doc.picture) {
      // Centred while it fits; scrolled like text once it is zoomed past the pane.
      const vw = this.codeViewW(), vh = this.codeViewH();
      const px0 = box.w + this.px(48) <= vw ? textLeft + (vw - box.w) / 2 : textLeft + this.px(24) - this.scrollX;
      const py0 = box.h + this.px(48) <= vh ? this.codeTop + (vh - box.h) / 2 : this.codeTop + this.px(24) - this.scrollY;
      this.pictureView.show(doc.picture, px0, py0, box.w, box.h);
    } else if (doc.notice) {
      const cx = x0 + (this.w - x0) / 2;
      this.centered(this.chrome, FONT_UI, doc.notice, cx, Math.round(this.h / 2), C.dim);
    } else {
      const f = this.atlas.fonts[FONT_CODE];
      const cellW = this.cell;
      const textDy = Math.round((this.lineH - f.ascent - f.descent) / 2);
      const first = Math.max(0, Math.floor(this.scrollY / this.lineH));
      const last = Math.min(doc.lines.length, Math.ceil((this.scrollY + this.codeViewH()) / this.lineH));
      const sel = this.selection();
      const numRight = textLeft - this.px(16);
      const originX = textLeft + this.px(4) - this.scrollX;

      // First match on or after the first visible line (matches are in document order).
      let mi = 0;
      if (this.matches.length > 0) {
        let lo = 0, hi = this.matches.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (this.matches[mid].line < first) lo = mid + 1; else hi = mid; }
        mi = lo;
      }
      const qn = this.findQuery.length;

      for (let i = first; i < last; i++) {
        const y = this.codeTop + i * this.lineH - this.scrollY;
        const line = doc.lines[i];

        for (; mi < this.matches.length && this.matches[mi].line === i; mi++) {
          const mx0 = this.colToX(line, this.matches[mi].col), mx1 = this.colToX(line, this.matches[mi].col + qn);
          L.rect(originX + mx0, y + 1, mx1 - mx0, this.lineH - 2, C.match, mi === this.matchIndex ? 0.6 : 0.22, this.px(3));
        }

        if (sel && i >= sel[0].line && i <= sel[1].line) {
          const sx = i === sel[0].line ? this.colToX(line, sel[0].col) : 0;
          const ex = i === sel[1].line ? this.colToX(line, sel[1].col) : this.colToX(line, line.length) + cellW;
          L.rect(originX + sx, y, ex - sx, this.lineH, C.selection, 0.85);
        }

        // Line number, right aligned.
        const num = String(i + 1);
        G.text(FONT_CODE, num, numRight - num.length * cellW, y + textDy, C.faint);

        const tokens = doc.tokensOf(i);
        let t = 0;
        let color = tokens.length > 1 ? TOKEN_COLOR[tokens[1]] : C.text;
        let cells = 0;
        const ty = y + textDy;
        for (let k = 0; k < line.length; k++) {
          while (t < tokens.length && k >= tokens[t]) {
            t += 2;
            color = t < tokens.length ? TOKEN_COLOR[tokens[t + 1]] : C.text;
          }
          let cp = line.charCodeAt(k);
          if (cp === 9) { cells += TAB - (cells % TAB); continue; }
          if (cp >= 0xd800 && cp < 0xdc00 && k + 1 < line.length) { cp = line.codePointAt(k)!; k++; }
          if (cp < 32) continue;
          const x = originX + cells * cellW;
          if (x > right) break;
          if (x > textLeft - cellW * 3) cells += L.glyph(FONT_CODE, cp, x, ty, color) / cellW;
          else cells += this.atlas.get(FONT_CODE, cp).advance / cellW;
        }
      }
      G.rect(textLeft - 1, this.codeTop, 1, this.codeViewH(), C.line, this.scrollX > 0 ? 1 : 0);
    }

    // Path bar.
    const B = this.chrome;
    B.rect(x0, 0, this.w - x0, this.barH, C.bar);
    B.rect(x0, this.barH - 1, this.w - x0, 1, C.line);
    const parts = this.relativePath();
    const ty = this.uiTop(0, this.barH, FONT_UI);
    const limit = (this.findOpen ? this.findField().x : this.w) - this.px(16);
    let x = x0 + this.px(16);
    for (let i = 0; i < parts.length; i++) {
      const lastPart = i === parts.length - 1;
      x = B.text(FONT_UI, parts[i], x, ty, lastPart ? C.bright : C.dim, 1, limit);
      if (!lastPart) x = B.text(FONT_UI, '  ›  ', x, ty, C.faint, 1, limit);
    }

    if (this.findOpen) {
      const f = this.findField();
      const active = this.focus === 'find';
      B.rect(f.x, f.y, f.w, f.h, active ? C.accent : C.line, 1, this.px(6));
      B.rect(f.x + 1, f.y + 1, f.w - 2, f.h - 2, C.field, 1, this.px(5));
      const count = this.findQuery ? `${this.matchIndex + 1}/${this.matches.length}` : '';
      const countW = count ? B.measure(FONT_UI, count) + this.px(10) : 0;
      const fy = this.uiTop(f.y, f.h, FONT_UI);
      const end = B.text(FONT_UI, this.findQuery, f.x + this.px(9), fy, C.bright, 1, f.x + f.w - countW - this.px(8));
      if (active) B.rect(end + 1, f.y + this.px(6), Math.max(1, this.px(1)), f.h - this.px(12), C.bright);
      if (count) B.text(FONT_UI, count, f.x + f.w - countW, fy, this.matches.length ? C.dim : 0xf85149);
    }

    const v = this.codeBarV();
    if (v) B.rect(v.x, v.y, v.w, v.h, C.hover, this.drag === 'codeBarV' ? 0.5 : 0.28, v.w / 2);
    const hb = this.codeBarH();
    if (hb) B.rect(hb.x, hb.y, hb.w, hb.h, C.hover, this.drag === 'codeBarH' ? 0.5 : 0.28, hb.h / 2);
    this.drawDivider();
  }

  // ---- input ---------------------------------------------------------------------------------------------------

  private overDivider(x: number): boolean {
    return !!this.tree.root && this.sideVisible && Math.abs(x - this.sideW) <= this.px(4) && x >= 0;
  }

  private inRect(r: { x: number; y: number; w: number; h: number } | null, x: number, y: number, slop = 0): boolean {
    return !!r && x >= r.x - slop && x < r.x + r.w + slop && y >= r.y - slop && y < r.y + r.h + slop;
  }

  private rowAt(x: number, y: number): number {
    if (!this.tree.root || !this.sideVisible || x < 0 || x >= this.sideW || y < this.headH) return -1;
    const i = Math.floor((y - this.headH + this.treeScroll) / this.rowH);
    return i >= 0 && i < this.tree.rows.length ? i : -1;
  }

  private inCode(x: number, y: number): boolean {
    return !!this.doc && this.doc.isText && x >= this.codeX + this.gutterW && y >= this.codeTop;
  }

  private posAt(x: number, y: number): Pos {
    const doc = this.doc!;
    const line = Math.max(0, Math.min(doc.lines.length - 1, Math.floor((y - this.codeTop + this.scrollY) / this.lineH)));
    const tx = x - (this.codeX + this.gutterW + this.px(4)) + this.scrollX;
    return { line, col: this.xToCol(doc.lines[line], tx) };
  }

  pointer(kind: number, x: number, y: number, button: number, clicks: number, mods: number): void {
    this.layout();
    this.mx = x;
    this.my = y;
    if (kind === POINTER_LEAVE) {
      this.hoverRow = -1;
      this.hoverButton = false;
      this.mx = this.my = -1;
      return;
    }

    if (kind === POINTER_UP) {
      this.drag = null;
      return;
    }

    if (kind === POINTER_MOVE && this.drag) {
      if (this.drag === 'divider') this.sideW = x;
      else if (this.drag === 'treeBar') {
        const view = this.treeViewH(), content = this.treeContentH();
        const bar = this.treeBar();
        if (bar) this.treeScroll = ((y - this.dragOffset - this.headH) / (view - bar.h)) * (content - view);
      } else if (this.drag === 'codeBarV') {
        const view = this.codeViewH(), content = this.codeContentH();
        const bar = this.codeBarV();
        if (bar) this.scrollY = ((y - this.dragOffset - this.codeTop) / (view - bar.h)) * (content - view);
      } else if (this.drag === 'codeBarH') {
        const view = this.codeViewW(), content = this.codeContentW();
        const bar = this.codeBarH();
        if (bar) this.scrollX = ((x - this.dragOffset - this.codeX - this.gutterW) / (view - bar.w)) * (content - view);
      } else if (this.drag === 'select' && this.doc) {
        this.selB = this.posAt(x, y);
        // Keep the pointer's line in view while dragging past the edges.
        if (y < this.codeTop) this.scrollY -= this.lineH;
        else if (y > this.h) this.scrollY += this.lineH;
      }
      this.clampScroll();
      return;
    }

    if (kind === POINTER_MOVE) {
      this.hoverRow = this.rowAt(x, y);
      this.hoverButton = !this.tree.root && this.inRect(this.welcomeButton(), x, y);
      let cursor = 0;
      if (this.overDivider(x)) cursor = 2;
      else if (this.hoverButton) cursor = 1;
      else if (this.inCode(x, y) && !this.inRect(this.codeBarV(), x, y, this.px(4)) && !this.inRect(this.codeBarH(), x, y, this.px(4))) cursor = 3;
      this.host.setCursor(cursor);
      return;
    }

    // POINTER_DOWN
    if (button !== 0) return;
    if (!this.tree.root) {
      if (this.inRect(this.welcomeButton(), x, y)) this.host.pickFolder();
      return;
    }
    if (this.overDivider(x)) { this.drag = 'divider'; return; }
    if (this.findOpen && this.doc && this.inRect(this.findField(), x, y)) { this.focus = 'find'; return; }
    const tb = this.treeBar();
    if (this.sideVisible && this.inRect(tb, x, y, this.px(4))) { this.drag = 'treeBar'; this.dragOffset = y - tb!.y; return; }
    const vb = this.codeBarV();
    if (this.inRect(vb, x, y, this.px(4))) { this.drag = 'codeBarV'; this.dragOffset = y - vb!.y; return; }
    const hb = this.codeBarH();
    if (this.inRect(hb, x, y, this.px(4))) { this.drag = 'codeBarH'; this.dragOffset = x - hb!.x; return; }

    const row = this.rowAt(x, y);
    if (row >= 0) {
      this.focus = 'tree';
      this.treeCursor = row;
      this.activateRow(row);
      return;
    }
    if (this.inCode(x, y)) {
      this.focus = 'code';
      const doc = this.doc!;
      const p = this.posAt(x, y);
      if (clicks >= 3) {
        this.selA = { line: p.line, col: 0 };
        this.selB = p.line + 1 < doc.lines.length ? { line: p.line + 1, col: 0 } : { line: p.line, col: doc.lines[p.line].length };
      } else if (clicks === 2) {
        const line = doc.lines[p.line];
        const word = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
        let a = Math.min(p.col, Math.max(0, line.length - 1)), b = a;
        if (line.length > 0 && word(line.charCodeAt(a))) {
          while (a > 0 && word(line.charCodeAt(a - 1))) a--;
          while (b < line.length && word(line.charCodeAt(b))) b++;
        } else if (line.length > 0) b = a + 1;
        this.selA = { line: p.line, col: a };
        this.selB = { line: p.line, col: b };
      } else if ((mods & MOD_SHIFT) !== 0 && this.selA) {
        this.selB = p;
        this.drag = 'select';
      } else {
        this.selA = p;
        this.selB = p;
        this.drag = 'select';
      }
    }
  }

  private activateRow(row: number): void {
    const n: TreeNode | undefined = this.tree.rows[row];
    if (!n) return;
    if (n.dir) this.tree.toggle(n);
    else this.openFile(n.path);
  }

  wheel(x: number, y: number, dx: number, dy: number): void {
    this.layout();
    if (this.tree.root && this.sideVisible && x < this.sideW) this.treeScroll += dy;
    else if (this.doc) {
      this.scrollX += dx;
      this.scrollY += dy;
    }
    this.clampScroll();
    this.hoverRow = this.rowAt(x, y);
  }

  key(name: string, mods: number): void {
    this.layout();
    if ((mods & MOD_CMD) !== 0) {
      if (this.doc && this.focus !== 'tree') {
        if (name === 'ArrowUp') this.scrollY = 0;
        else if (name === 'ArrowDown') this.scrollY = this.codeContentH();
        this.clampScroll();
      }
      return;
    }
    if (!this.doc && this.tree.root && this.sideVisible) this.focus = 'tree';
    if (this.focus === 'find') {
      if (name === 'Escape') this.closeFind();
      else if (name === 'Enter') this.stepMatch((mods & MOD_SHIFT) !== 0 ? -1 : 1);
      else if (name === 'Tab') this.focus = 'code';
      else if (name === 'Backspace') {
        const q = this.findQuery;
        const cut = q.length > 1 && q.charCodeAt(q.length - 1) >= 0xdc00 && q.charCodeAt(q.length - 1) < 0xe000 ? 2 : 1;
        this.findQuery = q.slice(0, -cut);
        this.search(true);
      } else {
        const ch = name === 'Space' ? ' ' : name;
        if ([...ch].length === 1 && ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127) {
          this.findQuery += ch;
          this.search(true);
        }
      }
      return;
    }
    if (this.focus === 'tree' && this.tree.root && this.sideVisible) {
      const rows = this.tree.rows;
      const cur = this.treeCursor;
      const node = rows[cur];
      let next = cur;
      if (name === 'ArrowDown') next = Math.min(rows.length - 1, cur + 1);
      else if (name === 'ArrowUp') next = Math.max(0, cur - 1);
      else if (name === 'ArrowRight' && node?.dir) {
        if (!node.open) this.tree.toggle(node);
        else next = Math.min(rows.length - 1, cur + 1);
      } else if (name === 'ArrowLeft' && node) {
        if (node.dir && node.open) this.tree.toggle(node);
        else {
          for (let i = cur - 1; i >= 0; i--) if (rows[i].depth < node.depth) { next = i; break; }
        }
      } else if (name === 'Enter' || name === 'Space') {
        if (node) this.activateRow(cur);
      } else if (name === 'Tab' && this.doc) {
        this.focus = 'code';
      }
      if (next !== cur && next >= 0) {
        this.treeCursor = next;
        const n = this.tree.rows[next];
        if (n && !n.dir) this.openFile(n.path);
        this.revealTreeRow(next);
      }
      return;
    }
    if (!this.doc) return;
    const page = this.codeViewH() - this.lineH * 2;
    if (name === 'ArrowDown') this.scrollY += this.lineH * 3;
    else if (name === 'ArrowUp') this.scrollY -= this.lineH * 3;
    else if (name === 'ArrowRight') this.scrollX += this.cell * 8;
    else if (name === 'ArrowLeft') this.scrollX -= this.cell * 8;
    else if (name === 'PageDown' || (name === 'Space' && (mods & MOD_SHIFT) === 0)) this.scrollY += page;
    else if (name === 'PageUp' || name === 'Space') this.scrollY -= page;
    else if (name === 'Home') this.scrollY = 0;
    else if (name === 'End') this.scrollY = this.codeContentH();
    else if (name === 'Tab' && this.sideVisible) this.focus = 'tree';
    else if (name === 'Escape') { if (this.findOpen) this.closeFind(); else this.selA = this.selB = null; }
    this.clampScroll();
  }

  command(id: number): void {
    if ((id === CMD_ZOOM_IN || id === CMD_ZOOM_OUT || id === CMD_ZOOM_RESET) && this.doc && this.doc.picture) {
      if (id === CMD_ZOOM_IN) this.pictureZoom = Math.min(32, this.pictureZoom * 1.25);
      else if (id === CMD_ZOOM_OUT) this.pictureZoom = Math.max(0.05, this.pictureZoom / 1.25);
      else this.pictureZoom = 1;
      this.layout();
    } else if (id === CMD_ZOOM_IN || id === CMD_ZOOM_OUT || id === CMD_ZOOM_RESET) {
      const before = this.lineH || 1;
      if (id === CMD_ZOOM_IN) this.zoom = Math.min(3, this.zoom * 1.1);
      else if (id === CMD_ZOOM_OUT) this.zoom = Math.max(0.6, this.zoom / 1.1);
      else this.zoom = 1;
      const topLine = this.scrollY / before;
      this.applyFonts();
      this.layout();
      this.scrollY = Math.round(topLine * this.lineH);
      this.clampScroll();
    } else if (id === CMD_COPY) {
      const text = this.selectedText();
      if (text) this.host.copy(text);
    } else if (id === CMD_SELECT_ALL && this.doc && this.doc.isText) {
      const lines = this.doc.lines;
      this.selA = { line: 0, col: 0 };
      this.selB = { line: lines.length - 1, col: lines[lines.length - 1].length };
    } else if (id === CMD_TOGGLE_SIDEBAR) {
      this.sideVisible = !this.sideVisible;
      if (!this.sideVisible && this.focus === 'tree' && this.doc) this.focus = 'code';
    } else if (id === CMD_FIND && this.doc && this.doc.isText) {
      const picked = this.selectedText();
      if (picked && !picked.includes('\n')) this.findQuery = picked;
      this.findOpen = true;
      this.focus = 'find';
      this.search(true);
    } else if ((id === CMD_FIND_NEXT || id === CMD_FIND_PREVIOUS) && this.findOpen) {
      this.stepMatch(id === CMD_FIND_NEXT ? 1 : -1);
    }
  }

  private selectedText(): string {
    const sel = this.selection();
    if (!sel || !this.doc) return '';
    const [a, b] = sel;
    const lines = this.doc.lines;
    if (a.line === b.line) return lines[a.line].slice(a.col, b.col);
    const out = [lines[a.line].slice(a.col)];
    for (let i = a.line + 1; i < b.line; i++) out.push(lines[i]);
    out.push(lines[b.line].slice(0, b.col));
    return out.join('\n');
  }
}
