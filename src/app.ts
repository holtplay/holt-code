// Holt Code: a code viewer with basic editing. Every pixel in the window is laid out here and drawn by @holtjs/stage.

import type { Scene } from '@holtjs/stage';
import { Document, EDIT_BACK, EDIT_FORWARD, EDIT_TYPED, FileTree, ProjectFiles, fold, isDirectory, isPlainFile, isWordCode, matchScore, nameScore, parentOf, searchFile, stampOf, wordGoesOn, type Hit, type TreeNode } from './files.ts';
import { ICON_CHANGES, ICON_CHECK, ICON_CHEVRON, ICON_CLOSE, ICON_EYE, ICON_FILE, ICON_FOLDER, ICON_FOLDER_OPEN, ICON_SEARCH, iconFor } from './icons.ts';
import {
  B_BOX, B_BOX_DONE, B_CODE, B_HEAD, B_INLINE, B_LINE, B_QUOTE, B_RULE, B_STRIKE, B_UNDER, F_CODE, F_H1, K_CODE, K_DIM, K_HEAD, K_LINK, K_TOKEN,
  lineOfY, parse, setPage, yOfLine, type Block, type Faces, type Page, type Pic, type Run,
  MARK, anchorOf, spotAt, spotOfAnchor, compareSpots, wordAround, blockAround, textBetween, type Spot,
} from './markdown.ts';
import { FONT_CODE, FONT_UI, FONT_UI_BOLD, GlyphAtlas, Layer, PicturePool, PictureView, type Picture } from './paint.ts';
import {
  T_COMMENT, T_CONSTANT, T_FUNCTION, T_HEADING, T_KEYWORD, T_NUMBER, T_PROPERTY, T_PUNCT, T_STRING, T_TAG, T_TYPE,
  languageFor, tokenizeLine,
} from './syntax.ts';
import { CHANGED, Changes, GONE, NEW, type Git, type Mark } from './changes.ts';
import { classOf, declared, thisClass, type Named } from './names.ts';
import { outline, type Sym } from './outline.ts';
import { partnerOf } from './pair.ts';
import { TAB, WrapMap, rowOfCol, type Rows } from './wrap.ts';

export interface HostApp {
  setTitle(title: string): void;
  pickFolder(): void;
  copy(text: string): void;
  /** The text that was copied last, here or elsewhere; '' when it is no text. */
  paste(): string;
  /** Run git in a folder: what it printed, or null when it failed or there is none. */
  git: Git;
  /** Decode an image file, or null when it is not one. */
  readImage(path: string): Picture | null;
  /** 0 arrow, 1 pointing hand, 2 left-right resize, 3 text. */
  setCursor(kind: number): void;
  /** Folders that were open before, the latest first. */
  recent(): string[];
  /** This folder is now the one the window shows. */
  opened(folder: string): void;
  /** Show a file or folder in the Finder. */
  reveal(path: string): void;
  /** Open an address (http, https, mailto) with whatever the system uses for it. */
  openLink(url: string): void;
  /** The window is about to show another folder: keep session() of this one now. */
  leaving(): void;
  /** What session() gave when this folder was open last, or '' when nothing is remembered. */
  session(folder: string): string;
  /** The user's home folder, shown as ~ in paths. */
  home: string;
}

export const POINTER_MOVE = 0;
export const POINTER_DOWN = 1;
export const POINTER_UP = 2;
export const POINTER_LEAVE = 3;

export const MOD_SHIFT = 1;
export const MOD_CTRL = 2;
export const MOD_ALT = 4;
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
export const CMD_SWITCH_PROJECT = 13;
export const CMD_BACK = 14;
export const CMD_FORWARD = 15;
export const CMD_GO_TO_FILE = 16;
export const CMD_SEARCH = 17;
export const CMD_NEXT_TAB = 18;
export const CMD_PREVIOUS_TAB = 19;
export const CMD_GO_TO_LINE = 20;
export const CMD_TOGGLE_WRAP = 22;
export const CMD_TOGGLE_PREVIEW = 26;
export const CMD_GO_TO_SYMBOL = 27;
export const CMD_FIND_CASE = 28;
export const CMD_FIND_WORD = 29;
export const CMD_GO_TO_NAME = 30;
export const CMD_GO_TO_DEFINITION = 31;
export const CMD_SAVE = 32;
export const CMD_UNDO = 33;
export const CMD_REDO = 34;
export const CMD_CUT = 35;
export const CMD_PASTE = 36;
export const CMD_TOGGLE_CHANGES = 37;
export const CMD_NEXT_CHANGE = 38;
export const CMD_PREVIOUS_CHANGE = 39;

// The faces of a Markdown page (markdown.ts F_*), as fonts of the atlas: body, bold, italic, code, three sizes of heading.
const FONT_MD = 5, FONT_MD_BOLD = 6, FONT_MD_ITALIC = 7, FONT_MD_H1 = 8, FONT_MD_H2 = 9, FONT_MD_H3 = 10;
const FACE_FONT = [FONT_MD, FONT_MD_BOLD, FONT_MD_ITALIC, FONT_CODE, FONT_MD_H1, FONT_MD_H2, FONT_MD_H3];
/** Longer files are shown as source only. */
const PREVIEW_LINES = 60000;

interface Theme {
  side: number; sideHeader: number; code: number; bar: number; strip: number; line: number;
  text: number; dim: number; faint: number; bright: number;
  accent: number; accentHot: number;
  /** Laid over a surface at a low alpha to light it up; also the colour of text that is set back a little. */
  hover: number;
  selection: number; folder: number; folderIcon: number; match: number; bad: number;
  /** Lines put in since the last commit, and lines changed. */
  added: number; changed: number;
  /** How strongly a match of find is marked: the current one, and the others. */
  matchOn: number; matchOff: number;
  /** File icons are coloured for a dark surface; on a light one each is this much of itself. */
  iconTone: number;
  field: number; panel: number; panelEdge: number;
  /** How dark the window gets behind a panel. */
  scrim: number;
  tokens: number[];
}

function tokenColors(text: number, by: Record<number, number>): number[] {
  const out: number[] = [];
  out[0] = text;
  for (const k of Object.keys(by)) out[Number(k)] = by[Number(k)];
  return out;
}

const DARK: Theme = {
  side: 0x161b22, sideHeader: 0x8b949e, code: 0x0d1117, bar: 0x11161d, strip: 0x090c10, line: 0x21262d,
  text: 0xc9d1d9, dim: 0x8b949e, faint: 0x6e7681, bright: 0xf0f6fc,
  accent: 0x2f81f7, accentHot: 0x388bfd,
  hover: 0xb1bac4,
  selection: 0x264f78, folder: 0xd0d7de, folderIcon: 0x8aa4c0, match: 0xe3b341, bad: 0xf85149,
  added: 0x3fb950, changed: 0xd29922,
  field: 0x0d1117, panel: 0x1c2128, panelEdge: 0x363d47,
  scrim: 0.3, matchOn: 0.6, matchOff: 0.22, iconTone: 1,
  tokens: tokenColors(0xc9d1d9, {
    [T_KEYWORD]: 0xff7b72, [T_STRING]: 0xa5d6ff, [T_COMMENT]: 0x8b949e, [T_NUMBER]: 0x79c0ff, [T_TYPE]: 0xffa657,
    [T_FUNCTION]: 0xd2a8ff, [T_CONSTANT]: 0x79c0ff, [T_PUNCT]: 0xc9d1d9, [T_PROPERTY]: 0x7ee787, [T_HEADING]: 0x58a6ff,
    [T_TAG]: 0x7ee787,
  }),
};

const LIGHT: Theme = {
  side: 0xf6f8fa, sideHeader: 0x57606a, code: 0xffffff, bar: 0xffffff, strip: 0xeef1f4, line: 0xd8dee4,
  text: 0x24292f, dim: 0x57606a, faint: 0x6e7781, bright: 0x0d1117,
  accent: 0x0969da, accentHot: 0x0550ae,
  hover: 0x2f363d,
  selection: 0xb6d7ff, folder: 0x32383f, folderIcon: 0x5a84b4, match: 0xf2b200, bad: 0xcf222e,
  added: 0x1a7f37, changed: 0x9a6700,
  field: 0xffffff, panel: 0xffffff, panelEdge: 0xc8d1da,
  scrim: 0.14, matchOn: 0.8, matchOff: 0.36, iconTone: 0.74,
  tokens: tokenColors(0x24292f, {
    [T_KEYWORD]: 0xcf222e, [T_STRING]: 0x0a3069, [T_COMMENT]: 0x6e7781, [T_NUMBER]: 0x0550ae, [T_TYPE]: 0x953800,
    [T_FUNCTION]: 0x8250df, [T_CONSTANT]: 0x0550ae, [T_PUNCT]: 0x24292f, [T_PROPERTY]: 0x116329, [T_HEADING]: 0x0550ae,
    [T_TAG]: 0x116329,
  }),
};

/** The colours in use: the dark or the light set. */
let C: Theme = DARK;

/** A file icon's colour on the surface in use. */
function tone(color: number): number {
  const k = C.iconTone;
  if (k === 1) return color;
  return (Math.round(((color >> 16) & 255) * k) << 16) | (Math.round(((color >> 8) & 255) * k) << 8) | Math.round((color & 255) * k);
}


interface Pos { line: number; col: number }

interface Box { x: number; y: number; w: number; h: number }

/**
 * One open file. The tab that is shown has its scroll position and selection in the App; the others keep theirs here.
 * A tab that is not kept shows whatever file is looked at next; a kept one stays until it is closed.
 */
interface Tab {
  doc: Document;
  scrollX: number;
  scrollY: number;
  /** Where a text file was left: see App.top(). The scroll position in pixels follows from it when the tab is shown. */
  top: number;
  selA: Pos | null;
  selB: Pos | null;
  pictureZoom: number;
  /** Which match of find was the current one; -1 for none. */
  matchAt: number;
  /** What find was looking for then. */
  matchFor: string;
  /** The file has not been read yet: `doc` holds only its path and name. */
  unread?: boolean;
  kept: boolean;
  /** The text was pressed, and takes what is typed: see App.typing. */
  typing?: boolean;
}

/** A key press as an edit of a line of text: the new text, or null when the key is not one that types. */
function typed(text: string, key: string): string | null {
  if (key === 'Backspace') {
    const last = text.charCodeAt(text.length - 1);
    return text.slice(0, text.length > 1 && last >= 0xdc00 && last < 0xe000 ? -2 : -1);
  }
  const ch = key === 'Space' ? ' ' : key;
  return [...ch].length === 1 && ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127 ? text + ch : null;
}

const M_REVEAL = 1;
const M_COPY_PATH = 2;
const M_COPY_RELATIVE = 3;
const M_CLOSE = 4;
const M_CLOSE_OTHERS = 5;
const M_COPY = 6;
const M_SELECT_ALL = 7;
const M_SAVE_CLOSE = 8;
const M_DROP_CLOSE = 9;
const M_WRITE_OVER = 10;
const M_READ_AGAIN = 11;

/** Characters that take two cells in a fixed-width font: CJK, kana, hangul and the full-width forms. */
function isWide(cp: number): boolean {
  return (cp >= 0x1100 && cp < 0x1160) || (cp >= 0x2e80 && cp < 0xa4d0) || (cp >= 0xac00 && cp < 0xd7a4)
    || (cp >= 0xf900 && cp < 0xfb00) || (cp >= 0xfe30 && cp < 0xfe50) || (cp >= 0xff00 && cp < 0xff61)
    || (cp >= 0xffe0 && cp < 0xffe7) || (cp >= 0x20000 && cp < 0x40000);
}

/** One row of the menu under the pointer; id 0 is a dividing line. */
interface MenuItem { label: string; id: number }

const SESSION_TABS = 30;
const HITS_MAX = 300;
const HITS_NEAR = 100;   // this near the end of what was found, the search reads on
const HITS_ALL = 100000;   // and to the end, no more than this
const HITS_A_FILE = 20;
const NAMES_MAX = 300000;
const PALETTE_ROWS = 12;

interface PictureFile { stamp: string; w: number; h: number; picture: Picture | null; seen: number; lost: boolean }

type Drag = null | 'divider' | 'treeBar' | 'codeBarV' | 'codeBarH' | 'hitBar' | 'select' | 'page' | 'tab';

/** True when a listed name is `q` after what it belongs to: Recv.q, Foo::q, Type#q. */
function belongs(name: string, q: string): boolean {
  const at = name.length - q.length;
  if (at < 1 || !name.endsWith(q)) return false;
  const c = name.charCodeAt(at - 1);
  return c === 46 || c === 58 || c === 35;
}

/** The word stands more than once in the line. */
function twice(line: string, word: string): boolean {
  let n = 0;
  for (let at = line.indexOf(word); at >= 0; at = line.indexOf(word, at + 1)) {
    const a = at > 0 ? line.charCodeAt(at - 1) : 32, b = at + word.length < line.length ? line.charCodeAt(at + word.length) : 32;
    const w = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
    if (!w(a) && !w(b) && ++n > 1) return true;
  }
  return false;
}

export class App {
  private readonly scene: Scene;
  private readonly atlas: GlyphAtlas;
  private readonly host: HostApp;
  private readonly side: Layer;
  private readonly codeL: Layer;
  private readonly gutterL: Layer;
  private readonly chrome: Layer;
  private readonly over: Layer;
  private readonly pictureView: PictureView;
  private readonly pagePictures: PicturePool;
  /** The pictures pages show, by path: their size, and their pixels while they were in view lately. */
  private readonly pictureFiles = new Map<string, PictureFile>();
  private readonly pictureList: PictureFile[] = [];
  /** Where the pictures of the page that is set are, by how the page names them. */
  private readonly picturePaths = new Map<string, string>();
  private frames = 0;
  private pictureZoom = 1;

  private w = 1;
  private h = 1;
  private s = 1;
  private zoom = 1;
  /** Long lines are folded to the width of the pane instead of running off it. */
  private wrap = false;
  private readonly map = new WrapMap();

  private readonly tree = new FileTree();
  /** What differs from the last commit. The side shows its files in place of the tree while `changesOn`. */
  private changes = new Changes();
  private changesOn = false;
  private changeRows: TreeNode[] = [];
  /** Where the list that is not shown (the tree, or the changed files) was left. */
  private sideScrollOther = 0;
  private sideCursorOther = -1;
  private hoverChanges = false;
  /** The changed lines of the shown file, and the file and its stamp they were read for. */
  private marks: Mark[] = [];
  private marksOf: Document | null = null;
  private marksStamp = '';
  private doc: Document | null = null;
  private tabs: Tab[] = [];
  private tabAt = -1;
  private tabScroll = 0;
  /** The shown tab changed: bring it into the visible part of the strip. */
  private tabReveal = false;
  private hoverTab = -1;
  private hoverClose = false;
  /** The menu opened with the secondary button: where it is, what it offers, and the file or tab it is about. */
  private menu: null | { x: number; y: number; items: MenuItem[]; path: string; tab: number; closing?: boolean } = null;
  private menuPick = -1;
  /** A line picked out by going to it; -1 for none. */
  private markLine = -1;
  /** The bracket that was pressed and the one that goes with it, while the press is all there is of a selection. */
  private pairA: Pos | null = null;
  private pairB: Pos | null = null;
  private pairAt: Pos | null = null;
  private pairDoc: Document | null = null;
  /** Cells before each of the two on its line, once counted (-1 before that), and the cell width they hold for. */
  private pairCells: number[] = [-1, -1];
  private pairCellW = 0;
  /** Where the view was when the go-to-line field opened, to return to on Escape. */
  private lineFrom = 0;   // as top() gives it
  private lineFromX = 0;
  private sideW = 0;
  private sideVisible = true;
  private treeScroll = 0;
  private treeCursor = -1;
  private scrollX = 0;
  private scrollY = 0;
  private focus: 'tree' | 'code' | 'find' = 'tree';
  private dropping = false;

  private recents: string[] = [];
  /** The list of other projects, opened from the header of the tree. */
  private switcher = false;
  /** Highlighted row of the list on the welcome screen or in the switcher; -1 for none. */
  private pick = -1;
  private hoverHead = false;

  /**
   * The panel for going to a file by name ('files'), searching every file ('search'), going to a line ('line'),
   * to something the file declares ('symbols') or to something any file of the project declares ('names').
   */
  private palette: null | 'files' | 'search' | 'line' | 'symbols' | 'names' = null;
  /** Where a name was asked after, while the project is read for the place that declares it. */
  private defining: { path: string; line: number; member: boolean; self: boolean; hash: boolean } | null = null;
  /** The press that asked: what follows it as the second of two presses is no press of its own. */
  private definePress = 0;
  /** Where the files read so far give the name asked after a value, as a constant or a variable. */
  private given: Named[] = [];
  /** What the file shown declares, listed when the panel for it opened. */
  private syms: Sym[] = [];
  private query = '';
  private hits: Hit[] = [];
  private hitPick = 0;
  private hitScroll = 0;
  /** How far the wheel has turned over the list beyond the last whole row, in pixels. */
  private hitTurn = 0;
  /** The row the list showed from when its bar was taken in hand. */
  private hitHeld = 0;
  /** How long the list was then, and where the pointer last was with the bar in hand. */
  private hitHeldOf = 0;
  private hitHeldY = 0;
  /** Where the bar in hand last put the list: the row it showed from, and that place before rounding to a row. */
  private hitHeldTo = 0;
  private hitHeldExact = 0;
  private index: ProjectFiles | null = null;
  /** How many files of the index the search has read. */
  private scanned = 0;
  private hitsToEnd = false;   // End was pressed in the search: it reads to the end, and the last result is the one chosen
  private hitsCut = false;   // a file held more than is read of one file: the count is of what was read
  private rankedAt = 0;
  /** What the files of the project declare, as far as they have been read: `namedFiles` of the index's files. */
  private named: Named[] = [];
  private namedFiles = 0;
  /** The name the project is being read to go to, for as long as that reading lasts; '' when it is read for the list. */
  private namedFor = '';
  /** How many of them the list was last made from. */
  private namedRanked = 0;

  /** Files that were shown, for going back and forward. A soft entry came from walking the tree with the arrow keys. */
  private history: { path: string; top: number; soft: boolean }[] = [];
  private historyAt = -1;

  private findOpen = false;
  private findQuery = '';
  /** Find tells capitals from small letters; find takes only whole words. */
  private findCase = false;
  private findWord = false;
  /** Which of the two is under the pointer: 1 capitals, 2 whole words, 0 neither. */
  private hoverFind = 0;
  private matches: Pos[] = [];
  private matchIndex = -1;

  private hoverRow = -1;
  private hoverButton = false;
  private mx = -1;
  private my = -1;
  private drag: Drag = null;
  private dragOffset = 0;
  /** A tab in hand: where the press was, and whether the pointer has gone far enough from there to carry it. */
  private dragFrom = 0;
  private carrying = false;
  /** The strip moved under the tab in hand and can move further: it goes on by itself while the pointer rests at its end. */
  private carryOn = false;
  /** Text the input method is still composing, shown after the field's text; and the field it belongs to. */
  private compose = '';
  private composeIn = '';
  /** Where the caret of the field that takes text was drawn in this frame. */
  private caret: Box | null = null;
  private caretIn = '';
  /** Markdown files are shown as pages. The page of the shown file, what it was set from, and the link under the pointer. */
  private preview = false;
  private page: Page | null = null;
  private pageBlocks: Block[] = [];
  /** The runs of the page that show a source line as it is written, by line. */
  private pageLines = new Map<number, Run[]>();
  private pageFaces: Faces | null = null;
  /** What is selected on the page: from where the press was to where the pointer is. */
  private pageA: Spot | null = null;
  private pageB: Spot | null = null;
  /** The link under a press, followed when the press is let go where it was. */
  private pressLink = '';
  /** Where the press was, and whether the pointer has left it: a hand is not still, and a press is not a drag. */
  private pressX = 0;
  private pressY = 0;
  private pressMoved = false;
  private pageOf: Document | null = null;
  private pageKey = '';
  private hoverLink = '';
  private hoverEye = false;
  private selA: Pos | null = null;
  private selB: Pos | null = null;
  /** How far from the left the caret wants to be while it goes up and down through lines of other lengths; -1 for where it is. */
  private goal = -1;
  /** The text has been pressed (or a change of it taken back): keys go into it. Before that, and after Escape, they move the view. */
  private typing = false;
  /** How far right the caret is, in pixels of the text: the text can be moved that far, however its lines count. */
  private wide = 0;
  /** What is selected was taken out for what the input method composes, and comes back if that is given up. */
  private composeCut = false;
  /** What the input method is composing in the text stands in the text itself meanwhile: where, how long, and in which file. */
  private composeAt: Pos | null = null;
  private composeLen = 0;
  private composeDoc: Document | null = null;

  // Layout, recomputed in layout()
  private rowH = 0;
  private headH = 0;
  private tabH = 0;
  private barH = 0;
  private lineH = 0;
  private cell = 1;
  private gutterW = 0;
  private codeX = 0;
  private codeTop = 0;
  private scrollbar = 0;

  constructor(scene: Scene, atlas: GlyphAtlas, host: HostApp, w: number, h: number, scale: number) {
    this.scene = scene;
    this.atlas = atlas;
    this.host = host;
    this.side = new Layer(scene, atlas, 0);
    this.codeL = new Layer(scene, atlas, 1);
    this.gutterL = new Layer(scene, atlas, 2);
    this.chrome = new Layer(scene, atlas, 3);
    this.over = new Layer(scene, atlas, 4);
    this.recents = host.recent();
    this.pictureView = new PictureView(scene, this.codeL);
    this.pagePictures = new PicturePool(scene, this.codeL);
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
    this.atlas.iconSize = this.px(16);
    this.atlas.setFont(FONT_UI, 1, this.px(13));
    this.atlas.setFont(FONT_UI_BOLD, 2, this.px(11));
    this.atlas.setFont(FONT_CODE, 0, Math.round(13 * this.zoom * this.s));
    const z = this.zoom * this.s;
    this.atlas.setFont(FONT_MD, 1, Math.round(15 * z));
    this.atlas.setFont(FONT_MD_BOLD, 2, Math.round(15 * z));
    this.atlas.setFont(FONT_MD_ITALIC, 4, Math.round(15 * z));
    this.atlas.setFont(FONT_MD_H1, 2, Math.round(26 * z));
    this.atlas.setFont(FONT_MD_H2, 2, Math.round(20 * z));
    this.atlas.setFont(FONT_MD_H3, 2, Math.round(17 * z));
    this.pageKey = '';
  }

  resize(w: number, h: number, scale: number): void {
    const ratio = scale / this.s;
    this.w = w;
    this.h = h;
    if (ratio !== 1) {
      this.s = scale;
      this.hitTurn *= ratio;
      this.sideW = Math.round(this.sideW * ratio);
      this.scrollX = Math.round(this.scrollX * ratio);
      if (!this.doc || !this.doc.isText) this.scrollY = Math.round(this.scrollY * ratio);   // text is kept on its line by layout()
      this.treeScroll = Math.round(this.treeScroll * ratio);
      this.tabScroll = Math.round(this.tabScroll * ratio);
      this.scaleTabs(ratio);
      this.lineFromX = Math.round(this.lineFromX * ratio);
      this.applyFonts();
    }
  }

  /** Whether Markdown files are shown as pages (the choice), and whether the shown file is one now. */
  get previewOn(): boolean {
    return this.preview;
  }
  private get previewing(): boolean {
    const doc = this.doc;
    return this.preview && !!doc && doc.isText && doc.language.mode === 'markdown' && doc.lines.length <= PREVIEW_LINES;
  }
  private get canPreview(): boolean {
    const doc = this.doc;
    return !!doc && doc.isText && doc.language.mode === 'markdown' && doc.lines.length <= PREVIEW_LINES;
  }

  /** The page and the source show the same place in the file. */
  setPreview(on: boolean): void {
    if (on === this.preview) return;
    this.layout();
    const top = this.top();
    this.preview = on;
    this.markLine = -1;
    this.hoverLink = '';
    this.scrollX = 0;   // a page and its source do not share a place sideways
    this.layout();
    if (this.doc && this.doc.isText) this.scrollY = this.yOfTop(top);
    this.clampScroll();
  }

  /** Whether long lines are folded to the width of the pane. */
  get wrapping(): boolean {
    return this.wrap;
  }

  /** How find matches: 1 when capitals count, 2 when only whole words do, 3 for both. */
  get findOptions(): number {
    return (this.findCase ? 1 : 0) + (this.findWord ? 2 : 0);
  }

  /** What find looks for and how: a tab's current match holds only while this stays the same. */
  private findKey(): string {
    return String(this.findOptions) + this.findQuery;
  }

  setWrap(on: boolean): void {
    this.wrap = on;
    if (on) {
      if (this.doc && this.doc.isText) this.scrollX = 0;
      for (const t of this.tabs) if (!t.doc.picture) t.scrollX = 0;
    }
    this.layout();
  }

