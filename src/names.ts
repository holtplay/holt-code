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
  /**
   * Of a member: the line gives it a function (mod.name = function) rather than declares it. It may be where the
   * name comes from, or something put in its place for a while: it counts when the name is declared nowhere.
   */
  handed?: boolean;
  /** Handed, and through `this`: the first value a class gives a member it does not declare. */
  own?: boolean;
  /** A member written in its class with no word before it (JavaScript, TypeScript): never what a name alone means. */
  field?: boolean;
  /** A field written #name: only a press on #name asks after it. */
  hidden?: boolean;
  /** A field of a class that also gives the name a value through this: it stands where that line stood. */
  stands?: boolean;
  /** Declared inside a function that is given to a name of a module: it belongs to that function. */
  held?: boolean;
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
    for (let i = 0; i < at.length; i += 2) given.push({ name: want, lower: want.toLowerCase(), inside: '', file, line: at[i], member: at[i + 1] !== 0, handed: at[i + 1] === 2 || at[i + 1] === 3, own: at[i + 1] === 3, field: at[i + 1] >= 4, hidden: at[i + 1] === 5, stands: at[i + 1] === 6 });
  }
  const syms = outline(lines, lang, name);
  for (let i = 0; i < syms.length; i++) {
    const s = syms[i];
    // Asked where a name is declared, such a line is found as a function given to the name, which counts after
    // every declaration. In the list of the project's names it stands with the rest.
    if (s.arrow && want) continue;
    // What a function given to `module.exports` holds is its own: it is gone to only when nothing else is found.
    // It is kept with the lines that give the name a value, which are weighed one kind after another.
    if (s.held && want) {
      const at = s.name.length - want.length, c = at > 0 ? s.name.charCodeAt(at - 1) : 0;
      if (s.name === want || (s.name.endsWith(want) && (c === 46 || c === 58 || c === 35))) given.push({ name: s.name, lower: s.name.toLowerCase(), inside: s.parent >= 0 ? syms[s.parent].name : '', file, line: s.line, held: true });
      continue;
    }
    out.push({ name: s.name, lower: s.name.toLowerCase().replace(/\//g, ' '), inside: s.parent >= 0 ? syms[s.parent].name : '', file, line: s.line });
  }
}

// ---- where a constant or a variable is given its name ---------------------------------------------------------------
// The list of what a file declares leaves these out (they would bury the functions and types), but a name pressed in
// the code is as often one of them. They are found by how the line is written, not by reading the language: what is
// found is mostly right, and not all that is there is found.

/** Words after which a name is being declared, by language. */
const DECLARING: Record<string, string> = {
  'TypeScript': 'const let var',
  'Rust': 'const static let',
  'Go': 'const var',
  'Java / Kotlin': 'val var',
  'C#': 'var',
  'Swift': 'let var',
  'Lua': 'local',
  'WGSL / GLSL': 'let var const override',
  'PHP': 'const',
  'Shell': 'local export readonly declare',
  'C / C++': 'auto',
};
/** Languages where a declaration is the type, then the name. */
const TYPED = new Set(['C / C++', 'Java / Kotlin', 'C#', 'WGSL / GLSL']);
/** Languages where giving a name a value for the first time is what declares it. */
const BY_VALUE = new Set(['Python', 'Ruby', 'Lua', 'Shell', 'PHP', 'Makefile']);
/** Languages where what a function takes is written name first, with a colon before its type. */
const COLON = new Set(['Java / Kotlin', 'WGSL / GLSL', 'Swift']);
/** Languages where a method starts as a call does: `name(…) {`. */
const METHODS = new Set(['TypeScript', 'C / C++', 'Java / Kotlin', 'C#', 'WGSL / GLSL', 'PHP']);
/** Words that stand before a member of a class and say how it may be used. */
const MEMBER = new Set('private public protected internal static readonly declare abstract override final const volatile transient lazy weak unowned fileprivate open mutable var val let lateinit'.split(' '));
/** Those of them that only a member of a class has. */
const ACCESS = new Set('private public protected internal fileprivate readonly lateinit'.split(' '));
/** Words that start a statement, or stand before a bracket that is no list of what a function takes. */
const NO_CALL = new Set('if for while switch catch return else do with elif unless until foreach lock using when match and or not in is new throw typeof sizeof await yield assert print case guard delete goto co_return co_yield typedef nameof select defer go'.split(' '));
const HEADER = /^\s*(?:(?:export|default|async|pub(?:\([a-z]+\))?|static|private|public|protected|internal|fileprivate|override|open|final|abstract|virtual|inline|extern|unsafe|const|local|suspend|mutating|required|convenience|operator|infix|tailrec|actual|expect|@\w+)\s+)*(?:(?:function|fn|func|fun|def)\b|init\s*\()/;
const sets: Record<string, Set<string>> = {};

function isWord(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c >= 128;
}

/** A line with what its strings hold and its comments turned to spaces, so that only code is looked at. */
function blank(line: string, lang: Language): string {
  const n = line.length;
  let out = '', i = 0;
  while (i < n) {
    const c = line.charCodeAt(i);
    if (c === 39 && lang.name === 'Rust' && line.charCodeAt(i + 1) !== 92 && line.charCodeAt(i + 2) !== 39) { out += ' '; i++; continue; }   // a lifetime: 'a
    if (c === 34 || c === 39 || c === 96) {
      let j = i + 1;
      while (j < n && line.charCodeAt(j) !== c) j += line.charCodeAt(j) === 92 ? 2 : 1;
      if (j >= n && c === 39) { out += ' '; i++; continue; }   // an apostrophe by itself: a lifetime, not a string
      out += line[i] + ' '.repeat(Math.max(0, Math.min(j, n) - i - 1)) + (j < n ? line[j] : '');
      i = j + 1;
      continue;
    }
    if (c === 47 && line.charCodeAt(i + 1) === 42 && lang.block.length > 0) {
      const e = line.indexOf('*/', i + 2);
      if (e < 0) return out;
      out += ' '.repeat(e + 2 - i);
      i = e + 2;
      continue;
    }
    for (let m = 0; m < lang.line.length; m++) {
      const mark = lang.line[m];
      // A # is a comment only at the start of a word ($#, ${#x} and a#b are not).
      if (line.startsWith(mark, i) && (mark !== '#' || i === 0 || line.charCodeAt(i - 1) <= 32)) return out;
    }
    out += line[i];
    i++;
  }
  return out;
}

/** The last word of a text, or ''. */
function lastWord(text: string): string {
  let w = text.length;
  while (w > 0 && isWord(text.charCodeAt(w - 1))) w--;
  return text.slice(w);
}

/**
 * True when the text before a name is a declaration that has come to another of its names: `let a = f(1, 2), `.
 * `values` says whether a name may follow a value (JavaScript) or all names stand before the one `=` (Lua, Go).
 */
function together(before: string, words: Set<string>, values: boolean): boolean {
  const m = /^\s*(?:export\s+)?([A-Za-z]+)\s/.exec(before);
  if (!m || !words.has(m[1])) return false;
  let depth = 0;
  for (let k = m[0].length; k < before.length; k++) {
    const c = before.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) depth++;
    else if (c === 41 || c === 93 || c === 125) depth--;
    else if (c === 59 || (c === 61 && !values)) return false;
  }
  return depth === 0;
}

/** True when a name stands among those a value is taken apart into: `const { a, NAME } =`, `let [NAME, b] =`, `{ a: NAME }`. */
function unpacked(before: string, after: string): boolean {
  const m = /\b(?:const|let|var)\s*[{\[]/.exec(before);
  if (!m) return false;
  let depth = 1, value = false;
  for (let k = m.index + m[0].length; k < before.length; k++) {
    const c = before.charCodeAt(k);
    if (c === 123 || c === 91 || c === 40) depth++;
    else if (c === 125 || c === 93 || c === 41) { if (--depth === 0) return false; }
    else if (c === 61 && depth === 1) value = true;   // a value to fall back on, which may use any name
    else if (c === 44 && depth === 1) value = false;
  }
  if (value) return false;
  const last = before.charCodeAt(before.length - 1);
  if (last !== 123 && last !== 91 && last !== 44 && last !== 58 && !before.endsWith('...')) return false;
  return /^([,}\]]|=(?![=>])|$)/.test(after);
}

/** True when a line opens a bracket that it does not close. */
function opens(code: string): boolean {
  let depth = 0;
  for (let k = 0; k < code.length; k++) {
    const c = code.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) depth++;
    else if (c === 41 || c === 93 || c === 125) depth--;
  }
  return depth > 0;
}

/** True when a name is one of those between the two bars of a block or a closure: `|a, NAME|`, `do |k, NAME|`. */
function piped(before: string, after: string): boolean {
  const bar = before.lastIndexOf('|');
  if (bar < 0 || before.charCodeAt(bar - 1) === 124) return false;   // || is an operator
  // The bar opens a list where a value could not go on: after a bracket, a comma, =, `do` or `move`, or first.
  const lead = before.slice(0, bar).trimEnd();
  const l = lead.charCodeAt(lead.length - 1);
  if (lead.length > 0 && l !== 40 && l !== 44 && l !== 61 && l !== 123 && !/\b(do|move)$/.test(lead)) return false;
  if (!/^[\s\w&:<>,()\[\]]*$/.test(before.slice(bar + 1))) return false;
  const close = after.indexOf('|');
  return close >= 0 && after.charCodeAt(close + 1) !== 124 && /^[\s\w&:<>,()\[\]]*$/.test(after.slice(0, close));
}

/**
 * What a function takes, on the line that starts the function: `function f(a, NAME: T) {`. 0 when the name is not
 * that, 1 when it is, 2 when it is also made a member of the class (`constructor(private NAME: T)`).
 */
function parameter(lang: Language, typed: boolean, code: string, before: string, after: string): number {
  const pub = /^\s*(?:[\w@]+\s+)*pub\([a-z ]+\)/.exec(before);   // pub(crate) fn: that bracket is not the list
  const open = before.indexOf('(', pub ? pub[0].length : 0);
  if (open < 0) return 0;
  // Where the name stands among the brackets: inside the first list (for Go also the second, after what the function
  // belongs to), directly, and not in a value to fall back on.
  let depth = 0, lists = 0, value = false;
  for (let k = open; k < before.length; k++) {
    const c = before.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) depth++;
    else if (c === 41 || c === 93 || c === 125) { if (--depth === 0) lists++; }
    else if (depth === 1 && c === 61 && before.charCodeAt(k + 1) !== 62 && before.charCodeAt(k + 1) !== 61) value = true;
    else if (depth === 1 && c === 44) value = false;
  }
  const go = lang.name === 'Go';
  if (depth !== 1 || value || lists > (go && /^\s*func\s*\($/.test(before.slice(0, open + 1)) ? 1 : 0)) return 0;
  if (!HEADER.test(code)) {
    if (!METHODS.has(lang.name)) return 0;
    // A method, or a function of a language that names the type first: words, a name, the bracket; and the line ends
    // as the start of a body does.
    const m = /^\s*(?:[\w$<>\[\],.*&:~?]+\s+)*[*&]*([\w$~:]+)\s*(?:<[^>()]*>)?\($/.exec(before.slice(0, open + 1));
    if (!m || NO_CALL.has(m[1]) || (lang.keywords.has(m[1]) && m[1] !== 'constructor')) return 0;
    const first = /^\s*([\w$]+)/.exec(code);
    if (first && NO_CALL.has(first[1])) return 0;
    const end = code.trimEnd();
    if (typed) { if (!/(\)|\{|,|\)\s*(const|override|noexcept|final)\s*\{?|\)\s*throws [\w., ]+\{?|\)\s*:.*)$/.test(end) || end.endsWith(';')) return 0; }
    else {
      // After the bracket that closes the list: nothing but what the method gives back, and the brace.
      let d = 0, close = -1;
      for (let k = open; k < end.length; k++) {
        const c = end.charCodeAt(k);
        if (c === 40) d++;
        else if (c === 41 && --d === 0) { close = k; break; }
      }
      if (close < 0 || !/^\s*(:\s*.+)?\s*\{\s*\}?$/.test(end.slice(close + 1))) return 0;
    }
  }
  return shaped(lang, typed, before, after);
}

/**
 * How a name stands in a list of what a function takes: 0 when not as one of them, 1 when it does, 2 when it is also
 * made a member of the class (`constructor(private NAME: T)`).
 */
function shaped(lang: Language, typed: boolean, before: string, after: string): number {
  const go = lang.name === 'Go';
  // What stands before the name, less the marks and words that may: ...NAME, *NAME, &NAME, mut NAME, private NAME.
  let lead = before, member = false;
  for (;;) {
    const w = lastWord(lead);
    if (w === 'mut' || w === 'vararg' || w === 'inout' || w === 'ref' || w === 'out' || w === 'final') lead = lead.slice(0, lead.length - w.length).trimEnd();
    else if (lang.name === 'TypeScript' && MEMBER.has(w)) { lead = lead.slice(0, lead.length - w.length).trimEnd(); member = true; }
    else if (lang.name === 'Java / Kotlin' && (w === 'val' || w === 'var' || ACCESS.has(w))) { lead = lead.slice(0, lead.length - w.length).trimEnd(); member = member || w === 'val' || w === 'var'; }
    else break;
  }
  const word = lastWord(lead);
  let bare = lead;
  while (bare.endsWith('...') || bare.endsWith('*') || bare.endsWith('&')) bare = bare.slice(0, bare.endsWith('...') ? -3 : -1).trimEnd();
  const p = bare.charCodeAt(bare.length - 1);
  const first = p === 40 || p === 44;   // nothing but marks between the bracket or the comma and the name
  const is = member ? 2 : 1;
  if (COLON.has(lang.name) && after.charCodeAt(0) === 58) return first || (lang.name === 'Swift' && word.length > 0) ? is : 0;   // NAME: T, label NAME: T
  if (typed || lang.name === 'PHP') {
    // int NAME, const char *NAME, List<T> NAME, T[] NAME
    const type = (word.length > 0 && !NO_CALL.has(word) && !((lang.name === 'Java / Kotlin' || lang.name === 'C#') && /^(as|to|until|downTo|step|instanceof)$/.test(word))) || (bare !== lead && lastWord(bare).length > 0) || /[\w?](>+|\[\])\??$/.test(lead);
    if (type) return /^([,)\[]|=(?![=>]))/.test(after) ? is : 0;
    if (typed) return 0;
  }
  if (!first || word.length > 0) return 0;
  if (go) return /^([,)]|[\w*\[.(])/.test(after) ? is : 0;
  return /^([,):?]|=(?![=>])|$)/.test(after) ? is : 0;
}

/** What stands before the bracket of a function written where a value goes: `function (`, `func(`, `fn(`, `[&](`. */
const LITERAL: Record<string, RegExp> = {
  'TypeScript': /\bfunction\s*\*?\s*[\w$]*\s*(?:<[^>()]*>)?$/,
  'Lua': /\bfunction$/,
  'PHP': /(?:^|[^$\w>:])(?:function|fn)\s*&?$/,
  'Ruby': /->$/,
  'Go': /\bfunc$/,
  'Java / Kotlin': /\bfun$/,
  'C / C++': /\]$/,
};
const TYPE = '(?::\\s*[\\w.<>\\[\\]?]+)?';
/** A block that names what it takes after its brace: `{ a, NAME ->`, `{ a, NAME in`. Before the name, and after it. */
const BLOCK: Record<string, [RegExp, RegExp]> = {
  'Java / Kotlin': [new RegExp('\\{\\s*(?:\\w+\\s*' + TYPE + '\\s*,\\s*)*$'), new RegExp('^' + TYPE + '\\s*(?:,\\s*\\w+\\s*' + TYPE + '\\s*)*->')],
  'Swift': [
    new RegExp('\\{\\s*(?:\\[[^\\]]*\\]\\s*)?\\(?\\s*(?:\\w+\\s*' + TYPE + '\\s*,\\s*)*$'),
    new RegExp('^' + TYPE + '\\s*(?:,\\s*\\w+\\s*' + TYPE + '\\s*)*\\)?\\s*(?:async\\s+)?(?:throws\\s+)?(?:->\\s*[\\w.<>\\[\\]?]+\\s*)?in\\b'),
  ],
};

