// What the files of a project declare, for going to one of them by name from anywhere.

import { readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { outline } from './outline.ts';
import { languageFor, type Language } from './syntax.ts';

export interface Named {
  name: string;
  /** The name as it is compared: lower case, a slash taken for a space (a name is no path). */
  lower: string;
  /** The name of what it is declared inside, or ''. */
  inside: string;
  /** Which file of the project's list, and the line in it. */
  file: number;
  line: number;
  /** Of a constant or a variable: it is a member of a class, reached through a dot. */
  member?: boolean;
}

const NAMES_MAX_BYTES = 1024 * 1024;
const LINE_MAX = 2000;

/**
 * Add what one file declares to `out`. Only code: the headings of a page and the keys of a settings file are
 * found in their own file (its own list has them), and here they would bury the names of the code.
 */
export function declared(root: string, rel: string, file: number, out: Named[], want = '', given: Named[] = []): void {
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
  if (want) {
    const at = assigned(lines, lang, want);
    for (let i = 0; i < at.length; i += 2) given.push({ name: want, lower: want.toLowerCase(), inside: '', file, line: at[i], member: at[i + 1] === 1 });
  }
  const syms = outline(lines, lang, name);
  for (let i = 0; i < syms.length; i++) {
    const s = syms[i];
    out.push({ name: s.name, lower: s.name.toLowerCase().replace(/\//g, ' '), inside: s.parent >= 0 ? syms[s.parent].name : '', file, line: s.line });
  }
}

// ---- where a constant or a variable is given its name ---------------------------------------------------------------
// The list of what a file declares leaves these out (they would bury the functions and types), but a name pressed in
// the code is as often one of them. They are found by how the line is written, not by reading the language.

/** Words after which a name is being declared, by language. */
const DECLARING: Record<string, string> = {
  'TypeScript': 'const let var',
  'Rust': 'const static let mut',
  'Go': 'const var',
  'Java / Kotlin': 'val var',
  'C#': 'var const',
  'Swift': 'let var case',
  'Lua': 'local',
  'WGSL / GLSL': 'let var const override uniform varying attribute in out',
  'PHP': 'const',
  'Shell': 'local export readonly declare',
  'C / C++': '',
};
/** Languages where a declaration is the type, then the name. */
const TYPED = new Set(['C / C++', 'Java / Kotlin', 'C#', 'WGSL / GLSL']);
/** Languages where giving a name a value for the first time is what declares it. */
const BY_VALUE = new Set(['Python', 'Ruby', 'Lua', 'Shell', 'PHP', 'Makefile']);
/** Words that stand before a member of a class and say how it may be used. */
const MEMBER = new Set('private public protected internal static readonly declare abstract override final const volatile transient lazy weak unowned fileprivate open mutable var val let lateinit'.split(' '));
const sets: Record<string, Set<string>> = {};

function isWord(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c >= 128;
}

/** True when the text before a name is a declaration that has come to its next name: `let a = f(1, 2), `. */
function together(before: string, words: Set<string>): boolean {
  const m = /^\s*(?:export\s+)?([A-Za-z]+)\s/.exec(before);
  if (!m || !words.has(m[1])) return false;
  let depth = 0;
  for (let k = m[0].length; k < before.length; k++) {
    const c = before.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) depth++;
    else if (c === 41 || c === 93 || c === 125) depth--;
    else if (c === 59) return false;
  }
  return depth === 0;
}

/** True when a name stands among those a value is taken apart into: `const { a, NAME } =`, `let [NAME, b] =`, `{ a: NAME }`. */
function unpacked(before: string, after: string): boolean {
  const m = /\b(?:const|let|var)\s*[{\[]/.exec(before);
  if (!m || /[=;]/.test(before.slice(m.index + m[0].length).replace(/=[^,}\]]*/g, ''))) return false;
  const last = before.charCodeAt(before.length - 1);
  if (last !== 123 && last !== 91 && last !== 44 && last !== 58) return false;
  return /^([,}\]=]|$)/.test(after) && !/^=[=>]/.test(after);
}

const HEADER = /^\s*(?:(?:export|default|async|pub(?:\([a-z]+\))?|static|private|public|protected|internal|override|open|final|abstract|virtual|inline|extern|unsafe|const|local|suspend|mutating|@\w+)\s+)*(?:function\b|fn\b|func\b|fun\b|def\b)/;
const NO_CALL = new Set('if for while switch catch return else do with elif unless until foreach lock using when match and or not in is new throw typeof sizeof await yield assert print case'.split(' '));

/** True when a name is one a function takes, on the line that starts the function: `function f(a, NAME: T) {`. */
function parameter(lang: Language, typed: boolean, before: string, after: string, word: string, line: string): boolean {
  const open = before.indexOf('(');
  if (open < 0) return false;
  // The brackets opened before the name are still open: it is not inside a call that is a default value.
  let depth = 0;
  for (let k = open; k < before.length; k++) {
    const c = before.charCodeAt(k);
    if (c === 40) depth++;
    else if (c === 41) depth--;
    else if (c === 61 && before.charCodeAt(k + 1) !== 62) return false;   // past a default value, which may use any name
  }
  if (depth < 1) return false;
  const end = line.trimEnd();
  const last = end.charCodeAt(end.length - 1);
  let header = HEADER.test(line);
  if (!header) {
    // A method, or a function of a language that names the type first: words, a name, the bracket; and the line ends
    // as the start of a body does.
    const m = /^\s*(?:[\w$<>\[\],.*&:~?]+\s+)*[*&]*([\w$~]+)\s*(?:<[^>()]*>)?\($/.exec(before.slice(0, open + 1));
    if (!m || NO_CALL.has(m[1]) || lang.keywords.has(m[1])) return false;
    const first = /^\s*([\w$]+)/.exec(line);
    if (first && (NO_CALL.has(first[1]) || first[1] === 'return')) return false;
    if (last !== 123 && !(typed && last === 41 && depth === 1 && /^[\s\w,*&\[\]<>.:=]*\)$/.test(after))) return false;
    if (depth !== 1) return false;
    header = true;
  }
  const prev = before.charCodeAt(before.length - 1);
  if (lang.name === 'Swift') return after.charCodeAt(0) === 58 && (prev === 40 || prev === 44 || word.length > 0);   // NAME: T, label NAME: T
  if (typed) {
    // int NAME, const char *NAME, label NAME: T
    const starred = prev === 42 || prev === 38;
    if (!(word.length > 0 && !NO_CALL.has(word)) && !starred) return false;
    return /^([,)\[:]|=(?![=>]))/.test(after);
  }
  // NAME, NAME: T, NAME int, *NAME, ...NAME, mut NAME
  const lead = word === 'mut' || word === 'self' ? before.slice(0, before.length - word.length).trimEnd() : before;
  const p = lead.charCodeAt(lead.length - 1);
  if (!(p === 40 || p === 44 || p === 42 || (p === 46 && lead.endsWith('...')) || p === 38) || (word.length > 0 && word !== 'mut')) return false;
  if (lang.name === 'Go') return /^([,)]|[\w*\[.]|\.\.\.)/.test(after);
  return /^([,):?]|=(?![=>])|$)/.test(after);
}

