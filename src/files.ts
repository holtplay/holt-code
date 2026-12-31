// The folder tree and the open document. Reads the disk directly (node:fs is native under tsn).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { languageFor, tokenizeLine, type Language } from './syntax.ts';

export interface TreeNode {
  name: string;
  path: string;
  dir: boolean;
  depth: number;
  open: boolean;
  /** null until the folder is opened for the first time. */
  children: TreeNode[] | null;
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
    out.push({ name: e.name, path: full, dir, depth, open: false, children: null });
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
    this.root = { name: basename(path) || path, path, dir: true, depth: -1, open: true, children: listFolder(path, 0) };
    this.rebuild();
  }

  toggle(node: TreeNode): void {
    if (!node.dir) return;
    node.open = !node.open;
    if (node.open && node.children === null) node.children = listFolder(node.path, node.depth + 1);
    this.rebuild();
  }

  /** Open every folder on the way to a file so that its row exists. Returns the row index, or -1. */
  reveal(path: string): number {
    if (!this.root || !path.startsWith(this.root.path)) return -1;
    let node = this.root;
    const parts = path.slice(this.root.path.length).split('/').filter((p) => p.length > 0);
    for (const part of parts) {
      if (node.children === null) node.children = listFolder(node.path, node.depth + 1);
      const next = node.children.find((c) => c.name === part);
      if (!next) break;
      if (next.dir) next.open = true;
      node = next;
    }
    this.rebuild();
    return this.rows.findIndex((r) => r.path === path);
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

export class Document {
  path = '';
  name = '';
  lines: string[] = [];
  language: Language = languageFor('');
  /** Shown instead of text when the file cannot be displayed. */
  notice = '';
  /** Longest line, in characters (tabs count as their width). */
  maxColumns = 0;
  bytes = 0;

  private tokens: number[][] = [];
  private states: number[] = [0];

  static open(path: string): Document {
    const d = new Document();
    d.path = path;
    d.name = basename(path);
    d.language = languageFor(d.name);
    let buf;
    try {
      const st = statSync(path);
      d.bytes = st.size;
      if (st.size > MAX_BYTES) {
        d.notice = `文件太大（${(st.size / 1048576).toFixed(1)} MB），不显示。`;
        return d;
      }
      buf = readFileSync(path);
    } catch (e) {
      d.notice = `读不了这个文件：${(e as { code?: string }).code ?? 'unknown error'}`;
      return d;
    }
    if (buf.subarray(0, 8192).includes(0)) {
      d.notice = '这是二进制文件，不显示。';
      return d;
    }
    const text = buf.toString('utf8');
    d.lines = text.split('\n');
    if (d.lines.length > 1 && d.lines[d.lines.length - 1] === '') d.lines.pop();
    let max = 0;
    for (let i = 0; i < d.lines.length; i++) {
      let line = d.lines[i];
      if (line.charCodeAt(line.length - 1) === 13) {
        line = line.slice(0, -1);
        d.lines[i] = line;
      }
      if (line.length > max) max = line.length;
    }
    d.maxColumns = max;
    return d;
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
}

export function parentOf(path: string): string {
  return dirname(path);
}

export { isDirectory };