/**
 * True when what follows an arrow is the body of a function that `name` is of use to: the name is used in it, or it
 * goes on over the next lines. `(value: T) => void` is the type of a function: it names nothing one could go to, and
 * what follows its arrow never uses the name. Where that type is written cannot be told without reading the language;
 * this can.
 */
function goesOn(body: string, name: string): boolean {
  // As far as the arrow's own result reaches: to what closes or parts the thing it stands in.
  let end = body.length;
  for (let k = 0, d = 0, angle = 0; k < body.length; k++) {
    const c = body.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) d++;
    else if (c === 41 || c === 93 || c === 125) { if (--d < 0) { end = k; break; } }
    else if ((c === 44 || c === 59) && d === 0) { end = k; break; }
    else if (c === 60 && d === 0 && k > 0 && isWord(body.charCodeAt(k - 1))) angle++;   // call<T>(…
    else if (c === 62 && d === 0 && k > 0 && body.charCodeAt(k - 1) > 32 && body.charCodeAt(k - 1) !== 61 && body.charCodeAt(k + 1) !== 61) {
      if (angle > 0) angle--;
      else { end = k; break; }   // void>( closes a <…> the type stands in; a > b does not
    }
  }
  const whole = end === body.length;
  const text = body.slice(0, end).trim();
  if (text.indexOf('`') >= 0) return true;   // what a text with ${…} in it uses is not seen here
  if (new RegExp('^(asserts\\s+)?' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+is\\b').test(text)) return false;   // (x) => x is T says what x is: a type
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    if (!(at > 0 && isWord(text.charCodeAt(at - 1))) && !isWord(text.charCodeAt(at + name.length))) return true;
  }
  if (!whole) return false;
  if (text.length === 0) return true;
  const last = text.charCodeAt(text.length - 1);
  // `=> {`, `=> run(`, `=> [`, `=> (b) => {`; not `=> void {`, where the brace opens the function this type is the result of.
  if (last !== 123 && last !== 40 && last !== 91) return false;
  if (last !== 123 || text.length === 1 || /(=>|\bfunction\s*\*?\s*[\w$]*\s*\([^()]*\))\s*\{$/.test(text)) return true;
  let d = 0;
  for (let k = 0; k < text.length - 1; k++) {
    const c = text.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) d++;
    else if (c === 41 || c === 93 || c === 125) d--;
  }
  return d > 0;   // inside something the body has opened
}