/**
 * The lines (from 0) of a file on which `name` is declared as a constant, a variable or a member that holds a value,
 * each followed by 1 for a member and 0 for the rest.
 */
export function assigned(lines: string[], lang: Language, name: string): number[] {
  const out: number[] = [];
  const words = sets[lang.name] ?? (sets[lang.name] = new Set((DECLARING[lang.name] ?? '').split(' ').filter((w) => w.length > 0)));
  const typed = TYPED.has(lang.name), byValue = BY_VALUE.has(lang.name);
  const go = lang.name === 'Go';
  let group = false;   // Go: inside const ( … ) or var ( … )
  let valued = false;   // a first value has been seen: the later ones only change it
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (go) {
      if (/^(const|var)\s*\($/.test(line.trimEnd())) { group = true; continue; }
      if (group && line.charCodeAt(0) === 41) group = false;
    }
    let at = line.indexOf(name);
    if (at < 0) continue;
    const start = line.trimStart();
    if (lang.line.some((m) => start.startsWith(m)) || start.startsWith('*') || start.startsWith('/*')) continue;
    for (; at >= 0; at = line.indexOf(name, at + 1)) {
      const end = at + name.length;
      const php = lang.name === 'PHP' && at > 0 && line.charCodeAt(at - 1) === 36;   // $name: the sign is not of the name
      if ((at > 0 && !php && isWord(line.charCodeAt(at - 1))) || (end < line.length && isWord(line.charCodeAt(end)))) continue;
      const before = line.slice(0, php ? at - 1 : at).trimEnd(), after = line.slice(end).trimStart();
      const a0 = after.charCodeAt(0), a1 = after.charCodeAt(1);
      const value = a0 === 61 && a1 !== 61 && a1 !== 62;   // = but not == or =>
      // The word just before the name.
      let w = before.length;
      while (w > 0 && isWord(before.charCodeAt(w - 1))) w--;
      const word = before.slice(w);
      let is = false, member = false;
      if (word.length > 0 && words.has(word) && (word !== 'mut' || /\b(let|static)\s+mut$/.test(before))) is = true;   // const NAME, let mut NAME (not &mut NAME)
      else if (parameter(lang, typed, before, after, word, line)) is = true;   // function f(NAME: T)
      else if (lang.name === 'TypeScript' && unpacked(before, after)) is = true;   // const { a, NAME } = …
      else if (lang.name === 'C / C++' && /^\s*#\s*define$/.test(before)) is = true;
      else if (lang.name === 'PHP' && /define\(\s*['"]$/.test(before)) is = true;
      else if (go && ((a0 === 58 && a1 === 61) || (group && before.length === 0 && /^(=|$|[\w.\[\]*]+\s*(=|$))/.test(after)))) is = true;   // NAME := and the lines of a group
      else if (go && /^(,\s*[\w]+\s*)+:=/.test(after)) is = true;   // NAME, err :=
      else if (before.charCodeAt(before.length - 1) === 44 && together(before, words)) is = true;   // let a = 1, NAME
      else if (byValue && value && !valued) {
        // The first time the name is given a value: at the start of the line, after `self.` or the like, or after $.
        const lead = before.trimStart().replace(/^(export|local|readonly|declare(\s+-\w+)*|global)\s+/, '');
        if (/^(self\.|@{1,2})$/.test(lead)) member = true;
        if (lead.length === 0 || /^(self\.|@{1,2}|\$)$/.test(lead) || (lang.name === 'PHP' && /\$$/.test(before) && /^[\s\w]*\$$/.test(before))) is = true;
        if (lang.name === 'Makefile' && before.length > 0) is = false;
      } else if (lang.name === 'Makefile' && before.length === 0 && /^(:=|\?=|\+=|::=)/.test(after) && !valued) is = true;
      else if (lang.name === 'Python' && before.length === 0 && a0 === 58 && /^:[^=]*=(?!=)/.test(after) && !valued) is = true;   // NAME: int = 1
      else if (typed && word.length > 0 && (!lang.keywords.has(word) || lang.types.has(word)) && /^(=(?![=>])|;|\[)/.test(after) && /^[\s\w<>,.:\[\]?(]*$/.test(before)) is = true;   // int NAME = 1; Type NAME; for (int NAME = 0;
      else if (typed && /^[\s\w<>,.:]*\w\s*[*&]+$/.test(before) && /^(=(?![=>])|;|\[)/.test(after)) is = true;   // char *NAME = …
      else if (word.length > 0 && MEMBER.has(word) && /^[\s\w]*$/.test(before) && /^([:=;!?]|$)/.test(after) && !(a0 === 61 && (a1 === 61 || a1 === 62))) is = member = true;   // private NAME: T
      if (!is) continue;
      if (byValue && value) valued = true;
      out.push(i, member ? 1 : 0);
      break;
    }
  }
  return out;
}
