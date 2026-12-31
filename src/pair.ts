// The bracket that closes or opens another: found by counting, over the brackets that are text of the same kind.

import type { Document } from './files.ts';
import { T_COMMENT, T_STRING } from './syntax.ts';

export interface Spot { line: number; col: number; }

const OPEN = '([{';
const CLOSE = ')]}';

/** How far the other one is looked for: a press never costs more than this. */
const LINES_MAX = 20000;
const CHARS_MAX = 4000000;

/** Code, a string or a comment: a bracket in a string is not closed by one in code. */
function kindAt(tokens: number[], col: number): number {
  for (let t = 0; t < tokens.length; t += 2) {
    if (col < tokens[t]) {
      const kind = tokens[t + 1];
      return kind === T_STRING || kind === T_COMMENT ? kind : 0;
    }
  }
  return 0;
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
  const other = (forward ? CLOSE : OPEN).charCodeAt(which);
  const kind = kindAt(doc.tokensOf(line), col);

  let depth = 0;
  let chars = 0;
  if (forward) {
    const last = Math.min(lines.length, line + LINES_MAX);
    for (let i = line; i < last && chars < CHARS_MAX; i++) {
      const s = lines[i];
      chars += s.length;
      const from = i === line ? col + 1 : 0;
      // Most lines hold neither, and are not looked at a character at a time.
      const a = s.indexOf(String.fromCharCode(mine), from), b = s.indexOf(String.fromCharCode(other), from);
      if (a < 0 && b < 0) continue;
      const tokens = doc.tokensOf(i);
      let t = 0;
      for (let k = a < 0 ? b : b < 0 ? a : Math.min(a, b); k < s.length; k++) {
        const c = s.charCodeAt(k);
        if (c !== mine && c !== other) continue;
        while (t < tokens.length && k >= tokens[t]) t += 2;
        const here = t < tokens.length ? tokens[t + 1] : 0;
        if ((here === T_STRING || here === T_COMMENT ? here : 0) !== kind) continue;
        if (c === mine) depth++;
        else if (depth === 0) return { line: i, col: k };
        else depth--;
      }
    }
    return null;
  }
  const first = Math.max(0, line - LINES_MAX + 1);
  for (let i = line; i >= first && chars < CHARS_MAX; i--) {
    const s = lines[i];
    chars += s.length;
    const to = i === line ? col : s.length;   // what is looked at ends before here
    if (to === 0) continue;
    const a = s.lastIndexOf(String.fromCharCode(mine), to - 1), b = s.lastIndexOf(String.fromCharCode(other), to - 1);
    if (a < 0 && b < 0) continue;
    const tokens = doc.tokensOf(i);
    let t = tokens.length - 2;
    for (let k = Math.max(a, b); k >= 0; k--) {
      const c = s.charCodeAt(k);
      if (c !== mine && c !== other) continue;
      while (t >= 2 && k < tokens[t - 2]) t -= 2;
      const here = t >= 0 && k < tokens[t] ? tokens[t + 1] : 0;
      if ((here === T_STRING || here === T_COMMENT ? here : 0) !== kind) continue;
      if (c === mine) depth++;
      else if (depth === 0) return { line: i, col: k };
      else depth--;
    }
  }
  return null;
}