const ALIAS = /^\s*(?:export\s+)?(?:declare\s+)?type\s+[\w$]+\s*(?:<[^=]*>)?\s*=/;

/** Where the bracket opens that the end of a text stands in, or -1. */
function enclosing(text: string): number {
  for (let k = text.length - 1, d = 0; k >= 0; k--) {
    const c = text.charCodeAt(k);
    if (c === 41 || c === 93 || c === 125) d++;
    else if ((c === 40 || c === 91 || c === 123) && --d < 0) return k;
  }
  return -1;
}

/** True when a text ends in a comparison: ==, !=, <=, >=. */
function compares(text: string): boolean {
  const two = text.slice(-2);
  return two === '==' || two === '!=' || two === '<=' || two === '>=';
}

/** True when the brace at `at` opens the arms of a choice or the body of a statement, not a block that is a value. */
function arms(before: string, at: number): boolean {
  const pre = before.slice(0, at).trimEnd();
  if (/(^|[^\w$.])(when|else|try|do|finally)$/.test(pre)) return true;
  if (pre.charCodeAt(pre.length - 1) !== 41) return false;
  const open = enclosing(pre.slice(0, -1));
  return open >= 0 && /(^|[^\w$.])(when|if|while|for|catch|switch)\s*$/.test(pre.slice(0, open));
}

/**
 * What a function takes, when the function is written where a value goes: `(a, NAME) => …`, `NAME => …`,
 * `function (NAME) {`, `func(NAME T) {`, `lambda NAME: …`, `{ NAME -> …`, and in TypeScript also the names a value is
 * taken apart into on the way in: `({ a, NAME }) => …`. 0 when the name is not that.
 */