  /** Draw with the dark or the light colours. */
  setTheme(dark: boolean): void {
    C = dark ? DARK : LIGHT;
    // What shows where two panes meet, and while the window grows, is the scene's own background.
    const camera = this.scene.cameras ? this.scene.cameras.main : null;
    if (camera) camera.setBackgroundColor(C.code);
  }

  // ---- opening things ------------------------------------------------------------------------------------------

  openPath(path: string): void {
    let clean = path;
    while (clean.length > 1 && clean.endsWith('/')) clean = clean.slice(0, -1);
    // Another folder takes the place of this one and of its tabs: not while one of them has changes that are not saved.
    if ((isDirectory(clean) || !this.tree.root || !clean.startsWith(this.tree.root.path + '/')) && !this.mayLeave()) return;
    this.switcher = false;
    this.menu = null;
    if (this.inPlace()) this.lineBack();
    if (this.palette || this.switcher) this.hoverFind = 0;   // the pointer was over the panel that goes, not over the bar
    this.palette = null;
    this.named = [];
    this.defining = null;
    this.pick = -1;
    this.hoverHead = false;
    if (isDirectory(clean)) {
      this.host.leaving();
      this.tree.open(clean);
      this.dropChanges();
      this.history = [];
      this.historyAt = -1;
      this.index = null;
      this.host.opened(clean);
      this.recents = this.host.recent();
      this.dropTabs();
      this.treeScroll = 0;
      this.treeCursor = -1;
      this.selA = this.selB = null;
      this.updateTitle();
      if (this.restore(this.host.session(clean))) return;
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
    let joins = false;
    if (!this.tree.root || !clean.startsWith(this.tree.root.path + '/')) {
      this.host.leaving();
      this.tree.open(folder);
      this.dropChanges();
      this.dropTabs();
      this.treeScroll = 0;
      this.history = [];
      this.historyAt = -1;
      this.index = null;
      this.host.opened(folder);
      this.recents = this.host.recent();
      joins = this.restore(this.host.session(folder));   // the file then joins the tabs the folder had
    }
    this.openFile(clean, 0, true, joins);
    this.showInTree(clean);
  }

  /**
   * Show a file: in its own tab when it has one, else in the tab that is not kept, else in a new tab.
   * `visit` says how it enters the history: 0 as a new entry, 1 as a soft one, 2 not at all. `keep` makes its tab stay.
   */
  private openFile(path: string, visit = 0, keep = false, beside = false): void {
    // With nothing shown the history stands past its end; the file closed last, opened again, is that same entry.
    const past = this.history.length;
    if (visit !== 2 && past > 0 && this.historyAt === past && this.history[past - 1].path === path) this.historyAt--;
    const now = this.history[this.historyAt];
    if (now && this.doc && visit !== 2) now.top = this.top();
    if (visit === 0 && now && now.path === path) now.soft = false;
    if (visit !== 2 && !(now && now.path === path)) {
      this.history.length = Math.min(this.history.length, this.historyAt + 1);
      if (visit === 1 && now && now.soft) { now.path = path; now.top = 0; }
      else {
        this.history.push({ path, top: 0, soft: visit === 1 });
        if (this.history.length > 100) this.history.shift();
        this.historyAt = this.history.length - 1;
      }
    }
    this.stash();
    let at = this.tabs.findIndex((t) => t.doc.path === path);
    if (at >= 0) {
      if (keep) this.tabs[at].kept = true;
    } else {
      const tab: Tab = { doc: this.read(path), scrollX: 0, scrollY: 0, top: 0, selA: null, selB: null, pictureZoom: 1, matchAt: -1, matchFor: '', kept: keep };
      at = beside ? -1 : this.tabs.findIndex((t) => !t.kept);   // `beside` leaves the tab that is not kept alone
      if (at >= 0) this.tabs[at] = tab;
      else {
        at = this.tabAt + 1;
        this.tabs.splice(at, 0, tab);
      }
    }
    this.show(at);
  }

  // ---- remembering the tabs of a project ----------------------------------------------------------------------------

  /** The folder the session belongs to, or '' when none is open. */
  get sessionFolder(): string {
    return this.tree.root ? this.tree.root.path : '';
  }

  /**
   * The open tabs as text, for the host to keep per folder: the index of the shown tab, then a line per tab with
   * whether it is kept, its top line, and its path.
   */
  session(): string {
    const n = this.tabs.length;
    const from = Math.max(0, Math.min(this.tabAt - (SESSION_TABS >> 1), n - SESSION_TABS));
    const out: string[] = ['-1'];
    for (let i = from; i < n && out.length <= SESSION_TABS; i++) {
      const t = this.tabs[i];
      if (t.doc.path.includes('\n') || t.doc.path.includes('\t')) continue;   // such a name does not fit a line
      if (i === this.tabAt) out[0] = String(out.length - 1);
      const top = i === this.tabAt ? this.top() : t.top;
      out.push(`${t.kept ? 1 : 0}\t${t.doc.picture ? 0 : Math.floor(top * 1e6) / 1e6}\t${t.doc.path}`);
    }
    return out.join('\n');
  }

  /** Open the tabs session() described, those whose files are still in this project. False when there are none. */
  private restore(text: string): boolean {
    const root = this.tree.root;
    if (!root || text.length === 0) return false;
    this.layout();
    const lines = text.split('\n');
    const want = Number(lines[0]);
    let at = -1;
    const tabs: Tab[] = [];
    for (let i = 1; i < lines.length && tabs.length < SESSION_TABS; i++) {
      // Only the path is taken now: the file is read when its tab is first shown.
      const parts = lines[i].split('\t');
      if (parts.length !== 3) continue;
      const path = parts[2];
      if (!path.startsWith(root.path + '/') || stampOf(path) === '' || tabs.some((t) => t.doc.path === path)) continue;
      // Only one tab can be the one that is not kept.
      const kept = parts[0] !== '0' || tabs.some((t) => !t.kept);
      const top = Math.max(0, Number(parts[1]) || 0);
      if (i - 1 === want) at = tabs.length;
      const doc = new Document();
      doc.path = path;
      doc.name = path.slice(path.lastIndexOf('/') + 1);
      tabs.push({ doc, unread: true, scrollX: 0, scrollY: 0, top, selA: null, selB: null, pictureZoom: 1, matchAt: -1, matchFor: '', kept });
    }
    if (tabs.length === 0) return false;
    this.tabs = tabs;
    this.show(at >= 0 ? at : 0);
    this.clampScroll();
    const doc = this.tabs[this.tabAt].doc;
    this.history = [{ path: doc.path, top: this.top(), soft: false }];
    this.historyAt = 0;
    this.showInTree(doc.path);
    return true;
  }

  // ---- the menu under the pointer --------------------------------------------------------------------------------------

  /** Open the menu for what is at a point; nothing happens where there is nothing to offer. */
  private openMenu(x: number, y: number): void {
    const root = this.tree.root;
    if (!root) return;
    const about: MenuItem[] = [
      { label: '拷贝路径', id: M_COPY_PATH }, { label: '拷贝相对路径', id: M_COPY_RELATIVE },
      { label: '', id: 0 }, { label: '在访达中显示', id: M_REVEAL },
    ];
    let items: MenuItem[] = [];
    let path = '';
    const tab = this.overDivider(x) ? -1 : this.tabHit(x, y).index;
    const row = this.rowAt(x, y);
    if (tab >= 0) {
      path = this.tabs[tab].doc.path;
      items = [{ label: '关闭', id: M_CLOSE }];
      if (this.tabs.length > 1) items.push({ label: '关闭其他', id: M_CLOSE_OTHERS });
      items.push({ label: '', id: 0 }, ...about);
    } else if (row >= 0) {
      path = this.rows[row].path;
      items = about;
    } else if (this.doc && x >= this.codeX && y >= this.tabH) {
      path = this.doc.path;
      if (this.doc.isText && y >= this.codeTop) {
        if (this.selection() || this.pageSelection()) items.push({ label: '拷贝', id: M_COPY });
        items.push({ label: '全选', id: M_SELECT_ALL }, { label: '', id: 0 });
      }
      items.push(...about);
    } else return;
    this.menu = { x, y, items, path, tab };
    this.menuPick = -1;
    this.hoverRow = row;
    this.host.setCursor(0);
  }

  private closeMenu(): void {
    if (!this.menu) return;
    this.menu = null;
    this.rehover();
  }

  /** Where the menu is drawn: at the pointer, moved in from the window's edges. */
  private menuBox(): Box & { rowH: number; gapH: number; pad: number } {
    const m = this.menu!;
    const L = this.over;
    const rowH = this.px(28), gapH = this.px(9), pad = this.px(5);
    let w = 0, h = pad * 2;
    for (const it of m.items) {
      if (it.id === 0) h += gapH;
      else { h += rowH; w = Math.max(w, L.measure(FONT_UI, it.label)); }
    }
    w = Math.ceil(w) + this.px(48) + pad * 2;
    const edge = this.px(6);
    // Below and to the right of the pointer; where it does not fit there, above or to the left, so that no row is
    // under the pointer before it moves.
    const x = m.x + w + edge <= this.w ? m.x + 1 : m.x - w - 1;
    const y = m.y + h + edge <= this.h ? m.y + 1 : m.y - h - 1;
    return { x: Math.max(edge, x), y: Math.max(edge, y), w, h, rowH, gapH, pad };
  }

  /** Index of the menu's row under a point; -1 on a dividing line or outside. */
  private menuItemAt(x: number, y: number): number {
    const m = this.menu;
    if (!m) return -1;
    const b = this.menuBox();
    if (x < b.x || x >= b.x + b.w) return -1;
    let top = b.y + b.pad;
    for (let i = 0; i < m.items.length; i++) {
      const h = m.items[i].id === 0 ? b.gapH : b.rowH;
      if (y >= top && y < top + h) return m.items[i].id === 0 ? -1 : i;
      top += h;
    }
    return -1;
  }

  private drawMenu(): void {
    const m = this.menu!;
    const L = this.over;
    const b = this.menuBox();
    L.rect(b.x - 1, b.y - 1, b.w + 2, b.h + 2, C.panelEdge, 1, this.px(9));
    L.rect(b.x, b.y, b.w, b.h, C.panel, 1, this.px(8));
    let y = b.y + b.pad;
    for (let i = 0; i < m.items.length; i++) {
      const it = m.items[i];
      if (it.id === 0) {
        L.rect(b.x, y + Math.floor(b.gapH / 2), b.w, 1, C.panelEdge);
        y += b.gapH;
        continue;
      }
      if (i === this.menuPick) L.rect(b.x + b.pad, y, b.w - b.pad * 2, b.rowH, C.accent, 1, this.px(5));
      L.text(FONT_UI, it.label, b.x + b.pad + this.px(12), this.uiTop(y, b.rowH, FONT_UI), i === this.menuPick ? 0xffffff : C.text);
      y += b.rowH;
    }
  }

  /** Move the menu's highlight to the next (1) or previous (-1) row that can be chosen. */
  private stepMenu(dir: number): void {
    const m = this.menu;
    if (!m) return;
    const n = m.items.length;
    let i = this.menuPick < 0 ? (dir > 0 ? -1 : n) : this.menuPick;
    for (let k = 0; k < n; k++) {
      i = (i + dir + n) % n;
      if (m.items[i].id !== 0) { this.menuPick = i; return; }
    }
  }

  private runMenu(index: number): void {
    const m = this.menu;
    if (!m) return;
    const it = m.items[index];
    this.closeMenu();
    if (!it) return;
    const root = this.tree.root;
    if (it.id === M_REVEAL) this.host.reveal(m.path);
    else if (it.id === M_COPY_PATH) this.host.copy(m.path);
    else if (it.id === M_COPY_RELATIVE) {
      this.host.copy(root && m.path.startsWith(root.path + '/') ? m.path.slice(root.path.length + 1) : m.path);
    } else if (it.id === M_COPY) this.command(CMD_COPY);
    else if (it.id === M_SELECT_ALL) this.command(CMD_SELECT_ALL);
    else if (it.id === M_WRITE_OVER || it.id === M_READ_AGAIN) {
      const t = this.tabs[m.tab];
      if (!t || t.doc.path !== m.path || m.tab !== this.tabAt) return;
      if (it.id === M_WRITE_OVER) {
        if (t.doc.save() && m.closing) this.closeTab(m.tab, true);   // it was asked about on the way to closing
      } else {
        // Only a file that is there, and is another than the one read, is read in place of the changes.
        const stamp = stampOf(t.doc.path);
        if (stamp !== '' && stamp !== t.doc.stamp) {
          t.doc.forget();
          this.poll();
        } else t.doc.behind = false;
      }
      this.layout();
      this.hoverTabAt(this.mx, this.my);
    } else if (it.id === M_SAVE_CLOSE || it.id === M_DROP_CLOSE) {
      const t = this.tabs[m.tab];
      if (!t || t.doc.path !== m.path) return;
      if (it.id === M_SAVE_CLOSE) {
        const stamp = stampOf(t.doc.path);
        if (stamp !== '' && stamp !== t.doc.stamp) {   // written by something else meanwhile: that is asked about first
          t.doc.behind = true;
          this.askAbout(m.tab, true, true);
          return;
        }
        if (!t.doc.save()) return;
      }
      this.closeTab(m.tab, true);
      this.layout();
      this.hoverTabAt(this.mx, this.my);
    } else if (it.id === M_CLOSE) {
      this.closeTab(m.tab);
      this.layout();
      this.hoverTabAt(this.mx, this.my);
    } else if (it.id === M_CLOSE_OTHERS) {
      const keep = this.tabs[m.tab];
      if (!keep) return;
      const changed = this.tabs.findIndex((t) => t !== keep && t.doc.dirty);
      if (changed >= 0) {
        this.askAbout(changed);
        return;
      }
      this.stash();
      this.tabs = [keep];
      this.tabAt = -1;
      this.tabScroll = 0;
      this.openFile(keep.doc.path);
      this.showInTree(keep.doc.path);
    }
  }

  private read(path: string): Document {
    return Document.open(path, (p) => this.host.readImage(p));
  }

  private dropPair(): void {
    this.pairA = this.pairB = this.pairAt = null;
    this.pairDoc = null;
    this.pairCells = [-1, -1];
  }

  /** The mark on one of the two brackets. A line that is not folded can be very long: its cells are counted once. */
  private markBracket(which: number, p: Pos, line: string, rows: Rows, r0: number, r1: number, y0: number, originX: number): void {
    if (rows.starts.length > 1) {
      this.band(line, rows, p.col, p.col + 1, false, r0, r1, y0, originX, 1, C.accent, 0.4, this.px(3));
      return;
    }
    if (this.pairCellW !== this.cell) {
      this.pairCells = [-1, -1];
      this.pairCellW = this.cell;
    }
    if (this.pairCells[which] < 0) this.pairCells[which] = this.cellsTo(line, p.col);
    this.codeL.rect(originX + this.pairCells[which] * this.cell, y0 + 1, this.cell, this.lineH - 2, C.accent, 0.4, this.px(3));
  }

  /** Put the shown tab's view away with it. */
  private stash(): void {
    this.dropCompose();
    this.dropPair();   // the mark of a bracket does not outlast leaving the file
    const t = this.tabs[this.tabAt];
    if (!t) return;
    t.scrollX = this.scrollX;
    t.scrollY = this.scrollY;
    t.top = this.top();
    t.selA = this.selA;
    t.selB = this.selB;
    t.typing = this.typing;
    t.pictureZoom = this.pictureZoom;
    t.matchAt = this.matchIndex;
    t.matchFor = this.findKey();
  }

  /** Bring a tab to the front, as it was left; its file is read again when it changed meanwhile. */
  private show(at: number): void {
    const t = this.tabs[at];
    this.tabAt = at;
    const stamp = stampOf(t.doc.path);
    if (t.unread) {
      t.unread = false;
      t.doc = this.read(t.doc.path);
    } else if (stamp !== '' && stamp !== t.doc.stamp && !t.doc.dirty) {
      t.doc = this.read(t.doc.path);
      t.selA = t.selB = null;
      t.typing = false;
      t.matchAt = -1;
    }
    this.doc = t.doc;
    this.scrollX = t.scrollX;
    this.scrollY = t.scrollY;
    this.selA = t.selA;
    this.selB = t.selB;
    this.typing = !!t.typing && !!t.selB;
    this.wide = 0;
    this.pictureZoom = t.pictureZoom;
    this.markLine = -1;
    this.goal = -1;
    this.drag = null;
    this.tabReveal = true;
    this.updateTitle();
    if (this.doc.isText) {
      this.search(false);
      if (t.matchFor === this.findKey() && t.matchAt < this.matches.length) this.matchIndex = t.matchAt;
    } else {
      // Find waits, out of sight, for the next tab with text.
      this.matches = [];
      this.matchIndex = -1;
      if (this.focus === 'find') this.focus = 'code';
    }
    this.layout();
    if (this.doc.isText) {
      // Text comes back at the line it was left on, however the rows fall now.
      this.scrollY = this.yOfTop(t.top);
      this.clampScroll();
    }
    this.hoverTabAt(this.mx, this.my);
  }

  /** Everything, or only text, became `ratio` times as large: the tabs that are not shown stay where they were left. */
  private scaleTabs(ratio: number, textOnly = false): void {
    for (let i = 0; i < this.tabs.length; i++) {
      if (i === this.tabAt || (textOnly && this.tabs[i].doc.picture)) continue;
      this.tabs[i].scrollX = Math.round(this.tabs[i].scrollX * ratio);
      this.tabs[i].scrollY = Math.round(this.tabs[i].scrollY * ratio);
    }
  }

  private dropTabs(): void {
    this.tabs = [];
    this.tabAt = -1;
    this.tabScroll = 0;
    this.hoverTab = -1;
    this.doc = null;
    this.markLine = -1;
  }

  /** The tab to the right (1) or left (-1) of the shown one, around the ends. */
  private stepTab(dir: number): void {
    const n = this.tabs.length;
    if (n < 2) return;
    this.switchTab((this.tabAt + dir + n) % n);
  }

  private switchTab(at: number): void {
    const t = this.tabs[at];
    if (!t || at === this.tabAt) return;
    this.openFile(t.doc.path);
    this.showInTree(t.doc.path);
    if (this.focus === 'tree') this.focus = 'code';
  }

  /**
   * Close a tab (the shown one unless told otherwise); the one that takes its place is shown.
   * False when there was nothing to close.
   */
  closeTab(at = this.tabAt, anyway = false): boolean {
    if (this.menu) {
      this.closeMenu();
      return true;
    }
    if (this.palette || this.switcher) {
      this.closePalette();
      this.closeSwitcher();
      return true;
    }
    if (at < 0 || at >= this.tabs.length) return false;
    if (!anyway && this.tabs[at].doc.dirty) {
      this.askAbout(at);
      return true;
    }
    const shown = at === this.tabAt;
    if (shown) this.stash();
    this.tabs.splice(at, 1);
    if (!shown) {
      if (at < this.tabAt) this.tabAt--;
      this.layout();
      this.hoverTabAt(this.mx, this.my);
      return true;
    }
    this.tabAt = -1;
    const next = this.tabs[Math.min(at, this.tabs.length - 1)];
    if (next) {
      this.openFile(next.doc.path);
      this.showInTree(next.doc.path);
    } else {
      // Nothing is shown now: the history stands just past the file that was closed, so Back reopens it.
      const now = this.history[this.historyAt];
      if (now) {
        now.top = this.top();
        now.soft = false;
        this.history.length = this.historyAt + 1;
        this.historyAt++;
      }
      this.doc = null;
      this.selA = this.selB = null;
      this.markLine = -1;
      this.drag = null;
      this.hoverTab = -1;
      this.closeFind();
      this.focus = 'tree';
      this.updateTitle();
    }
    return true;
  }

  /** Bring the row of a file into view in the side, and put the cursor on it. */
  private showInTree(path: string): void {
    const inTree = this.tree.reveal(path);
    if (this.changesOn) this.sideCursorOther = inTree;
    const row = this.changesOn ? this.changeRows.findIndex((r) => r.path === path) : inTree;
    if (row >= 0) {
      this.treeCursor = row;
      this.revealTreeRow(row);
    }
  }

  // ---- what differs from the last commit ------------------------------------------------------------------------

  /** The rows of the side: the tree's, or the changed files. */
  private get rows(): TreeNode[] {
    return this.changesOn ? this.changeRows : this.tree.rows;
  }

  private dropChanges(): void {
    this.changes = new Changes();
    this.changeRows = [];
    this.changesOn = false;
    this.sideScrollOther = 0;
    this.sideCursorOther = -1;
    this.marks = [];
    this.marksOf = null;
  }

  /**
   * Read again what differs from the last commit, when it is time to (or, with `now`, at once): every two seconds,
   * and less often when reading takes long. True when it is not what it was.
   */
  private readChanges(now = false): boolean {
    const root = this.tree.root;
    if (!root) return false;
    const c = this.changes;
    // A folder git does not know is asked about less often.
    if (!now && Date.now() - c.readAt < Math.max(c.known ? 2000 : 10000, c.took * 20)) return false;
    if (!c.read(this.host.git, root.path)) return false;
    const at = this.changesOn ? this.changeRows[this.treeCursor] : undefined;
    this.changeRows = c.list.map((f) => ({ name: f.rel.slice(f.rel.lastIndexOf('/') + 1), path: f.path, dir: false, depth: 0, open: false, children: null, stamp: '' }));
    if (this.changesOn) {
      this.treeCursor = at ? this.changeRows.findIndex((r) => r.path === at.path) : -1;
      this.hoverRow = -1;
    }
    this.marksOf = null;   // the lines of the shown file are read again
    return true;
  }

  /** The side shows the changed files (true) or the tree. */
  private showChanges(on: boolean): void {
    if (on === this.changesOn) return;
    if (on) {
      this.readChanges(this.changes.readAt === 0);   // read lately, it is as it is
      if (!this.changes.known) return;
    }
    const scroll = this.treeScroll, cursor = this.treeCursor;
    this.treeScroll = this.sideScrollOther;
    this.treeCursor = this.sideCursorOther;
    this.sideScrollOther = scroll;
    this.sideCursorOther = cursor;
    this.changesOn = on;
    this.hoverRow = -1;
    const doc = this.doc;
    const row = doc ? this.rows.findIndex((r) => r.path === doc.path) : -1;
    if (row >= 0) this.treeCursor = row;
    this.layout();
    if (row >= 0) this.revealTreeRow(row);
  }

  /** The changed lines of the shown file, read when the file or what is known of the changes is another. */
  private marksNow(): Mark[] {
    const doc = this.doc, root = this.tree.root;
    if (!doc || !root || !doc.isText) return [];
    if (this.marksOf !== doc || this.marksStamp !== doc.stamp) {
      this.marks = this.changes.marks(this.host.git, root.path, doc.path, doc.lines.length);
      this.marksOf = doc;
      this.marksStamp = doc.stamp;
    }
    return this.marks;
  }

  /**
   * Go to the next (1) or previous (-1) place where the shown file differs from the last commit; past the last
   * one, to the first of the next changed file. `whole` starts from the end of the file instead of from where it is shown.
   */
  private stepChange(dir: number, whole = false): void {
    const doc = this.doc;
    if (!doc || doc.dirty) return;   // the lines are known of the text on disk, which this is not
    const marks = this.marksNow();
    const last = doc.isText ? doc.lines.length - 1 : 0;
    const here = whole ? (dir > 0 ? -1 : last + 1) : this.markLine >= 0 ? this.markLine : this.typing && this.selB ? this.selB.line : Math.floor(this.top());
    let to = -1;
    for (let k = dir > 0 ? 0 : marks.length - 1; k >= 0 && k < marks.length; k += dir) {
      const line = Math.min(marks[k].from, last);
      if (dir > 0 ? line > here : line < here) { to = line; break; }
    }
    if (to >= 0) {
      this.showLine(to + 1);
      this.arrive(to);
      return;
    }
    if (whole) return;
    const files = this.changes.list.filter((f) => f.status !== GONE);
    const next = files[files.findIndex((f) => f.path === doc.path) + dir];
    if (!next || (dir < 0 && !files.some((f) => f.path === doc.path))) return;
    this.openFile(next.path);
    this.showInTree(next.path);
    if (this.focus === 'tree') this.focus = 'code';
    this.stepChange(dir, true);
  }

  /** The button in the header of the side that turns the list of changed files on and off; null in a folder git does not know. */
  private changesBox(): Box | null {
    if ((!this.changes.known && !this.changesOn) || !this.tree.root) return null;   // while the list is shown, so is the way back
    const n = this.changes.list.length;
    const w = this.px(30) + (n > 0 ? this.side.measure(FONT_UI, String(n)) + this.px(6) : 0);
    return { x: this.sideW - this.px(6) - w, y: this.px(5), w, h: this.headH - this.px(10) };
  }

  /** Back (-1) or forward (1) through the files that were shown, to where each was left. */
  private travel(dir: number): void {
    const to = this.history[this.historyAt + dir];
    if (!to) return;
    const now = this.history[this.historyAt];
    if (now && this.doc) now.top = this.top();
    this.historyAt += dir;
    to.soft = false;
    const top = to.top;
    // The file shown already, at another place of it: its tab is where it is now, not where it was left.
    const tabbed = this.tabs.some((t) => t.doc.path === to.path) && !(now && this.doc && now.path === to.path && this.doc.path === to.path);
    this.openFile(to.path, 2);
    if (!tabbed) {
      // A file with a tab comes back as its tab was left; one without, where the history last saw it.
      this.layout();
      this.scrollY = this.yOfTop(top);
      this.clampScroll();
    }
    this.showInTree(to.path);
  }

  /**
   * Compare what is shown with the disk, and take over what changed: the open file and the listed folders.
   * The host calls this about once a second; true means there is something new to draw.
   */
  poll(): boolean {
    const at = this.tree.rows[this.changesOn ? this.sideCursorOther : this.treeCursor];
    let listed = this.tree.refresh();
    if (listed) {
      const row = at ? this.tree.rows.findIndex((r) => r.path === at.path) : -1;
      if (this.changesOn) this.sideCursorOther = row;
      else {
        this.treeCursor = row;
        this.hoverRow = -1;
      }
    }
    if (this.readChanges()) listed = true;
    const doc = this.doc;
    if (!doc) return listed;
    const stamp = stampOf(doc.path);
    if (stamp === '' || stamp === doc.stamp) {   // a file that is gone stays as it was read
      if (!doc.behind) return listed;
      doc.behind = false;   // the file is again the one that was read
      return true;
    }
    if (doc.dirty) {
      // One with changes of its own stays as it is here; its tab shows that the file is another now.
      const was = doc.behind;
      doc.behind = true;
      return listed || !was;
    }
    this.dropCompose();
    this.typing = false;
    this.wide = 0;
    const x = this.scrollX, y = this.scrollY;
    const was = this.matches[this.matchIndex];
    this.doc = this.read(doc.path);
    if (this.menu && this.menu.path === doc.path) this.closeMenu();
    if (this.tabs[this.tabAt]) this.tabs[this.tabAt].doc = this.doc;
    this.selA = this.selB = null;
    const marked = this.markLine;
    if (!this.doc.isText || this.markLine >= this.doc.lines.length) this.markLine = -1;
    if (this.inPlace() && !this.doc.isText) this.palette = null;
    if (this.drag === 'select') this.drag = null;
    if (doc.isText && !this.doc.isText) this.closeFind();
    this.search(false);
    if (was) {
      // Stay on the match that was current, or the next one after where it was.
      const at = this.matches.findIndex((m) => m.line > was.line || (m.line === was.line && m.col >= was.col));
      this.matchIndex = at >= 0 ? at : this.matches.length - 1;
    }
    this.layout();
    this.scrollX = x;
    this.scrollY = y;
    this.clampScroll();
    if (this.palette === 'symbols') this.relistSymbols(this.doc, marked);
    return true;
  }

  /** True while the palette still has files to list or read: the host keeps drawing frames until it is false. */
  get busy(): boolean {
    if (this.held && this.carryOn) return true;   // the strip is moving under the tab in hand
    return !!this.palette && !!this.index && (!this.index.done || this.searching() || this.naming());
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
    const exact = this.findCase, whole = this.findWord;
    const q = exact ? this.findQuery : fold(this.findQuery);
    if (!this.findOpen || !doc || !doc.isText || q.length === 0) return;
    const n = q.length;
    // A whole word: where the text sought starts or ends with a letter, no letter stands against it there.
    const wordStart = whole && wordGoesOn(q, 0), wordEnd = whole && wordGoesOn(q, n - 1);
    for (let i = 0; i < doc.lines.length && this.matches.length < 20000; i++) {
      const line = exact ? doc.lines[i] : fold(doc.lines[i]);
      let at = line.indexOf(q);
      while (at >= 0 && this.matches.length < 20000) {
        if ((wordStart && at > 0 && wordGoesOn(line, at - 1)) || (wordEnd && at + n < line.length && wordGoesOn(line, at + n))) {
          at = line.indexOf(q, at + 1);
          continue;
        }
        this.matches.push({ line: i, col: at });
        at = line.indexOf(q, at + n);
      }
    }
    if (jump && this.matches.length > 0) {
      // Start from the first match at or below the top of the view, so typing does not throw the reader far away.
      // (By row: a folded line can be taller than the pane, with its start far above it.)
      const top = Math.ceil(this.scrollY / (this.lineH || 1));   // the first row that is wholly in view
      const map = this.map;
      const paged = this.previewing && !!this.page;
      let lo = 0, hi = this.matches.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const m = this.matches[mid];
        // On a page: by where the match is set, which a line number alone does not tell within a paragraph.
        if (paged ? this.matchBox(m).y < this.scrollY : map.firstRow(m.line) + rowOfCol(map.rowsIn(m.line), m.col) < top) lo = mid + 1; else hi = mid;
      }
      const at = lo < this.matches.length ? lo : -1;
      this.showMatch(at >= 0 ? at : 0);
    }
  }

