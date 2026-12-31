// The bracket that closes or opens another: found by counting, over the brackets that are text of the same kind.

import type { Document } from './files.ts';
import { T_PLAIN, T_PUNCT } from './syntax.ts';

export interface Spot { line: number; col: number; }

const OPEN = '([{';
const CLOSE = ')]}';

/** How far the other one is looked for: a press never costs more than this. */
const LINES_MAX = 20000;
const CHARS_MAX = 4000000;

/** 0 for a bracket of the code itself; for one inside a string, a comment or a quoted key, the kind of that. */
function classOf(kind: number): number {
  return kind === T_PUNCT || kind === T_PLAIN ? 0 : kind;
}

/** The index in a line's tokens of the one a character is in, or -1. */
function tokenAt(tokens: number[], col: number): number {
  if (col < 0) return -1;
  for (let t = 0; t < tokens.length; t += 2) if (col < tokens[t]) return t;
  return -1;
}

/** Where the string or comment that holds a character ends, or -1 when the character is not of that kind. */
function runEnd(tokens: number[], col: number, kind: number): number {
  const t = tokenAt(tokens, col);
  return t < 0 || classOf(tokens[t + 1]) !== kind ? -1 : tokens[t];
}

/** Where it starts. */
function runStart(tokens: number[], col: number, kind: number): number {
  const t = tokenAt(tokens, col);
  if (t < 0 || classOf(tokens[t + 1]) !== kind) return -1;
  return t >= 2 ? tokens[t - 2] : 0;
}

/** How many of the pressed kind are still open, across the lines that `along` is called for. */
let depth = 0;

/**
 * Counts along one line: forward from `from` up to but not `to`, or back from `from` down to and with `to`.
 * The place of the partner, or -1 when it is not on this stretch.
 */
function along(s: string, tokens: number[], from: number, to: number, forward: boolean, mine: number, other: number, kind: number): number {
  if (forward) {
    let t = 0;
    for (let k = from; k < to; k++) {
      const c = s.charCodeAt(k);
      if (c !== mine && c !== other) continue;
      while (t < tokens.length && k >= tokens[t]) t += 2;
      if (classOf(t < tokens.length ? tokens[t + 1] : T_PLAIN) !== kind) continue;
      if (c === mine) depth++;
      else if (depth === 0) return k;
      else depth--;
    }
    return -1;
  }
  let t = tokens.length - 2;
  for (let k = from; k >= to; k--) {
    const c = s.charCodeAt(k);
    if (c !== mine && c !== other) continue;
    while (t >= 2 && k < tokens[t - 2]) t -= 2;
    if (classOf(t >= 0 && k < tokens[t] ? tokens[t + 1] : T_PLAIN) !== kind) continue;
    if (c === mine) depth++;
    else if (depth === 0) return k;
    else depth--;
  }
  return -1;
}

/** The partner of the bracket at a character of a line, or null: not a bracket there, or none within reach. */
export function partnerOf(doc: Document, line: number, col: number): Spot | null {
  const lines = doc.lines;
  if (line < 0 || line >= lines.length) return null;
  const text = lines[line];
  if (col < 0 || col >= text.length) return null;
  const ch = text.charAt(col);
  let which = OPEN.indexOf(ch);
  const forward = which >= 0;
  if (!forward) which = CLOSE.indexOf(ch);
  if (which < 0) return null;
  const mine = text.charCodeAt(col);
  const theirs = (forward ? CLOSE : OPEN).charAt(which);
  const other = theirs.charCodeAt(0);
  const at = tokenAt(doc.tokensOf(line), col);
  const kind = at < 0 ? 0 : classOf(doc.tokensOf(line)[at + 1]);
  const last = Math.min(lines.length, line + LINES_MAX);
  const first = Math.max(0, line - LINES_MAX + 1);
  depth = 0;
  let chars = 0;

  if (kind === 0) {
    if (forward) {
      for (let i = line; i < last && chars < CHARS_MAX; i++) {
        const s = lines[i];
        chars += s.length;
        const from = i === line ? col + 1 : 0;
        // Most lines hold neither, and are not looked at a character at a time.
        if (s.indexOf(ch, from) < 0 && s.indexOf(theirs, from) < 0) continue;
        const k = along(s, doc.tokensOf(i), from, s.length, true, mine, other, 0);
        if (k >= 0) return { line: i, col: k };
      }
      return null;
    }
    for (let i = line; i >= first && chars < CHARS_MAX; i--) {
      const s = lines[i];
      chars += s.length;
      const from = i === line ? col - 1 : s.length - 1;
      if (from < 0) continue;
      if (s.lastIndexOf(ch, from) < 0 && s.lastIndexOf(theirs, from) < 0) continue;
      const k = along(s, doc.tokensOf(i), from, 0, false, mine, other, 0);
      if (k >= 0) return { line: i, col: k };
    }
    return null;
  }

  // Inside a string or a comment: only as far as that one goes, on this line and on the lines it is open over.
  if (forward) {
    for (let i = line; i < last && chars < CHARS_MAX; i++) {
      const s = lines[i];
      chars += s.length;
      if (s.length > 0) {
        const tokens = doc.tokensOf(i);
        const end = runEnd(tokens, i === line ? col : 0, kind);
        if (end < 0) return null;
        const k = along(s, tokens, i === line ? col + 1 : 0, end, true, mine, other, kind);
        if (k >= 0) return { line: i, col: k };
        if (end < s.length) return null;
      }
      if (!doc.runsOn(i)) return null;
    }
    return null;
  }
  for (let i = line; i >= first && chars < CHARS_MAX; i--) {
    const s = lines[i];
    chars += s.length;
    if (s.length > 0) {
      const tokens = doc.tokensOf(i);
      const start = runStart(tokens, i === line ? col : s.length - 1, kind);
      if (start < 0) return null;
      const k = along(s, tokens, i === line ? col - 1 : s.length - 1, start, false, mine, other, kind);
      if (k >= 0) return { line: i, col: k };
      if (start > 0) return null;
    }
    if (i === 0 || !doc.runsOn(i - 1)) return null;
  }
  return null;
}
