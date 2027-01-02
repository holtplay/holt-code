// The folder tree and the open document. Reads the disk directly (node:fs is native under tsn).

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { languageFor, leavesTextOpen, tokenizeLine, type Language } from './syntax.ts';

export interface TreeNode {
  name: string;
  path: string;
  dir: boolean;
  depth: number;
  open: boolean;
  /** null until the folder is opened for the first time. */
  children: TreeNode[] | null;
  /** What the folder looked like when it was listed; see stampOf(). */
  stamp: string;
}

/** Changes when a file is rewritten or a folder gains, loses or renames an entry. Empty when the path is gone. */
export function stampOf(path: string): string {
  try {
    const st = statSync(path);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return '';
  }
}

/** True for a file with contents to read: not a folder, and not a pipe or a device, which a link may lead to and whose reading may never end. */
export function isPlainFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

const HIDDEN = new Set(['.git', '.DS_Store', '.hg', '.svn']);

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function listFolder(path: string, depth: number): TreeNode[] {
  const out: TreeNode[] = [];
  let entries;
  try {
    entries = readdirSync(path, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (HIDDEN.has(e.name)) continue;
    const full = join(path, e.name);
    const dir = e.isDirectory() || (e.isSymbolicLink() && isDirectory(full));
    out.push({ name: e.name, path: full, dir, depth, open: false, children: null, stamp: '' });
  }
  out.sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    const la = a.name.toLowerCase(), lb = b.name.toLowerCase();
    return la < lb ? -1 : la > lb ? 1 : 0;
  });
  return out;
}

export class FileTree {
  root: TreeNode | null = null;
  /** The rows on screen, top to bottom. */
  rows: TreeNode[] = [];

  open(path: string): void {
    this.root = { name: basename(path) || path, path, dir: true, depth: -1, open: true, children: null, stamp: '' };
    this.list(this.root);
    this.rebuild();
  }

  toggle(node: TreeNode): void {
    if (!node.dir) return;
    node.open = !node.open;
    if (node.open && node.children === null) this.list(node);
    this.rebuild();
  }

  /** Open every folder on the way to a file so that its row exists. Returns the row index, or -1. */
  reveal(path: string): number {
    if (!this.root || !path.startsWith(this.root.path)) return -1;
    let node = this.root;
    const parts = path.slice(this.root.path.length).split('/').filter((p) => p.length > 0);
    for (const part of parts) {
      if (node.children === null) this.list(node);
      const next = node.children!.find((c) => c.name === part);
      if (!next) break;
      if (next.dir) next.open = true;
      node = next;
    }
    this.rebuild();
    return this.rows.findIndex((r) => r.path === path);
  }

  private list(node: TreeNode): void {
    node.stamp = stampOf(node.path);
    node.children = listFolder(node.path, node.depth + 1);
  }

  /** List again every folder whose contents changed on disk; folders that are open stay open. True when any did. */
  refresh(): boolean {
    let changed = false;
    const visit = (node: TreeNode) => {
      const old = node.children;
      if (old === null) return;
      if (stampOf(node.path) !== node.stamp) {
        this.list(node);
        for (const c of node.children!) {
          const was = c.dir ? old.find((o) => o.dir && o.name === c.name) : undefined;
          if (was) { c.open = was.open; c.children = was.children; c.stamp = was.stamp; }
        }
        changed = true;
      }
      for (const c of node.children!) if (c.dir) visit(c);
    };
    if (this.root) visit(this.root);
    if (changed) this.rebuild();
    return changed;
  }

  private rebuild(): void {
    const rows: TreeNode[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        rows.push(n);
        if (n.dir && n.open && n.children) walk(n.children);
      }
    };
    if (this.root?.children) walk(this.root.children);
    this.rows = rows;
  }
}

const MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_NAME = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic|heif|ico|avif)$/i;

export interface Picture { width: number; height: number; pixels: Uint8Array }

/** A place in a text: a line, and a character index in it. */
export interface Place { line: number; col: number }

/** How a change came about, for taking it back together with the ones before it: typed, rubbed out backwards, or forwards. */
export const EDIT_TYPED = 1, EDIT_BACK = 2, EDIT_FORWARD = 3;