  /** Where a match is on the page: the run that holds its first character, or just its line when the page leaves it out. */
  private matchBox(m: { line: number; col: number }): { y: number; h: number } {
    const runs = this.pageLines.get(m.line);
    if (runs) {
      for (const r of runs) if (r.col <= m.col && m.col < r.col + r.text.length) return { y: r.y, h: r.h };
    }
    return { y: this.page ? Math.round(yOfLine(this.page, m.line)) : 0, h: this.lineH };
  }

  private showMatch(index: number): void {
    const n = this.matches.length;
    if (n === 0 || !this.doc) return;
    this.matchIndex = ((index % n) + n) % n;
    const m = this.matches[this.matchIndex];
    this.layout();
    if (this.previewing && this.page) {
      // On a page the match is in the run that holds its first character; text the page leaves out has only its line.
      const { y, h } = this.matchBox(m);
      if (y < this.scrollY || y + h > this.scrollY + this.codeViewH()) this.scrollY = y - Math.round(this.codeViewH() / 3);
      this.clampScroll();
      return;
    }
    const y = (this.map.firstRow(m.line) + rowOfCol(this.map.rowsIn(m.line), m.col)) * this.lineH;
    if (y < this.scrollY || y + this.lineH > this.scrollY + this.codeViewH()) this.scrollY = y - Math.round(this.codeViewH() / 3);
    const line = this.doc.lines[m.line];
    const x0 = this.colToX(line, m.col), x1 = this.colToX(line, m.col + this.findQuery.length);
    if (!this.map.cols && (x0 < this.scrollX || x1 > this.scrollX + this.codeViewW() - this.px(40))) this.scrollX = x0 - this.px(80);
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

  /**
   * The text of the field that takes input, then what the input method is still composing (underlined), then the
   * caret. `top` and `height` are the caret's.
   */
  private field(L: Layer, font: number, text: string, x: number, ty: number, limit: number, top: number, height: number): void {
    // Text too long for the field is cut: the caret stands after the last character drawn.
    const from = L.text(font, text, x, ty, C.bright, 1, limit);
    let end = L.ended;
    if (this.compose) {
      const start = end;
      L.text(font, this.compose, from, ty, C.bright, 1, limit);
      if (from === start) end = L.ended;
      L.rect(start, top + height, end - start, Math.max(1, this.px(1)), C.dim);
    }
    const w = Math.max(1, this.px(1));
    L.rect(end + 1, top, w, height, C.bright);
    // What the window is told is where the composition starts, so that the candidates stay put while it grows.
    this.caret = { x: Math.min(from, end) + 1, y: top, w, h: height };
    this.caretIn = this.taking();
  }

  /** The field that takes text now: '' when none does. */
  private taking(): string {
    if (this.menu) return '';
    if (this.palette) return this.palette;
    if (!this.switcher && this.tree.root && this.doc && this.doc.isText && this.findOpen && this.focus === 'find') return 'find';
    return this.editing() ? 'code' : '';
  }

  /** The text of the shown file has a caret, and what is typed goes in there. */
  private editing(): boolean {
    const doc = this.doc;
    return this.typing && !!doc && !!this.selB && !!this.selA && this.focus === 'code' && !this.menu && !this.palette && !this.switcher && !!this.tree.root
      && doc.isText && !doc.fixed && !this.previewing;
  }

  /** Where text is being taken (the caret, and which field), or null: the window turns the input method on by it. */
  input(): { field: string; x: number; y: number; w: number; h: number } | null {
    const field = this.taking();
    if (!field) return null;
    // A field that has not been drawn yet has no caret: it still takes text, and says where on the next frame.
    return this.caret && this.caretIn === field ? { field, ...this.caret } : { field, x: 0, y: 0, w: 0, h: 0 };
  }

  /** Text from the input method: finished (`done`), or still being composed and shown after the field's text. */
  text(text: string, done: boolean): void {
    const field = this.taking();
    this.compose = '';
    let clean = '';
    for (const ch of text) {
      const c = ch.codePointAt(0)!;
      if (c >= 32 && c !== 127 && !(c >= 0xf700 && c <= 0xf8ff)) clean += ch;   // no control keys, no function keys
    }
    if (field === 'code') {
      if (done || clean.length === 0) {
        // Finished: it is typed. Given up: what it stood in place of is back.
        this.dropCompose(clean.length === 0);
        this.composeCut = false;
        if (clean.length > 0) this.type(clean);
        return;
      }
      this.dropCompose(false);
      // What is being composed stands in the line, where it will be, and takes the place of what is selected.
      const sel = this.selection();
      if (sel) {
        this.edit(sel[0], sel[1], '');
        this.composeCut = true;
      }
      const at = this.selB!;
      this.doc!.put(at, at, clean);
      this.composeAt = { line: at.line, col: at.col };
      this.composeLen = clean.length;
      this.composeDoc = this.doc;
      this.selA = this.selB = { line: at.line, col: at.col + clean.length };
      this.retext();
      return;
    }
    if (!done) {
      if (field) {
        this.compose = clean;
        this.composeIn = field;
      }
      return;
    }
    // With no field (it closed a moment ago, and the window had not heard yet) these are plain keys, as they were pressed.
    for (const ch of clean) this.key(ch === ' ' ? 'Space' : ch, 0);
  }

  // ---- changing the text ----------------------------------------------------------------------------------------

  /** Take what the input method was composing out of the text again; with `back`, what was selected before it returns. */
  private dropCompose(back = true): void {
    const at = this.composeAt, doc = this.composeDoc;
    this.composeAt = null;
    this.composeDoc = null;
    if (!at || !doc) return;
    doc.put(at, { line: at.line, col: at.col + this.composeLen }, '');
    const cut = back && this.composeCut;
    if (back) this.composeCut = false;
    const was = cut ? doc.undo(true) : null;
    if (doc !== this.doc) return;
    this.selA = was ? was[0] : { line: at.line, col: at.col };
    this.selB = was ? was[1] : this.selA;
    this.retext();
  }

  /** The text changed: its rows, the matches of find and the marks that go by line are brought up to date with it. */
  private retext(): void {
    const doc = this.doc;
    if (!doc) return;
    const t = this.tabs[this.tabAt];
    if (t && doc.dirty) t.kept = true;   // a file with changes is not one that the next file looked at replaces
    this.markLine = -1;
    this.dropPair();
    this.goal = -1;
    this.map.doc = null;
    this.pageOf = null;   // the page, when the file is next shown as one, is set from the text as it is now
    if (this.findOpen) {
      const was = this.matches[this.matchIndex];
      this.search(false);
      if (was) {
        const at = this.matches.findIndex((m) => m.line > was.line || (m.line === was.line && m.col >= was.col));
        this.matchIndex = at >= 0 ? at : this.matches.length - 1;
      }
    }
    this.layout();
    this.showCaret();
  }

  /** Change the text from `a` to `b` into `text`; the caret then stands after it. */
  private edit(a: Pos, b: Pos, text: string, kind = 0): void {
    const end = this.doc!.change(a, b, text, this.selA ?? a, this.selB ?? a, kind);
    this.selA = this.selB = end;
    this.retext();
  }

  /** Put text where the caret is, in place of what is selected. */
  private type(text: string, kind = EDIT_TYPED): void {
    const sel = this.selection();
    const at = this.selB!;
    if (sel) this.edit(sel[0], sel[1], text, kind);
    else this.edit(at, at, text, kind);
  }

  /** A place of the text was gone to: while the text takes what is typed, the caret is there from then on. */
  private arrive(line: number, col = 0): void {
    const doc = this.doc;
    if (!this.typing || !doc || !doc.isText || this.previewing || line < 0) return;
    this.dropCompose();
    const at = Math.min(line, doc.lines.length - 1);
    this.selA = this.selB = { line: at, col: Math.min(col, doc.lines[at].length) };
    this.goal = -1;
    doc.rest();
    this.dropPair();
  }

  /** Bring the caret into view. */
  private showCaret(): void {
    const p = this.selB, doc = this.doc;
    if (!p || !doc || !doc.isText || this.previewing || p.line >= doc.lines.length) return;
    this.layout();
    const rows = this.map.rowsIn(p.line), r = rowOfCol(rows, p.col);
    const y = (this.map.firstRow(p.line) + r) * this.lineH;
    const vh = this.codeViewH();
    if (y < this.scrollY) this.scrollY = y;
    else if (y + this.lineH > this.scrollY + vh) this.scrollY = y + this.lineH - vh;
    if (!this.map.cols) {
      const x = this.xInRow(doc.lines[p.line], rows, r, p.col);
      this.wide = x;
      const vw = this.codeViewW() - this.px(4) - this.scrollbar;
      if (x < this.scrollX + this.cell * 2) this.scrollX = x - this.cell * 8;
      else if (x > this.scrollX + vw - this.cell * 2) this.scrollX = x - vw + this.cell * 8;
    }
    this.clampScroll();
  }

  /** Move the caret; with `extend` what is between where it was first and where it is now is selected. */
  private caretTo(p: Pos, extend: boolean, keepGoal = false): void {
    this.dropCompose();
    this.selB = p;
    if (!extend) this.selA = p;
    if (!keepGoal) this.goal = -1;
    this.doc!.rest();
    this.dropPair();
    this.showCaret();
  }

  /** The place one character before (-1) or after (1) a place, or with `word` one word. */
  private beside(p: Pos, dir: number, word: boolean): Pos {
    const lines = this.doc!.lines;
    const text = lines[p.line], n = text.length;
    let col = p.col;
    if (dir < 0) {
      if (col === 0) return p.line > 0 ? { line: p.line - 1, col: lines[p.line - 1].length } : p;
      if (word) {
        while (col > 0 && !isWordCode(text.charCodeAt(col - 1))) col--;
        while (col > 0 && isWordCode(text.charCodeAt(col - 1))) col--;
      } else {
        col--;
        const c = text.charCodeAt(col);
        if (col > 0 && c >= 0xdc00 && c < 0xe000) col--;   // both halves of a character past the first plane
      }
    } else {
      if (col >= n) return p.line + 1 < lines.length ? { line: p.line + 1, col: 0 } : p;
      if (word) {
        while (col < n && !isWordCode(text.charCodeAt(col))) col++;
        while (col < n && isWordCode(text.charCodeAt(col))) col++;
      } else {
        const c = text.charCodeAt(col);
        col += c >= 0xd800 && c < 0xdc00 && col + 1 < n ? 2 : 1;
      }
    }
    return { line: p.line, col };
  }

  /** The place a row above (-1) or below (1) a place, as near as that row comes to where the caret wants to be. */
  private rowBeside(p: Pos, dir: number): Pos {
    const doc = this.doc!, map = this.map;
    const rows = map.rowsIn(p.line), r = rowOfCol(rows, p.col);
    if (this.goal < 0) this.goal = this.xInRow(doc.lines[p.line], rows, r, p.col);
    const row = map.firstRow(p.line) + r + dir;
    if (row < 0) return { line: 0, col: 0 };
    if (row >= map.rows) return { line: doc.lines.length - 1, col: doc.lines[doc.lines.length - 1].length };
    const line = map.lineAt(row);
    return { line, col: this.xToCol(doc.lines[line], map.rowsIn(line), row - map.firstRow(line), this.goal) };
  }

  /** What one press of Tab puts in: a tab in a file that is indented with tabs, else as many spaces as its least indentation. */
  private indentUnit(): string {
    const lines = this.doc!.lines;
    let least = 0;
    for (let i = 0; i < lines.length && i < 2000; i++) {
      const line = lines[i], c = line.charCodeAt(0);
      if (c === 9) return '\t';
      if (c !== 32) continue;
      let k = 0;
      while (line.charCodeAt(k) === 32) k++;
      if (k >= 2 && k < line.length && (least === 0 || k < least)) least = k;
    }
    return least > 0 && least <= 8 ? ' '.repeat(least) : '  ';
  }

  /** A key while the text has the caret. False when the key is not one that moves the caret or changes the text. */
  private editKey(name: string, mods: number): boolean {
    this.dropCompose();
    const doc = this.doc!;
    const at = this.selB!;
    const shift = (mods & MOD_SHIFT) !== 0, alt = (mods & MOD_ALT) !== 0, cmd = (mods & MOD_CMD) !== 0;
    const sel = this.selection();
    const line = doc.lines[at.line];
    const last = doc.lines.length - 1;
    if (name === 'ArrowLeft' || name === 'ArrowRight') {
      const dir = name === 'ArrowLeft' ? -1 : 1;
      if (cmd) {
        // To the end of the line; to where its text starts, and from there to its very start.
        let k = 0;
        while (k < line.length && (line.charCodeAt(k) === 32 || line.charCodeAt(k) === 9)) k++;
        this.caretTo({ line: at.line, col: dir > 0 ? line.length : at.col === k ? 0 : k }, shift);
      } else if (sel && !shift && !alt) this.caretTo(dir < 0 ? sel[0] : sel[1], false);
      else this.caretTo(this.beside(at, dir, alt), shift);
    } else if (name === 'ArrowUp' || name === 'ArrowDown') {
      const dir = name === 'ArrowUp' ? -1 : 1;
      if (cmd) this.caretTo(dir < 0 ? { line: 0, col: 0 } : { line: last, col: doc.lines[last].length }, shift);
      else this.caretTo(this.rowBeside(at, dir), shift, true);
    } else if (name === 'Backspace' || name === 'Delete') {
      const back = name === 'Backspace';
      if (sel) this.edit(sel[0], sel[1], '');
      else {
        const to = cmd ? { line: at.line, col: back ? 0 : line.length } : this.beside(at, back ? -1 : 1, alt);
        if (to.line === at.line && to.col === at.col) return true;
        const kind = alt || cmd ? 0 : back ? EDIT_BACK : EDIT_FORWARD;
        if (back) this.edit(to, at, '', kind);
        else this.edit(at, to, '', kind);
      }
    } else if (name === 'Enter') {
      if (cmd) return false;
      // The new line starts as far in as the one it comes from.
      const from = sel ? sel[0] : at;
      const text = doc.lines[from.line];
      let k = 0;
      while (k < from.col && (text.charCodeAt(k) === 32 || text.charCodeAt(k) === 9)) k++;
      this.type('\n' + text.slice(0, k), 0);
    } else if (name === 'Tab') {
      if (cmd || alt || shift) return false;
      this.type(this.indentUnit(), 0);
    } else {
      const ch = name === 'Space' ? ' ' : name;
      const c = ch.charCodeAt(0);
      if (cmd || [...ch].length !== 1 || c < 32 || c === 127) return false;
      this.type(ch);
    }
    return true;
  }

  /** Save, take back, make again, cut and paste. */
  private editCommand(id: number): void {
    const doc = this.doc;
    if (!doc || !doc.isText || doc.fixed || this.previewing || this.focus === 'find') return;
    this.dropCompose();
    if (id === CMD_UNDO) {
      const was = doc.undo();
      if (!was) return;
      this.selA = was[0];
      this.selB = was[1];
    } else if (id === CMD_REDO) {
      const end = doc.redo();
      if (!end) return;
      this.selA = this.selB = end;
    }
    if (id === CMD_UNDO || id === CMD_REDO) {
      this.focus = 'code';
      this.typing = true;
      this.retext();
      return;
    }
    if (!this.editing()) return;
    const sel = this.selection();
    if (id === CMD_CUT && sel) {
      this.host.copy(doc.textOf(sel[0], sel[1]));
      this.edit(sel[0], sel[1], '');
    } else if (id === CMD_PASTE) {
      // Text, and no more: what cannot stand in a line is left out.
      const clip = this.host.paste().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '');
      if (clip.length > 0) this.type(clip, 0);
    }
  }

  /** Write the shown file. One that something else wrote meanwhile is not written over without asking. */
  private save(): void {
    const doc = this.doc;
    this.dropCompose();
    if (!doc || !doc.isText || doc.fixed || !doc.dirty) return;
    const stamp = stampOf(doc.path);
    if (stamp !== '' && stamp !== doc.stamp) {
      doc.behind = true;
      this.askAbout(this.tabAt, true);
    } else if (doc.save()) this.readChanges(true);
  }

  /**
   * Whether the tabs may all go (the window closes, another project opens): not while one has changes that are
   * not saved. That one is then shown, with the choice of what to do with them.
   */
  mayLeave(): boolean {
    const at = this.tabs.findIndex((t) => t.doc.dirty);
    if (at < 0) return true;
    this.askAbout(at);
    return false;
  }

  /**
   * Show a tab whose changes are not saved, and under it the choice: save them, or let them go. With `over`, the
   * file was written by something else meanwhile: write over that, or read it.
   */
  private askAbout(at: number, over = false, closing = false): void {
    this.dropCompose();
    this.closePalette();
    this.closeSwitcher();
    if (at !== this.tabAt) this.switchTab(at);
    this.layout();
    const b = this.tabBoxes()[at];
    const t = this.tabs[at];
    if (!b || !t) return;
    const items = over ? [{ label: '覆盖磁盘上的', id: M_WRITE_OVER }, { label: '改用磁盘上的', id: M_READ_AGAIN }] : [{ label: '保存', id: M_SAVE_CLOSE }, { label: '不保存', id: M_DROP_CLOSE }];
    this.menu = { x: Math.max(b.x, this.codeX), y: this.tabH, items, path: t.doc.path, tab: at, closing };
    this.menuPick = over ? -1 : 0;
    this.host.setCursor(0);
  }

  /** The button that turns a Markdown file into a page and back: at the right of the bar, left of the find field. */
  private eyeBox(): Box | null {
    if (!this.canPreview) return null;
    const side = this.px(24);
    const right = this.findOpen ? this.findField().x - this.px(8) : this.w - this.px(10);
    if (right - side < this.codeX + this.px(60)) return null;   // no room for it in a very narrow pane
    return { x: right - side, y: this.tabH + Math.round((this.barH - side) / 2), w: side, h: side };
  }

  /**
   * One of find's two choices, at the right end of its field: 1 capitals, then 2 whole words. The field is the one
   * in the bar, or while the project is searched the one of that panel.
   */
  private findChoice(which: number, panel = this.palette === 'search'): Box {
    let f = this.findField();
    if (panel) {
      const b = this.paletteBox();
      f = { x: b.x, y: b.y, w: b.w - this.px(8), h: b.inputH };
    }
    const side = this.px(20);
    return { x: f.x + f.w - this.px(4) - (3 - which) * side - (2 - which) * this.px(2), y: f.y + Math.round((f.h - side) / 2), w: side, h: side };
  }

  /** Find's two choices: letters as they are written, and whole words (the letters with a line that ends them). */
  private drawChoices(B: Layer, panel: boolean): void {
    // The pointer is over the ones of the panel while it is open, and not over the bar's under it.
    const hover = panel === (this.palette === 'search') ? this.hoverFind : 0;
    for (let which = 1; which <= 2; which++) {
      const b = this.findChoice(which, panel);
      const on = which === 1 ? this.findCase : this.findWord;
      const label = which === 1 ? 'Aa' : 'ab';
      if (on) B.rect(b.x, b.y, b.w, b.h, C.accent, 0.3, this.px(4));
      else if (hover === which) B.rect(b.x, b.y, b.w, b.h, C.hover, 0.16, this.px(4));
      const color = on || hover === which ? C.bright : C.dim;
      const tw = B.measure(FONT_UI, label);
      const tx = b.x + Math.round((b.w - tw) / 2);
      B.text(FONT_UI, label, tx, this.uiTop(b.y, b.h, FONT_UI) - (which === 2 ? this.px(1) : 0), color);
      if (which === 2) {
        const ly = b.y + b.h - this.px(4), one = Math.max(1, this.px(1));
        B.rect(tx - one, ly, tw + one * 2, one, color);
        B.rect(tx - one, ly - this.px(2), one, this.px(2), color);
        B.rect(tx + tw, ly - this.px(2), one, this.px(2), color);
      }
    }
  }