function lambda(lang: Language, typed: boolean, code: string, before: string, after: string, name: string): number {
  const L = lang.name, ts = L === 'TypeScript', jk = L === 'Java / Kotlin', cs = L === 'C#';
  const p = before.charCodeAt(before.length - 1);
  const w = lastWord(before);
  const n0 = name.charCodeAt(0), upper = n0 >= 65 && n0 <= 90;   // a type, by how names are written there
  if ((ts || cs) && after.startsWith('=>')) {   // NAME => …
    if (ts) {
      if (w.length > 0) return w === 'async' || w === 'return' || w === 'yield' || w === 'await' || w === 'default' ? 1 : 0;
      // Where a value may start; after `):` and after one bar stands the type the function gives back.
      const two = before.slice(-2);
      if (before.length === 0 || p === 40 || p === 44 || p === 91 || p === 123 || p === 63 || two === '=>' || two === '&&' || two === '||' || two === '??') return 1;
      if (p === 61) return compares(before) ? 0 : 1;
      return p === 58 && !/\)\s*:$/.test(before) ? 1 : 0;
    }
    // Not `int Count => …`, which is a member, and not an arm of a choice: `Low => 1, High => 2`.
    if (upper) return 0;
    if (p === 44) {   // in a call, or among the values a list is made of; not among the arms of a switch
      const at = enclosing(before), c = before.charCodeAt(at);
      return c === 40 || (c === 123 && !/\bswitch\s*$/.test(before.slice(0, at))) ? 1 : 0;
    }
    return p === 40 || p === 58 || (p === 61 && !compares(before)) || w === 'return' || w === 'async' || w === 'static' ? 1 : 0;
  }
  if (jk && after.startsWith('->') && !upper && (p === 40 || (p === 61 && !compares(before)) || w === 'return' || (p === 44 && before.charCodeAt(enclosing(before)) === 40))) return 1;   // NAME -> …
  if (L === 'Python' && /\blambda\s*(?:\**\w+\s*(?:=[^,:]*)?,\s*)*\**$/.test(before) && /^[,:=]/.test(after)) return 1;
  const block = BLOCK[L];
  if (block && !(jk && upper) && block[1].test(after)) {
    const m = block[0].exec(before);
    if (m && !arms(before, m.index)) return 1;
  }
  // The bracket the name stands in, and for TypeScript the ones of a value taken apart on the way to it.
  let open = -1, patterns = 0, outer = 0;
  for (let k = before.length - 1, d = 0; k >= 0; k--) {
    const c = before.charCodeAt(k);
    if (c === 41 || c === 93 || c === 125) d++;
    else if (c === 40 || c === 91 || c === 123) {
      if (d > 0) d--;
      else if (c === 40) { open = k; break; }
      else if (ts && patterns < 2) {
        // A value taken apart stands where a name could; after a colon it is one only inside another.
        let lead = before.slice(0, k).trimEnd();
        if (lead.endsWith('...')) lead = lead.slice(0, -3).trimEnd();
        outer = lead.charCodeAt(lead.length - 1);
        if (outer !== 40 && outer !== 44 && outer !== 91 && outer !== 123 && outer !== 58) return 0;
        patterns++;
      } else return 0;
    }
  }
  if (open < 0 || (patterns > 0 && outer !== 40 && outer !== 44)) return 0;
  // Not in a value to fall back on, at any of those depths.
  const value: boolean[] = [];
  let depth = 0;
  for (let k = open; k < before.length; k++) {
    const c = before.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) value[++depth] = false;
    else if (c === 41 || c === 93 || c === 125) depth--;
    else if (c === 44) value[depth] = false;
    else if (c === 61) {
      const next = before.charCodeAt(k + 1), prev = before.charCodeAt(k - 1);
      if (next !== 62 && next !== 61 && prev !== 61 && prev !== 33 && prev !== 60 && prev !== 62) value[depth] = true;
    }
  }
  if (depth !== patterns + 1) return 0;
  for (let d = 1; d <= depth; d++) if (value[d]) return 0;
  let close = -1;
  for (let k = 0, d = depth; k < after.length; k++) {
    const c = after.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) d++;
    else if ((c === 41 || c === 93 || c === 125) && --d === 0) { close = k; break; }
  }
  if (close < 0) return 0;
  // What the list belongs to: a word for a function before it, or an arrow after it.
  const rest = after.slice(close + 1).trimStart();
  const pre = before.slice(0, open).trimEnd();
  const q = pre.charCodeAt(pre.length - 1);
  const literal = LITERAL[L];
  let ok = false;
  if (literal && literal.test(pre)) {
    if (L === 'Go') {
      // `func(a T) {` is a function and `func(a T)` alone a type; `func(T, U) {` names nothing: a name has its type after a space.
      const list = before.slice(open + 1) + ' ' + name + ' ' + after.slice(0, close);
      const lead = pre.slice(0, -4).trimEnd(), l = lead.charCodeAt(lead.length - 1);
      // A function stands where a value does; after a name, ] or ) the same words are the type of one.
      const placed = lead.length === 0 || l === 40 || l === 44 || l === 61 || l === 58 || l === 123 || l === 45 || l === 38 || l === 124 || /(^|[^\w.])(return|go|defer)$/.test(lead);
      // And its body follows what it gives back: a brace before anything closes or parts what the function stands in.
      const tail = after.slice(close + 1);
      let body = false;
      for (let k = 0, d = 0; k < tail.length; k++) {
        const c = tail.charCodeAt(k);
        if (c === 123 && d === 0) { body = true; break; }
        if (c === 40 || c === 91) d++;
        else if (c === 41 || c === 93) { if (--d < 0) break; }
        else if ((c === 44 || c === 59 || c === 61) && d === 0) break;
      }
      ok = placed && body && /[\w\]]\s+[\w*\[(.<]/.test(list.trim()) && !(after.startsWith('.') && !after.startsWith('...'));
    } else if (L === 'C / C++') {
      // [&](T a) { … }, and not what is taken out of a table and called: table[i](a)
      const from = enclosing(pre.slice(0, -1)), lead = pre.slice(0, Math.max(0, from)).trimEnd(), l = lead.charCodeAt(lead.length - 1);
      ok = from >= 0 && !(isWord(l) && lastWord(lead) !== 'return') && l !== 41 && l !== 93 && /^(\{|->|mutable\b|noexcept\b)/.test(rest);
    } else ok = true;
  }
  else if (ts && rest.startsWith('=>')) ok = !ALIAS.test(code) && goesOn(rest.slice(2), name);   // type F = (a: T) => … is a type to its end
  else if (cs && rest.startsWith('=>')) ok = true;
  else if (ts && /^:[^;]*=>/.test(rest) && /^\s*(?:\.\.\.)?[\w$]+\??:\s/.test(before.slice(open + 1) + name + after.slice(0, close))) ok = goesOn(rest.slice(rest.indexOf('=>') + 2), name) || goesOn(rest.slice(rest.lastIndexOf('=>') + 2), name);   // (a: T, …): U => …; a call has no such a: T
  else if (ts && /^:\s*[\w$.\[\]| &?]*(<[^()=;]*>)?(\[\])*\s*=>/.test(rest)) ok = !(isWord(q) || q === 41 || q === 93 || q === 63) || lastWord(pre) === 'async';   // (NAME): T => …, and not the two arms of a choice
  else if (jk && rest.startsWith('->') && !upper) ok = !(isWord(q) && lastWord(pre) !== 'return') && q !== 93 && !compares(pre) && (after.charCodeAt(0) !== 58 || q === 123 || (q === 44 && pre.charCodeAt(enclosing(pre)) === 123));   // not (Int, String) -> Unit, a type, nor check(a) ->, an arm of a choice
  if (!ok) return 0;
  const bare = before.endsWith('...') ? before.slice(0, -3).trimEnd() : before;
  const b = bare.charCodeAt(bare.length - 1);
  if (patterns > 0) return (b === 123 || b === 91 || b === 44 || b === 58) && /^([,}\]]|=(?![=>]))/.test(after) ? 1 : 0;
  const is = shaped(lang, typed, before, after);
  if (is > 0 || !(cs || jk)) return is;
  if (cs && (upper || (isWord(q) && !/^(return|async|static)$/.test(lastWord(pre))) || q === 93 || compares(pre))) return 0;   // (Low, High) => 1 and n when Even(a) => 1 are arms of a choice
  return (b === 40 || b === 44) && /^[,)]/.test(after) ? 1 : 0;   // (a, NAME) -> with no types
}

const WRAP_LINES = 24;
/** The lines of a file with their strings and comments blanked, as far as asked for, and how much reading is left. */
interface Wrap { lines: string[]; left: number }
const WRAP_CHARS = 6_000_000;

/**
 * What a function takes, when the list runs over several lines: the lines from the one that opens the bracket to the
 * one that closes it are read as one. 0 when the name does not stand in such a list, or is not one of what is taken;
 * else as `parameter()` says, or 3 for a function written where a value goes.
 */