/** One change, as it is taken back and made again: at `at`, `gone` became `came`. */
interface Change {
  at: Place; gone: string; came: string; kind: number;
  /** What was selected before it. */
  selA: Place; selB: Place;
  /** Document.version before and after. */
  from: number; to: number;
}

const CHANGES_MAX = 2000;

function isBlank(c: number): boolean {
  return c === 32 || c === 9;
}

/** Where a text put at `at` ends. */
function endOf(at: Place, text: string): Place {
  const last = text.lastIndexOf('\n');
  if (last < 0) return { line: at.line, col: at.col + text.length };
  let lines = 0;
  for (let k = text.indexOf('\n'); k >= 0; k = text.indexOf('\n', k + 1)) lines++;
  return { line: at.line + lines, col: text.length - last - 1 };
}

export class Document {
  path = '';
  name = '';
  lines: string[] = [];
  language: Language = languageFor('');
  /** Shown instead of text when the file cannot be displayed. */
  notice = '';
  /** The decoded picture when the file is an image. */
  picture: Picture | null = null;
  /** Longest line, in characters (tabs count as their width). */
  maxColumns = 0;
  bytes = 0;
  /** stampOf() the file when it was read or written. */
  stamp = '';
  /** Its bytes are not all text: written back, they would not be what they were. It is shown, and not changed. */
  fixed = false;
  /** It has changes, and the file was written by something else meanwhile: saving would write over that. */
  behind = false;
  /** The last try to write it failed. */
  refused = false;
  /** A number for the text as it is now: another after every change, the old one again when the change is taken back. */
  version = 0;
  /** The version that is on disk. */
  private kept = 0;
  private versions = 0;
  /** How its lines end on disk, whether the last one ends so too, and whether the file starts with a byte-order mark. */
  private eol = '\n';
  private lastEnds = false;
  private mark = false;
  private done: Change[] = [];
  private undone: Change[] = [];
  /** The next change may join the last one when it carries on from it. */
  private run = false;

  private tokens: number[][] = [];
  private states: number[] = [0];

  /** Lines of text that can be selected and searched. */
  get isText(): boolean {
    return !this.notice && !this.picture;
  }

  static open(path: string, readImage?: (path: string) => Picture | null): Document {
    const d = new Document();
    d.path = path;
    d.name = basename(path);
    d.language = languageFor(d.name);
    let buf;
    try {
      const st = statSync(path);
      d.bytes = st.size;
      d.stamp = `${st.mtimeMs}:${st.size}`;
      if (!st.isFile()) {   // a pipe or a device: reading it may never end
        d.notice = '无法读取';
        return d;
      }
      if (readImage && IMAGE_NAME.test(d.name)) {
        d.picture = readImage(path);
        if (d.picture) return d;
      }
      if (st.size > MAX_BYTES) {
        d.notice = '文件太大';
        return d;
      }
      buf = readFileSync(path);
    } catch {
      d.notice = '无法读取';
      return d;
    }
    if (buf.subarray(0, 8192).includes(0)) {
      d.notice = '二进制文件';
      return d;
    }
    let text = buf.toString('utf8');
    d.fixed = text.includes('\ufffd');
    if (text.charCodeAt(0) === 0xfeff) { text = text.slice(1); d.mark = true; }   // the mark some editors start a file with is not part of its first line
    d.lines = text.split('\n');
    if (d.lines.length > 1 && d.lines[d.lines.length - 1] === '') { d.lines.pop(); d.lastEnds = true; }
    let max = 0, returns = 0;
    for (let i = 0; i < d.lines.length; i++) {
      let line = d.lines[i];
      if (line.charCodeAt(line.length - 1) === 13) {
        line = line.slice(0, -1);
        d.lines[i] = line;
        returns++;
      }
      if (line.length > max) max = line.length;
    }
    d.maxColumns = max;
    if (returns * 2 > d.lines.length - (d.lastEnds ? 0 : 1)) d.eol = '\r\n';   // as most of its lines end
    return d;
  }

  /** There are changes that are not on disk. */
  get dirty(): boolean {
    return this.version !== this.kept;
  }

  /** The text from `a` to `b`. */
  textOf(a: Place, b: Place): string {
    const lines = this.lines;
    if (a.line === b.line) return lines[a.line].slice(a.col, b.col);
    const out = [lines[a.line].slice(a.col)];
    for (let i = a.line + 1; i < b.line; i++) out.push(lines[i]);
    out.push(lines[b.line].slice(0, b.col));
    return out.join('\n');
  }