  /** Which of the bar's two choices is at a point: 1, 2, or 0 for neither (or while find is not shown). */
  private findChoiceAt(x: number, y: number): number {
    if (!this.findOpen || !this.doc || !this.doc.isText) return 0;
    return this.inRect(this.findChoice(1, false), x, y) ? 1 : this.inRect(this.findChoice(2, false), x, y) ? 2 : 0;
  }

  private findField(): { x: number; y: number; w: number; h: number } {
    const w = Math.min(this.px(280), Math.max(this.px(120), this.w - this.codeX - this.px(32)));
    const h = this.px(26);
    return { x: this.w - w - this.px(10), y: this.tabH + Math.round((this.barH - h) / 2), w, h };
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
    this.tabH = this.px(36);
    this.barH = this.px(34);
    this.scrollbar = this.px(12);
    const f = this.atlas.fonts[FONT_CODE];
    this.cell = f.cell;
    this.lineH = Math.round(f.px * 1.55);
    const min = this.px(160);
    const max = Math.max(min, this.w - this.px(240));
    this.sideW = Math.max(min, Math.min(max, this.sideW));
    this.codeX = this.tree.root && this.sideVisible ? this.sideW : 0;
    this.codeTop = this.doc ? this.tabH + this.barH : 0;
    const digits = Math.max(3, String(this.doc ? this.doc.lines.length : 0).length);
    this.gutterW = (this.doc && this.doc.picture) || this.previewing ? 0 : digits * this.cell + this.px(30);
    this.fold();
    this.turnPage();
    this.clampScroll();
  }

  /**
   * Bring the rows up to date with the file, the width of the pane and the size of the text. When the same file
   * is folded anew, what was at the top of the pane stays there.
   */
  private fold(): void {
    const doc = this.doc && this.doc.isText ? this.doc : null;
    const map = this.map;
    const cols = doc && this.wrap ? Math.max(4, Math.floor((this.codeViewW() - this.px(4) - this.px(18)) / this.cell)) : 0;
    if (map.doc === doc && map.cols === cols && map.cell === this.cell && map.lineH === this.lineH) return;
    const top = doc && map.doc === doc && !this.previewing ? this.top() : -1;   // a page keeps its own place (turnPage)
    // Measuring a glyph draws it into the atlas, and a file can hold far more distinct characters than are ever
    // on screen. So the large blocks whose characters are all one width (CJK, hangul, emoji) are measured by one
    // of their characters; only the few characters outside them are measured one by one.
    let wide = 0, emoji = 0;
    const cellsOf = (cp: number): number => {
      if (cp < 0x530) return 1;   // Latin, Greek, Cyrillic
      if (isWide(cp)) return wide || (wide = this.atlas.get(FONT_CODE, 0x4e2d).advance / this.cell);
      if (cp >= 0x1f000 && cp < 0x20000) return emoji || (emoji = this.atlas.get(FONT_CODE, 0x1f600).advance / this.cell);
      return this.atlas.get(FONT_CODE, cp).advance / this.cell;
    };
    map.build(doc, doc ? doc.lines : [], cols, this.cell, this.lineH, cellsOf);
    if (top >= 0) this.scrollY = this.yOfTop(top);
  }

  /**
   * What is at the top of the pane, as a line: the whole part is the line (from 0), the fraction how far down that
   * line's rows the top is. It stays the same place in the file when the rows fall differently. For a picture it
   * is the scroll position itself.
   */
  private top(): number {
    if (!this.doc || !this.doc.isText) return this.scrollY;
    if (this.previewing) return this.page && this.pageOf === this.doc ? lineOfY(this.page, this.scrollY) : 0;
    const map = this.map;
    if (map.doc !== this.doc || map.lineH <= 0) return 0;
    const row = Math.max(0, this.scrollY / map.lineH);
    const line = map.lineAt(Math.floor(row));
    const into = (row - map.firstRow(line)) / map.rowsOf(line);
    return line + Math.max(0, Math.min(1 - 1e-9, into));
  }

  /** The scroll position that puts top() there. */
  private yOfTop(top: number): number {
    if (!this.doc || !this.doc.isText) return top;
    if (this.previewing) return this.page ? Math.round(yOfLine(this.page, top)) : 0;
    const n = this.doc.lines.length;
    const line = Math.max(0, Math.min(n - 1, Math.floor(top)));
    return Math.round((this.map.firstRow(line) + (top - line) * this.map.rowsOf(line)) * this.lineH);
  }

  /** How wide a page is set, and where its left edge is: a column of comfortable length, in the middle of the pane. */
  private pageW(): number {
    return Math.max(this.px(120), Math.min(this.codeViewW() - this.px(64), Math.round(this.atlas.fonts[FONT_MD].px * 52)));
  }
  private pageX(): number {
    return this.codeX + Math.max(this.px(32), Math.round((this.codeViewW() - this.pageW()) / 2));
  }

  /** Bring the page up to date with the file, the width of the pane and the size of the text; its place stays. */
  private turnPage(): void {
    if (!this.previewing) {
      this.dropPageSelection();
      this.page = null;
      this.pageOf = null;
      this.pageBlocks = [];
      this.pageLines.clear();
      return;
    }
    const doc = this.doc!;
    const width = this.pageW();
    const key = `${width} ${this.atlas.fonts[FONT_MD].px} ${this.atlas.fonts[FONT_CODE].px} ${doc.version}`;
    if (this.page && this.pageOf === doc && this.pageKey === key) return;
    const top = this.page && this.pageOf === doc ? lineOfY(this.page, this.scrollY) : -1;
    // What is selected is kept, by where it is in its block, when the page is the same file set anew.
    const same = this.page !== null && this.pageOf === doc;
    const picked = same ? this.pageSelection() : null;
    const forward = picked !== null && picked[0] === this.pageA;
    const keptA = picked && this.page ? anchorOf(this.page, this.pageA!) : null, keptB = picked && this.page ? anchorOf(this.page, this.pageB!) : null;
    const fonts = this.atlas.fonts;
    const faces: Faces = {
      unit: this.s * this.zoom,
      lineH: (face) => (face === F_CODE ? this.lineH : Math.round(fonts[FACE_FONT[face]].px * (face >= F_H1 ? 1.3 : 1.65))),
      // A glyph is drawn into the atlas when it is measured, so the large blocks of one width are not measured.
      advance: (face, cp) => {
        if (face === F_CODE) return cp < 0x530 ? this.cell : isWide(cp) || cp >= 0x1f000 ? this.cell * 2 : this.atlas.get(FONT_CODE, cp).advance;
        const font = FACE_FONT[face];
        return isWide(cp) || cp >= 0x1f000 ? fonts[font].px : this.atlas.get(font, cp).advance;
      },
    };
    if (this.pageOf !== doc) this.pageBlocks = parse(doc.lines);
    this.dropPageSelection();   // its places are of the page that was
    this.pageFaces = faces;
    this.picturePaths.clear();
    this.page = setPage(this.pageBlocks, width, faces, (lines, lang) => {
      const language = languageFor('x.' + (lang || 'txt'));
      let state = 0;
      return lines.map((line) => {
        const r = tokenizeLine(line, state, language);
        state = r.state;
        return r.tokens;
      });
    }, doc.lines.length, (src) => this.pictureSize(src));
    this.pageOf = doc;
    this.pageKey = key;
    this.pageLines.clear();
    for (const r of this.page.runs) {
      if (r.col < 0) continue;
      const at = this.pageLines.get(r.line);
      if (at) at.push(r); else this.pageLines.set(r.line, [r]);
    }
    if (top >= 0) this.scrollY = Math.round(yOfLine(this.page, top));
    const a = keptA ? spotOfAnchor(this.page, keptA, !forward) : null, b = keptB ? spotOfAnchor(this.page, keptB, forward) : null;
    if (a && b) { this.pageA = a; this.pageB = b; }
  }

  private dropPageSelection(): void {
    this.pageA = this.pageB = null;
    this.pressLink = '';
    if (this.drag === 'page') this.drag = null;
  }

  /** What is selected on the page, the earlier end first, or null. */
  private pageSelection(): [Spot, Spot] | null {
    const a = this.pageA, b = this.pageB;
    if (!this.previewing || !this.page || !a || !b) return null;
    const order = compareSpots(a, b);
    return order === 0 ? null : order < 0 ? [a, b] : [b, a];
  }

  /** The place in the page's text nearest a point of the window. */
  private spotOf(x: number, y: number, under = false): Spot | null {
    if (!this.page || !this.pageFaces) return null;
    return spotAt(this.page, this.pageFaces, x - this.pageX() + this.scrollX, y - this.codeTop + this.scrollY, under);
  }

