// What the files of a project declare, for going to one of them by name from anywhere.

import { readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { outline } from './outline.ts';
import { languageFor } from './syntax.ts';

export interface Named {
  name: string;
  /** The name as it is compared: lower case, a slash taken for a space (a name is no path). */
  lower: string;
  /** The name of what it is declared inside, or ''. */
  inside: string;
  /** Which file of the project's list, and the line in it. */
  file: number;
  line: number;
}

const NAMES_MAX_BYTES = 1024 * 1024;
const LINE_MAX = 2000;

/**
 * Add what one file declares to `out`. Only code: the headings of a page and the keys of a settings file are
 * found in their own file (its own list has them), and here they would bury the names of the code.
 */
export function declared(root: string, rel: string, file: number, out: Named[]): void {
  const name = basename(rel);
  const lang = languageFor(name);
  if (lang.mode !== 'code') return;
  let buf;
  try {
    const path = join(root, rel);
    const st = statSync(path);
    if (!st.isFile() || st.size > NAMES_MAX_BYTES) return;   // a link may lead to a pipe, which never ends
    buf = readFileSync(path);
  } catch {
    return;
  }
  if (buf.subarray(0, 8192).includes(0)) return;
  const lines = buf.toString('utf8').split('\n');
  if (lines[0].charCodeAt(0) === 0xfeff) lines[0] = lines[0].slice(1);   // the mark some editors start a file with
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > LINE_MAX) return;   // written by a program to be run, not to be read: its names are not a person's
    if (line.charCodeAt(line.length - 1) === 13) lines[i] = line.slice(0, -1);
  }
  const syms = outline(lines, lang, name);
  for (let i = 0; i < syms.length; i++) {
    const s = syms[i];
    out.push({ name: s.name, lower: s.name.toLowerCase().replace(/\//g, ' '), inside: s.parent >= 0 ? syms[s.parent].name : '', file, line: s.line });
  }
}