  /**
   * Put `text` where the text from `a` to `b` is, and nothing more: no record of it is kept. Returns where it ends.
   * The colours of the lines below are kept when the change leaves them as they were.
   */
  put(a: Place, b: Place, text: string): Place {
    const lines = this.lines;
    const parts = text.split('\n');
    const n = parts.length;
    let longest = false;
    for (let i = a.line; i <= b.line; i++) if (lines[i].length === this.maxColumns) longest = true;
    const end = { line: a.line + n - 1, col: parts[n - 1].length + (n === 1 ? a.col : 0) };
    parts[0] = lines[a.line].slice(0, a.col) + parts[0];
    parts[n - 1] += lines[b.line].slice(b.col);
    // What was scanned of the lines below the change, to be taken up again if the scan arrives there as it did before.
    const scanned = this.tokens.length;
    const below = scanned > b.line ? this.tokens.slice(b.line + 1) : null;
    const states = scanned > b.line ? this.states.slice(b.line + 1) : null;
    if (n === 1 && a.line === b.line) lines[a.line] = parts[0];
    else if (n < 5000) lines.splice(a.line, b.line - a.line + 1, ...parts);
    else {
      // Too many lines to hand over one by one.
      const rest = lines.splice(a.line);
      for (let i = 0; i < n; i++) lines.push(parts[i]);
      for (let i = b.line - a.line + 1; i < rest.length; i++) lines.push(rest[i]);
    }
    let max = this.maxColumns;
    if (longest) {
      max = 0;
      for (let i = 0; i < lines.length; i++) if (lines[i].length > max) max = lines[i].length;
    } else {
      for (let i = 0; i < n; i++) if (parts[i].length > max) max = parts[i].length;
    }
    this.maxColumns = max;
    if (scanned > a.line) {
      this.tokens.length = a.line;
      this.states.length = a.line + 1;
      if (below && states) {
        this.tokensOf(a.line + n - 1);
        if (this.states[a.line + n] === states[0]) {
          for (let i = 0; i < below.length; i++) { this.tokens.push(below[i]); this.states.push(states[i + 1]); }
        }
      }
    }
    return end;
  }

  /**
   * Change the text from `a` to `b` into `text`, as something that can be taken back. `selA` and `selB` are what was
   * selected, to be selected again then. Returns where the new text ends.
   */
  change(a: Place, b: Place, text: string, selA: Place, selB: Place, kind = 0): Place {
    if (text.includes('\r')) text = text.replace(/\r\n?/g, '\n');
    const gone = this.textOf(a, b);
    const end = this.put(a, b, text);
    const from = this.version;
    this.version = ++this.versions;
    this.undone = [];
    const last = this.done[this.done.length - 1];
    const joins = this.run && last !== undefined && last.kind === kind && last.to === from && from !== this.kept;
    if (joins && kind === EDIT_TYPED && gone === '' && last.gone === '' && !text.includes('\n')) {
      // Typing goes on from where it was: one word with the blanks before it is taken back at a time.
      const at = endOf(last.at, last.came);
      const word = !(isBlank(text.charCodeAt(0)) && !isBlank(last.came.charCodeAt(last.came.length - 1)));
      if (at.line === a.line && at.col === a.col && word) {
        last.came += text;
        last.to = this.version;
        return end;
      }
    } else if (joins && kind === EDIT_BACK && text === '' && last.came === '' && b.line === last.at.line && b.col === last.at.col && !gone.includes('\n')) {
      last.at = { line: a.line, col: a.col };
      last.gone = gone + last.gone;
      last.to = this.version;
      return end;
    } else if (joins && kind === EDIT_FORWARD && text === '' && last.came === '' && a.line === last.at.line && a.col === last.at.col && !gone.includes('\n')) {
      last.gone += gone;
      last.to = this.version;
      return end;
    }
    this.done.push({ at: { line: a.line, col: a.col }, gone, came: text, kind, selA, selB, from, to: this.version });
    if (this.done.length > CHANGES_MAX) this.done.shift();
    this.run = kind !== 0;
    return end;
  }

  /** The next change stands by itself when it is taken back: the caret went elsewhere. */
  rest(): void {
    this.run = false;
  }