function wrapped(lines: string[], lang: Language, typed: boolean, i: number, code: string, at: number, name: string, seen: Wrap): number {
  const ts = lang.name === 'TypeScript';
  if (seen.left === -1) {   // as much reading as a file of its length may ask for
    let all = 0;
    for (let j = 0; j < lines.length; j++) all += lines[j].length;
    seen.left = Math.min(WRAP_CHARS, 500_000 + 24 * all);
  }
  if (seen.left <= 0) return 0;
  const bare = (j: number): string => { seen.left -= lines[j].length; return seen.lines[j] ?? (seen.lines[j] = blank(lines[j], lang)); };
  const head = /^\s*([\w$]+)/.exec(code);
  if (head && /^(return|if|elif|else|while|switch|case|throw)$/.test(head[1])) return 0;   // cheap: most lines a name is used on
  // Up to the bracket the name stands in.
  let top = -1, patterns = 0, d = 0;
  for (let j = i; top < 0 && j >= 0 && j > i - WRAP_LINES; j--) {
    const text = j === i ? code.slice(0, at) : bare(j);
    if (j < i && d === 0) {
      const e = text.trimEnd(), last = e.charCodeAt(e.length - 1);
      if (last === 59 || last === 125) return 0;   // a statement ends there: no list runs on from it
    }
    for (let k = text.length - 1; k >= 0; k--) {
      const c = text.charCodeAt(k);
      if (c === 41 || c === 93 || c === 125) d++;
      else if (c === 40 || c === 91 || c === 123) {
        if (d > 0) { d--; continue; }
        if (c === 40) { top = j; break; }
        const lead = text.slice(0, k).trimEnd(), l = lead.charCodeAt(lead.length - 1);
        if (ts && patterns < 2 && (lead.length === 0 || l === 40 || l === 44 || l === 91 || l === 123 || l === 58)) patterns++;
        else return 0;
      }
    }
  }
  if (top < 0) return 0;
  // Down to where it closes.
  let bottom = -1, rest = '';
  d = patterns + 1;
  for (let j = i; bottom < 0 && j < lines.length && j < i + WRAP_LINES; j++) {
    const text = j === i ? code.slice(at + name.length) : bare(j);
    for (let k = 0; k < text.length; k++) {
      const c = text.charCodeAt(k);
      if (c === 40 || c === 91 || c === 123) d++;
      else if ((c === 41 || c === 93 || c === 125) && --d === 0) { bottom = j; rest = text.slice(k + 1).trim(); break; }
    }
  }
  if (bottom < 0 || (top === i && bottom === i)) return 0;   // on one line it has been looked at already
  let joined = '', pos = 0;
  for (let j = top; j <= bottom; j++) {
    if (j === i) pos = joined.length + at;
    joined += (j === i ? code : bare(j)) + ' ';
    if (joined.length > 2 * LINE_MAX) return 0;
  }
  if (ts && joined.trimEnd().endsWith('=>') && bottom + 1 < lines.length && lines[bottom + 1].trimStart().startsWith('|')) joined += '| ';   // a type that goes on: one of several
  const php = lang.name === 'PHP' && joined.charCodeAt(pos - 1) === 36;
  const before = joined.slice(0, php ? pos - 1 : pos).trimEnd(), after = joined.slice(pos + name.length).trim();
  // A list that is itself inside another, or one of several things, is what a call is given: f(a,\n b)) {, g(a,\n b),
  let took = 0;
  const r0 = rest.charCodeAt(0);
  if (r0 !== 41 && r0 !== 44 && r0 !== 93) {
    took = parameter(lang, typed, joined, before, after);
    // Where the type comes first a call looks the same; a function has its brace, on that line or alone on the next.
    if (took > 0 && typed && !HEADER.test(joined) && rest.length === 0 && !(after.charCodeAt(0) === 58 && after.charCodeAt(1) !== 58)) {   // NAME: T is no value given to a call; NAME::class is
      let j = bottom + 1;
      while (j < lines.length && j < bottom + 4 && /^\s*($|\/\/|\/\*|#)/.test(lines[j])) j++;
      if (!(j < lines.length && /^\s*(\{|:(?!:)|=>|->[^;]*\{\s*$|(throws|where|const|noexcept|override|final)\b)/.test(lines[j]))) took = 0;
    }
  }
  return took > 0 ? took : lambda(lang, typed, joined, before, after, name) > 0 ? 3 : 0;   // 3: of a function inside another
}

/**
 * True when a function is given to a name reached through something else, wherever the line stands: a function of
 * a module or of an object that another function sets up. `lead` is the line up to the name, `after` what follows.
 */
/** A class starts on this line: class A {, = class {, => class extends B {, class A with its bracket below. Not a comment. */
const CLASS = /^(?!\s*(?:\/\/|\*|\/\*))(?:.*[^\w$.])?class(?:\s+[\w$]+)?\s*(?:[{<]|extends\b|implements\b|$)/;

/** How far a line is indented (a tab counts as four), or -1 for an empty one. */
const indentOf = (s: string): number => { let k = 0, w = 0; while (k < s.length && (s.charCodeAt(k) === 32 || s.charCodeAt(k) === 9)) w += s.charCodeAt(k++) === 9 ? 4 : 1; return k === s.length ? -1 : w; };

/** The text closes a bracket it did not open: it is the end of a list begun above (what a function takes). */
function closes(text: string): boolean {
  let depth = 0;
  for (let k = 0; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) depth++;
    else if ((c === 41 || c === 93 || c === 125) && --depth < 0) return true;
  }
  return false;
}

/** The line is the head of a class or an interface whose body opens on it (comments and strings set aside). */
function heads(line: string, lang: Language): boolean {
  if (line.indexOf('class') < 0 && line.indexOf('interface') < 0) return false;
  const code = blank(line, lang).trimEnd();
  if (code.charCodeAt(code.length - 1) !== 123) return false;
  return CLASS.test(code) || /^\s*(?:export\s+|declare\s+|default\s+)*interface\s/.test(code);
}

/**
 * What inClass() and classAround() have found in one reading of a file. `body` and `around` hold, for each depth of
 * indentation, the line asked of last and its answer: a line answers for a later one of the same depth when no line
 * between them is indented less. `head` holds what heads() said of a line. `left` is how much looking is still
 * allowed: when it runs out nothing more is taken for a member, so a file made to be slow costs a bounded time.
 */
interface Look { body: Map<number, number[]>; around: Map<number, number[]>; head: Map<number, boolean>; left: number }

function headAt(lines: string[], lang: Language, j: number, look: Look): boolean {
  let is = look.head.get(j);
  if (is === undefined) {
    look.left -= lines[j].length >> 2;
    is = heads(lines[j], lang);
    look.head.set(j, is);
  }
  return is;
}

/**
 * The head of the class or interface in whose body line `i` directly stands, or -1: the nearest line above that is
 * indented less is that head. Lines of a method are indented more than its head, so they answer to the method. A
 * line that carries on the one above it (which ends in an operator or an opening bracket) is no member.
 */
function inClass(lines: string[], lang: Language, i: number, look: Look): number {
  if (look.left <= 0) return -1;
  const own = indentOf(lines[i]), was = look.body.get(own);
  let first = true, head = -1;
  for (let j = i - 1, stop = Math.max(0, i - 4000); j >= stop; j--) {
    const at = indentOf(lines[j]);
    if ((look.left -= 1 + (own >> 3)) <= 0) return -1;
    if (at < 0) continue;
    if (at < own) { head = headAt(lines, lang, j, look) ? j : -1; break; }
    if (first) {
      const t = lines[j].trim(), c = t.charCodeAt(t.length - 1);
      look.left -= lines[j].length >> 3;
      if (!(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.endsWith('*/'))) {   // a comment says nothing
        first = false;
        // + - * / % & | ^ = ? ( [ : the line asked of carries this one on, but the ones after it stand as they did
        if (c === 43 || c === 45 || c === 42 || c === 47 || c === 37 || c === 38 || c === 124 || c === 94 || c === 61 || c === 63 || c === 40 || c === 91) return -1;
      }
    }
    if (was && j === was[0] && at === own) { head = was[1]; break; }   // the same body as the line asked of before
  }
  look.body.set(own, [i, head]);
  return head;
}

/** The head of the nearest class around line `i`, however deep the line stands in it, or -1. */
function classAround(lines: string[], lang: Language, i: number, look: Look): number {
  if (look.left <= 0) return -1;
  const first = indentOf(lines[i]), was = look.around.get(first);
  let own = first, head = -1;
  for (let j = i - 1, stop = Math.max(0, i - 4000); j >= stop && own > 0; j--) {
    const at = indentOf(lines[j]);
    if ((look.left -= 1 + (own >> 3)) <= 0) return -1;
    if (at < 0) continue;
    if (was && j === was[0] && own === first && at === first) { head = was[1]; break; }   // the same body as the line asked of before
    if (at >= own) continue;
    if (headAt(lines, lang, j, look)) { head = j; break; }
    own = at;
  }
  look.around.set(first, [i, head]);
  return head;
}

/**
 * The head of the class whose object `this` is on line `i`, or -1 when that cannot be told: the line stands in a
 * method written directly in the body of the class, under nothing but conditions, loops and arrow functions. Not
 * in a static method, a function or a method of an object written inside, where `this` is something else.
 */
export function thisClass(lines: string[], lang: Language, i: number): number {
  if (i < 0 || i >= lines.length) return -1;
  let own = indentOf(lines[i]), child = -1;
  for (let j = i - 1, stop = Math.max(0, i - 4000); j >= stop && own > 0; j--) {
    const at = indentOf(lines[j]);
    if (at < 0 || at >= own) continue;
    if (heads(lines[j], lang)) {
      if (child < 0) return -1;
      const m = blank(lines[child], lang).trim();
      if (!m.endsWith('{') || m.indexOf('(') < 0 || /\bfunction\b/.test(m) || /^(?:(?:public|private|protected|override|async)\s+)*static\b/.test(m)) return -1;
      return j;
    }
    if (child >= 0) {
      const t = blank(lines[child], lang).trim();
      const block = /^(?:\}\s*)?(?:if|else|for|while|switch|try|catch|finally|do|case|default)\b/.test(t) || /=>\s*[{(\[]?$/.test(t);
      if (!block || /\bfunction\b/.test(t)) return -1;
    }
    child = j;
    own = at;
  }
  return -1;
}

/** The head of the class line `i` of a file stands in, or -1: two lines with the same answer are of one class. */
export function classOf(lines: string[], lang: Language, i: number): number {
  if (i < 0 || i >= lines.length) return -1;
  return classAround(lines, lang, i, { body: new Map(), around: new Map(), head: new Map(), left: 200000 });
}

function handed(ts: boolean, lead: string, after: string): boolean {
  if (!ts && /^function\s+[\w.]*[.:]$/.test(lead)) return after.charCodeAt(0) === 40;   // Lua: function mod.NAME(, function obj:NAME(
  if (!/^[\w$]+(?:\.[\w$]+)*\.$/.test(lead) || after.charCodeAt(0) !== 61) return false;   // mod.NAME =, a.b.NAME =: at the start of its line
  let k = 1;
  const n = after.length;
  const space = (): void => { while (k < n && after.charCodeAt(k) <= 32) k++; };
  const word = (w: string): boolean => {
    if (!after.startsWith(w, k) || (k + w.length < n && isWord(after.charCodeAt(k + w.length)))) return false;
    k += w.length;
    return true;
  };
  space();
  if (!ts) return word('function');
  if (word('async')) space();
  if (word('function')) return true;
  // x =>, (a, b) =>, <T>(a: T): T =>, and a list that goes on over the lines below
  if (after.charCodeAt(k) === 60) {
    const shut = after.indexOf('>(', k);
    if (shut < 0) return false;
    k = shut + 1;
  }
  if (after.charCodeAt(k) !== 40) {
    const from = k;
    while (k < n && isWord(after.charCodeAt(k))) k++;
    if (k === from) return false;
    space();
    return after.startsWith('=>', k);
  }
  let depth = 0;
  for (; k < n; k++) {
    const c = after.charCodeAt(k);
    if (c === 40 || c === 91 || c === 123) depth++;
    else if ((c === 41 || c === 93 || c === 125) && --depth === 0) break;
  }
  if (k >= n) { const last = after.charCodeAt(n - 1); return last === 40 || last === 44; }   // the list goes on
  k++;
  space();
  if (after.startsWith('=>', k)) return true;
  return after.charCodeAt(k) === 58 && after.indexOf('=>', k) > 0;   // ): T =>
}

/** True when the quotes before `at` are closed, each kind: what stands there is not in a string. */
function even(line: string, at: number): boolean {
  let one = 0, two = 0, back = 0;
  for (let i = 0; i < at; i++) {
    const c = line.charCodeAt(i);
    if (c === 34) two++;
    else if (c === 39) one++;
    else if (c === 96) back++;
  }
  return (one & 1) === 0 && (two & 1) === 0 && (back & 1) === 0;
}

/** True when a line ends inside a comment it opens: unless the sign stands in a string or after //. */
function remarks(line: string, hash: boolean): boolean {
  const open = line.lastIndexOf('/*');
  if (open < 0 || line.indexOf('*/', open) >= 0 || !even(line, open) || (hash && line.trimStart().charCodeAt(0) === 35)) return false;   // PHP: # dir/*
  const slashes = line.indexOf('//');
  return !(slashes >= 0 && slashes < open && even(line, slashes));
}

const REMARK_LINES = 40;
/** True when line `i` stands in a comment that one of the lines above it opened and none closed. */
function remarked(lines: string[], i: number, hash: boolean): boolean {
  for (let k = i - 1; k >= 0 && k >= i - REMARK_LINES; k--) {
    const line = lines[k];
    if (remarks(line, hash)) return true;
    if (line.indexOf('*/') >= 0) return false;
  }
  return false;
}

/** Languages with a list of names written as `enum Name { … }`. */
const LISTS = new Set(['TypeScript', 'Rust', 'Java / Kotlin', 'Swift', 'C#', 'C / C++', 'PHP']);
/** How far the reading of such a list has come: outside one (0), past its head (1) or among its names (2). */
interface Listing {
  on: number;
  depth: number;
  /** The next word is a name of the list. */
  fresh: boolean;
  /** Swift, PHP: a `case` has been read and its names go on. */
  run: boolean;
  /** A `;` has ended the names: what follows are the functions of the list. */
  over: boolean;
  /** 1 when the names are reached through the name of the list. */
  kind: number;
  colon: boolean;
  lines: number;
  /** The lists this one stands in (Swift: an enum inside an enum), as depth, fresh, run, over, kind each. */
  outer: number[];
}
/** How many lines a head may run over while a bracket of it is open (Kotlin: a value a line), and while none is. */
const HEAD_LINES = 40;
const HEAD_BARE = 8;
/** Words that may follow the name in a head; what comes after them is not looked at. */
const HEAD_WORDS = new Set(['implements', 'where', 'extends', 'permits']);
/** Kotlin: words that may stand between the name and its bracket. */
const HEAD_BEFORE = new Set(['constructor', 'private', 'internal', 'protected', 'public']);

/** The list is left: the reading is outside again, or back in the list this one stood in. */
function leave(st: Listing): void {
  const o = st.outer;
  if (o.length === 0) { st.on = 0; return; }
  st.kind = o.pop()!; st.over = o.pop() === 1; st.run = o.pop() === 1; st.fresh = o.pop() === 1; st.depth = o.pop()!;
  st.on = 2;
}

/**
 * Read one line (strings and comments blanked) for the names an enum lists, keeping in `st` where the reading
 * stands. Returns 0 when `name` is not one of them on this line, else 1, or 2 for a name reached through the list's.
 */
function listed(code: string, L: string, st: Listing, name: string): number {
  const cased = L === 'Swift' || L === 'PHP', c = L === 'C / C++', strict = c || L === 'C#';
  const n = code.length;
  let found = 0, i = 0, last = 0;
  if (st.on === 1 && code.trim().length > 0 && ++st.lines > (st.depth > 0 ? HEAD_LINES : HEAD_BARE)) leave(st);   // lines with nothing written do not count
  while (i < n) {
    const ch = code.charCodeAt(i);
    if (ch <= 32) { i++; continue; }
    if (isWord(ch)) {
      let j = i + 1;
      while (j < n && isWord(code.charCodeAt(j))) j++;
      const prev = i > 0 ? code.charCodeAt(i - 1) : 0;
      if (st.on !== 1 && j - i === 4 && code.startsWith('enum', i)) {
        if (prev !== 46 && prev !== 36 && prev !== 64 && prev !== 35) {
          // enum Name, enum class Name; in C the list may have no name
          let k = j, scoped = false, named = false;
          for (let word = 0; word < 2; word++) {
            let a = k;
            while (a < n && code.charCodeAt(a) <= 32) a++;
            let b = a;
            while (b < n && isWord(code.charCodeAt(b))) b++;
            if (b === a) break;
            const w = code.slice(a, b);
            if (word === 0 && (w === 'class' || w === 'struct')) { scoped = true; k = b; continue; }
            named = true; k = b;
            break;
          }
          if (named || c) {
            if (st.on === 2) st.outer.push(st.depth, st.fresh ? 1 : 0, st.run ? 1 : 0, st.over ? 1 : 0, st.kind);   // an enum inside an enum
            st.on = 1; st.depth = 0; st.colon = false; st.lines = 0; st.kind = c && !scoped ? 0 : 1;
            j = k;
          }
        }
      } else if (st.on === 1) {
        // enum Color next(void), enum Color c; and in writing: an enum value is one of
        if (!st.colon && st.depth === 0 && prev !== 64) {   // @Inject constructor(
          const w = code.slice(i, j);
          if (!strict && HEAD_WORDS.has(w)) st.colon = true;
          else if (!(L === 'Java / Kotlin' && HEAD_BEFORE.has(w))) leave(st);
        }
      } else if (st.on === 2 && st.depth === 0 && !st.over && prev !== 64 && prev !== 35 && prev !== 46 && prev !== 58) {   // not @Note, @a.Note, @field:Note
        if (j - i === 4 && code.startsWith('case', i)) { st.fresh = st.run = true; }   // Scala writes case too
        else if (cased && j - i === 8 && code.startsWith('indirect', i)) { /* indirect case */ }
        else if (st.fresh) {
          let is = j - i === name.length && code.startsWith(name, i);
          if (!cased && st.run) {   // Scala: case Red, but not the case Red => of a match, nor case RED: of a switch
            let k = j;
            while (k < n && code.charCodeAt(k) <= 32) k++;
            const after = code.charCodeAt(k);
            if (after === 61 || after === 58) is = false;
            st.run = false;
          }
          if (is) found = st.kind + 1;
          st.fresh = false;
        }
      }
      i = j; last = 97;
      continue;
    }
    if (st.on === 1) {
      let left = false;
      if (ch === 123) {
        if (st.depth === 0) { st.on = 2; st.fresh = !cased; st.run = false; st.over = false; }
        else left = true;
      } else if (ch === 40) { if (strict) left = true; else st.depth++; }
      else if (ch === 91 || ch === 60) st.depth++;
      else if (ch === 62 && last === 45) { /* -> */ }
      else if (ch === 41 || ch === 93 || ch === 62) { if (st.depth > 0) st.depth--; else left = true; }
      else if ((ch === 59 || ch === 61) && st.depth === 0) left = true;   // enum Color c; enum Color c = Red
      else if (ch === 58) st.colon = true;
      if (left) {
        leave(st);
        if (st.on === 2) continue;   // given up inside another list (sizeof(enum other)): the sign is that list's to read
      }
    } else if (st.on === 2) {
      if (ch === 40 || ch === 91 || ch === 123) st.depth++;
      else if (ch === 41 || ch === 93) { if (st.depth > 0) st.depth--; }
      else if (ch === 125) { if (st.depth === 0) leave(st); else st.depth--; }
      else if (st.depth === 0 && ch === 44) st.fresh = cased ? st.run : !st.over;
      else if (st.depth === 0 && ch === 59) { if (cased) st.run = st.fresh = false; else { st.over = true; st.fresh = false; } }
    }
    last = ch; i++;
  }
  if (st.on === 2 && cased && st.depth === 0 && last !== 44) st.run = st.fresh = false;   // a case ends with its line
  return found;
}

/**
 * The lines (from 0) of a file on which `name` is declared as a constant, a variable, a member that holds a value or
 * something a function takes, each followed by 1 for a member of a class, 2 for a function given to a name reached
 * through a dot, and 0 for the rest.
 */
export function assigned(lines: string[], lang: Language, name: string): number[] {
  const out: number[] = [];
  if (name.length === 0) return out;
  const words = sets[lang.name] ?? (sets[lang.name] = new Set((DECLARING[lang.name] ?? '').split(' ').filter((w) => w.length > 0)));
  const typed = TYPED.has(lang.name), byValue = BY_VALUE.has(lang.name);
  const L = lang.name, go = L === 'Go', ts = L === 'TypeScript';
  let group = false;   // Go: inside const ( … ) or var ( … )
  let valued = false;   // a first value has been seen in this function: the later ones only change it
  let through = false;   // and one given through self in this class
  const fields: number[] = [];   // the heads of the classes that declare the name as a member
  const fieldAt: number[] = [];   // and where in `out` the kind of that member stands, when it is one written bare (else -1)
  const look: Look = { body: new Map(), around: new Map(), head: new Map(), left: 400000 + 40 * lines.length };
  const seen: Wrap = { lines: [], left: -1 };
  const lists = LISTS.has(L);
  let remark = false;
  const list: Listing = { on: 0, depth: 0, fresh: false, run: false, over: false, kind: 0, colon: false, lines: 0, outer: [] };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (go) {
      if (/^\s*(const|var)\s*\($/.test(raw.trimEnd())) { group = true; continue; }
      if (group && /^\s*\)/.test(raw)) group = false;
    }
    if (byValue && valued && (HEADER.test(raw) || /^\s*[\w.:-]+\s*\(\)\s*\{/.test(raw))) valued = false;   // another function starts
    if (byValue && through && /^\s*(class|module)\b/.test(raw)) through = false;   // another class starts
    if (ts && through && ((/^[A-Za-z_$]/.test(raw) && !/^[\w$.]+\.prototype\b/.test(raw)) || (raw.indexOf('class') >= 0 && CLASS.test(raw)) || /^\s*(?:export\s+|default\s+)*function\s+[A-Z]/.test(raw))) through = false;   // another class, or another statement of the file
    if (lists && remark) {   // inside a comment of several lines that began in a list: no name is read there
      const shut = raw.indexOf('*/');
      if (shut >= 0) {   // */ C,
        remark = false;
        const rest = ' '.repeat(shut + 2) + raw.slice(shut + 2);
        const kind = listed(blank(rest, lang), L, list, name);
        if (remarks(rest, L === 'PHP') && list.on !== 0) remark = true;
        if (kind > 0) { out.push(i, kind - 1); continue; }
      }
    } else if (lists && (list.on !== 0 || (raw.indexOf('enum') >= 0 && !remarked(lines, i, L === 'PHP')))) {
      const goes = remarks(raw, L === 'PHP');
      const s = raw.trimStart(), c0 = s.charCodeAt(0);
      let kind = 0;
      // Not the inside of a comment, and not a line for the compiler (#if, #region; #[…] is a note in Rust and PHP).
      if (!(c0 === 42 || (goes && s.startsWith('/*')) || (c0 === 35 && s.charCodeAt(1) !== 91 && L !== 'PHP'))) kind = listed(blank(raw, lang), L, list, name);
      if (goes && list.on !== 0) remark = true;   // A, /* a comment that goes on
      if (kind > 0) { out.push(i, kind - 1); continue; }
    }
    if (raw.indexOf(name) < 0) continue;
    const start = raw.trimStart();
    if (lang.block.length > 0 ? start.startsWith('*') || start.startsWith('/*') : start.startsWith('* ')) continue;   // the inside of a comment of several lines
    if (L === 'PHP' && new RegExp('\\bdefine\\(\\s*[\'"]' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\'"]').test(raw)) { out.push(i, 0); continue; }
    const code = blank(raw, lang);
    const first = /^\s*([\w$]+)/.exec(code);
    const head = first ? first[1] : '';
    let tried = 0, hand = false, mine = false, opener = false, field = false, hidden = false;
    for (let at = code.indexOf(name); at >= 0 && tried < 8; at = code.indexOf(name, at + 1)) {
      const end = at + name.length;
      const php = L === 'PHP' && at > 0 && code.charCodeAt(at - 1) === 36;   // $name: the sign is not of the name
      if ((at > 0 && !php && isWord(code.charCodeAt(at - 1))) || (end < code.length && isWord(code.charCodeAt(end)))) continue;
      tried++;
      const before = code.slice(0, php ? at - 1 : at).trimEnd(), after = code.slice(end).trim();
      const a0 = after.charCodeAt(0), a1 = after.charCodeAt(1);
      const value = a0 === 61 && a1 !== 61 && a1 !== 62 && a1 !== 126;   // = but not ==, => or =~
      const prev = before.charCodeAt(before.length - 1);
      let word = lastWord(before);
      if (word === 'mut') word = lastWord(before.slice(0, before.length - 3).trimEnd());   // let mut NAME, static mut NAME
      const lead = before.trimStart();
      let is = false, member = false, inner = false;
      const took = parameter(lang, typed, code, before, after);
      if (word.length > 0 && words.has(word) && !(lastWord(before) === 'mut' && word !== 'let' && word !== 'static')) is = true;   // const NAME, let mut NAME (not &mut NAME)
      else if (L === 'C / C++' && /^\s*#\s*define$/.test(before)) is = true;
      else if (took > 0) { is = true; member = took === 2; }   // function f(NAME: T)
      else if (lambda(lang, typed, code, before, after, name) > 0) is = inner = true;   // (a, NAME) => …
      else if (prev === 44 && /^(=(?![=>])|[,;:]|$)/.test(after) && together(before, words, ts || L === 'Swift' || L === 'WGSL / GLSL')) is = true;   // let a = 1, NAME; local a, NAME
      else if (ts && unpacked(before, after)) is = true;   // const { a, NAME } = …
      else if (/\bfor\s*\(?\s*(?:[\w$]+\s*,\s*)*$/.test(before) && /^(,\s*[\w$]+\s*)*\s*\)?\s*(in|of)\b/.test(after) && word !== 'in') is = true;   // for NAME in, for k, NAME in
      else if (L === 'Lua' && word === 'for' && value) is = true;   // for NAME = 1, n
      else if (L === 'Python' && word === 'as' && /^([:,)]|$)/.test(after)) is = true;   // except E as NAME:, with f() as NAME:
      else if (L === 'Ruby' && /^rescue\b.*=>$/.test(lead)) is = true;   // rescue E => NAME
      else if ((L === 'Ruby' || L === 'Rust') && piped(before, after)) is = true;   // |a, NAME|
      else if (/(^|[}\s;])catch\s*\($/.test(before) && (a0 === 41 || a0 === 58)) is = true;   // catch (NAME), catch (NAME: T)
      else if (L === 'PHP' && (word === 'as' || /\bcatch\s*\([\w\\|\s]+$/.test(before)) && /^[)=]/.test(after)) is = true;   // foreach ($xs as $NAME), catch (E $NAME)
      else if (L === 'PHP' && /^\s*(?:(?:private|public|protected|static|readonly|var)\s+)+(?:\??[\w\\|]+)?$/.test(before) && /^(=(?!=)|;)/.test(after)) is = member = true;   // private ?string $NAME = null;
      else if (go && ((a0 === 58 && a1 === 61) || /^(,\s*[\w]+\s*)+:=/.test(after))) is = true;   // NAME :=, NAME, err :=
      else if (go && group && before.length === 0 && /^(=|$|[\w.\[\]*]+\s*(=|$))/.test(after)) is = true;   // a line of a group
      else if (go && before.length === 0 && /^\s/.test(code) && code.charCodeAt(end) <= 32 && !lang.keywords.has(name) && /^(func\b.*|chan\b.*|[*\[\]\w.]+(\{\})?(\s+`[^`]*`)?)$/.test(after)) is = member = true;   // a field of a struct: Name string
      else if (word.length > 0 && MEMBER.has(word) && /^[\s\w]*$/.test(before) && /^([:=;!?]|$)/.test(after) && !(a0 === 61 && (a1 === 61 || a1 === 62))) is = member = true;   // private NAME: T
      else if (ts && before.length === 0 && /^\s/.test(code) && /^[?!]?:\s.*;$/.test(after)) is = member = true;   // NAME: T;  NAME?: T;
      else if (L === 'Rust' && /^pub(\([a-z]+\))?$/.test(lead) && a0 === 58) is = member = true;   // pub NAME: T,
      else if (typed && (!NO_CALL.has(head) || head === 'for' || head === 'foreach' || head === 'catch' || head === 'using') && /^[\s\w<>,.:\[\]?(*&}]*$/.test(before)) {
        const one = /^(=(?![=>])|;|\[|\{\s*(get|set|init)\b)/.test(after);
        // int NAME = 1; Type NAME; for (int NAME = 0; List<T> NAME; char *NAME; T[] NAME
        const type = (word.length > 0 && (!lang.keywords.has(word) || lang.types.has(word)) && !NO_CALL.has(word)) || /[\w>\]]\s*[*&]+$/.test(before) || /[\w?](>+|\[\])\??$/.test(before);
        if (type && one && !/[=]/.test(before)) is = true;
        else if (type && /^([:)]|in\b)/.test(after) && /\b(for(each)?|catch)\s*\([^()]*$/.test(code.slice(0, at))) is = true;   // for (T NAME : xs), catch (E NAME)
      }
      if (!is && typed && (prev === 44 || (prev === 42 && /,\s*\*+$/.test(before))) && (!NO_CALL.has(head) || head === 'for') && /^(=(?![=>])|;|,|\[)/.test(after)) {
        // int a, NAME;  char *a, *NAME = 0;  int a = 1, NAME = 2;
        if (/^\s*(?:for\s*\(\s*)?(?:[\w<>:\[\]]+\s+)+[*&]*[\w$]+(\s*=[^,;()]*|\[\w*\])?(?:\s*,\s*[*&]*[\w$]+(\s*=[^,;()]*|\[\w*\])?)*\s*,\s*\**$/.test(before) && (!lang.keywords.has(head) || lang.types.has(head) || head === 'for')) is = true;
      }
      if (!is && byValue && !(code.trimEnd().endsWith(',') && !opens(code))) {   // name = 1, alone on its line is a field of a table or a named argument
        // The first time the name is given a value in a function: at the start of the line, or through self.
        const own = lead.replace(/^(export|local|readonly|declare(\s+-\w+)*|global|override)\s+/, '');
        const self = /^(self\.|@{1,2}|\$this->)$/.test(own);
        const given = value || after.startsWith('||=') || (L === 'Python' && a0 === 58 && /^:[^=]*=(?!=)/.test(after))
          || (L === 'Makefile' && /^(:=|\?=|\+=|::=)/.test(after));
        if (given && (self ? !through : own.length === 0 && !valued) && !(L === 'Makefile' && /^\s/.test(raw))) { is = true; member = self; }
        else if ((L === 'Python' || L === 'Ruby' || L === 'Lua') && /^([\w.]+\s*,\s*)*$/.test(lead) && /^(,\s*[\w.]+\s*)*=(?![=~>])/.test(after) && (lead.length > 0 || a0 === 44) && !valued) is = true;   // a, NAME = f()
        if (is && self) through = true;
        else if (is) valued = true;
      }
      if (!is) {
        const took = wrapped(lines, lang, typed, i, code, at, name, seen);   // a list of what a function takes, over several lines
        if (took > 0) { is = true; member = took === 2; inner = took === 3; }
      }
      // A member written in the body of a class with no word before it: NAME = 1;  #NAME = 0;  NAME;  NAME?: T
      // (a function given to it is a method, and is found as one).
      if (!is && ts && (lead.length === 0 || lead === '#') && /^\s/.test(raw) && (value ? !handed(true, 'a.', after) && !closes(after) : after.length === 0 || after === ';' || (/^[?!]?:\s/.test(after) && after.indexOf('${') < 0))) {
        const head = inClass(lines, lang, i, look);
        if (head >= 0) {
          is = member = true;
          field = true;
          hidden = lead.length > 0;
          if (fields.indexOf(head) < 0) { fields.push(head); fieldAt.push(hidden ? -1 : out.length + 1); }   // this.NAME = … in this class only changes it
        }
      }
      if (!is) {
        // mod.NAME = function (…), function mod.NAME(…): counts when nothing else on the line declares the name
        if (!hand && (ts || L === 'Lua') && handed(ts, lead, after)) { hand = true; opener = ts && lead === 'this.'; }
        // this.NAME = …: the first in its class stands for the member, when the class declares none
        if (!hand && ts && !through && value && (lead === 'this.' || /[{;)]\s*this\.$/.test(lead)) && after.indexOf('this.' + name) < 0) hand = mine = true;   // not this.NAME = this.NAME.bind(this)
        continue;
      }
      hand = mine = opener = false;
      if (ts && member && !field) {   // private NAME, constructor(private NAME): this.NAME = … in that class only changes it
        const head = classAround(lines, lang, i, look);
        if (head >= 0 && fields.indexOf(head) < 0) { fields.push(head); fieldAt.push(-1); }
      }
      if (field) { out.push(i, hidden ? 5 : 4); break; }
      if (byValue && !member && !inner) valued = true;   // declared here: a value given further down only changes it
      if (!member && /\b(private|public|protected|internal|fileprivate|readonly|lateinit)\b[^(),;=]*$/.test(before)) member = true;   // private final String NAME; private val NAME
      out.push(i, member ? 1 : 0);
      break;
    }
    if (hand && mine && fields.length > 0) {
      const k = fields.indexOf(thisClass(lines, lang, i));   // only where this is an object of that class for certain
      if (k >= 0) {   // the class declares it: the bare member stands where this line stood before such members were read
        hand = false;
        if (fieldAt[k] >= 0 && out[fieldAt[k]] === 4) out[fieldAt[k]] = 6;
      }
    }
    if (hand) {
      out.push(i, mine ? 3 : 2);
      if (mine || opener) through = true;
    }
  }
  return out;
}