  /** The run of the page under a point. */
  private runAt(x: number, y: number): Run | null {
    const page = this.page;
    if (!page || !this.previewing || x < this.codeX || y < this.codeTop) return null;
    const px = x - this.pageX() + this.scrollX, py = y - this.codeTop + this.scrollY;
    const runs = page.runs;
    let lo = 0, hi = runs.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (runs[mid].y + runs[mid].h <= py) lo = mid + 1; else hi = mid; }
    // Runs are in order of their tops; a few taller ones may start above.
    for (let i = Math.max(0, lo - 64); i < runs.length && runs[i].y <= py; i++) {
      const r = runs[i];
      if (py < r.y + r.h && px >= r.x && px < r.x + r.w) return r;
    }
    return null;
  }

  /** The file of the project that a path written in the open file names, or '' when it names none. */
  private projectPath(link: string): string {
    const doc = this.doc, root = this.tree.root;
    if (!doc || !root) return '';
    let path = link.replace(/[?#].*$/, '');
    try { path = decodeURIComponent(path); } catch { /* as written */ }
    if (!path) return '';
    const parts = (path.startsWith('/') ? root.path + path : parentOf(doc.path) + '/' + path).split('/');
    const kept: string[] = [];
    for (const part of parts) {
      if (part === '..') kept.pop();
      else if (part !== '.' && (part !== '' || kept.length === 0)) kept.push(part);
    }
    const target = kept.join('/');
    return (target === root.path || target.startsWith(root.path + '/')) && stampOf(target) !== '' ? target : '';
  }

  /** The size of a picture a page names, when it is a picture of the project that can be read. */
  private pictureSize(src: string): { w: number; h: number } | null {
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || !/\.(png|jpe?g|gif|webp|bmp|tiff?|heic|heif|ico|avif)([?#].*)?$/i.test(src)) return null;
    const path = this.projectPath(src);
    if (!path) return null;
    const stamp = stampOf(path);
    let file = this.pictureFiles.get(path);
    if (!file) {
      file = { stamp: '', w: 0, h: 0, picture: null, seen: 0, lost: false };
      this.pictureFiles.set(path, file);
      this.pictureList.push(file);
    }
    if (file.stamp !== stamp) {
      const picture = isPlainFile(path) ? this.host.readImage(path) : null;
      file.stamp = stamp;
      file.w = picture ? picture.width : 0;
      file.h = picture ? picture.height : 0;
      file.picture = picture;
      file.lost = false;
      file.seen = this.frames;
    }
    if (file.w <= 0 || file.h <= 0) return null;
    this.picturePaths.set(src, path);
    return { w: file.w, h: file.h };
  }

  /** The picture of the page under a point. */
  private pictureAt(x: number, y: number): Pic | null {
    const page = this.page;
    if (!page || !this.previewing || x < this.codeX || y < this.codeTop) return null;
    const px = x - this.pageX() + this.scrollX, py = y - this.codeTop + this.scrollY;
    for (const p of page.pictures) if (px >= p.x && px < p.x + p.w && py >= p.y && py < p.y + p.h) return p;
    return null;
  }

  /** Go where a link of the page leads: a heading of this file, another file of the project, or an address. */
  private follow(link: string): void {
    const doc = this.doc;
    if (!doc || !link) return;
    if (/^(https?:\/\/|mailto:)/i.test(link)) {
      // Only what is plainly an address goes to the system: no spaces, no control characters.
      if (/^(https?:\/\/[^\s\u0000-\u001f\u007f]+|mailto:[^\s\u0000-\u001f\u007f]+)$/i.test(link)) this.host.openLink(link);
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(link)) return;   // no other kind of address is opened
    const hash = link.indexOf('#');
    const anchor = hash >= 0 ? link.slice(hash + 1) : '';
    if ((hash >= 0 ? link.slice(0, hash) : link).replace(/\?.*$/, '')) {
      const target = this.projectPath(link);
      if (!target) return;
      if (isDirectory(target)) {
        this.showChanges(false);   // a folder is a row of the tree
        const row = this.tree.reveal(target);
        if (row >= 0) { this.treeCursor = row; this.revealTreeRow(row); }
        return;
      }
      this.openFile(target, 0, true);
      this.showInTree(target);
      this.layout();
    }
    if (anchor && this.previewing && this.page) {
      // A heading is named by its text: lower case, spaces as dashes, punctuation left out.
      let want = anchor.toLowerCase();
      try { want = decodeURIComponent(want); } catch { /* as written */ }
      for (const b of this.pageBlocks) {
        if (b.kind !== 'heading') continue;
        const name = b.spans.map((sp) => sp.text).join('').toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
        if (name === want) {
          this.scrollY = Math.round(yOfLine(this.page, b.line)) - this.px(8);
          this.clampScroll();
          break;
        }
      }
    }
  }

  private treeViewH(): number { return this.h - this.headH; }
  private treeContentH(): number { return this.rows.length * this.rowH + this.px(12); }
  private codeViewW(): number { return this.w - this.codeX - this.gutterW; }
  private codeViewH(): number { return this.h - this.codeTop; }
  private codeContentH(): number {
    const box = this.pictureBox();
    if (box) return box.h + this.px(48);
    if (this.previewing) return this.page ? this.page.height : 0;
    return (this.doc ? this.map.rows : 0) * this.lineH + this.codeViewH() - this.lineH * 2;
  }
  private codeContentW(): number {
    const box = this.pictureBox();
    if (box) return box.w + this.px(48);
    if (this.previewing) {
      // A page fits its pane, unless a table in it could not be made to: then it can be moved sideways.
      const page = this.page;
      return page && page.width > this.pageW() ? page.width + (this.pageX() - this.codeX) * 2 : 0;
    }
    if (this.map.cols) return 0;   // folded text has nothing to the side
    return Math.max((this.doc ? this.doc.maxColumns : 0) * this.cell, this.wide) + this.px(80);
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
    this.work();
    this.layout();
    if (this.held && this.carryOn) this.carryTab(this.mx);
    const { w, h } = this;
    this.side.begin(0, 0, this.codeX, h);
    this.codeL.begin(this.codeX + this.gutterW, this.codeTop, this.codeViewW(), this.codeViewH());
    this.gutterL.begin(this.codeX, this.codeTop, this.gutterW, this.codeViewH());
    this.chrome.begin(0, 0, w, h);
    this.over.begin(0, 0, w, h);
    this.pictureView.hide();
    this.pagePictures.begin();
    this.frames++;
    if (this.compose && this.taking() !== this.composeIn) this.compose = '';
    if (this.composeAt && this.taking() !== 'code') this.dropCompose();

    if (!this.tree.root) this.drawWelcome();
    else {
      if (this.sideVisible) this.drawTree();
      if (this.doc) this.drawCode();
      else this.drawEmpty();
    }

    if (this.switcher) this.drawSwitcher();
    if (this.palette) this.drawPalette();
    if (this.menu) this.drawMenu();

    if (this.dropping) {
      const t = this.px(3);
      const L = this.over;
      L.rect(0, 0, this.w, this.h, C.accent, 0.1);
      L.rect(0, 0, this.w, t, C.accent);
      L.rect(0, this.h - t, this.w, t, C.accent);
      L.rect(0, t, t, this.h - t * 2, C.accent);
      L.rect(this.w - t, t, t, this.h - t * 2, C.accent);
    }

    this.pagePictures.end();
    this.side.end();
    this.codeL.end();
    this.gutterL.end();
    this.chrome.end();
    this.over.end();
  }

  private uiTop(y: number, h: number, font: number): number {
    const f = this.atlas.fonts[font];
    return y + Math.round((h - f.ascent - f.descent) / 2);
  }

  private centered(layer: Layer, font: number, s: string, cx: number, y: number, color: number): void {
    const tw = layer.measure(font, s);
    layer.text(font, s, Math.round(cx - tw / 2), y, color);
  }

  /** Paths are shown from the home folder: ~/work/site. */
  private shortPath(path: string): string {
    const home = this.host.home;
    if (home && path === home) return '~';
    return home && path.startsWith(home + '/') ? '~' + path.slice(home.length) : path;
  }

  /** One project in a list: folder icon, its name, and where it is. */
  private drawProject(L: Layer, path: string, r: Box, hot: boolean): void {
    if (hot) L.rect(r.x, r.y + 1, r.w, r.h - 2, C.hover, 0.1, this.px(6));
    const ty = this.uiTop(r.y, r.h, FONT_UI);
    const right = r.x + r.w - this.px(12);
    L.icon(ICON_FOLDER, r.x + this.px(10), r.y + Math.round((r.h - this.atlas.iconSize) / 2), C.folderIcon);
    const slash = path.lastIndexOf('/');
    const end = L.text(FONT_UI, path.slice(slash + 1) || path, r.x + this.px(36), ty, C.bright, 1, right, true);
    if (slash > 0) L.text(FONT_UI, this.shortPath(path.slice(0, slash)), end + this.px(10), ty, C.faint, 1, right, true);
  }

  /** The welcome screen: the button, and under it the folders that were open before. */
  private welcome(): { button: Box; list: Box; rowH: number; rows: string[] } {
    const rows = this.recents.slice(0, 8);
    const bw = this.px(132), bh = this.px(40), rowH = this.px(34);
    const gap = rows.length > 0 ? this.px(28) : 0;
    const lw = Math.min(this.px(460), this.w - this.px(48));
    const top = Math.round((this.h - bh - gap - rows.length * rowH) / 2);
    return {
      button: { x: Math.round((this.w - bw) / 2), y: top, w: bw, h: bh },
      list: { x: Math.round((this.w - lw) / 2), y: top + bh + gap, w: lw, h: rows.length * rowH },
      rowH, rows,
    };
  }

  private welcomeRowAt(x: number, y: number): number {
    const v = this.welcome();
    return this.inRect(v.list, x, y) ? Math.floor((y - v.list.y) / v.rowH) : -1;
  }

  private drawWelcome(): void {
    const L = this.chrome;
    const v = this.welcome();
    const b = v.button;
    L.rect(0, 0, this.w, this.h, C.code);
    L.rect(b.x, b.y, b.w, b.h, this.hoverButton ? C.accentHot : C.accent, 1, this.px(8));
    this.centered(L, FONT_UI, '打开…', this.w / 2, this.uiTop(b.y, b.h, FONT_UI), 0xffffff);
    for (let i = 0; i < v.rows.length; i++) {
      this.drawProject(L, v.rows[i], { x: v.list.x, y: v.list.y + i * v.rowH, w: v.list.w, h: v.rowH }, i === this.pick);
    }
  }

  // ---- switching to another project ------------------------------------------------------------------------------

  /** The header of the tree: the project's name. Pressing it lists the other projects. */
  private headBox(): Box {
    const c = this.changesBox();
    return { x: this.px(6), y: this.px(5), w: this.sideW - this.px(12) - (c ? c.w + this.px(4) : 0), h: this.headH - this.px(10) };
  }

  /** The panel under the header: the other projects, then a row that opens the folder picker. */
  private switcherBox(): Box & { rows: string[]; rowH: number; pad: number; gap: number } {
    const here = this.tree.root ? this.tree.root.path : '';
    const rows = this.recents.filter((p) => p !== here).slice(0, 8);
    const rowH = this.px(32), pad = this.px(6);
    const gap = rows.length > 0 ? this.px(9) : 0;
    return {
      x: this.px(8), y: this.sideVisible ? this.headH - this.px(2) : this.px(8),
      w: Math.min(this.px(400), this.w - this.px(16)), h: pad * 2 + rows.length * rowH + gap + rowH,
      rows, rowH, pad, gap,
    };
  }

  /** Row of the switcher under a point: a project, or rows.length for the last row; -1 outside. */
  private switcherRowAt(x: number, y: number): number {
    const b = this.switcherBox();
    if (!this.inRect(b, x, y)) return -1;
    const n = b.rows.length;
    const yy = y - b.y - b.pad;
    if (yy >= n * b.rowH + b.gap) return yy < n * b.rowH + b.gap + b.rowH ? n : -1;
    return yy >= 0 && yy < n * b.rowH ? Math.floor(yy / b.rowH) : -1;
  }

  private drawSwitcher(): void {
    const L = this.over;
    const b = this.switcherBox();
    const n = b.rows.length;
    L.rect(0, 0, this.w, this.h, 0x000000, C.scrim);
    L.rect(b.x - 1, b.y - 1, b.w + 2, b.h + 2, C.panelEdge, 1, this.px(11));
    L.rect(b.x, b.y, b.w, b.h, C.panel, 1, this.px(10));
    const x = b.x + b.pad, w = b.w - b.pad * 2;
    for (let i = 0; i < n; i++) this.drawProject(L, b.rows[i], { x, y: b.y + b.pad + i * b.rowH, w, h: b.rowH }, i === this.pick);
    let y = b.y + b.pad + n * b.rowH;
    if (n > 0) L.rect(b.x, y + Math.floor(b.gap / 2), b.w, 1, C.panelEdge);
    y += b.gap;
    if (this.pick === n) L.rect(x, y + 1, w, b.rowH - 2, C.hover, 0.1, this.px(6));
    L.icon(ICON_FOLDER_OPEN, x + this.px(10), y + Math.round((b.rowH - this.atlas.iconSize) / 2), C.dim);
    L.text(FONT_UI, '打开…', x + this.px(36), this.uiTop(y, b.rowH, FONT_UI), C.text);
  }

  private openSwitcher(): void {
    if (this.inPlace()) this.lineBack();
    this.palette = null;
    this.named = [];
    this.defining = null;
    this.hoverFind = 0;
    this.recents = this.host.recent();
    this.switcher = true;
    this.pick = -1;
  }

  /** Take a row of the welcome list or of the switcher. */
  private choose(index: number): void {
    const rows = this.tree.root ? this.switcherBox().rows : this.welcome().rows;
    this.closeSwitcher();
    if (index < 0) return;
    if (index >= rows.length) this.host.pickFolder();
    else if (isDirectory(rows[index])) this.openPath(rows[index]);
    else {
      // The folder is gone (deleted, or its disk is not attached): the list is read again without it.
      this.recents = this.host.recent();
      this.pick = -1;
    }
  }

  private closeSwitcher(): void {
    if (!this.switcher) return;
    this.switcher = false;
    this.pick = -1;
    this.rehover();
  }

  /** Close the panel. The go-to-line field takes the view back to where it was unless `keep` says the line stays. */
  private closePalette(keep = false): void {
    if (!this.palette) return;
    if (this.inPlace() && !keep) this.lineBack();
    this.palette = null;
    if (this.drag === 'hitBar') this.drag = null;
    this.named = [];
    this.defining = null;
    this.rehover();
  }

  /** A panel that took the pointer is gone: what is under the pointer now? */
  private rehover(): void {
    // The pointer did not hover anything while the panel was open.
    this.hoverRow = this.rowAt(this.mx, this.my);
    this.hoverTabAt(this.mx, this.my);
    this.hoverHead = this.sideVisible && !this.overDivider(this.mx) && this.inRect(this.headBox(), this.mx, this.my);
    this.hoverChanges = this.sideVisible && !this.overDivider(this.mx) && this.inRect(this.changesBox(), this.mx, this.my);
    this.hoverFind = this.findChoiceAt(this.mx, this.my);
    this.host.setCursor(this.overDivider(this.mx) ? 2 : this.hoverHead || this.hoverChanges || this.hoverFind ? 1 : this.inCode(this.mx, this.my) ? 3 : 0);
  }

  // ---- going to a file by name, searching the project --------------------------------------------------------------

  /** The panel is over the file shown and moves it: closing it without choosing puts the file back. */
  private inPlace(): boolean {
    return this.palette === 'line' || this.palette === 'symbols';
  }

  private openPalette(mode: 'files' | 'search' | 'line' | 'symbols' | 'names', ask = ''): void {
    const root = this.tree.root;
    if (!root) return;
    this.hoverFind = 0;   // a panel takes the pointer, which has not moved over this one yet
    if (this.drag === 'hitBar') this.drag = null;   // the bar of another list is not this one's
    this.named = [];
    this.defining = null;
    if (mode === 'line' || mode === 'symbols') {
      const doc = this.doc;
      if (!doc || !doc.isText) return;
      this.closeSwitcher();
      this.palette = mode;
      this.index = null;
      this.query = '';
      this.lineFrom = this.top();
      this.lineFromX = this.scrollX;
      if (mode === 'symbols') this.syms = outline(doc.lines, doc.language, doc.name);
      const mark = this.markLine;
      this.requery();
      this.markLine = mark;   // a line picked out before stays so until something else is shown
      if (mode === 'symbols' && mark >= 0) this.pickSymbolAt(mark);   // and it says best where the view is
      return;
    }
    this.closeSwitcher();
    const picked = ask || (mode === 'search' || mode === 'names' ? this.selectedText() : '');
    if (picked && !picked.includes('\n')) this.query = picked;
    else if (!this.palette || this.inPlace()) this.query = '';   // changing between these keeps what was typed
    this.palette = mode;
    this.index = new ProjectFiles(root.path);   // listed again every time: files come and go
    this.named = [];
    this.defining = null;
    this.namedFiles = 0;
    this.namedFor = '';
    this.requery();
  }

  /** The query changed: start the list over. */
  private requery(): void {
    this.defining = null;
    if (this.namedFor) {
      // Read to go to one name, the project was not read as the list wants it: it is read again.
      this.namedFor = '';
      this.named = [];
      this.given = [];
      this.namedFiles = 0;
    }
    this.hits = [];
    this.hitPick = 0;
    this.hitScroll = 0;
    this.hitTurn = 0;
    this.scanned = 0;
    this.hitsToEnd = this.hitsCut = false;
    if (this.palette === 'files') this.rank();
    if (this.palette === 'symbols') this.rankSymbols();
    if (this.palette === 'names') this.rankNames();
  }

  /**
   * What the file declares that fits the query, best first; with no query all of it in the file's order,
   * with the one the view is in chosen. A row holds the name as `path`, the name of what it is inside as `text`
   * and how deep it is as `at`.
   */
  private rankSymbols(): void {
    this.listSymbols();
    if (this.query.length === 0) {
      this.lineBack();
      // The one the view is in: the last that starts no lower than a third down, where a line gone to is put.
      // At the very top of the file nothing has been passed yet.
      this.pickSymbolAt(this.lineFrom <= 0 ? 0 : Math.floor(this.lineFrom) + this.linesInView() / 3 + 1);
    } else if (this.hits.length > 0) this.showLine(this.hits[0].line + 1);   // what is typed shows the best fit at once
    else this.lineBack();   // nothing fits: the file is where it was
  }

  /** With the whole file listed, choose the last row that starts at or above a line; of several on that very line, the first. */
  private pickSymbolAt(line: number): void {
    let at = -1;
    for (let i = 0; i < this.hits.length && this.hits[i].line <= line; i++) if (at < 0 || this.hits[i].line > this.hits[at].line || this.hits[i].line < line) at = i;
    this.hitPick = Math.max(0, at);
    this.hitScroll = Math.max(0, this.hitPick - Math.floor(PALETTE_ROWS / 2));
    this.keepHitInView();
  }

  /** The rows of the list, without moving anything. */
  private listSymbols(): void {
    const q = this.query.toLowerCase().replace(/\//g, ' ');
    const syms = this.syms;
    const row = (s: Sym): Hit => ({ path: s.name, line: s.line, col: s.col, text: s.parent >= 0 ? syms[s.parent].name : '', at: s.depth });
    this.hitPick = 0;
    this.hitScroll = 0;
    this.hitTurn = 0;
    if (q.length === 0) {
      this.hits = syms.map(row);
      return;
    }
    const scored: { sym: Sym; score: number }[] = [];
    for (let i = 0; i < syms.length; i++) {
      const score = nameScore(syms[i].name.toLowerCase().replace(/\//g, ' '), q);   // a name is no path: a slash only parts its words
      if (score >= 0) scored.push({ sym: syms[i], score });
    }
    scored.sort((a, b) => b.score - a.score || a.sym.line - b.sym.line);
    this.hits = scored.map((s) => row(s.sym));
  }

  /** The file changed under the list: read it again; the row that was chosen stays chosen where it is now. */
  private relistSymbols(doc: Document, mark: number): void {
    const picked: Hit | undefined = this.hits[this.hitPick];
    const scroll = this.hitScroll;
    this.syms = outline(doc.lines, doc.language, doc.name);
    if (!picked) {
      this.rankSymbols();
      return;
    }
    // Which of the rows of that name it was: a file may declare one name several times.
    let nth = 0;
    for (let i = 0; i < this.hitPick; i++) if (this.hits[i].path === picked.path && this.hits[i].text === picked.text) nth++;
    this.listSymbols();
    let at = -1;
    for (let i = 0, seen = 0; i < this.hits.length && seen <= nth; i++) {
      const h = this.hits[i];
      if (h.path !== picked.path || h.text !== picked.text) continue;
      at = i;
      seen++;
    }
    if (at < 0) {
      this.rankSymbols();   // it is gone: as if the list had just been asked for
      return;
    }
    this.hitPick = at;
    this.hitScroll = scroll;
    this.keepHitInView();
    // The file showed that row: it shows it still. A line picked out before the list opened is left alone.
    if (mark === picked.line) this.showLine(this.hits[at].line + 1);
  }

  /**
   * What the project declares that fits the query, best first, from the files read so far. A row holds the name as
   * `path`, the name of what it is inside as `text`, and which file of the index as `at`.
   */
  private rankNames(): void {
    const q = this.query.toLowerCase().replace(/\//g, ' ');
    const named = this.named;
    const picked = this.hits[this.hitPick];
    const keep = this.hitPick > 0;
    this.namedRanked = named.length;
    this.rankedAt = Date.now();
    this.hits = [];
    this.hitPick = 0;
    // One letter fits nearly every name; one character of Chinese is a word. (Half of a character is none.)
    const c = q.charCodeAt(0);
    if (q.length === 0) return;
    const letter = q.length < 2 && (c < 0x2e80 || (c >= 0xd800 && c < 0xe000));   // it finds only a name that is that letter
    const scored: { at: number; score: number }[] = [];
    for (let i = 0; i < named.length; i++) {
      const s = named[i];
      if (letter && s.lower !== q) continue;
      const score = nameScore(s.lower, q);
      // Of two names that differ only in their capitals, the one written as the query is comes first.
      if (score >= 0) scored.push({ at: i, score: s.name === this.query ? score + 0.5 : s.name.endsWith('.' + this.query) ? score + 0.055 : score });
    }
    scored.sort((a, b) => b.score - a.score || a.at - b.at);
    // Every one of them: only the rows in sight are drawn.
    for (let i = 0; i < scored.length; i++) {
      const s = named[scored[i].at];
      this.hits.push({ path: s.name, line: s.line, col: 0, text: s.inside, at: s.file });
    }
    // A row chosen with the arrows stays chosen when more files have been read.
    if (keep && picked) this.hitPick = Math.max(0, this.hits.findIndex((h) => h.at === picked.at && h.line === picked.line && h.path === picked.path));
    this.keepHitInView();
  }

  /** True while files of the project are still to be read for what they declare. */
  private naming(): boolean {
    return this.palette === 'names' && !!this.index && this.named.length < NAMES_MAX && !(this.index.done && this.namedFiles >= this.index.files.length);
  }

  private linesInView(): number {
    return this.lineH > 0 ? this.codeViewH() / this.lineH : 0;
  }

  /** The files whose names fit the query, best first; with no query, the files shown before this one. */
  private rank(): void {
    const root = this.tree.root;
    if (!root || !this.index) return;
    const asked = this.asked();
    const q = asked.name.toLowerCase();
    const file = (path: string): Hit => ({ path, line: -1, col: 0, text: '', at: 0 });
    if (q.length === 0 && asked.line > 0) {
      this.hits = [];   // ":120" alone means line 120 of the file that is shown
      return;
    }
    if (q.length === 0) {
      const seen = new Set<string>([this.doc ? this.doc.path : '']);
      const out: Hit[] = [];
      for (let i = this.history.length - 1; i >= 0; i--) {
        const p = this.history[i].path;
        if (seen.has(p) || !p.startsWith(root.path + '/')) continue;
        seen.add(p);
        out.push(file(p.slice(root.path.length + 1)));
      }
      this.hits = out;
      return;
    }
    const scored: { path: string; score: number }[] = [];
    const { files, lower } = this.index;
    const picked = this.hits[this.hitPick];
    for (let i = 0; i < files.length; i++) {
      const score = matchScore(lower[i], q);
      if (score >= 0) scored.push({ path: files[i], score });
    }
    this.rankedAt = Date.now();
    scored.sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1));
    this.hits = scored.slice(0, 60).map((s) => file(s.path));
    // A row chosen with the arrows stays chosen when more files arrive.
    const kept = picked && this.hitPick > 0 ? this.hits.findIndex((h) => h.path === picked.path) : -1;
    this.hitPick = kept >= 0 ? kept : 0;
    this.keepHitInView();
  }

  /** What the go-to-file field asks for: a name, and after a colon a line number (0 for none). */
  private asked(): { name: string; line: number } {
    const q = this.query;
    const colon = q.lastIndexOf(':');
    if (this.palette !== 'files' || colon < 0) return { name: q, line: 0 };
    const tail = q.slice(colon + 1);
    for (let i = 0; i < tail.length; i++) {
      const c = tail.charCodeAt(i);
      if (c < 48 || c > 57) return { name: q, line: 0 };
    }
    return { name: q.slice(0, colon), line: tail.length > 0 ? Math.min(Number(tail), 1e9) : 0 };
  }

  /** Bring a line (counted from 1) into view and pick it out. */
  private showLine(n: number): void {
    const doc = this.doc;
    if (!doc || !doc.isText) return;
    const line = Math.max(0, Math.min(doc.lines.length - 1, Math.floor(n) - 1));
    this.markLine = line;
    this.layout();
    this.scrollX = 0;
    this.scrollY = (this.previewing ? this.yOfTop(line) : this.map.firstRow(line) * this.lineH) - Math.round(this.codeViewH() / 3);
    this.clampScroll();
  }

  /** Undo what the go-to-line field showed. */
  private lineBack(): void {
    this.markLine = -1;
    this.scrollX = this.lineFromX;
    this.scrollY = this.yOfTop(this.lineFrom);
    this.clampScroll();
  }

  private searching(): boolean {
    // Past the first lot, not with the bar in hand: it would shrink under the pointer. What is wanted then is read when it
    // is let go. A list made anew meanwhile is read as any first lot is.
    return this.palette === 'search' && !!this.index && this.query.length >= 2 && this.hits.length < this.hitsWanted()
      && !this.searchedAll() && !(this.drag === 'hitBar' && this.hits.length >= HITS_MAX);
  }

  /** True when every file of the project was looked through for what is sought. */
  private searchedAll(): boolean {
    return !!this.index && this.index.done && this.scanned >= this.index.files.length;
  }

  /** How many results the search reads up to: a first lot, and a lot more whenever the list is shown or chosen near its end. */
  private hitsWanted(): number {
    if (this.hitsToEnd) return HITS_ALL;
    const seen = Math.max(this.hitScroll + PALETTE_ROWS, this.hitPick + 1);
    return HITS_MAX * Math.max(1, Math.ceil((seen + HITS_NEAR) / HITS_MAX));
  }

  /** A few milliseconds of the palette's background work per frame: listing the project, then reading it. */
  private work(): void {
    const index = this.index;
    if (!this.palette || !index) return;
    const deadline = Date.now() + 6;
    if (!index.done) {
      index.step(deadline);
      // The list fills in while the project is being listed, a few times a second and once at the end.
      if (this.palette === 'files' && this.asked().name.length > 0 && (index.done || Date.now() - this.rankedAt > 150)) this.rank();
    }
    const q = this.findCase ? this.query : fold(this.query);
    while (this.searching() && this.scanned < index.files.length && Date.now() < deadline) {
      // One more than is kept is asked for, to know that the file holds more.
      const found = searchFile(index.root, index.files[this.scanned++], q, HITS_A_FILE + 1, this.findCase, this.findWord);
      for (let k = 0; k < found.length && k < HITS_A_FILE; k++) this.hits.push(found[k]);
      if (found.length > HITS_A_FILE) this.hitsCut = true;
      if (this.hitsToEnd && found.length > 0) {
        this.hitPick = this.hits.length - 1;
        this.hitScroll = Math.max(0, this.hits.length - PALETTE_ROWS);
        this.hitTurn = 0;
      }
    }
    if (this.palette === 'names') {
      while (this.naming() && this.namedFiles < index.files.length && Date.now() < deadline) {
        declared(index.root, index.files[this.namedFiles], this.namedFiles, this.named, this.namedFor, this.given);   // one reading is of one kind, whatever is pressed meanwhile
        this.namedFiles++;
      }
      // The list fills in while the project is being read, a few times a second and once at the end.
      if (this.named.length > this.namedRanked && (!this.naming() || Date.now() - this.rankedAt > 150)) this.rankNames();
      if (this.defining && !this.naming()) this.settle();
    }
  }

  /** The name of code a character is part of, or '' when it is part of none. */
  private nameAt(line: number, col: number): string {
    const text = this.doc ? this.doc.lines[line] : undefined;
    if (text === undefined || col < 0 || col >= text.length || !isWordCode(text.charCodeAt(col))) return '';
    let a = col, b = col + 1;
    while (a > 0 && isWordCode(text.charCodeAt(a - 1))) a--;
    while (b < text.length && isWordCode(text.charCodeAt(b))) b++;
    if (b - a > 200) return '';
    // What the language's own words, a number, a string or a comment hold is no name of the code.
    const tokens = this.doc!.tokensOf(line);
    let t = 0;
    while (t + 2 < tokens.length && tokens[t] <= col) t += 2;
    const kind = tokens.length > 1 ? tokens[t + 1] : -1;
    const first = text.charCodeAt(a);
    // After a dot one of the language's words is a name like any other (node.type, map.get).
    const own = kind === T_KEYWORD && !(a > 0 && text.charCodeAt(a - 1) === 46);
    if (own || kind === T_NUMBER || kind === T_STRING || kind === T_COMMENT || (first >= 48 && first <= 57)) return '';
    return text.slice(a, b);
  }

  /** True when the name a character is part of is reached through something else: a.name, a->name, a::name. */
  /** How the name at a place is reached: 1 through this (this.name, this.#name), 2 written #name; both may hold. */
  private reach(line: number, col: number): number {
    const text = this.doc ? this.doc.lines[line] : undefined;
    if (text === undefined || col < 0 || col >= text.length) return 0;
    let a = col, how = 0;
    while (a > 0 && isWordCode(text.charCodeAt(a - 1))) a--;
    if (a > 0 && text.charCodeAt(a - 1) === 35) { how = 2; a--; }
    if (a >= 5 && text.startsWith('this.', a - 5) && !(a > 5 && (isWordCode(text.charCodeAt(a - 6)) || text.charCodeAt(a - 6) === 46))) how |= 1;
    return how;
  }

  private afterDot(line: number, col: number): boolean {
    const text = this.doc ? this.doc.lines[line] : undefined;
    if (text === undefined || col < 0 || col >= text.length) return false;
    let a = col;
    while (a > 0 && isWordCode(text.charCodeAt(a - 1))) a--;
    const c = a > 0 ? text.charCodeAt(a - 1) : 0;
    if (c === 46) return text.charCodeAt(a - 2) !== 46;   // a.name, but not ...name or 0..name
    if (c === 35 && a > 1 && text.charCodeAt(a - 2) === 46) return true;   // a.#name
    return c === 64 || (c === 62 && text.charCodeAt(a - 2) === 45) || (c === 58 && text.charCodeAt(a - 2) === 58);   // @name, a->name, a::name
  }

  /**
   * Go to where the project declares a name that stands on `line` of the file shown. The project is read as for the
   * list of its names, and the list is what is left open when the name is declared in several places or in none.
   */
  private define(name: string, line: number, member = false, how = 0): void {
    const doc = this.doc;
    // In a shell script the sign of a value is no part of the name: $name is name.
    if (doc && doc.language.name === 'Shell') name = name.replace(/^\$+/, '');
    if (!name || !doc || !this.tree.root) return;
    if (this.palette) this.closePalette();
    this.openPalette('names', name);
    if (this.palette !== 'names') return;
    this.defining = { path: doc.path, line, member, self: (how & 1) !== 0, hash: (how & 2) !== 0 };
    this.namedFor = this.query;
    this.given = [];
    // A small project is read before the next frame is drawn: the list then never shows for a name declared once.
    const until = Date.now() + 60;
    while (this.defining && Date.now() < until) this.work();
  }

  /** The project has been read: a name declared in one place is gone to. The place it was asked from does not count. */
  private settle(): void {
    const from = this.defining, index = this.index, root = this.tree.root;
    this.defining = null;
    if (!from || !index || !root) return;
    // Read only in part, the project may declare the name again where it was not read: the list says what was found.
    if (this.namedFiles < index.files.length) { this.given = []; return; }
    const q = this.query;
    // The places that declare the name as it is written; failing any, those that list it after what it belongs to
    // (Recv.Name, Foo::bar).
    let one: Named | null = null, count = 0, here = false, beside = false;
    for (let pass = 0; pass < 2 && count === 0 && !here; pass++) {
      for (let i = 0; i < this.named.length; i++) {
        const s = this.named[i];
        if (pass === 0 ? s.name !== q : !belongs(s.name, q)) continue;
        const same = root.path + '/' + index.files[s.file] === from.path;
        if (same) beside = true;   // the file asked in declares a function or a type of that name
        if (same && s.line === from.line) here = true;
        else { one = s; count++; }
      }
    }
    // A constant, a variable, a member of a class or what a function takes: the lines that give the name a value.
    // Reached through a dot it is a member, when any is; alone, it is not one, when any is not.
    const given = this.given, inFile: Named[] = [], others: Named[] = [];
    this.given = [];
    // A function given to a name through a dot (mod.name = function) is kept apart: it counts only when the name
    // is declared nowhere, since it may as well be something put in the place of what is declared elsewhere.
    const handedHere: Named[] = [], handedFar: Named[] = [], ownHere: Named[] = [], ownFar: Named[] = [], fieldHere: Named[] = [], fieldFar: Named[] = [];
    const heldHere: Named[] = [], heldFar: Named[] = [];
    let asked: Named | null = null, askedHanded = false, askedOwn = false, askedField = false, askedHeld = false, mine: Named | null = null, at = -1;
    const lines = this.doc && this.doc.path === from.path ? this.doc.lines : null, lang = lines && this.doc ? this.doc.language : null;
    for (let i = 0; i < given.length; i++) {
      const s = given[i];
      const same = root.path + '/' + index.files[s.file] === from.path;
      if (s.held) {
        // Declared inside a function given to module.exports: looked at when everything else has found nothing.
        if (same && s.line === from.line) askedHeld = true;
        else if (same && s.name === q) heldHere.push(s);
        else heldFar.push(s);
        continue;
      }
      if (s.own && !from.member) continue;   // this.name = … says nothing of a name that stands alone
      if (s.field) {
        // A member written bare in a class. It is what was asked after for certain only when this.name is pressed in
        // that class; else it counts after everything that was found before such members were read.
        if (!from.member || !!s.hidden !== from.hash) continue;   // #name only for a press on #name, and only it
        if (!same) (s.stands ? ownFar : fieldFar).push(s);
        else if (s.line === from.line) { if (!(lines && twice(lines[s.line] ?? '', s.name))) askedField = true; }   // name = Other.name: the press may be on either
        else if (from.self && lines && lang && (at >= 0 || (at = thisClass(lines, lang, from.line)) >= 0) && classOf(lines, lang, s.line) === at) mine = mine ?? s;
        else if (s.stands) ownHere.push(s);   // its class gives it a value through this as well: where that line stood
        else fieldHere.push(s);
        continue;
      }
      if (s.own) {   // after every function given to the name, here or in another file
        if (!same) ownFar.push(s);
        else if (s.line === from.line) askedOwn = true;
        else ownHere.push(s);
      } else if (s.handed) {
        if (!same) handedFar.push(s);
        else if (s.line === from.line) askedHanded = true;
        else handedHere.push(s);
      } else if (!same) others.push(s);
      else if (s.line === from.line) asked = s;
      else inFile.push(s);
    }
    const fit = (list: Named[]): Named[] => list.filter((s) => !!s.member === from.member);
    // The nearest line above the one asked from; failing one, and when `below` allows, the first below.
    const nearest = (list: Named[], below: boolean): Named | null => {
      let near: Named | null = null;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.line > from.line && !below) continue;
        if (!near || (s.line < from.line ? near.line > from.line || s.line > near.line : near.line > from.line && s.line < near.line)) near = s;
      }
      return near;
    };
    // The line asked from declares the name itself, as the kind of thing that was pressed (in `const n = this.n`
    // the line declares the variable, and a press on the member asks after something else).
    const own = !!asked && !!asked.member === from.member;
    if (mine) { this.goTo(index.files[mine.file], mine.line); return; }   // this.name, and its class declares name
    if (!beside && !own) {
      // Nothing of that name is declared as a function or a type in the file asked in: a variable of the file is
      // nearer than a function of another file. A member may stand anywhere in its class; a variable stands above.
      const v = nearest(fit(inFile), from.member);
      if (v) { this.goTo(index.files[v.file], v.line); return; }
    }
    if (count === 0 && !here) {
      // No function or type of that name anywhere. Asked where it is declared, nothing moves; else whatever the
      // file gives that name, of either kind; else the one place of the project that does, or the list of them.
      if (own) { this.closePalette(); return; }
      const v = nearest(inFile, true);
      if (v) { this.goTo(index.files[v.file], v.line); return; }
      const all = fit(others), far = all.length > 0 ? all : others;
      if (far.length === 1) this.goTo(index.files[far[0].file], far[0].line);
      else if (far.length > 1) {
        for (let i = 0; i < far.length; i++) this.named.push(far[i]);
        this.rankNames();
      } else if (asked) this.closePalette();   // the line declares it, as the other kind, and nothing else does
      else if (askedHanded) this.closePalette();   // asked of a line that gives it: nothing moves
      else {
        const h = nearest(handedHere, true), o = handedFar.length > 0 || askedOwn ? null : nearest(ownHere, true), f = nearest(fieldHere, true);
        if (h) this.goTo(index.files[h.file], h.line);
        else if (handedFar.length === 1) this.goTo(index.files[handedFar[0].file], handedFar[0].line);
        else if (handedFar.length > 1) {
          for (let i = 0; i < handedFar.length; i++) this.named.push(handedFar[i]);
          this.rankNames();
        } else if (askedOwn) this.closePalette();   // asked of the line that gives it first: nothing moves
        else if (o) this.goTo(index.files[o.file], o.line);
        else if (ownFar.length === 1) this.goTo(index.files[ownFar[0].file], ownFar[0].line);   // a class of another file
        else if (ownFar.length > 1) {
          for (let i = 0; i < ownFar.length; i++) this.named.push(ownFar[i]);
          this.rankNames();
        } else if (askedField) this.closePalette();   // asked of the line that declares it
        else if (f) this.goTo(index.files[f.file], f.line);   // a member of some class of this file
        else if (fieldFar.length === 1) this.goTo(index.files[fieldFar[0].file], fieldFar[0].line);   // or of another file, last of all
        else if (fieldFar.length > 1) {
          for (let i = 0; i < fieldFar.length; i++) this.named.push(fieldFar[i]);
          this.rankNames();
        } else {
          // Nothing at all: what a function given to module.exports keeps to itself, of this file before another.
          const k = nearest(heldHere, true);
          if (askedHeld) this.closePalette();   // asked of the line that declares it
          else if (k) this.goTo(index.files[k.file], k.line);
          else if (heldFar.length === 1) this.goTo(index.files[heldFar[0].file], heldFar[0].line);
          else if (heldFar.length > 1) {
            for (let i = 0; i < heldFar.length; i++) this.named.push(heldFar[i]);
            this.rankNames();
          }
        }
      }
      return;
    }
    if (count === 1 && one) this.goTo(index.files[one.file], one.line);
    else if (count === 0 && here) this.closePalette();   // it was asked of the one place that declares it
  }

  /** Close the list and show a line (counted from 0) of a file of the project. */
  private goTo(file: string, line: number): void {
    const root = this.tree.root;
    if (!root) return;
    this.closePalette();
    const path = root.path + '/' + file;
    const now = this.history[this.historyAt];
    const same = !!this.doc && this.doc.path === path && !!now && now.path === path;
    const top = same ? this.top() : 0;
    if (same) {
      // The file shown has been gone into: its tab stays, as that of a file gone to does.
      if (this.tabs[this.tabAt]) this.tabs[this.tabAt].kept = true;
      now.soft = false;
    } else this.openPath(path);
    if (this.doc && this.doc.isText) {
      this.showLine(line + 1);
      this.arrive(line);
    }
    if (same && Math.abs(this.top() - top) >= 1) {
      // Another place of the file shown: the place left is one to come back to.
      now.top = top;
      this.history.length = this.historyAt + 1;
      this.history.push({ path, top: 0, soft: false });
      if (this.history.length > 100) this.history.shift();
      this.historyAt = this.history.length - 1;
    }
    this.focus = 'code';
  }

  private paletteBox(): Box & { inputH: number; rowH: number; pad: number; shown: number } {
    const w = Math.min(this.px(720), this.w - this.px(48));
    const inputH = this.px(46), rowH = this.px(30), pad = this.px(6);
    const shown = Math.min(PALETTE_ROWS, this.hits.length);
    if (this.palette === 'line') {
      // A short field over the code, where the line it names shows up underneath.
      const lw = Math.min(this.px(260), this.w - this.px(48));
      const cx = this.codeX + (this.w - this.codeX) / 2;
      return { x: Math.round(Math.max(this.px(24), cx - lw / 2)), y: this.codeTop + this.px(12), w: lw, h: inputH, inputH, rowH, pad, shown: 0 };
    }
    if (this.palette === 'symbols') {
      // At the right of the code, which stays in sight and moves to what is chosen in the list.
      const sw = Math.min(this.px(340), this.w - this.px(48));
      const x = Math.round(Math.max(this.px(24), this.w - sw - this.px(26)));
      return { x, y: this.codeTop + this.px(12), w: sw, h: inputH + (shown > 0 ? shown * rowH + pad * 2 : 0), inputH, rowH, pad, shown };
    }
    return {
      x: Math.round((this.w - w) / 2), y: Math.min(this.px(90), Math.round(this.h * 0.12)),
      w, h: inputH + (shown > 0 ? shown * rowH + pad * 2 : 0), inputH, rowH, pad, shown,
    };
  }

  private hitAt(x: number, y: number): number {
    const b = this.paletteBox();
    const yy = y - b.y - b.inputH - b.pad;
    if (x < b.x || x >= b.x + b.w || yy < 0 || yy >= b.shown * b.rowH) return -1;
    return this.hitScroll + Math.floor(yy / b.rowH);
  }

  private keepHitInView(): void {
    this.hitTurn = 0;   // the list was moved by something other than the wheel
    const most = Math.max(0, this.hits.length - PALETTE_ROWS);
    if (this.hitPick < this.hitScroll) this.hitScroll = this.hitPick;
    else if (this.hitPick >= this.hitScroll + PALETTE_ROWS) this.hitScroll = this.hitPick - PALETTE_ROWS + 1;
    this.hitScroll = Math.max(0, Math.min(most, this.hitScroll));
  }

  private drawPalette(): void {
    const L = this.over;
    const b = this.paletteBox();
    const search = this.palette === 'search';
    const icon = this.atlas.iconSize;
    if (this.palette === 'line') {
      const ty = this.uiTop(b.y, b.inputH, FONT_CODE);
      const total = String(this.doc ? this.doc.lines.length : 0);
      const totalW = L.measure(FONT_CODE, total) + this.px(16);
      L.rect(b.x - 1, b.y - 1, b.w + 2, b.h + 2, C.panelEdge, 1, this.px(11));
      L.rect(b.x, b.y, b.w, b.h, C.panel, 1, this.px(10));
      L.text(FONT_CODE, ':', b.x + this.px(16), ty, C.faint);
      this.field(L, FONT_CODE, this.query, b.x + this.px(30), ty, b.x + b.w - totalW - this.px(16), b.y + this.px(13), b.inputH - this.px(26));
      L.text(FONT_CODE, total, b.x + b.w - totalW, ty, C.faint);
      return;
    }
    if (this.palette === 'symbols') {
      L.rect(b.x - 1, b.y - 1, b.w + 2, b.h + 2, C.panelEdge, 1, this.px(11));
      L.rect(b.x, b.y, b.w, b.h, C.panel, 1, this.px(10));
      const ty = this.uiTop(b.y, b.inputH, FONT_UI);
      this.field(L, FONT_UI, this.query, b.x + this.px(16), ty, b.x + b.w - this.px(16), b.y + this.px(13), b.inputH - this.px(26));
      if (b.shown > 0) L.rect(b.x, b.y + b.inputH - 1, b.w, 1, C.panelEdge);
      const x = b.x + b.pad, w = b.w - b.pad * 2;
      const right = x + w - this.px(12);
      const listed = this.query.length === 0;
      const font = this.doc && this.doc.language.mode === 'markdown' ? FONT_UI : FONT_CODE;   // headings are prose
      for (let i = 0; i < b.shown; i++) {
        const hit = this.hits[this.hitScroll + i];
        if (!hit) break;
        const y = b.y + b.inputH + b.pad + i * b.rowH;
        if (this.hitScroll + i === this.hitPick) L.rect(x, y + 1, w, b.rowH - 2, C.accent, 0.22, this.px(6));
        const uy = this.uiTop(y, b.rowH, font);
        // In the file's order what is inside something stands further in; picked out by name, what it is inside follows it.
        const nameEnd = L.text(font, hit.path, x + this.px(10) + (listed ? Math.min(hit.at, 6) * this.px(14) : 0), uy, C.bright, 1, right, true);
        if (!listed && hit.text) L.text(font, hit.text, nameEnd + this.px(10), uy, C.faint, 1, right, true);
      }
      this.drawHitBar(b);
      return;
    }
    L.rect(0, 0, this.w, this.h, 0x000000, C.scrim);
    L.rect(b.x - 1, b.y - 1, b.w + 2, b.h + 2, C.panelEdge, 1, this.px(11));
    L.rect(b.x, b.y, b.w, b.h, C.panel, 1, this.px(10));

    const ty = this.uiTop(b.y, b.inputH, FONT_UI);
    const count = search && this.query.length >= 2 ? `${this.hits.length}${this.hitsCut || (this.hits.length >= HITS_MAX && !this.searchedAll()) ? '+' : ''}` : '';
    const countW = count ? L.measure(FONT_UI, count) + this.px(10) : 0;
    // The search has find's two choices at the end of its field, and the count before them.
    const end = search ? this.findChoice(1, true).x : b.x + b.w - this.px(8);
    const names = this.palette === 'names';
    L.icon(search || names ? ICON_SEARCH : ICON_FILE, b.x + this.px(14), b.y + Math.round((b.inputH - icon) / 2), C.dim);
    this.field(L, FONT_UI, this.query, b.x + this.px(42), ty, end - countW - this.px(8), b.y + this.px(13), b.inputH - this.px(26));
    if (count) L.text(FONT_UI, count, end - countW, ty, this.hits.length || this.searching() ? C.dim : C.bad);
    if (search) this.drawChoices(L, true);
    if (b.shown > 0) L.rect(b.x, b.y + b.inputH - 1, b.w, 1, C.panelEdge);
    if ((this.searching() || this.naming()) && this.index) {
      // How much of the project has been read so far.
      const part = this.index.done ? (names ? this.namedFiles : this.scanned) / Math.max(1, this.index.files.length) : 0;
      L.rect(b.x + this.px(10), b.y + b.inputH - 1, Math.round((b.w - this.px(20)) * Math.max(0.03, part)), Math.max(1, this.px(1.5)), C.accent);
    } else if (names && this.index && this.named.length >= NAMES_MAX && this.namedFiles < this.index.files.length) {
      // The reading stopped at as many names as are kept: the bar stays where it got to.
      const part = this.namedFiles / this.index.files.length;
      L.rect(b.x + this.px(10), b.y + b.inputH - 1, Math.round((b.w - this.px(20)) * Math.max(0.03, part)), Math.max(1, this.px(1.5)), C.bad);
    }

    const x = b.x + b.pad, w = b.w - b.pad * 2;
    const right = x + w - this.px(12);
    const qn = this.query.length;
    for (let i = 0; i < b.shown; i++) {
      const hit = this.hits[this.hitScroll + i];
      if (!hit) break;
      const y = b.y + b.inputH + b.pad + i * b.rowH;
      if (this.hitScroll + i === this.hitPick) L.rect(x, y + 1, w, b.rowH - 2, C.accent, 0.22, this.px(6));
      if (names) {
        // The name, what it is declared inside, and at the right the file and line it is in.
        const file = this.index ? this.index.files[hit.at] || '' : '';
        const base = file.slice(file.lastIndexOf('/') + 1);
        // A long file name is cut, not the line after it.
        const lineText = `:${hit.line + 1}`;
        const lineW = L.measure(FONT_UI, lineText);
        const half = x + Math.round(w / 2);
        const fits = right - L.measure(FONT_UI, base) - lineW >= half;
        const whereX = fits ? right - L.measure(FONT_UI, base) - lineW : half;
        const look = iconFor(base, false, false);
        const cy = this.uiTop(y, b.rowH, FONT_CODE);
        L.icon(look.icon, x + this.px(10), y + Math.round((b.rowH - icon) / 2), tone(look.color));
        const nameEnd = L.text(FONT_CODE, hit.path, x + this.px(36), cy, C.bright, 1, whereX - this.px(16), true);
        if (hit.text) L.text(FONT_CODE, hit.text, nameEnd + this.px(12), cy, C.faint, 1, whereX - this.px(16), true);
        const uy = this.uiTop(y, b.rowH, FONT_UI);
        // The line follows where the name ended. A name too long is cut where the line still has its place.
        if (fits || right - lineW >= whereX) {
          L.text(FONT_UI, base, whereX, uy, C.dim, 1, fits ? right : right - lineW, true);
          L.text(FONT_UI, lineText, L.ended, uy, C.dim, 1, right);
        }
        continue;
      }
      const slash = hit.path.lastIndexOf('/');
      const name = hit.path.slice(slash + 1);
      const look = iconFor(name, false, false);
      const uy = this.uiTop(y, b.rowH, FONT_UI);
      L.icon(look.icon, x + this.px(10), y + Math.round((b.rowH - icon) / 2), tone(look.color));
      if (hit.line < 0) {
        const nameEnd = L.text(FONT_UI, name, x + this.px(36), uy, C.bright, 1, right, true);
        if (slash > 0) L.text(FONT_UI, hit.path.slice(0, slash), nameEnd + this.px(10), uy, C.faint, 1, right, true);
      } else {
        const textX = x + this.px(220);
        L.text(FONT_UI, name, x + this.px(36), uy, C.text, 1, textX - this.px(60), true);
        L.text(FONT_UI, `:${hit.line + 1}`, L.ended, uy, C.faint, 1, textX - this.px(8));
        const cy = this.uiTop(y, b.rowH, FONT_CODE);
        const mx = textX + L.measure(FONT_CODE, hit.text.slice(0, hit.at));
        const mw = L.measure(FONT_CODE, hit.text.slice(hit.at, hit.at + qn));
        if (mx + mw <= right) L.rect(mx, y + this.px(5), mw, b.rowH - this.px(10), C.match, 0.3, this.px(3));
        L.text(FONT_CODE, hit.text, textX, cy, C.dim, 1, right);
      }
    }
    this.drawHitBar(b);
  }

  /** How far down the list the rows shown are. */
  private drawHitBar(b: Box & { inputH: number; rowH: number; pad: number; shown: number }): void {
    const bar = this.hitBar(b);
    if (bar) this.over.rect(bar.x, bar.y, bar.w, bar.h, C.hover, this.drag === 'hitBar' ? 0.5 : 0.3, this.px(2));
  }

  /** The bar at the side of a list that does not fit; `top` and `track` are where it runs. */
  private hitBar(b: Box & { inputH: number; rowH: number; pad: number; shown: number }): (Box & { top: number; track: number }) | null {
    if (this.hits.length <= b.shown || b.shown <= 0) return null;
    const track = b.shown * b.rowH, top = b.y + b.inputH + b.pad;
    const bh = Math.max(this.px(20), Math.round((track * b.shown) / this.hits.length));
    const by = top + Math.round(((track - bh) * this.hitScroll) / (this.hits.length - b.shown));
    return { x: b.x + b.w - this.px(5), y: by, w: this.px(3), h: bh, top, track };
  }

  /** Show the list from a row on; the row chosen stays in sight, and the file shows what is chosen. */
  private scrollHits(to: number): void {
    const from = this.hitScroll;
    this.hitScroll = Math.max(0, Math.min(Math.max(0, this.hits.length - PALETTE_ROWS), to));
    if (this.hitScroll !== from) this.hitsToEnd = false;   // moved away from the end: the list stays where it was put
    const pick = Math.max(this.hitScroll, Math.min(this.hitScroll + PALETTE_ROWS - 1, this.hitPick));
    if (pick !== this.hitPick && this.palette === 'symbols' && this.hits[pick]) this.showLine(this.hits[pick].line + 1);
    this.hitPick = pick;
  }

  /** Go to a row of the palette: the file, and for a search hit the line, with the word marked as find marks it. */
  private take(index: number): void {
    const hit = this.hits[index];
    const root = this.tree.root;
    const search = this.palette === 'search';
    const q = this.query;
    const line = this.asked().line;
    if (!root) return;
    if (this.palette === 'symbols') {
      if (!hit) return;
      this.closePalette(true);
      this.showLine(hit.line + 1);
      this.focus = 'code';
      this.arrive(hit.line);
      return;
    }
    if (this.palette === 'names') {
      const file = hit && this.index ? this.index.files[hit.at] : undefined;
      if (!hit || file === undefined) return;
      this.goTo(file, hit.line);
      return;
    }
    if (!hit) {
      if (line > 0 && this.asked().name.length === 0 && this.doc && this.doc.isText) {
        this.closePalette();
        this.showLine(line);
        this.focus = 'code';
        this.arrive(line - 1);
      }
      return;
    }
    this.closePalette();
    this.openPath(root.path + '/' + hit.path);
    if (line > 0) {
      this.showLine(line);
      this.arrive(line - 1);
    }
    if (!search || !this.doc || !this.doc.isText) return;
    this.arrive(hit.line, hit.col);
    this.findQuery = q;
    this.findOpen = true;
    this.focus = 'code';
    this.search(false);
    const at = this.matches.findIndex((m) => m.line === hit.line && m.col === hit.col);
    if (at >= 0) this.showMatch(at);
    else {
      this.layout();
      const line = Math.min(hit.line, this.doc.lines.length - 1);
      this.scrollY = (this.previewing ? this.yOfTop(line) : this.map.firstRow(line) * this.lineH) - Math.round(this.codeViewH() / 3);
      this.clampScroll();
    }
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

    const rows = this.rows;
    const listing = this.changesOn;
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
      const x = padX + n.depth * indent - (listing ? this.px(13) : 0);   // a list has no marks for folders to make room for
      const ty = this.uiTop(y, this.rowH, FONT_UI);
      if (n.dir) L.text(FONT_UI, n.open ? '▾' : '▸', x, ty, C.faint);
      const look = iconFor(n.name, n.dir, n.open);
      L.icon(look.icon, x + this.px(15), y + Math.round((this.rowH - this.atlas.iconSize) / 2), n.dir ? C.folderIcon : tone(look.color));
      const c = listing ? this.changes.byPath.get(n.path) : undefined;
      if (!c) {
        const color = selected ? C.bright : n.dir ? C.folder : n.name.startsWith('.') ? C.dim : C.text;
        L.text(FONT_UI, n.name, x + this.px(38), ty, color, 1, W - this.px(10), true);
        continue;
      }
      // A changed file: its name, the folder it is in, and at the right how many lines came and went.
      let right = W - this.px(16);
      if (c.removed > 0) {
        const s = '−' + c.removed;
        right -= L.measure(FONT_UI, s);
        L.text(FONT_UI, s, right, ty, C.bad);
        right -= this.px(8);
      }
      if (c.added > 0) {
        const s = '+' + c.added;
        right -= L.measure(FONT_UI, s);
        L.text(FONT_UI, s, right, ty, C.added);
        right -= this.px(8);
      }
      const color = c.status === NEW ? C.added : c.status === GONE ? C.bad : selected ? C.bright : C.text;
      const end = L.text(FONT_UI, n.name, x + this.px(38), ty, color, 1, right, true);
      const cut = c.rel.lastIndexOf('/');
      if (cut > 0 && end + this.px(40) < right) L.text(FONT_UI, c.rel.slice(0, cut), end + this.px(8), ty, C.faint, 1, right, true);
    }

    // Header over the rows.
    L.rect(0, 0, W, this.headH, C.side);
    const hb = this.headBox();
    const lit = this.hoverHead || this.switcher;
    if (lit) L.rect(hb.x, hb.y, hb.w, hb.h, C.hover, this.switcher ? 0.14 : 0.08, this.px(6));
    const cb = this.changesBox();
    const headEnd = hb.x + hb.w - this.px(6);
    L.text(FONT_UI_BOLD, root.name.toUpperCase(), padX, this.uiTop(0, this.headH, FONT_UI_BOLD), lit ? C.text : C.sideHeader, 1, headEnd - this.px(18), true);
    L.icon(ICON_CHEVRON, Math.min(L.ended + this.px(2), headEnd - this.px(16)), Math.round((this.headH - this.atlas.iconSize) / 2), lit ? C.text : C.faint);
    if (cb) {
      // The changed files: how many there are, and the mark that turns their list on and off.
      const on = this.changesOn, hot = this.hoverChanges;
      if (on || hot) L.rect(cb.x, cb.y, cb.w, cb.h, on ? C.accent : C.hover, on ? 0.22 : 0.08, this.px(6));
      const n = this.changes.list.length;
      const ink = on ? C.bright : hot ? C.text : n > 0 ? C.sideHeader : C.faint;
      if (n > 0) L.text(FONT_UI, String(n), cb.x + this.px(7), this.uiTop(0, this.headH, FONT_UI), ink);
      L.icon(ICON_CHANGES, cb.x + cb.w - this.px(7) - this.atlas.iconSize, Math.round((this.headH - this.atlas.iconSize) / 2), ink);
    }
    L.rect(0, this.headH - 1, W, 1, C.line, this.treeScroll > 0 ? 1 : 0);

    const bar = this.treeBar();
    if (bar) L.rect(bar.x, bar.y, bar.w, bar.h, C.hover, this.drag === 'treeBar' ? 0.45 : 0.25, bar.w / 2);
    this.drawDivider();
  }

  /** Where each tab is in the strip above the code. They narrow to fit; past that the strip scrolls. */
  private tabBoxes(): Box[] {
    const L = this.chrome;
    const avail = this.w - this.codeX;
    const most = this.px(240), least = this.px(100);
    const fixed = this.px(12) + this.atlas.iconSize + this.px(8) + this.px(34);
    const widths = this.tabs.map((t) => Math.min(most, fixed + Math.ceil(L.measure(FONT_UI, t.doc.name))));
    let total = 0;
    for (const w of widths) total += w;
    if (total > avail && avail > 0) {
      const k = avail / total;
      total = 0;
      for (let i = 0; i < widths.length; i++) {
        widths[i] = Math.max(Math.min(least, widths[i]), Math.floor(widths[i] * k));
        total += widths[i];
      }
    }
    if (this.tabReveal) {
      this.tabReveal = false;
      let left = 0;
      for (let i = 0; i < this.tabAt; i++) left += widths[i];
      const w = widths[this.tabAt] ?? 0;
      if (left < this.tabScroll) this.tabScroll = left;
      else if (left + w > this.tabScroll + avail) this.tabScroll = left + w - avail;
    }
    this.tabScroll = Math.max(0, Math.min(this.tabScroll, total - avail));
    const out: Box[] = [];
    let x = this.codeX - Math.round(this.tabScroll);
    for (const w of widths) {
      out.push({ x, y: 0, w, h: this.tabH });
      x += w;
    }
    return out;
  }

  /** Whether a tab is being carried (pressed, and moved far enough). */
  private get held(): boolean {
    return this.drag === 'tab' && this.carrying && this.tabAt >= 0;
  }

  /** Let go of the tab in hand; it stays where it is, in view. */
  private dropTab(): void {
    if (this.drag !== 'tab') return;
    const carried = this.carrying;
    this.drag = null;
    this.carrying = false;
    this.carryOn = false;
    if (carried) {
      this.tabReveal = true;
      this.hoverTabAt(this.mx, this.my);   // the tabs are in other places now
    }
  }

  /** Where the left edge of the tab in hand is drawn: under the pointer, within the strip. */
  private carriedX(w: number): number {
    return Math.max(this.codeX, Math.min(this.w - w, this.mx - this.dragOffset));
  }

  /**
   * The tab in hand follows the pointer along the strip: it takes the place of each neighbour whose middle the
   * pointer, or its own middle, passes. Either alone falls short at an end of the strip, where the tab is held back.
   */
  private carryTab(px: number): void {
    this.carryOn = false;
    if (!this.carrying && Math.abs(px - this.dragFrom) < this.px(6)) return;
    this.carrying = true;
    const at = this.tabAt;
    if (at < 0) return;
    const x = Math.max(this.codeX, Math.min(this.w, px));   // beyond the strip counts as at its end
    // Near an end of a strip that scrolls, bring the tabs beyond it into reach.
    const edge = this.px(28);
    const was = this.tabScroll;
    if (x < this.codeX + edge) this.tabScroll -= this.px(14);
    else if (x > this.w - edge) this.tabScroll += this.px(14);
    const boxes = this.tabBoxes();
    this.carryOn = this.tabScroll !== was;
    const mid = x - this.dragOffset + boxes[at].w / 2;
    const lo = Math.min(x, mid), hi = Math.max(x, mid);
    let to = at;
    while (to > 0 && lo < boxes[to - 1].x + boxes[to - 1].w / 2) to--;
    while (to < boxes.length - 1 && hi > boxes[to + 1].x + boxes[to + 1].w / 2) to++;
    if (to === at) return;
    const [tab] = this.tabs.splice(at, 1);
    tab.kept = true;
    this.tabs.splice(to, 0, tab);
    this.tabAt = to;
  }

  /** The button that closes a tab, inside its box. */
  private closeBox(b: Box): Box {
    const side = this.px(20);
    return { x: b.x + b.w - side - this.px(8), y: Math.round((b.h - side) / 2), w: side, h: side };
  }

  /** The tab under a point, and whether the point is on its close button. */
  private tabHit(x: number, y: number): { index: number; close: boolean } {
    if (!this.doc || y < 0 || y >= this.tabH || x < this.codeX) return { index: -1, close: false };
    const boxes = this.tabBoxes();
    for (let i = 0; i < boxes.length; i++) {
      if (x >= boxes[i].x && x < boxes[i].x + boxes[i].w) return { index: i, close: this.inRect(this.closeBox(boxes[i]), x, y) };
    }
    return { index: -1, close: false };
  }

  private hoverTabAt(x: number, y: number): void {
    const hit = this.tabHit(x, y);
    this.hoverTab = hit.index;
    this.hoverClose = hit.close;
  }

  private drawTabs(): void {
    const B = this.chrome;
    const x0 = this.codeX, H = this.tabH;
    const icon = this.atlas.iconSize;
    B.rect(x0, 0, this.w - x0, H, C.strip);
    B.rect(x0, H - 1, this.w - x0, 1, C.line);
    const boxes = this.tabBoxes();
    let carried = -1;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (this.held && i === this.tabAt) carried = i;   // its place stays empty; the tab itself is drawn last
      else if (b.x + b.w > x0 && b.x < this.w) this.drawTab(B, i, b);
    }
    if (carried >= 0) {
      // Above the strip's text, so on the layer over it.
      const b = boxes[carried];
      const x = this.carriedX(b.w);
      this.over.rect(x - 1, 0, 1, H, C.line);
      this.drawTab(this.over, carried, { x, y: 0, w: b.w, h: H });
    }
  }

  private drawTab(B: Layer, i: number, b: Box): void {
    const x0 = this.codeX, H = this.tabH;
    const icon = this.atlas.iconSize;
    const ty = this.uiTop(0, H, FONT_UI);
    const t = this.tabs[i];
    const on = i === this.tabAt, hot = i === this.hoverTab && !this.drag;
    // The strip scrolls under the tree: what is left of it is cut off there.
    const left = Math.max(b.x, x0), right = b.x + b.w;
    if (on) {
      B.rect(left, 0, right - left, H, C.bar);
      B.rect(left, 0, right - left, this.px(2), C.accent);
    } else if (hot) B.rect(left, 0, right - left, H - 1, C.hover, 0.06);
    if (right - 1 >= x0) B.rect(right - 1, on ? 0 : this.px(10), 1, on ? H : H - this.px(20), C.line);
    const look = iconFor(t.doc.name, false, false);
    const ix = b.x + this.px(12);
    if (ix >= x0) B.icon(look.icon, ix, Math.round((H - icon) / 2), tone(look.color), on || hot ? 1 : 0.7);
    const c = this.closeBox(b);
    const changed = t.doc.dirty;
    const closing = on || hot || changed;
    // A tab that is not kept has its name set back, as it is about to be replaced.
    const color = on ? (t.kept ? C.bright : C.hover) : t.kept ? C.dim : C.faint;
    const tx = ix + icon + this.px(8);
    if (tx >= x0) B.text(FONT_UI, t.doc.name, tx, ty, color, 1, closing ? c.x - this.px(4) : right - this.px(8), true);   // a name that fits its tab ends just short of the mark that closes it
    if (closing && c.x >= x0) {
      if (hot && this.hoverClose) B.rect(c.x, c.y, c.w, c.h, C.hover, 0.16, this.px(5));
      if (changed && !(hot && this.hoverClose)) {
        // Changes that are not saved: a dot where the mark that closes the tab is, until the pointer is on it.
        const r = this.px(4);
        B.rect(c.x + Math.round(c.w / 2) - r, c.y + Math.round(c.h / 2) - r, r * 2, r * 2, t.doc.behind || t.doc.refused ? C.bad : on ? C.bright : C.dim, 1, r);
      } else B.icon(ICON_CLOSE, c.x + Math.round((c.w - icon) / 2), c.y + Math.round((c.h - icon) / 2), hot && this.hoverClose ? C.bright : C.dim);
    }
  }

  /** A Markdown file as a page: the boxes, then the text, with the matches of find marked where the page shows them. */
  private drawPage(page: Page): void {
    const L = this.codeL;
    const x0 = this.pageX() - Math.round(this.scrollX), y0 = this.codeTop - Math.round(this.scrollY);
    const top = this.scrollY, bottom = this.scrollY + this.codeViewH();
    const runs = page.runs;
    let lo = 0, hi = runs.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (runs[mid].y + runs[mid].h <= top) lo = mid + 1; else hi = mid; }
    for (const p of page.pictures) {
      if (p.y + p.h < top || p.y > bottom) continue;
      const file = this.pictureFiles.get(this.picturePaths.get(p.src) ?? '');
      if (!file) continue;
      if (!file.picture && !file.lost) {
        file.picture = this.host.readImage(this.picturePaths.get(p.src)!);
        file.lost = !file.picture;   // it is not tried again until the file changes
      }
      if (!file.picture) continue;
      file.seen = this.frames;
      this.pagePictures.show(file.picture, x0 + p.x, y0 + p.y, p.w, p.h);
    }
    // The pixels of a dozen pictures are kept; of the rest only the size, and they are read again when they come into view.
    let held = 0;
    for (const f of this.pictureList) if (f.picture) held++;
    for (const f of this.pictureList) {
      if (held <= 12) break;
      if (f.picture && f.seen < this.frames) { f.picture = null; held--; }
    }
    // What is selected lies under everything else of the page, so that the lines through and under words stay seen.
    const picked = this.pageSelection();
    for (let i = Math.max(0, lo - 64); picked && i < runs.length && runs[i].y <= bottom; i++) {
      const r = runs[i];
      if (r.y + r.h <= top || r.seq < picked[0].seq || r.seq > picked[1].seq || r.cell === MARK) continue;
      const font = FACE_FONT[r.face];
      const from = r.seq === picked[0].seq ? picked[0].off : 0, to = r.seq === picked[1].seq ? picked[1].off : r.text.length;
      const tab = r.text === '\t';
      const a = tab ? (from > 0 ? r.w : 0) : L.measure(font, r.text.slice(0, from));
      let b = tab ? (to > 0 ? r.w : 0) : to === r.text.length ? r.w : L.measure(font, r.text.slice(0, to));
      // To the next run of the same line when that is taken too, so that the room between them is not a hole.
      const next = r.seq < picked[1].seq ? page.reading[r.seq + 1] : null;
      if (next && next.y === r.y && next.cell === r.cell && next.block === r.block && next.x > r.x + b) b = next.x - r.x;
      if (b > a) L.rect(x0 + r.x + a, y0 + r.y, b - a, r.h, C.selection, 0.85);
    }
    for (const b of page.boxes) {
      if (b.y + b.h < top || b.y > bottom) continue;
      const x = x0 + b.x, y = y0 + b.y;
      if (b.kind === B_CODE) L.rect(x, y, b.w, b.h, C.hover, 0.07, this.px(6));
      else if (b.kind === B_INLINE) L.rect(x, y, b.w, b.h, C.hover, 0.1, this.px(4));
      else if (b.kind === B_QUOTE) L.rect(x, y, b.w, b.h, C.hover, 0.3);
      else if (b.kind === B_RULE || b.kind === B_LINE || b.kind === B_HEAD) L.rect(x, y, b.w, b.h, C.line);
      else if (b.kind === B_STRIKE) L.rect(x, y, b.w, b.h, C.dim);
      else if (b.kind === B_UNDER) L.rect(x, y, b.w, b.h, C.accent, 0.45);
      else if (b.kind === B_BOX || b.kind === B_BOX_DONE) {
        const edge = Math.max(1, this.px(1.5));
        L.rect(x, y, b.w, b.h, b.kind === B_BOX_DONE ? C.accent : C.dim, 1, this.px(3));
        if (b.kind === B_BOX) L.rect(x + edge, y + edge, b.w - edge * 2, b.h - edge * 2, C.code, 1, this.px(2));
        else L.icon(ICON_CHECK, x + Math.round((b.w - this.atlas.iconSize) / 2), y + Math.round((b.h - this.atlas.iconSize) / 2), 0xffffff);
      }
    }
    if (this.markLine >= 0) {
      // The line gone to: a bar in the margin beside it.
      const box = this.matchBox({ line: this.markLine, col: 0 });
      const lineRuns = this.pageLines.get(this.markLine);
      const my = lineRuns && lineRuns.length ? lineRuns[0].y : box.y, mh = lineRuns && lineRuns.length ? lineRuns[0].h : box.h;
      L.rect(x0 - this.px(14), y0 + my + this.px(3), this.px(3), mh - this.px(6), C.accent, 1, this.px(1.5));
    }
    const matches = this.matches;
    const qn = this.findQuery.length;
    for (let i = Math.max(0, lo - 64); i < runs.length && runs[i].y <= bottom; i++) {
      const r = runs[i];
      if (r.y + r.h <= top) continue;
      const font = FACE_FONT[r.face];
      const x = x0 + r.x, y = y0 + r.y;
      if (matches.length > 0 && r.col >= 0 && qn > 0) {
        let a = 0, z = matches.length;
        while (a < z) { const mid = (a + z) >> 1; if (matches[mid].line < r.line) a = mid + 1; else z = mid; }
        for (; a < matches.length && matches[a].line === r.line; a++) {
          const from = Math.max(matches[a].col, r.col), to = Math.min(matches[a].col + qn, r.col + r.text.length);
          if (from >= to) continue;
          const mx = x + L.measure(font, r.text.slice(0, from - r.col));
          L.rect(mx, y + this.px(2), L.measure(font, r.text.slice(from - r.col, to - r.col)), r.h - this.px(4), C.match, a === this.matchIndex ? C.matchOn : C.matchOff, this.px(3));
        }
      }
      const color = r.kind >= K_TOKEN ? C.tokens[r.kind - K_TOKEN] ?? C.text
        : r.kind === K_LINK ? C.accent : r.kind === K_HEAD ? C.bright : r.kind === K_DIM ? C.dim : r.kind === K_CODE ? C.bright : C.text;
      L.text(font, r.text, x, this.uiTop(y, r.h, font), color);
    }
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
    if (this.previewing) return null;   // a page shows none, so there is none to copy or to search for
    const a = this.selA, b = this.selB;
    if (!a || !b || (a.line === b.line && a.col === b.col)) return null;
    return a.line < b.line || (a.line === b.line && a.col < b.col) ? [a, b] : [b, a];
  }

  /**
   * Cells from the start of a line to a character index. `from` and `fromCells` start the count at a character
   * whose cells are known already (the start of a row), so that a very long line is not walked from its beginning.
   */
  private cellsTo(line: string, col: number, from = 0, fromCells = 0): number {
    let cells = fromCells;
    const cellW = this.cell;
    const end = Math.min(col, line.length);
    for (let k = from; k < end; k++) {
      let cp = line.charCodeAt(k);
      if (cp === 9) { cells += TAB - (cells % TAB); continue; }
      if (cp >= 0xd800 && cp < 0xdc00 && k + 1 < line.length) { cp = line.codePointAt(k)!; k++; }
      if (cp < 32) continue;
      cells += this.atlas.get(FONT_CODE, cp).advance / cellW;
    }
    return cells;
  }

  /** x offset (from the start of the text) of a character index in a line that is not folded. */
  private colToX(line: string, col: number): number {
    return this.cellsTo(line, col) * this.cell;
  }

  /** x offset of a character index within row `r` of a line's rows. */
  private xInRow(line: string, rows: Rows, r: number, col: number): number {
    const cells = this.cellsTo(line, col, rows.starts[r], rows.cells[r]) - rows.cells[r] + (r > 0 ? rows.indent : 0);
    return cells * this.cell;
  }

  /**
   * The character index at x within row `r` of a line's rows: the gap between characters that is nearest, or
   * with `on` the character that x is on: -1 when x is before the first one of the row, -2 past the last.
   */
  private xToCol(line: string, rows: Rows, r: number, x: number, on = false): number {
    const cellW = this.cell;
    const end = r + 1 < rows.starts.length ? rows.starts[r + 1] : line.length;
    const base = rows.cells[r] - (r > 0 ? rows.indent : 0);
    let cells = rows.cells[r];
    if (on && x < (cells - base) * cellW) return -1;
    for (let k = rows.starts[r]; k < end; k++) {
      let cp = line.charCodeAt(k);
      let width: number;
      let extra = 0;
      if (cp === 9) width = TAB - (cells % TAB);
      else {
        if (cp >= 0xd800 && cp < 0xdc00 && k + 1 < line.length) { cp = line.codePointAt(k)!; extra = 1; }
        width = cp < 32 ? 0 : this.atlas.get(FONT_CODE, cp).advance / cellW;
      }
      if (x < (cells - base + (on ? width : width / 2)) * cellW) return k;
      cells += width;
      k += extra;
    }
    return on ? -2 : end;
  }

  /**
   * A stretch of one line, from character `a` to `b`, as a rectangle on each of its rows that is in view (rows
   * `r0` up to `r1`). `tail` adds a cell after the end of the line, the way a selection shows that it goes on.
   */
  private band(line: string, rows: Rows, a: number, b: number, tail: boolean, r0: number, r1: number, y0: number, originX: number, inset: number, color: number, alpha: number, radius: number): void {
    const n = rows.starts.length;
    for (let r = Math.max(r0, rowOfCol(rows, a)); r < r1; r++) {
      const start = rows.starts[r];
      if (start > b) break;
      const end = r + 1 < n ? rows.starts[r + 1] : line.length;
      const s = Math.max(a, start), e = Math.min(b, end);
      const more = tail && r === n - 1;
      if (e < s || (e === s && !more)) continue;
      const x = this.xInRow(line, rows, r, s);
      const w = this.xInRow(line, rows, r, e) - x + (more ? this.cell : 0);
      this.codeL.rect(originX + x, y0 + r * this.lineH + inset, w, this.lineH - inset * 2, color, alpha, radius);
    }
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
    } else if (this.previewing && this.page) {
      this.drawPage(this.page);
    } else {
      const f = this.atlas.fonts[FONT_CODE];
      const cellW = this.cell;
      const lineH = this.lineH;
      const map = this.map;
      const folded = map.cols > 0;
      const textDy = Math.round((lineH - f.ascent - f.descent) / 2);
      const firstRow = Math.max(0, Math.floor(this.scrollY / lineH));
      const lastRow = Math.min(map.rows, Math.ceil((this.scrollY + this.codeViewH()) / lineH));
      const first = map.lineAt(firstRow);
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
      // The caret, while the text takes what is typed; where it is drawn is where the input method shows its choices.
      const caret = this.editing() ? this.selB : null;
      const composing = this.composeAt && this.composeDoc === doc ? this.composeAt : null;
      // The lines that differ from the last commit, while the text is the one on disk.
      const marks = doc.dirty ? [] : this.marksNow();
      let mk = 0;
      while (mk < marks.length && marks[mk].to < first) mk++;
      const markX = textLeft - this.px(9), markW = Math.max(2, this.px(3));
      if (caret) {
        this.caret = null;
        this.caretIn = 'code';
      }
      // The word that is selected is marked wherever else it stands in view.
      const echo = this.drag === 'select' ? '' : this.wordSelected(sel);
      // The pressed bracket and its partner, for as long as nothing else has been selected since.
      const at = this.pairAt, sa = this.selA, sb = this.selB;
      let pa: Pos | null = null, pb: Pos | null = null;
      if (at && sa && sb && this.pairDoc === doc && sa.line === at.line && sa.col === at.col && sb.line === at.line && sb.col === at.col) {
        pa = this.pairA;
        pb = this.pairB;
      }

      for (let i = first; i < doc.lines.length; i++) {
        const row0 = map.firstRow(i);
        if (row0 >= lastRow) break;
        const rows = map.rowsIn(i);
        const count = rows.starts.length;
        // The rows of this line that are in view.
        const r0 = Math.max(0, firstRow - row0), r1 = Math.min(count, lastRow - row0);
        const y0 = this.codeTop + row0 * lineH - this.scrollY;
        const line = doc.lines[i];
        const marked = i === this.markLine;
        if (marked) {
          L.rect(textLeft, y0 + r0 * lineH, viewW, (r1 - r0) * lineH, C.accent, 0.16);
          G.rect(x0, y0 + r0 * lineH, this.gutterW, (r1 - r0) * lineH, C.accent, 0.16);
        }

        if (echo) {
          // Of a line that is not folded, only what is in view is looked at: a line can be very long.
          const single = count === 1;
          let from = 0, to = line.length;
          if (single && line.length > 2000) {
            from = Math.max(0, this.xToCol(line, rows, 0, textLeft - originX) - echo.length);
            to = Math.min(line.length, this.xToCol(line, rows, 0, right - originX) + echo.length);
            const c = line.charCodeAt(from);
            if (from > 0 && c >= 0xdc00 && c < 0xe000) from--;   // not from the middle of a character
          } else if (!single && r0 > 0) from = Math.max(0, rows.starts[r0] - echo.length);   // the rows above are not in view
          let seen = 0, tried = 0;
          let known = from, cells = single ? this.cellsTo(line, from) : 0;   // cells up to a character already walked to
          for (let at = line.indexOf(echo, from); at >= 0 && at < to && seen < 2000 && tried < 20000; at = line.indexOf(echo, at + echo.length)) {
            tried++;
            const end = at + echo.length;
            if (r1 < count && at >= rows.starts[r1]) break;   // on a row below the pane, and so are the rest
            if (r0 > 0 && end <= rows.starts[r0]) continue;   // on a row above it
            if ((at > 0 && isWordCode(line.charCodeAt(at - 1))) || (end < line.length && isWordCode(line.charCodeAt(end)))) continue;
            if (sel && i === sel[0].line && at === sel[0].col) continue;   // the one that is selected
            seen++;
            if (single) {
              cells = this.cellsTo(line, at, known, cells);
              const wide = this.cellsTo(line, end, at, cells);
              known = at;
              L.rect(originX + cells * cellW, y0 + 1, (wide - cells) * cellW, lineH - 2, C.selection, 0.45, this.px(3));
            } else this.band(line, rows, at, end, false, r0, r1, y0, originX, 1, C.selection, 0.45, this.px(3));
          }
        }

        if (pa && pb) {
          if (i === pa.line) this.markBracket(0, pa, line, rows, r0, r1, y0, originX);
          if (i === pb.line) this.markBracket(1, pb, line, rows, r0, r1, y0, originX);
        }

        for (; mi < this.matches.length && this.matches[mi].line === i; mi++) {
          const col = this.matches[mi].col;
          if (r1 < count && col >= rows.starts[r1]) continue;   // on a row below the pane
          if (r0 > 0 && col + qn <= rows.starts[r0]) continue;   // on a row above it
          this.band(line, rows, col, col + qn, false, r0, r1, y0, originX, 1, C.match, mi === this.matchIndex ? C.matchOn : C.matchOff, this.px(3));
        }

        if (sel && i >= sel[0].line && i <= sel[1].line) {
          const a = i === sel[0].line ? sel[0].col : 0;
          const last = i === sel[1].line;
          this.band(line, rows, a, last ? sel[1].col : line.length, !last, r0, r1, y0, originX, 0, C.selection, 0.85, 0);
        }
        if (composing && i === composing.line) this.band(line, rows, composing.col, composing.col + this.composeLen, false, r0, r1, y0, originX, 1, C.hover, 0.22, this.px(3));
        if (caret && i === caret.line) {
          const r = rowOfCol(rows, caret.col);
          if (r >= r0 && r < r1) {
            const cx = Math.round(originX + this.xInRow(line, rows, r, caret.col));
            const cw = Math.max(2, this.px(2)), inset = this.px(2);
            L.rect(cx - (cw >> 1), y0 + r * lineH + inset, cw, lineH - inset * 2, C.bright);
            this.caret = { x: cx, y: y0 + r * lineH, w: cw, h: lineH };
          }
        }

        while (mk < marks.length && marks[mk].to < i) mk++;
        for (let k = mk; k < marks.length && marks[k].from <= i + 1; k++) {
          const m = marks[k];
          if (m.kind === GONE) {
            // Lines were taken out above this line (or, for the last line, below it).
            const below = m.from === i + 1 && i === doc.lines.length - 1;
            if ((m.from === i && r0 === 0) || (below && r1 === count)) G.rect(markX - this.px(3), y0 + (below ? count * lineH : 0) - this.px(1), markW + this.px(6), Math.max(2, this.px(2)), C.bad);
          } else if (m.from <= i) G.rect(markX, y0 + r0 * lineH, markW, (r1 - r0) * lineH, m.kind === NEW ? C.added : C.changed);
        }

        // Line number, right aligned, beside the line's first row.
        if (r0 === 0) {
          const num = String(i + 1);
          G.text(FONT_CODE, num, numRight - num.length * cellW, y0 + textDy, marked ? C.bright : C.faint);
        }

        const tokens = doc.tokensOf(i);
        let t = 0;
        let color = tokens.length > 1 ? C.tokens[tokens[1]] : C.text;
        let r = r0;
        let cells = rows.cells[r];
        // Cells at the left edge of the row: what is before the row, less the indentation of a row that continues.
        let base = cells - (r > 0 ? rows.indent : 0);
        let next = r + 1 < count ? rows.starts[r + 1] : line.length + 1;
        let ty = y0 + r * lineH + textDy;
        const end = r1 < count ? rows.starts[r1] : line.length;
        for (let k = rows.starts[r]; k < end; k++) {
          if (k >= next) {
            r++;
            cells = rows.cells[r];
            base = cells - rows.indent;
            next = r + 1 < count ? rows.starts[r + 1] : line.length + 1;
            ty += lineH;
          }
          while (t < tokens.length && k >= tokens[t]) {
            t += 2;
            color = t < tokens.length ? C.tokens[tokens[t + 1]] : C.text;
          }
          let cp = line.charCodeAt(k);
          if (cp === 9) { cells += TAB - (cells % TAB); continue; }
          if (cp >= 0xd800 && cp < 0xdc00 && k + 1 < line.length) { cp = line.codePointAt(k)!; k++; }
          if (cp < 32) continue;
          const x = originX + (cells - base) * cellW;
          if (x > right && !folded) break;
          if (x > textLeft - cellW * 3) cells += L.glyph(FONT_CODE, cp, x, ty, color) / cellW;
          else cells += this.atlas.get(FONT_CODE, cp).advance / cellW;
        }
      }
      G.rect(textLeft - 1, this.codeTop, 1, this.codeViewH(), C.line, this.scrollX > 0 ? 1 : 0);
    }

    // Tabs, and under them the path of the shown file.
    const B = this.chrome;
    this.drawTabs();
    B.rect(x0, this.tabH, this.w - x0, this.barH, C.bar);
    B.rect(x0, this.codeTop - 1, this.w - x0, 1, C.line);
    const parts = this.relativePath();
    const ty = this.uiTop(this.tabH, this.barH, FONT_UI);
    const finding = this.findOpen && doc.isText;
    const eye = this.eyeBox();
    if (eye) {
      const icon = this.atlas.iconSize;
      if (this.hoverEye) B.rect(eye.x, eye.y, eye.w, eye.h, C.hover, 0.16, this.px(5));
      B.icon(ICON_EYE, eye.x + Math.round((eye.w - icon) / 2), eye.y + Math.round((eye.h - icon) / 2), this.preview ? C.accent : this.hoverEye ? C.bright : C.dim);
    }
    const limit = (eye ? eye.x : finding ? this.findField().x : this.w) - this.px(16);
    let x = x0 + this.px(16);
    // A part is followed by its › only with room after it for the next part, were it cut to its …: what the bar
    // has no room for always leaves a … behind, and never a › that leads nowhere.
    const dots = this.atlas.get(FONT_UI, 0x2026).advance, sepW = B.measure(FONT_UI, '  ›  ');
    for (let i = 0; i < parts.length; i++) {
      if (i === parts.length - 1) {
        B.text(FONT_UI, parts[i], x, ty, C.bright, 1, limit, true);
        break;
      }
      const w = B.measure(FONT_UI, parts[i]);
      if (x + w + sepW + dots > limit) {
        // Whole, with a … for what follows it; or, with no room for that, cut to a … of its own.
        if (x + w + dots <= limit) B.text(FONT_UI, '…', B.text(FONT_UI, parts[i], x, ty, C.dim), ty, C.faint);
        else B.text(FONT_UI, parts[i], x, ty, C.dim, 1, Math.min(limit, x + w - 1), true);
        break;
      }
      x = B.text(FONT_UI, parts[i], x, ty, C.dim);
      x = B.text(FONT_UI, '  ›  ', x, ty, C.faint);
    }

    if (finding) {
      const f = this.findField();
      const active = this.focus === 'find';
      B.rect(f.x, f.y, f.w, f.h, active ? C.accent : C.line, 1, this.px(6));
      B.rect(f.x + 1, f.y + 1, f.w - 2, f.h - 2, C.field, 1, this.px(5));
      const first = this.findChoice(1, false);
      let count = this.findQuery ? `${this.matchIndex + 1}/${this.matches.length}` : '';
      let countW = count ? B.measure(FONT_UI, count) + this.px(10) : 0;
      // In a narrow field the count gives way to what is being typed (by the field's width, not by the count's:
      // it does not come and go as its digits change).
      if (f.w < this.px(220)) { count = ''; countW = 0; }
      const fy = this.uiTop(f.y, f.h, FONT_UI);
      const textEnd = first.x - countW - this.px(8);
      if (active && !this.palette) this.field(B, FONT_UI, this.findQuery, f.x + this.px(9), fy, textEnd, f.y + this.px(6), f.h - this.px(12));
      else B.text(FONT_UI, this.findQuery, f.x + this.px(9), fy, C.bright, 1, textEnd);
      if (count) B.text(FONT_UI, count, first.x - countW, fy, this.matches.length ? C.dim : C.bad);
      this.drawChoices(B, false);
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
    return i >= 0 && i < this.rows.length ? i : -1;
  }

  private inCode(x: number, y: number): boolean {
    return !!this.doc && this.doc.isText && !this.previewing && x >= this.codeX + this.gutterW && y >= this.codeTop;
  }

  private posAt(x: number, y: number, on = false): Pos {
    const doc = this.doc!;
    const map = this.map;
    const under = Math.floor((y - this.codeTop + this.scrollY) / this.lineH);
    const row = Math.max(0, Math.min(map.rows - 1, under));
    const line = map.lineAt(row);
    if (on && under !== row) return { line, col: -1 };   // below the last line there is no character
    const rows = map.rowsIn(line);
    const r = Math.max(0, Math.min(rows.starts.length - 1, row - map.firstRow(line)));
    const tx = x - (this.codeX + this.gutterW + this.px(4)) + this.scrollX;
    return { line, col: this.xToCol(doc.lines[line], rows, r, tx, on) };
  }

  pointer(kind: number, x: number, y: number, button: number, clicks: number, mods: number): void {
    this.layout();
    if (kind === POINTER_DOWN) {
      if (clicks >= 2 && Date.now() - this.definePress < 1000) return;   // the second of two presses, of which the first went to a name
      this.definePress = 0;
    }
    if (kind === POINTER_LEAVE && this.drag === 'tab') return;   // a tab in hand stays where the pointer was last
    this.mx = x;
    this.my = y;
    if (kind === POINTER_LEAVE) {
      this.hoverRow = -1;
      this.hoverButton = false;
      this.hoverHead = false;
      this.hoverChanges = false;
      this.hoverTab = -1;
      this.hoverEye = false;
      this.hoverFind = 0;
      this.hoverLink = '';
      this.menuPick = -1;
      if (!this.tree.root) {
        this.pick = -1;
        this.recents = this.host.recent();   // another window may have opened a folder meanwhile
      }
      this.mx = this.my = -1;
      return;
    }

    if (this.drag === 'hitBar' && (!this.palette || this.palette === 'line')) this.drag = null;   // its list is gone
    if (kind === POINTER_UP) {
      if (button !== 0 && this.drag) return;   // another button's release: what the main one holds stays held
      this.dropTab();
      // A press on a link that was let go where it was follows it; one that was dragged selected text.
      const link = this.drag === 'page' && !this.pressMoved ? this.pressLink : '';
      this.pressLink = '';
      this.drag = null;
      if (link) { this.follow(link); this.clampScroll(); }
      return;
    }
    if (kind === POINTER_DOWN && this.drag === 'tab') return;   // another button while a tab is in hand

    // Control with the main button is the secondary button.
    const second = button === 1 || (button === 0 && (mods & MOD_CTRL) !== 0);
    if (this.menu) {
      // The menu takes the pointer: a press on a row chooses it, a press anywhere else closes the menu.
      const at = this.menuItemAt(x, y);
      if (kind === POINTER_MOVE) { this.menuPick = at; return; }
      if (at >= 0) { this.runMenu(at); return; }
      this.closeMenu();
      if (!second) return;
    }

    if (this.palette) {
      const box = this.paletteBox();
      const bar = this.palette === 'line' ? null : this.hitBar(box);
      if (kind === POINTER_MOVE && this.drag === 'hitBar') {
        // The bar is in hand: the list goes as far from where it was taken as the pointer has, whatever it passes over
        // and however the list has grown since.
        if (this.hits.length !== this.hitHeldOf || this.hitScroll !== this.hitHeldTo) {
          // The list is another length, or something else moved it: the bar is taken anew where the pointer last was, and
          // the list does not leap. Part of a row already gone is kept, or a slow pull over a list that grows would go nowhere.
          this.hitHeld = this.hitScroll === this.hitHeldTo ? Math.max(0, Math.min(this.hits.length - box.shown, this.hitHeldExact)) : this.hitScroll;
          this.hitHeldOf = this.hits.length;
          this.dragOffset = this.hitHeldY;
        }
        if (bar) {
          this.hitHeldExact = this.hitHeld + ((y - this.dragOffset) / (bar.track - bar.h)) * (this.hits.length - box.shown);
          this.scrollHits(Math.round(this.hitHeldExact));
        }
        this.hitHeldTo = this.hitScroll;
        this.hitHeldY = y;
        this.hitTurn = 0;
        return;
      }
      // Beside the bar too, as far as the rows go and no further.
      const onBar = !!bar && this.inRect(bar, x, y, this.px(4)) && x < box.x + box.w && y >= bar.top && y < bar.top + bar.track;
      if (kind === POINTER_DOWN && button === 0 && !second && onBar) {
        this.drag = 'hitBar';
        this.dragOffset = y;
        this.hitHeld = this.hitHeldExact = this.hitHeldTo = this.hitScroll;
        this.hitHeldOf = this.hits.length;
        this.hitHeldY = y;
        this.defining = null;   // the list is in use: it stays
        return;
      }
      if (kind === POINTER_MOVE && onBar) {
        this.hoverFind = 0;
        this.host.setCursor(0);   // a press here takes no row
        return;
      }
      const at = this.palette === 'line' ? -1 : this.hitAt(x, y);
      if (at >= 0) this.hitsToEnd = false;   // the pointer is on a row: the rows stay under it
      const choice = this.palette !== 'search' ? 0 : this.inRect(this.findChoice(1), x, y) ? 1 : this.inRect(this.findChoice(2), x, y) ? 2 : 0;
      if (kind === POINTER_MOVE) {
        this.hoverFind = choice;
        this.host.setCursor(at >= 0 || choice ? 1 : 0);
      } else if (button === 0) {
        if (choice) this.command(choice === 1 ? CMD_FIND_CASE : CMD_FIND_WORD);
        else if (at >= 0) this.take(at);
        else if (!this.inRect(this.paletteBox(), x, y)) this.closePalette(true);   // a press elsewhere leaves the line that was gone to
      }
      return;
    }

    if (this.switcher) {
      // The panel takes every press: on a row it chooses, anywhere else it closes.
      const at = this.switcherRowAt(x, y);
      if (kind === POINTER_MOVE) {
        if (at >= 0) this.pick = at;
        this.host.setCursor(at >= 0 ? 1 : 0);
      } else if (button === 0) this.choose(at);
      return;
    }

    if (kind === POINTER_MOVE && this.drag) {
      if (this.drag === 'divider') this.sideW = x;
      else if (this.drag === 'tab') this.carryTab(x);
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
      } else if (this.drag === 'page') {
        if (y < this.codeTop) { this.scrollY -= this.lineH; this.pressMoved = true; }
        else if (y > this.h) { this.scrollY += this.lineH; this.pressMoved = true; }
        this.clampScroll();
        if (Math.abs(x - this.pressX) + Math.abs(y - this.pressY) > this.px(4)) this.pressMoved = true;
        if (this.pressMoved) this.pageB = this.spotOf(x, y) ?? this.pageB;
      }
      this.clampScroll();
      return;
    }

    if (kind === POINTER_MOVE) {
      this.hoverRow = this.rowAt(x, y);
      this.hoverTabAt(x, y);
      this.hoverButton = !this.tree.root && this.inRect(this.welcome().button, x, y);
      if (!this.tree.root) this.pick = this.welcomeRowAt(x, y);
      this.hoverHead = !!this.tree.root && this.sideVisible && !this.overDivider(x) && this.inRect(this.headBox(), x, y);
      this.hoverChanges = !!this.tree.root && this.sideVisible && !this.overDivider(x) && this.inRect(this.changesBox(), x, y);
      this.hoverEye = this.inRect(this.eyeBox(), x, y);
      this.hoverFind = this.findChoiceAt(x, y);
      const run = this.overDivider(x) ? null : this.runAt(x, y);
      const pic = run || this.overDivider(x) ? null : this.pictureAt(x, y);
      this.hoverLink = run ? run.link : pic ? pic.link : '';
      let cursor = 0;
      if (this.overDivider(x)) cursor = 2;
      else if (this.hoverLink || this.hoverEye || this.hoverFind) cursor = 1;
      else if (this.hoverButton || this.hoverHead || this.hoverChanges || (!this.tree.root && this.pick >= 0)) cursor = 1;
      else if (this.inCode(x, y) && !this.inRect(this.codeBarV(), x, y, this.px(4)) && !this.inRect(this.codeBarH(), x, y, this.px(4))) {
        // With Command held a name is something to press: it goes to where the name is declared.
        const on = (mods & MOD_CMD) !== 0 && !this.previewing ? this.posAt(x, y, true) : null;
        cursor = on && this.nameAt(on.line, on.col) ? 1 : 3;
      }
      this.host.setCursor(cursor);
      return;
    }

    // POINTER_DOWN
    const tab = this.overDivider(x) ? { index: -1, close: false } : this.tabHit(x, y);
    if (tab.index >= 0 && (button === 2 || (button === 0 && tab.close && !second))) {
      // The close button, or the middle button anywhere on the tab.
      this.closeTab(tab.index);
      this.layout();
      this.hoverTabAt(x, y);
      return;
    }
    if (second) { this.openMenu(x, y); return; }
    if (button !== 0) return;
    if (tab.index >= 0) {
      if (clicks >= 2) this.tabs[tab.index].kept = true;
      this.switchTab(tab.index);
      // The tab is in hand until the button comes up; moved far enough, it is carried along the strip.
      const box = this.tabBoxes()[this.tabAt];
      if (box && this.tabs.length > 1) {
        this.drag = 'tab';
        this.dragOffset = x - box.x;
        this.dragFrom = x;
        this.carrying = false;
      }
      return;
    }
    if (!this.tree.root) {
      if (this.inRect(this.welcome().button, x, y)) this.host.pickFolder();
      else this.choose(this.welcomeRowAt(x, y));
      return;
    }
    if (this.overDivider(x)) { this.drag = 'divider'; return; }
    if (this.sideVisible && this.inRect(this.changesBox(), x, y)) { this.showChanges(!this.changesOn); return; }
    if (this.sideVisible && this.inRect(this.headBox(), x, y)) { this.openSwitcher(); return; }
    if (this.findOpen && this.doc && this.doc.isText && this.inRect(this.findField(), x, y)) {
      if (this.inRect(this.findChoice(1), x, y)) this.command(CMD_FIND_CASE);
      else if (this.inRect(this.findChoice(2), x, y)) this.command(CMD_FIND_WORD);
      else this.focus = 'find';
      return;
    }
    if (this.inRect(this.eyeBox(), x, y)) { this.setPreview(!this.preview); return; }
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
      this.activateRow(row, clicks >= 2);
      return;
    }
    if (this.previewing && x >= this.codeX && y >= this.codeTop) {
      this.focus = 'code';
      const page = this.page;
      const at = this.spotOf(x, y);
      if (!page || !at) return;
      const run = this.runAt(x, y);
      this.pressLink = '';
      if (clicks >= 2) {
        // Twice takes the word, three times the paragraph.
        const on = this.spotOf(x, y, true) ?? at;
        const ends = clicks >= 3 ? blockAround(page, at) : run ? wordAround(page, on) : null;
        if (ends) { this.pageA = ends[0]; this.pageB = ends[1]; }
      } else {
        if ((mods & MOD_SHIFT) !== 0 && this.pageA) this.pageB = at;
        else {
          this.pageA = this.pageB = at;
          const pic = run ? null : this.pictureAt(x, y);
          this.pressLink = run ? run.link : pic ? pic.link : '';
        }
        this.pressX = x;
        this.pressY = y;
        this.pressMoved = (mods & MOD_SHIFT) !== 0;
        this.drag = 'page';
      }
      return;
    }
    if (this.inCode(x, y)) {
      this.dropCompose();
      this.focus = 'code';
      this.markLine = -1;
      this.goal = -1;
      const doc = this.doc!;
      doc.rest();
      const p = this.posAt(x, y);
      const on = this.posAt(x, y, true).col;   // the character under the pointer, which is what a press is on
      this.dropPair();
      if (button === 0 && clicks === 1 && !second && (mods & MOD_CMD) !== 0 && on >= 0 && this.nameAt(p.line, on)) {
        this.define(this.nameAt(p.line, on), p.line, this.afterDot(p.line, on), this.reach(p.line, on));
        this.definePress = Date.now();
        return;
      }
      this.typing = true;
      if (clicks >= 3) {
        this.selA = { line: p.line, col: 0 };
        this.selB = p.line + 1 < doc.lines.length ? { line: p.line + 1, col: 0 } : { line: p.line, col: doc.lines[p.line].length };
      } else if (clicks === 2) {
        const line = doc.lines[p.line];
        const word = isWordCode;
        // Past the end of a row it is the row's last character; before its start, the first.
        let a = Math.max(0, Math.min(on >= 0 ? on : on === -2 ? p.col - 1 : p.col, line.length - 1)), b = a;
        // A bracket takes all that it holds, up to and with the one that goes with it.
        const other = on >= 0 ? partnerOf(doc, p.line, on) : null;
        if (line.length > 0 && word(line.charCodeAt(a))) {
          while (a > 0 && word(line.charCodeAt(a - 1))) a--;
          while (b < line.length && word(line.charCodeAt(b))) b++;
        } else if (line.length > 0) b = a + 1;
        if (other && (other.line > p.line || (other.line === p.line && other.col > a))) {
          this.selA = { line: p.line, col: a };
          this.selB = { line: other.line, col: other.col + 1 };
        } else if (other) {
          this.selA = { line: other.line, col: other.col };
          this.selB = { line: p.line, col: b };
        } else {
          this.selA = { line: p.line, col: a };
          this.selB = { line: p.line, col: b };
        }
      } else if ((mods & MOD_SHIFT) !== 0 && this.selA) {
        this.selB = p;
        this.drag = 'select';
      } else {
        this.selA = p;
        this.selB = p;
        this.drag = 'select';
        const other = on >= 0 ? partnerOf(doc, p.line, on) : null;
        if (other) {
          this.pairA = { line: p.line, col: on };
          this.pairB = other;
          this.pairAt = p;
          this.pairDoc = doc;
        }
      }
    }
  }

  /** Take a row of the tree: a folder opens or closes, a file is shown. `keep` gives the file a tab that stays. */
  private activateRow(row: number, keep = false): void {
    const n: TreeNode | undefined = this.rows[row];
    if (!n) return;
    if (n.dir) this.tree.toggle(n);
    else if (this.changesOn) {
      // A changed file is shown at its first change; one that is gone has nothing to show.
      const c = this.changes.byPath.get(n.path);
      if (!c || c.status === GONE) return;
      this.openFile(n.path, 0, keep);
      this.stepChange(1, true);
    } else this.openFile(n.path, 0, keep);
  }

  private lineKey(name: string): void {
    if (name === 'Escape') this.closePalette();
    else if (name === 'Enter') {
      this.closePalette(true);
      this.focus = 'code';
      this.arrive(this.markLine);
    } else {
      const digit = name.length === 1 && name >= '0' && name <= '9';
      if (name !== 'Backspace' && !(digit && this.query.length < 9)) return;
      this.query = typed(this.query, name) ?? this.query;
      if (Number(this.query) > 0) this.showLine(Number(this.query));
      else this.lineBack();
    }
  }

  private paletteKey(name: string): void {
    if (this.palette === 'line') this.lineKey(name);
    else if (name === 'Escape') this.closePalette();
    else if (name === 'Enter') this.take(this.hitPick);
    else if (name === 'ArrowDown' || name === 'ArrowUp' || name === 'PageDown' || name === 'PageUp' || name === 'Home' || name === 'End') {
      this.defining = null;   // the list is in use: it stays
      // A row, as many rows as are in sight, or all the way: a long list is not gone down one row at a time.
      const by = name === 'ArrowDown' ? 1 : name === 'ArrowUp' ? -1 : name === 'PageDown' ? PALETTE_ROWS : name === 'PageUp' ? -PALETTE_ROWS : name === 'End' ? this.hits.length : -this.hits.length;
      this.hitPick = Math.max(0, Math.min(this.hits.length - 1, this.hitPick + by));
      this.hitsToEnd = name === 'End' && this.palette === 'search';   // the end of what the project holds, not of what was read so far
      this.keepHitInView();
      if (this.palette === 'symbols' && this.hits[this.hitPick]) this.showLine(this.hits[this.hitPick].line + 1);
    } else {
      const next = typed(this.query, name);
      if (next === null) return;
      this.query = next;
      this.requery();
    }
  }

  wheel(x: number, y: number, dx: number, dy: number): void {
    this.layout();
    this.pressLink = '';   // what was pressed is no longer under the pointer
    if (this.menu) {
      if (dx !== 0 || dy !== 0) this.closeMenu();
      return;
    }
    if (this.palette) {
      if (this.hitAt(x, y) >= 0 && dy !== 0 && Number.isFinite(dy)) {
        // As far as the wheel turned, like the code: a touch of the trackpad is many small turns, a notch of a mouse one large one.
        if (this.hitTurn * dy < 0) this.hitTurn = 0;   // turned back: part of a row the other way is not to be undone first
        this.hitTurn += dy;
        const rows = Math.trunc(this.hitTurn / this.paletteBox().rowH);
        this.hitTurn %= this.paletteBox().rowH;
        const most = Math.max(0, this.hits.length - PALETTE_ROWS);
        const to = this.hitScroll + rows;
        if ((to <= 0 && this.hitTurn < 0) || (to >= most && this.hitTurn > 0)) this.hitTurn = 0;   // past an end nothing is owed
        const was = this.hitScroll;
        this.scrollHits(to);
        if (this.hitScroll !== was) this.defining = null;   // the list is in use: it stays
      }
      return;
    }
    if (this.switcher) return;
    if (this.doc && y < this.tabH && x >= this.codeX) {
      this.tabScroll += dx !== 0 ? dx : dy;
      this.hoverTabAt(x, y);
      return;
    }
    if (this.tree.root && this.sideVisible && x < this.sideW) this.treeScroll += dy;
    else if (this.doc) {
      this.scrollX += dx;
      this.scrollY += dy;
    }
    this.clampScroll();
    this.hoverRow = this.rowAt(x, y);
  }

  key(name: string, mods: number): void {
    this.dropTab();
    this.layout();
    if (this.menu) {
      if (name === 'ArrowDown' || name === 'ArrowUp') this.stepMenu(name === 'ArrowDown' ? 1 : -1);
      else if (name === 'Enter' && this.menuPick >= 0) this.runMenu(this.menuPick);
      else this.closeMenu();
      return;
    }
    if ((mods & MOD_CTRL) !== 0) {
      if (name === 'Tab' && !this.palette && !this.switcher) this.stepTab((mods & MOD_SHIFT) !== 0 ? -1 : 1);
      return;
    }
    if ((mods & MOD_CMD) !== 0) {
      if (name.length === 1 && name >= '1' && name <= '9' && !this.palette && !this.switcher) {
        // Command with a digit: that tab, counted from the left; 9 is always the last one.
        this.switchTab(name === '9' ? this.tabs.length - 1 : Number(name) - 1);
        return;
      }
      if (this.editing()) {
        if (name.startsWith('Arrow') || name === 'Backspace' || name === 'Delete') this.editKey(name, mods);
        return;
      }
      if (this.doc && this.focus !== 'tree' && !this.palette && !this.switcher) {
        if (name === 'ArrowUp') this.scrollY = 0;
        else if (name === 'ArrowDown') this.scrollY = this.codeContentH();
        this.clampScroll();
      }
      return;
    }
    if (this.palette) { this.paletteKey(name); return; }
    if (this.switcher || !this.tree.root) {
      const count = this.tree.root ? this.switcherBox().rows.length + 1 : this.welcome().rows.length;
      if (name === 'Escape') this.closeSwitcher();
      else if (name === 'ArrowDown' && count > 0) this.pick = Math.min(count - 1, this.pick + 1);
      else if (name === 'ArrowUp' && count > 0) this.pick = Math.max(0, this.pick - 1);
      else if (name === 'Enter' && this.pick >= 0) this.choose(this.pick);
      return;
    }
    if (!this.doc && this.tree.root && this.sideVisible) this.focus = 'tree';
    if (this.focus === 'find') {
      if (name === 'Escape') this.closeFind();
      else if (name === 'Enter') this.stepMatch((mods & MOD_SHIFT) !== 0 ? -1 : 1);
      else if (name === 'Tab') this.focus = 'code';
      else {
        const next = typed(this.findQuery, name);
        if (next !== null) {
          this.findQuery = next;
          this.search(true);
        }
      }
      return;
    }
    if (this.focus === 'tree' && this.tree.root && this.sideVisible) {
      const rows = this.rows;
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
        if (node) this.activateRow(cur, name === 'Enter');
      } else if (name === 'Tab' && this.doc) {
        this.focus = 'code';
      }
      if (next !== cur && next >= 0) {
        this.treeCursor = next;
        const n = this.rows[next];
        const c = this.changesOn && n ? this.changes.byPath.get(n.path) : undefined;
        if (n && !n.dir && !(c && c.status === GONE)) this.openFile(n.path, 1);
        this.revealTreeRow(next);
      }
      return;
    }
    if (!this.doc) return;
    if (this.editing() && this.editKey(name, mods)) return;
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
    else if (name === 'Escape') {
      if (this.markLine >= 0) this.markLine = -1;
      else if (this.findOpen && this.doc.isText) this.closeFind();
      else { this.dropCompose(); this.selA = this.selB = null; this.typing = false; this.wide = 0; this.dropPageSelection(); }
    }
    this.clampScroll();
  }

  command(id: number): void {
    this.dropTab();
    this.closeMenu();
    this.dropCompose();
    if (id === CMD_SAVE) {
      this.save();
      return;
    }
    if (id === CMD_PASTE) {
      // Into the field that takes text, when one does: as much as is on one line.
      const field = this.taking();
      if (field && field !== 'code') {
        const clip = this.host.paste();
        const cut = clip.search(/[\r\n]/);
        this.text(cut < 0 ? clip : clip.slice(0, cut), true);
        return;
      }
    }
    if (id === CMD_SWITCH_PROJECT) {
      if (this.switcher) this.closeSwitcher();
      else if (this.tree.root) { this.openSwitcher(); this.pick = 0; }
      return;
    }
    if (id === CMD_GO_TO_FILE || id === CMD_SEARCH || id === CMD_GO_TO_LINE || id === CMD_GO_TO_SYMBOL || id === CMD_GO_TO_NAME) {
      const mode = id === CMD_SEARCH ? 'search' : id === CMD_GO_TO_LINE ? 'line' : id === CMD_GO_TO_SYMBOL ? 'symbols' : id === CMD_GO_TO_NAME ? 'names' : 'files';
      if (this.palette === mode) this.closePalette();
      else {
        if (this.inPlace()) this.closePalette();
        this.openPalette(mode);
      }
      return;
    }
    if (id === CMD_GO_TO_DEFINITION) {
      // The name the selection is, or the one the place last pressed is in or just after.
      const doc = this.doc, at = this.selA;
      if (!doc || !doc.isText || this.previewing || !at) return;
      const sel = this.selection();
      const name = sel ? this.wordSelected(sel) : this.nameAt(at.line, at.col) || this.nameAt(at.line, at.col - 1);
      this.define(name, sel ? sel[0].line : at.line, this.afterDot(sel ? sel[0].line : at.line, sel ? sel[0].col : this.nameAt(at.line, at.col) ? at.col : at.col - 1), this.reach(sel ? sel[0].line : at.line, sel ? sel[0].col : this.nameAt(at.line, at.col) ? at.col : at.col - 1));
      return;
    }
    if ((id === CMD_FIND_CASE || id === CMD_FIND_WORD) && this.palette === 'search') {
      // The search of the project has the same two choices as find: its list starts over, and so does find's in
      // the file under it, which is not moved: the match in hand stays so, or the next after it is.
      if (id === CMD_FIND_CASE) this.findCase = !this.findCase;
      else this.findWord = !this.findWord;
      this.requery();
      const was = this.matches[this.matchIndex];
      this.search(false);
      if (was && this.matches.length > 0) this.matchIndex = Math.max(0, this.matches.findIndex((m) => m.line > was.line || (m.line === was.line && m.col >= was.col)));
      return;
    }
    if (this.switcher || this.palette) return;
    if (id === CMD_NEXT_TAB || id === CMD_PREVIOUS_TAB) {
      this.stepTab(id === CMD_NEXT_TAB ? 1 : -1);
      return;
    }
    if (id === CMD_TOGGLE_CHANGES && this.tree.root) {
      this.showChanges(!this.changesOn);
      if (this.changesOn) {
        this.sideVisible = true;
        this.focus = 'tree';
      }
      return;
    }
    if (id === CMD_NEXT_CHANGE || id === CMD_PREVIOUS_CHANGE) {
      if (this.changes.readAt === 0) this.readChanges(true);
      this.stepChange(id === CMD_NEXT_CHANGE ? 1 : -1);
      return;
    }
    if (id === CMD_UNDO || id === CMD_REDO || id === CMD_CUT || id === CMD_PASTE) {
      this.editCommand(id);
      return;
    }
    if (id === CMD_BACK || id === CMD_FORWARD) {
      this.travel(id === CMD_BACK ? -1 : 1);
      return;
    }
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
      this.wide = 0;
      this.applyFonts();
      this.layout();   // keeps the line at the top where it is
      this.scaleTabs(this.lineH / before, true);
    } else if (id === CMD_TOGGLE_WRAP) {
      this.setWrap(!this.wrap);
    } else if (id === CMD_TOGGLE_PREVIEW) {
      this.setPreview(!this.preview);
    } else if (id === CMD_COPY) {
      const text = this.selectedText();
      if (text) this.host.copy(text);
    } else if (id === CMD_SELECT_ALL && this.previewing && this.page) {
      const R = this.page.reading;
      if (R.length > 0) {
        this.pageA = { seq: 0, off: 0 };
        this.pageB = { seq: R.length - 1, off: R[R.length - 1].text.length };
      }
    } else if (id === CMD_SELECT_ALL && this.doc && this.doc.isText && !this.previewing) {
      const lines = this.doc.lines;
      this.dropCompose();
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
    } else if (id === CMD_FIND_CASE || id === CMD_FIND_WORD) {
      if (id === CMD_FIND_CASE) this.findCase = !this.findCase;
      else this.findWord = !this.findWord;
      const was = this.matches[this.matchIndex];
      this.search(!was);
      if (was && this.matches.length > 0) {
        // Stay on the match that was current, or go to the next one after where it was.
        const at = this.matches.findIndex((m) => m.line > was.line || (m.line === was.line && m.col >= was.col));
        this.showMatch(at >= 0 ? at : 0);
      }
    } else if ((id === CMD_FIND_NEXT || id === CMD_FIND_PREVIOUS) && this.findOpen) {
      this.stepMatch(id === CMD_FIND_NEXT ? 1 : -1);
    }
  }

  /** The selection when it is one whole word of code, else ''. */
  private wordSelected(sel: [Pos, Pos] | null): string {
    if (!sel || !this.doc || sel[0].line !== sel[1].line) return '';
    const line = this.doc.lines[sel[0].line], a = sel[0].col, b = sel[1].col;
    if (b - a > 200 || (a > 0 && isWordCode(line.charCodeAt(a - 1))) || (b < line.length && isWordCode(line.charCodeAt(b)))) return '';
    for (let k = a; k < b; k++) if (!isWordCode(line.charCodeAt(k))) return '';
    return line.slice(a, b);
  }

  private selectedText(): string {
    const picked = this.pageSelection();
    if (picked && this.page) return textBetween(this.page, this.pageBlocks, picked[0], picked[1]);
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