  /**
   * Take the last change back. Returns what was selected before it, or null when there is none to take back.
   * With `gone` the change is not one to make again: it is as if it had not been made.
   */
  undo(gone = false): [Place, Place] | null {
    const c = this.done.pop();
    if (!c) return null;
    this.put(c.at, endOf(c.at, c.came), c.gone);
    this.version = c.from;
    if (!gone) this.undone.push(c);
    this.run = false;
    return [c.selA, c.selB];
  }

  /** Make the change last taken back again. Returns where its text ends, or null when there is none. */
  redo(): Place | null {
    const c = this.undone.pop();
    if (!c) return null;
    const end = this.put(c.at, endOf(c.at, c.gone), c.came);
    this.version = c.to;
    this.done.push(c);
    this.run = false;
    return end;
  }

  /** Write the text to its file, with the line ends the file had. False when it could not be written. */
  save(): boolean {
    if (!this.isText || this.fixed) return false;
    const text = (this.mark ? '\ufeff' : '') + this.lines.join(this.eol) + (this.lastEnds ? this.eol : '');
    try {
      writeFileSync(this.path, text);   // into the file that is there: it keeps what it may do and who it belongs to
      const st = statSync(this.path);
      this.bytes = st.size;
      this.stamp = `${st.mtimeMs}:${st.size}`;
    } catch {
      this.refused = true;
      return false;
    }
    this.kept = this.version;
    this.run = false;
    this.behind = this.refused = false;
    return true;
  }

  /** Let the changes go: the text counts as the one on disk, to be read again from there. */
  forget(): void {
    this.kept = this.version;
    this.behind = this.refused = false;
  }

  /** Tokens of one line as [end, kind, end, kind, ...]; earlier lines are scanned first when needed. */
  tokensOf(line: number): number[] {
    while (this.tokens.length <= line) {
      const i = this.tokens.length;
      const r = tokenizeLine(this.lines[i], this.states[i], this.language);
      this.tokens.push(r.tokens);
      this.states.push(r.state);
    }
    return this.tokens[line];
  }

  /** Whether a string or a comment that is open at the end of a line goes on into the next one. */
  runsOn(line: number): boolean {
    this.tokensOf(line);
    return leavesTextOpen(this.states[line + 1]);
  }
}

export function parentOf(path: string): string {
  return dirname(path);
}

export { isDirectory };

// ---- every file of the project, for opening by name and for searching ----------------------------------------------

const SKIPPED = new Set([...HIDDEN, 'node_modules']);
const FILES_MAX = 200000;

/** Walks the project a little at a time, so that a large one never stalls a frame. */
export class ProjectFiles {
  readonly root: string;
  /** Paths below the root, with forward slashes. Grows until done. */
  readonly files: string[] = [];
  /** The same paths in lower case, for matching. */
  readonly lower: string[] = [];
  done = false;
  private readonly pending: string[] = [''];
  // What the project's own .gitignore leaves out, as far as its plain lines say: names, paths from the root, *.ext.
  private readonly names = new Set<string>(SKIPPED);
  private readonly paths = new Set<string>();
  private readonly endings: string[] = [];

  constructor(root: string) {
    this.root = root;
    let lines: string[] = [];
    try { lines = readFileSync(join(root, '.gitignore'), 'utf8').split('\n'); } catch { /* none */ }
    for (let line of lines) {
      line = line.trim();
      if (line.length === 0 || line.startsWith('#') || line.startsWith('!')) continue;
      if (line.endsWith('/')) line = line.slice(0, -1);
      const anchored = line.startsWith('/');
      if (anchored) line = line.slice(1);
      if (/^\*[^*?\[\/]+$/.test(line)) this.endings.push(line.slice(1));
      else if (/[*?\[]/.test(line) || line.length === 0) continue;   // other patterns are not understood: keep the files
      else if (anchored || line.includes('/')) this.paths.add(line);
      else this.names.add(line);
    }
  }

  private left(name: string, rel: string): boolean {
    if (this.names.has(name) || this.paths.has(rel)) return true;
    for (const e of this.endings) if (name.endsWith(e)) return true;
    return false;
  }

  /** Read folders until the clock passes `deadline` (Date.now() milliseconds). */
  step(deadline: number): void {
    while (!this.done && Date.now() < deadline) {
      const rel = this.pending.pop();
      if (rel === undefined) { this.done = true; break; }
      let entries;
      try {
        entries = readdirSync(rel ? join(this.root, rel) : this.root, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const r = rel ? rel + '/' + e.name : e.name;
        if (this.left(e.name, r)) continue;
        // Links to folders are not followed: they can loop.
        if (e.isDirectory()) this.pending.push(r);
        else if (e.isFile() || (e.isSymbolicLink() && !isDirectory(join(this.root, r)))) { this.files.push(r); this.lower.push(r.toLowerCase()); }
      }
      if (this.files.length >= FILES_MAX) this.done = true;
    }
  }
}

function wordStart(path: string, i: number): boolean {
  if (i === 0) return true;
  const c = path.charCodeAt(i - 1);
  return c === 47 || c === 46 || c === 95 || c === 45 || c === 32;
}

/** How well `query` (lower case) picks out `path` (lower case): higher is better, -1 when its letters do not appear in order. */
export function matchScore(path: string, query: string): number {
  const base = path.lastIndexOf('/') + 1;
  const whole = path.indexOf(query, base);
  if (whole >= 0) return 1000 + (whole === base ? 200 : wordStart(path, whole) ? 100 : 0) - (path.length - base) - path.length * 0.01;
  // The letters in order: first inside the name alone, then anywhere in the path.
  const inName = !query.includes('/');
  for (let pass = inName ? 0 : 1; pass < 2; pass++) {
    const from = pass === 0 ? base : 0;
    let score = pass === 0 ? 300 : 0;
    let at = from - 1, run = 0, ok = true;
    for (let k = 0; k < query.length; k++) {
      const next = path.indexOf(query[k], at + 1);
      if (next < 0) { ok = false; break; }
      run = next === at + 1 && k > 0 ? run + 1 : 0;
      score += wordStart(path, next) ? 12 : run > 0 ? 6 + run : 1;
      at = next;
    }
    if (ok) return Math.max(0, score - path.length * 0.05);
  }
  return -1;
}

/**
 * `matchScore` for a name that is declared (both lower case). A name whose last part, after a dot, is the query
 * (`exports.run` for `run`) comes just after the name that is the query and before every longer one; of two such
 * names the shorter comes first. A query that starts with a digit is no name: `10` does not pick `1.10` so.
 */
export function nameScore(name: string, query: string): number {
  const score = matchScore(name, query);
  const at = name.length - query.length;
  if (at < 1 || query.length === 0 || name.charCodeAt(at - 1) !== 46 || !name.endsWith(query)) return score;
  const first = query.charCodeAt(0);
  if (first >= 48 && first <= 57) return score;
  return Math.max(score, 1200 - query.length * 1.01 - 0.9 - Math.min(0.05, at * 0.001));
}

export interface Hit {
  /** Path below the project's root. */
  path: string;
  /** Line and column of the match; line -1 when the hit is the file itself. */
  line: number;
  col: number;
  /** The part of the line shown in the list, and where the match starts in it. */
  text: string;
  at: number;
}

const SEARCH_MAX_BYTES = 2 * 1024 * 1024;

/** Lower case for comparing, but only where that keeps every character in its place (columns must stay true). */
export function fold(text: string): string {
  const low = text.toLowerCase();
  if (low.length === text.length) return low;
  // The one letter whose small form is longer (the capital I with a dot) stays as it is, so that every place in
  // the line keeps its number; what stands between two of them is folded as a whole.
  const parts = text.split('\u0130');
  let out = parts[0].toLowerCase();
  for (let i = 1; i < parts.length; i++) out += '\u0130' + parts[i].toLowerCase();
  return out.length === text.length ? out : text;
}

function snippet(rel: string, line: number, text: string, start: number, at: number, end: number): Hit {
  let first = start;
  while (first < at && (text.charCodeAt(first) === 32 || text.charCodeAt(first) === 9)) first++;
  const cut = at - first > 40;
  const from = cut ? at - 24 : first;
  // A copy of its own: a part cut from the file's text would keep all of that text for as long as the result is kept.
  const shown = (' ' + text.slice(from, Math.min(end, from + 240))).slice(1).replace(/[\t\r]/g, ' ');
  return { path: rel, line, col: at - start, text: (cut ? '…' : '') + shown, at: at - from + (cut ? 1 : 0) };
}

/** What Unicode has for a letter, a mark set on one, or a digit. */
const LETTER = /[\p{L}\p{M}\p{N}]/u;

/**
 * Whether a word goes on through the character at `i` of a line (`i` may be the second half of one): it is a
 * letter of a name, or past ASCII a letter by Unicode, but not of a script that is written without spaces
 * between words (Chinese, Japanese, Thai and their neighbours), where a character ends a word as a space does.
 */
export function wordGoesOn(s: string, i: number): boolean {
  let c = s.charCodeAt(i);
  if (c < 128) return isWordCode(c);
  let ch = s.charAt(i);
  // Half of a character past the first plane: the whole of it, when the other half is there.
  if (c >= 0xdc00 && c < 0xe000 && i > 0 && s.charCodeAt(i - 1) >= 0xd800 && s.charCodeAt(i - 1) < 0xdc00) { i--; c = s.charCodeAt(i); }
  if (c >= 0xd800 && c < 0xdc00 && s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) < 0xe000) {
    ch = s.slice(i, i + 2);
    c = s.codePointAt(i)!;
  }
  if (c >= 0xd800 && c < 0xe000) return false;   // a half alone
  if ((c >= 0xe00 && c <= 0x109f) || (c >= 0x1780 && c <= 0x17ff)) return false;   // Thai, Lao, Tibetan, Burmese; Khmer
  if (c >= 0x2e80 && c <= 0xa4cf) return c >= 0x3130 && c <= 0x318f;   // Chinese, Japanese, Yi; the Korean letters among them
  if ((c >= 0xf900 && c <= 0xfaff) || (c >= 0xff66 && c <= 0xff9f) || c >= 0x20000) return false;
  if (c >= 0xfe00 && c <= 0xfe0f) return false;   // what only chooses how the character before it is drawn
  return LETTER.test(ch);
}

/** Whether a character is part of a word of code: a letter, a digit, _ or $. */
export function isWordCode(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
}

/**
 * Lines of one file that contain `query`, the first match of each line. `exact` takes capitals as they are written
 * (otherwise `query` comes already folded); `whole` takes only whole words, as find in a file does.
 */
export function searchFile(root: string, rel: string, query: string, max: number, exact = false, whole = false): Hit[] {
  const out: Hit[] = [];
  if (IMAGE_NAME.test(rel)) return out;
  let buf;
  try {
    const path = join(root, rel);
    const st = statSync(path);
    if (!st.isFile() || st.size > SEARCH_MAX_BYTES) return out;   // a link may lead to a pipe, which never ends
    buf = readFileSync(path);
  } catch {
    return out;
  }
  if (buf.subarray(0, 8192).includes(0)) return out;
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);   // as the file is shown: without the mark at its start
  const n = query.length;
  const wordStart = whole && wordGoesOn(query, 0), wordEnd = whole && wordGoesOn(query, n - 1);
  const low = exact ? text : text.toLowerCase();
  if (low.length !== text.length) {
    // Some character changes length in lower case: fold line by line, as find in a file does.
    let start = 0;
    for (let line = 0; start <= text.length && out.length < max; line++) {
      let end = text.indexOf('\n', start);
      if (end < 0) end = text.length;
      const at = wordAt(fold(text.slice(start, end)), query, 0, wordStart, wordEnd);
      if (at >= 0) out.push(snippet(rel, line, text, start, start + at, end));
      start = end + 1;
    }
    return out;
  }
  let at = wordAt(low, query, 0, wordStart, wordEnd);
  let line = 0, start = 0;
  while (at >= 0 && out.length < max) {
    for (let nl = text.indexOf('\n', start); nl >= 0 && nl < at; nl = text.indexOf('\n', start)) { line++; start = nl + 1; }
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    out.push(snippet(rel, line, text, start, at, end));
    at = wordAt(low, query, end, wordStart, wordEnd);
  }
  return out;
}

/** Where `query` next stands in `hay` from `from` on, as a whole word at the ends that `wordStart` and `wordEnd` name. */
function wordAt(hay: string, query: string, from: number, wordStart: boolean, wordEnd: boolean): number {
  const n = query.length;
  let at = hay.indexOf(query, from);
  while (at >= 0 && ((wordStart && at > 0 && wordGoesOn(hay, at - 1)) || (wordEnd && at + n < hay.length && wordGoesOn(hay, at + n)))) at = hay.indexOf(query, at + 1);
  return at;
}
