// What a file declares: its functions and types, or its headings and sections. Read line by line from how
// declarations are written and indented, without parsing the language: enough to go to one by name.

import { parse } from './markdown.ts';
import { T_COMMENT, T_STRING, tokenizeLine, type Language } from './syntax.ts';

export interface Sym {
  line: number;
  col: number;
  name: string;
  /** How many of the listed declarations it is inside. */
  depth: number;
  /** Index of the one it is directly inside; -1 for none. */
  parent: number;
  /** An arrow given to a name with a dot in it (exports.name = () => …), not a declaration written out. */
  arrow?: boolean;
  /**
   * Inside a function given to `module.exports` at the margin: listed in its file, but it belongs to that function.
   * Going to a name takes it only when nothing else has the name.
   */
  held?: boolean;
}

/** A type has members, a group (a namespace) has declarations, a function has neither worth listing. */
const TYPE = 1, CALL = 2, GROUP = 3;

interface Spec {
  types: Set<string>;
  groups: Set<string>;
  calls: Set<string>;
  /** Functions are written without a word of their own: `int main(void) {`. */
  brace: boolean;
  /** Functions are also written `name = function` or `name = () =>`. */
  assigned: boolean;
  /** Inside a type, `name(` declares a method. */
  members: boolean;
}

function set(s: string): Set<string> {
  return new Set(s.split(' ').filter((w) => w.length > 0));
}

function spec(types: string, groups: string, calls: string, brace = false, assigned = false, members = false): Spec {
  return { types: set(types), groups: set(groups), calls: set(calls), brace, assigned, members };
}

const SPECS: Record<string, Spec> = {
  'TypeScript': spec('class interface enum type', 'namespace', 'function', false, true, true),
  'Python': spec('class', '', 'def'),
  'Rust': spec('struct enum trait union type', 'mod impl', 'fn macro_rules'),
  'Go': spec('type', '', 'func'),
  'C / C++': spec('class struct enum union', 'namespace', '', true),
  'Java / Kotlin': spec('class interface enum record object typealias', '', 'fun', true),
  'Java': spec('class interface enum record object', '', 'fun', true),   // and Scala, Groovy, Dart: there `typealias` is a name like any other
  'C#': spec('class interface enum struct record', 'namespace', '', true),
  'Swift': spec('class struct enum protocol actor typealias', 'extension', 'func init deinit subscript'),
  'Ruby': spec('class', 'module', 'def'),
  'PHP': spec('class interface trait enum', '', 'function'),
  'Shell': spec('', '', 'function'),
  'Lua': spec('', '', 'function', false, true),
  'WGSL / GLSL': spec('struct', '', 'fn', true),
};

/** A line that begins with one of these is a statement, whatever follows. */
const STATEMENT = set('if else for foreach while switch case return do try catch finally throw new delete typeof await yield import from package use using goto break continue with match when defer go select loop elif except raise assert del pass lambda global nonlocal require require_relative include echo then end begin unless until rescue ensure lock sizeof extends implements');
/** Words before a declaration in languages that do not list them as keywords. */
const BEFORE = set('private public protected static inline extern virtual final abstract override open internal sealed data inner infix operator tailrec annotation value expect actual external suspend lateinit const mutating nonmutating convenience required indirect lazy fileprivate unsafe partial readonly volatile transient synchronized native async');
/** Words that are never the name of a function, though a bracket may follow them. */
const NEVER = set('sizeof alignof decltype typeid typeof static_assert noexcept template class struct enum union fun val var let this super self defined');

function isStart(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
}
function isPart(c: number): boolean {
  return isStart(c) || (c >= 48 && c <= 57);
}
function wordEnd(s: string, i: number): number {
  while (i < s.length && isPart(s.charCodeAt(i))) i++;
  return i;
}
function skipSpace(s: string, i: number): number {
  while (i < s.length && (s.charCodeAt(i) === 32 || s.charCodeAt(i) === 9)) i++;
  return i;
}
function isKeyword(lang: Language, w: string): boolean {
  return lang.keywords.has(w) || lang.types.has(w) || lang.constants.has(w);
}

/** Past the bracket at `i` and the one that closes it on this line; the end of the line when none does. */
function groupEnd(s: string, i: number): number {
  const open = s.charCodeAt(i);
  const close = open === 40 ? 41 : open === 60 ? 62 : open === 91 ? 93 : 125;
  let depth = 0;
  for (let k = i; k < s.length; k++) {
    const c = s.charCodeAt(k);
    if (c === open) depth++;
    else if (c === close && !(close === 62 && k > 0 && (s.charCodeAt(k - 1) === 45 || s.charCodeAt(k - 1) === 61)) && --depth === 0) return k + 1;
  }
  return s.length;
}

/** The lines with comments, and strings when `strings`, turned to spaces. */
function mask(lines: string[], lang: Language, strings: boolean): string[] {
  const out: string[] = [];
  let state = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const r = tokenizeLine(line, state, lang);
    state = r.state;
    let s = '', from = 0, clean = true;
    for (let k = 0; k + 1 < r.tokens.length; k += 2) {
      const end = r.tokens[k], type = r.tokens[k + 1];
      if (type === T_COMMENT || (strings && type === T_STRING)) {
        s += ' '.repeat(Math.max(0, end - from));
        clean = false;
      } else s += line.slice(from, end);
      from = end;
    }
    out.push(clean ? line : s + line.slice(from));
  }
  return out;
}

interface Found {
  col: number;
  name: string;
  kind: number;
  arrow?: boolean;
  /** A function written out and given to `module.exports` at the margin. */
  whole?: boolean;
  /** Not a declaration, but nothing it holds is one either: a sum in a bracket over several lines. */
  unlisted?: boolean;
  /** A row that holds nothing: a typealias. What follows it, however deep, is not its own. */
  leaf?: boolean;
}

interface Open {
  indent: number;
  kind: number;
  name: string;
  /** Indent of what is directly inside; -1 until a line shows it. */
  inner: number;
  index: number;
  line: number;
  whole: boolean;
}

/** Words with brackets of their own that may stand anywhere in a declaration. */
const ASIDE = set('__attribute__ __declspec alignas _Alignas');

/** A name that may have parts: `a.b`, `A::B`. */
function pathEnd(s: string, i: number): number {
  let k = wordEnd(s, i);
  for (;;) {
    let j = k;
    if (s.charCodeAt(j) === 46) j++;
    else if (s.charCodeAt(j) === 58 && s.charCodeAt(j + 1) === 58) j += 2;
    else return k;
    if (!isStart(s.charCodeAt(j))) return k;
    k = wordEnd(s, j);
  }
}

/** The name after the word that declares a function. */
function callName(s: string, at: number, end: number, w: string, lang: Language): Found | null {
  let i = skipSpace(s, end);
  const name = lang.name;
  if (name === 'Swift' && (w === 'init' || w === 'deinit' || w === 'subscript')) {
    const c = s.charCodeAt(i);
    const ok = w === 'deinit' ? i >= s.length || c === 123 : c === 40 || c === 63 || c === 33 || c === 60;
    return ok ? { col: at, name: w, kind: CALL } : null;
  }
  // function* gen, function &byRef, macro_rules! name
  if (name !== 'Ruby' && name !== 'Swift') {
    while (i < s.length && (s.charCodeAt(i) === 42 || s.charCodeAt(i) === 38 || s.charCodeAt(i) === 33)) i = skipSpace(s, i + 1);
  }
  if (name === 'Go' && s.charCodeAt(i) === 40) {
    // func (r *T) Name(
    const close = groupEnd(s, i);
    const inside = s.slice(i + 1, close - 1);
    let e = inside.indexOf('[');
    if (e < 0) e = inside.length;
    while (e > 0 && !isPart(inside.charCodeAt(e - 1))) e--;
    let b = e;
    while (b > 0 && isPart(inside.charCodeAt(b - 1))) b--;
    const k = skipSpace(s, close);
    if (b === e || !isStart(s.charCodeAt(k))) return null;
    return { col: k, name: inside.slice(b, e) + '.' + s.slice(k, wordEnd(s, k)), kind: CALL };
  }
  if (name === 'Java / Kotlin') {
    // fun <T> List<T>.name(
    if (s.charCodeAt(i) === 60) i = skipSpace(s, groupEnd(s, i));
    let paren = -1, depth = 0;
    for (let k = i; k < s.length && paren < 0; k++) {
      const c = s.charCodeAt(k);
      if (c === 60) depth++;
      else if (c === 62) depth--;
      else if (c === 96) {   // fun `a name in words`()
        k = s.indexOf('`', k + 1);
        if (k < 0) break;
      } else if (depth <= 0 && (c === 32 || c === 123 || c === 61)) break;   // fun interface Name { is a type
      else if (c === 40 && depth <= 0) paren = k;
    }
    const text = paren < 0 ? '' : s.slice(i, paren).trim();
    return text.length > 0 && text.length <= 120 && (isStart(text.charCodeAt(0)) || text.charCodeAt(0) === 96) ? { col: i, name: text, kind: CALL } : null;
  }
  if (name === 'Ruby' || name === 'Swift' || name === 'Lua' || lang.dashWords) {
    // def self.name?, def ==(other), func +(a, b), function a.b:c(, function my-name
    let k = i;
    while (k < s.length) {
      const c = s.charCodeAt(k);
      if (c === 40 || c === 32 || c === 9 || c === 59 || c === 123 || (c === 60 && name === 'Swift' && k > i && isPart(s.charCodeAt(k - 1)))) break;
      k++;
    }
    const text = s.slice(i, k);
    return text.length > 0 && text.length <= 120 && !((name === 'Lua' || lang.dashWords) && !isStart(text.charCodeAt(0))) ? { col: i, name: text, kind: CALL } : null;
  }
  if (!isStart(s.charCodeAt(i))) return null;
  return { col: i, name: s.slice(i, wordEnd(s, i)), kind: CALL };
}

/** The name after the word that declares a type or a group, when this is a declaration. */
function typeName(code: string[], line: number, end: number, w: string, lang: Language, kind: number): Found | null {
  let s = code[line];
  let i = skipSpace(s, end);
  if (w === 'impl') {
    // impl<T> Trait for Type<T> where …
    if (s.charCodeAt(i) === 60) {
      i = groupEnd(s, i);
      if (i >= s.length && s.charCodeAt(s.length - 1) !== 62) {
        // what it is generic over runs on: the name follows the line that closes it
        let k = line + 1;
        while (k < code.length && k < line + 30 && code[k].trimStart().charCodeAt(0) !== 62) k++;
        if (k >= code.length || k >= line + 30) return null;
        const text = code[k].trimStart().slice(1).replace(/\{.*$/, '').trim();
        return text.length > 0 && text.length <= 120 ? { col: skipSpace(s, 0), name: text, kind } : null;
      }
      i = skipSpace(s, i);
    }
    let k = s.indexOf('{', i);
    if (k < 0) k = s.length;
    const where = s.indexOf(' where ', i);
    if (where >= 0 && where < k) k = where;
    const text = s.slice(i, k).trim();
    return text.length > 0 && text.length <= 120 ? { col: i, name: text, kind } : null;
  }
  if (!isStart(s.charCodeAt(i))) return null;
  let e = pathEnd(s, i);
  let name = s.slice(i, e);
  let after = skipSpace(s, e);
  // class EXPORT Name, struct __attribute__((packed)) name: a word that says how stands before the name
  while (lang.name === 'C / C++' && (ASIDE.has(name) || (name === name.toUpperCase() && isStart(s.charCodeAt(after))))) {
    if (s.charCodeAt(after) === 40) after = skipSpace(s, groupEnd(s, after));
    if (!isStart(s.charCodeAt(after))) return null;
    i = after;
    e = pathEnd(s, i);
    name = s.slice(i, e);
    after = skipSpace(s, e);
  }
  if (lang.keywords.has(name)) return null;
  const c = s.charCodeAt(after);
  if (lang.name === 'C / C++' || lang.name === 'WGSL / GLSL') {
    // struct foo {, class Foo : Base, class Foo final; not `struct foo *make(void)` and not `struct foo;`
    const ok = after >= s.length || c === 123 || (c === 58 && s.charCodeAt(after + 1) !== 58) || s.startsWith('final', after);
    if (!ok) return null;
  }
  if (lang.name === 'TypeScript' && w === 'type' && c !== 61 && c !== 60) return null;
  if (kind === GROUP && c === 59) return null;   // mod name; names a file, it does not hold anything here
  return { col: i, name, kind };
}

function startsWord(s: string, w: string): boolean {
  return s.startsWith(w) && !isPart(s.charCodeAt(w.length));
}

/** `name = function`, `name = (…) =>`, `name = class`. */
function assigned(code: string[], line: number, at: number, lang: Language, bare: boolean): Found | null {
  const s = code[line];
  if (!isStart(s.charCodeAt(at))) return null;
  const js = lang.name === 'TypeScript';
  const e = js || lang.name === 'Lua' ? pathEnd(s, at) : wordEnd(s, at);
  const name = s.slice(at, e);
  let q = skipSpace(s, e);
  if (js && s.charCodeAt(q) === 58) {
    // a type stands between the name and the `=`
    let k = q + 1;
    for (; k < s.length; k++) {
      const c = s.charCodeAt(k), p = s.charCodeAt(k - 1), n = s.charCodeAt(k + 1);
      if (c === 61 && n !== 61 && n !== 62 && p !== 61 && p !== 33 && p !== 60 && p !== 62) break;
    }
    q = k;
  }
  if (s.charCodeAt(q) !== 61 || s.charCodeAt(q + 1) === 61 || s.charCodeAt(q + 1) === 62) return null;
  let rest = s.slice(q + 1).trim();
  // A function given to `module.exports` at the margin may be the whole file: what it holds stays listed, under it.
  const whole = js && at === 0 && name === 'module.exports';
  if (startsWord(rest, 'function')) return whole ? { col: at, name, kind: GROUP, whole: true } : { col: at, name, kind: CALL };
  if (!js) return null;
  if (startsWord(rest, 'class')) return { col: at, name, kind: TYPE };
  if (startsWord(rest, 'async')) {
    rest = rest.slice(5).trim();
    if (startsWord(rest, 'function')) return whole ? { col: at, name, kind: GROUP, whole: true } : { col: at, name, kind: CALL };
  }
  // Without `const`, only `a.b = …` is a declaration, and with an arrow only at the margin: further in it is as often
  // a stand-in put in place for a while. What such an arrow holds stays listed, under it: it may be the whole file.
  const path = name.includes('.');
  if (bare && !path || path && at > 0) return null;
  const found: Found = path ? { col: at, name, kind: GROUP, arrow: true } : { col: at, name, kind: CALL };
  if (rest.charCodeAt(0) === 60) rest = rest.slice(groupEnd(rest, 0)).trim();
  if (rest.charCodeAt(0) === 40) {
    const close = groupEnd(rest, 0);
    if (close >= rest.length && rest.charCodeAt(rest.length - 1) !== 41) {
      if (path) return null;   // `a.b = (` may as well begin a sum: only an arrow on the line says it is a function
      // The list of what it takes runs on; a function inside the bracket is called on the spot instead: (() => {
      const inside = rest.slice(1).trim();
      if (inside.charCodeAt(0) === 40 || inside.startsWith('function') || inside.startsWith('async')) return null;
      // `= (module.exports = function () {` and `= (exports.f = (a) => {` are functions all the same
      if (/=\s*(?:async\s+)?(?:function\b|\(|[\w$]+\s*=>)/.test(inside)) return found;
      return arrowAfter(code, line, s.trimEnd().length - rest.length) ? found : { col: at, name, kind: CALL, unlisted: true };
    }
    const k = skipSpace(rest, close);
    const ok = rest.charCodeAt(k) === 58 ? rest.indexOf('=>', k) >= 0 : rest.startsWith('=>', k);
    return ok ? found : null;
  }
  if (isStart(rest.charCodeAt(0)) && rest.startsWith('=>', skipSpace(rest, wordEnd(rest, 0)))) return found;
  return null;
}

/**
 * Whether the bracket opened at `paren` and left open on its line is closed before an arrow: `= (\n a,\n) =>`, not
 * `= (\n a + b\n);`. A function wrapped in the bracket counts too: `= (\n memo((props) => {`.
 */
function arrowAfter(code: string[], line: number, paren: number): boolean {
  let depth = 0;
  const last = Math.min(code.length, line + 40);
  if (code[line].slice(paren + 1).trim().length === 0) {
    let k = line + 1;
    while (k < last && code[k].trim().length === 0) k++;
    if (k < last && /=>|\bfunction\b/.test(code[k])) return true;
  }
  for (let i = line; i < last; i++) {
    const s = code[i];
    for (let k = i === line ? paren : 0; k < s.length; k++) {
      const c = s.charCodeAt(k);
      if (c === 40) depth++;
      else if (c === 41 && --depth === 0) {
        let after = s.slice(k + 1).trim();
        // the arrow may stand on a line of its own, past a remark
        for (let n = i + 1; after.length === 0 && n < code.length && n <= i + 3; n++) after = code[n].trim();
        // a `:` there can only begin the type of what the function gives back
        return after.startsWith('=>') || after.charCodeAt(0) === 58;
      }
    }
  }
  return true;   // too long to tell: as before
}

/** Where a declaration that began at an opening bracket comes to: 1 a body, 2 an end without one, 0 neither. */
function ending(code: string[], line: number, paren: number): number {
  let depth = 0, closed = false;
  const last = Math.min(code.length, line + 40);
  for (let i = line; i < last; i++) {
    const s = code[i];
    for (let k = i === line ? paren : 0; k < s.length; k++) {
      const c = s.charCodeAt(k);
      if (c === 40) depth++;
      else if (c === 41) { depth--; if (depth === 0) closed = true; }
      else if (depth === 0 && closed) {
        if (c === 123) return 1;
        if (c === 59) return 2;
        if (c === 61) return s.charCodeAt(k + 1) === 62 ? 1 : 2;
      }
    }
  }
  return 0;
}

/** `int main(void) {`: the name before the first bracket of a line that comes to a body. */
function braced(code: string[], line: number, from: number, lang: Language, top: Open | null, inType: boolean, header: boolean): Found | null {
  const s = code[line];
  const first = s.charCodeAt(from);
  if (!isStart(first) && first !== 126) return null;
  let paren = s.indexOf('(', from);
  let e = paren;
  for (;;) {
    if (paren < 0) return null;
    e = paren;
    while (e > from && (s.charCodeAt(e - 1) === 32 || s.charCodeAt(e - 1) === 9)) e--;
    let w = e;
    while (w > from && isPart(s.charCodeAt(w - 1))) w--;
    if (!ASIDE.has(s.slice(w, e))) break;
    paren = s.indexOf('(', groupEnd(s, paren));   // __attribute__((noinline)) says how, not what
  }
  let b = e;
  const op = s.lastIndexOf('operator', e);
  if (op >= from && !isPart(s.charCodeAt(op + 8)) && (op === from || !isPart(s.charCodeAt(op - 1))) && s.slice(op + 8, e).indexOf(' ') < 0) {
    b = op;
    while (b > from && (isPart(s.charCodeAt(b - 1)) || s.charCodeAt(b - 1) === 58)) b--;
  } else {
    if (s.charCodeAt(e - 1) === 62) {
      // name<T>(
      let depth = 0, k = e - 1;
      for (; k > from; k--) {
        const c = s.charCodeAt(k);
        if (c === 62) depth++;
        else if (c === 60 && --depth === 0) break;
      }
      if (k <= from) return null;
      e = k;
      b = k;
    }
    const dots = lang.name === 'C#';   // void IDisposable.Dispose()
    for (;;) {
      while (b > from && (isPart(s.charCodeAt(b - 1)) || s.charCodeAt(b - 1) === 58 || s.charCodeAt(b - 1) === 126 || (dots && s.charCodeAt(b - 1) === 46))) b--;
      if (!(s.charCodeAt(b - 1) === 62 && s.charCodeAt(b) === 58)) break;
      // Box<T>::name(
      let depth = 0, k = b - 1;
      for (; k > from; k--) {
        const c = s.charCodeAt(k);
        if (c === 62) depth++;
        else if (c === 60 && --depth === 0) break;
      }
      if (k <= from) break;
      b = k;
    }
    if (/[={};]/.test(s.slice(from, b))) return null;   // a value is given or a statement came before: a call, not a declaration
  }
  const name = s.slice(b, e);
  if (name.length === 0 || name.length > 120) return null;
  const before = b > from ? s.charCodeAt(b - 1) : 0;
  if (before === 46 || before === 62 && s.charCodeAt(b - 2) === 45) return null;   // a.b( and a->b(
  const colons = name.lastIndexOf('::');
  let own = colons >= 0 ? name.slice(colons + 2) : name.slice(name.lastIndexOf('.') + 1);
  if (own.charCodeAt(0) === 126) own = own.slice(1);
  const operator = own.startsWith('operator');
  // `data` and `get` may be names though the language gives them a meaning elsewhere; `if` and `int` may not.
  if (!operator && (own.length === 0 || !isStart(own.charCodeAt(0)) || (STATEMENT.has(own) && lang.keywords.has(own)) || NEVER.has(own) || lang.types.has(own) || lang.constants.has(own))) return null;
  let words = 0;
  for (let k = from; k < b; k++) {
    if (isStart(s.charCodeAt(k)) && (k === from || !isPart(s.charCodeAt(k - 1)))) words++;
  }
  if (s.charCodeAt(skipSpace(s, paren + 1)) === 42) return null;   // type (*name)(…) is a variable
  for (let k = s.indexOf(':', from); k >= 0 && k < b; k = s.indexOf(':', k + 1)) {
    if (s.charCodeAt(k + 1) === 58) k++;
    else return null;   // object : Base(…) {, case A: call(…)
  }
  if (words === 0 && colons < 0 && !top && from === 0 && own === own.toUpperCase()) {
    // TEST(Suite, Name) { — a function a macro declares is known by what the macro is given
    const close = groupEnd(s, paren);
    if (s.charCodeAt(close - 1) === 41 && close - b <= 120 && s.charCodeAt(skipSpace(s, close)) === 123) return { col: b, name: s.slice(b, close), kind: CALL };
  }
  if (words === 0 && colons < 0) {
    // Only what makes or ends its own type is written with nothing before the name …
    const outer = top && top.kind === TYPE ? top.name.slice(top.name.lastIndexOf(':') + 1) : '';
    let ok = inType && (own === outer || own === 'constructor');
    // … or a function whose type stands alone on the line above.
    if (!ok && !top && from === 0 && line > 0 && lang.name === 'C / C++') {
      const above = code[line - 1];
      ok = above.length > 0 && isStart(above.charCodeAt(0)) && !/[;{}()=#]/.test(above) && !STATEMENT.has(above.slice(0, wordEnd(above, 0)));
    }
    if (!ok) return null;
  }
  // Kotlin: class Name\n constructor(…) : Base { — still the head of the class, whose members follow
  if (own === 'constructor' && top && code[top.line].indexOf('{') < 0) return null;
  const end = ending(code, line, paren);
  if (end === 0) return null;
  if (end === 2 && !inType && !(header && (!top || top.kind === GROUP))) return null;
  return { col: b, name, kind: CALL };
}

/** What the line at `from` declares, when it declares something worth going to. */
function declared(code: string[], line: number, from: number, sp: Spec, lang: Language, top: Open | null, indent: number, header: boolean): Found | null {
  const s = code[line];
  const inType = !!top && top.kind === TYPE && top.inner === indent;
  let at = from;
  // @Override, @objc(name), @MainActor
  while (s.charCodeAt(at) === 64 && isStart(s.charCodeAt(at + 1))) {
    at = pathEnd(s, at + 1);
    if (s.charCodeAt(at) === 40) at = groupEnd(s, at);
    at = skipSpace(s, at);
  }
  if (sp.brace && s.charCodeAt(at) === 60) at = skipSpace(s, groupEnd(s, at));   // <T> T name(
  const start = at;
  let words = 0;
  while (at < s.length && isStart(s.charCodeAt(at))) {
    const end = wordEnd(s, at);
    const w = s.slice(at, end);
    const next = skipSpace(s, end);
    const c = s.charCodeAt(next);
    const keyword = isKeyword(lang, w) || (BEFORE.has(w) && isStart(c));
    if (sp.members && inType && (c === 40 || c === 60 || c === 63)) break;   // get(key) names a method, whatever the word
    if (keyword && STATEMENT.has(w) && !(w === 'new' && words > 0 && lang.name === 'C#')) return null;   // C#: public new void Name()
    if (sp.calls.has(w)) {
      const f = callName(s, at, end, w, lang);
      if (f) return f;
    }
    if (c === 64 && s.startsWith('@interface', next)) {   // Java: public @interface Name
      at = next + 1;
      continue;
    }
    if (sp.types.has(w) || sp.groups.has(w)) {
      const f = typeName(code, line, end, w, lang, sp.types.has(w) ? TYPE : GROUP);
      if (f) {
        if (w === 'typealias') f.leaf = true;
        return f;
      }
    }
    if (!keyword && !sp.calls.has(w) && !sp.types.has(w) && !sp.groups.has(w)) break;
    words++;
    at = next;
    if (c === 60 || (c === 40 && w === 'pub')) at = skipSpace(s, groupEnd(s, at));   // template <…>, public <T>, pub(crate)
  }
  if (lang.name === 'Shell') {
    // name() {
    let e = at;
    while (e < s.length && (isPart(s.charCodeAt(e)) || s.charCodeAt(e) === 45 || s.charCodeAt(e) === 46 || s.charCodeAt(e) === 58)) e++;
    const k = skipSpace(s, e);
    const close = s.charCodeAt(k + 1) === 32 ? k + 2 : k + 1;
    const after = skipSpace(s, close + 1);
    const ok = e > at && words === 0 && s.charCodeAt(k) === 40 && s.charCodeAt(close) === 41 && (after >= s.length || s.charCodeAt(after) === 123);
    return ok ? { col: at, name: s.slice(at, e), kind: CALL } : null;
  }
  if (sp.members && inType) {
    // name(, #name(, name?(, name<T>(
    if (s.charCodeAt(at) === 42) at = skipSpace(s, at + 1);   // *generator()
    const b = s.charCodeAt(at) === 35 ? at + 1 : at;
    if (isStart(s.charCodeAt(b))) {
      const e = wordEnd(s, b);
      let k = e;
      if (s.charCodeAt(k) === 63) k++;
      k = skipSpace(s, k);
      if (s.charCodeAt(k) === 60) k = groupEnd(s, k);
      if (s.charCodeAt(k) === 40 && s.slice(b, e) !== 'new') return { col: at, name: s.slice(at, e), kind: CALL };
    }
  }
  if (sp.assigned) {
    const f = assigned(code, line, at, lang, words === 0 && !inType);
    if (f) return f;
  }
  if (sp.brace) return braced(code, line, start, lang, top, inType, header);
  return null;
}

function indentOf(s: string): { indent: number; from: number } {
  let from = 0, indent = 0;
  while (from < s.length) {
    const c = s.charCodeAt(from);
    if (c === 32) indent++;
    else if (c === 9) indent += 4;
    else break;
    from++;
  }
  return { indent, from };
}

const ACCESS = set('public private protected');

/** The word after `<<` on a line of shell: text follows, up to a line that is that word alone. */
const HERE_STOP = ' \t;|&()<>\'"`';
function hereWord(code: string, line: string): string {
  let word = '';
  for (let at = code.indexOf('<<'); at >= 0; at = code.indexOf('<<', at + 2)) {
    if (code.charCodeAt(at + 2) === 60) { at++; continue; }   // <<< gives a string, not lines
    // Inside (( )) it shifts a number.
    const open = code.lastIndexOf('((', at);
    if (open >= 0 && code.indexOf('))', open) > at) continue;
    let k = at + 2;
    const tabs = line.charCodeAt(k) === 45;
    if (tabs) k++;
    k = skipSpace(line, k);
    const c = line.charCodeAt(k);
    if (c === 34 || c === 39 || c === 92) k++;
    let e = k;
    while (e < line.length && HERE_STOP.indexOf(line[e]) < 0) e++;
    if (e > k && !(line.charCodeAt(k) >= 48 && line.charCodeAt(k) <= 57)) word = (tabs ? '\t' : '') + line.slice(k, e);   // of several on a line the last ends last
  }
  return word;
}

/** Whether a line ends the text that began after `<<word`, or `<<-word` (given with a tab before the word) which may be indented by tabs. */
function hereEnd(line: string, until: string): boolean {
  if (until.charCodeAt(0) !== 9) return line === until;
  let k = 0;
  while (line.charCodeAt(k) === 9) k++;
  return line.length - k === until.length - 1 && line.endsWith(until.slice(1));
}

/** `public:`, `private slots:`, `out:` — words and a colon, nothing else. */
function isLabel(s: string, from: number): boolean {
  let k = wordEnd(s, from);
  if (k === from) return false;
  if (s.charCodeAt(k) === 32 && ACCESS.has(s.slice(from, k))) k = wordEnd(s, k + 1);
  return s.charCodeAt(k) === 58 && s.charCodeAt(k + 1) !== 58 && skipSpace(s, k + 1) >= s.length;
}

/** A line that ends by opening what the lines after it are in. */
const OPENS = /(?:[{(\[:]|=>|\bdo|\bthen|\bfunction\s*\([^()]*\)|\|[^|]*\|)\s*$/;
/** A line that starts another side of a choice: what it holds stands for what the side before it holds. */
const CHOICE = /^\}?\s*(?:else|elif|elsif|elseif|except|catch|finally|rescue|ensure|when|in|case|default)\b/;

function declarations(lines: string[], lang: Language, sp: Spec, header: boolean): Sym[] {
  const code = mask(lines, lang, true);
  const out: Sym[] = [];
  const open: Open[] = [];
  let lastCall = -1;
  let lastCallIndent = 0;
  let sided = false;   // past the function named last, another side of a choice began
  let until = '';   // the word that ends the text given to a command after <<, '' outside one
  const absent = new Map<string, number>();   // for a word, the line up to which no line is that word
  const go = lang.name === 'Go';
  let group = -1;   // in Go's `type (` at the margin: the indent of the names it lists, -2 before the first, -1 outside one
  for (let i = 0; i < code.length; i++) {
    const s = code[i];
    if (until) {
      if (hereEnd(lines[i], until)) until = '';
      continue;
    }
    if (sp === SPECS['Shell'] && s.indexOf('<<') >= 0) {
      until = hereWord(s, lines[i]);
      if (until) {
        // Only when that word does end it further down. What was looked through once for a word is not looked through again.
        const known = absent.get(until);
        let k = Math.max(i + 1, known === undefined ? 0 : known);
        const last = Math.min(lines.length, i + 3000);
        while (k < last && !hereEnd(lines[k], until)) k++;
        if (k >= last) {
          absent.set(until, last);
          until = '';
        }
      }
    }
    if (s.length > 2000) continue;
    const { indent, from } = indentOf(s);
    if (from >= s.length) continue;
    const c = s.charCodeAt(from);
    if (sp.brace && (c === 35 || isLabel(s, from))) continue;   // #if, public: and out: stand at the margin wherever they are
    if (go) {
      // type (\n\tID int\n\tName string\n): each line at the first indent inside names a type
      if (group !== -1) {
        if (indent === 0) group = -1;   // the bracket that ends it, or the file went on without one
        else {
          if (group === -2) group = indent;
          const e = wordEnd(s, from);
          if (indent === group && isStart(c) && skipSpace(s, e) < s.length && s.charCodeAt(e) !== 40 && s.slice(from, e) !== '_') {
            out.push({ line: i, col: from, name: s.slice(from, e), depth: 0, parent: -1 });
          }
          continue;
        }
      }
      if (indent === 0 && /^type\s*\(\s*$/.test(s)) {
        open.length = 0;
        group = -2;
        continue;
      }
    }
    // A line less deep that opens something else ends what held that function: the next of its name is another. A line
    // that opens nothing (the end of a text over several lines, a closing bracket) does not; nor does any line once
    // another side of a choice began, whose head may go over several lines.
    if (lastCall >= 0 && indent < lastCallIndent && !sided) {
      if (CHOICE.test(s.slice(from))) sided = true;
      else if (OPENS.test(s) && !(c === 123 && skipSpace(s, from + 1) >= s.length)) lastCall = -1;   // a bracket alone opens for the line before it
    }
    // A line no deeper than a declaration ends it, unless it only closes or opens a bracket of that declaration.
    const bracket = c === 123 || c === 125 || c === 41 || c === 93 || c === 62;
    while (open.length > 0 && (open[open.length - 1].indent > indent || (open[open.length - 1].indent === indent && !bracket))) open.pop();
    const top = open.length > 0 ? open[open.length - 1] : null;
    if (top && top.indent === indent) {
      top.inner = -1;   // what came before was still the declaration itself
      if (c === 125 && /^\}[;,)]*\s*$/.test(s.slice(from))) open.pop();   // and this ends it
      continue;
    }
    if (top && top.inner < 0) top.inner = indent;
    if (top && top.kind === CALL) continue;
    const f = declared(code, i, from, sp, lang, top, indent, header);
    if (!f) continue;
    const parent = top ? top.index : -1;
    const last = out.length - 1;
    // The same name again right after: one function written out for each kind of thing it takes.
    const again = !f.unlisted && f.kind === CALL && last >= 0 && last === lastCall && out[last].name === f.name && out[last].parent === parent;
    if (!again && !f.unlisted) {
      const sym: Sym = { line: i, col: f.col, name: f.name, depth: open.length, parent };
      if (f.arrow) sym.arrow = true;
      if (open.some((o) => o.whole)) sym.held = true;
      out.push(sym);
    }
    if (f.kind === CALL && !f.unlisted) {
      lastCall = out.length - 1;
      lastCallIndent = indent;
      sided = false;
    }
    if (!f.leaf) open.push({ indent, kind: f.kind, name: f.name, inner: -1, index: out.length - 1, line: i, whole: f.whole === true });
  }
  return out;
}

function headings(lines: string[]): Sym[] {
  const out: Sym[] = [];
  const blocks = parse(lines);
  let least = 7;
  for (const b of blocks) if (b.kind === 'heading' && b.level < least) least = b.level;
  const open: number[] = [];   // indexes into out, one for each level above
  for (const b of blocks) {
    if (b.kind !== 'heading') continue;
    let name = '';
    let col = -1;
    for (const sp of b.spans) {
      if (sp.image) continue;
      name += sp.text;
      if (col < 0 && sp.col >= 0 && sp.line === b.line) col = sp.col;
    }
    name = name.trim();
    if (name.length === 0) continue;
    const depth = b.level - least;
    while (open.length > 0 && out[open[open.length - 1]].depth >= depth) open.pop();
    out.push({ line: b.line, col: Math.max(0, col), name: name.slice(0, 160), depth: open.length, parent: open.length > 0 ? open[open.length - 1] : -1 });
    out[out.length - 1].depth = depth;
    open.push(out.length - 1);
  }
  // Levels that were skipped leave no gap.
  for (const s of out) s.depth = s.parent < 0 ? 0 : out[s.parent].depth + 1;
  return out;
}

/** Keys of the first two levels. */
function yamlKeys(lines: string[], lang: Language): Sym[] {
  const code = mask(lines, lang, false);
  const out: Sym[] = [];
  let top = -1, inner = -1, text = -1;   // text: indent of a key whose value is a block of text, -1 for none
  for (let i = 0; i < code.length; i++) {
    const s = code[i];
    if (s.length > 2000) continue;
    const { indent, from } = indentOf(s);
    if (from >= s.length) continue;
    if (text >= 0 && indent > text) continue;
    text = -1;
    if (indent === 0) inner = -1;
    else if (top >= 0 && inner < 0) inner = indent;
    const c = s.charCodeAt(from);
    if (c === 45 || c === 91 || c === 123 || c === 33 || c === 38 || c === 42 || c === 37) { if (indent === 0) top = -1; continue; }
    let k = from;
    const quote = c === 34 || c === 39 ? c : 0;
    if (quote) {
      k = s.indexOf(String.fromCharCode(quote), from + 1);
      if (k < 0) continue;
      k++;
    } else {
      while (k < s.length && !(s.charCodeAt(k) === 58 && (k + 1 >= s.length || s.charCodeAt(k + 1) === 32 || s.charCodeAt(k + 1) === 9))) k++;
    }
    if (s.charCodeAt(k) !== 58) { if (indent === 0) top = -1; continue; }
    const value = s.slice(k + 1).trim();
    const v = value.charCodeAt(0);
    if ((v === 124 || v === 62) && value.length <= 3) text = indent;
    if (indent !== 0 && !(top >= 0 && indent === inner)) continue;
    const name = quote ? s.slice(from + 1, k - 1) : s.slice(from, k).trim();
    if (name.length === 0 || name.length > 160) continue;
    out.push({ line: i, col: quote ? from + 1 : from, name, depth: indent === 0 ? 0 : 1, parent: indent === 0 ? -1 : top });
    if (indent === 0) top = out.length - 1;
  }
  return out;
}

/** `[section]` and `[[table]]`. */
function sections(lines: string[], lang: Language): Sym[] {
  const code = mask(lines, lang, false);
  const out: Sym[] = [];
  for (let i = 0; i < code.length; i++) {
    const s = code[i];
    if (s.length > 2000) continue;
    const from = skipSpace(s, 0);
    if (s.charCodeAt(from) !== 91) continue;
    const double = s.charCodeAt(from + 1) === 91;
    const close = s.indexOf(double ? ']]' : ']', from);
    if (close < 0 || s.slice(close + (double ? 2 : 1)).trim().length > 0) continue;
    const b = from + (double ? 2 : 1);
    const name = s.slice(b, close).trim();
    if (name.length === 0 || name.length > 160) continue;
    out.push({ line: i, col: skipSpace(s, b), name, depth: 0, parent: -1 });
  }
  return out;
}

const SQL_KINDS = set('table view function procedure index trigger type schema database sequence extension');
const SQL_BEFORE = set('or replace temp temporary unique materialized global local unlogged virtual recursive concurrently if not exists');

/** `create table name`. */
function created(lines: string[], lang: Language): Sym[] {
  const code = mask(lines, lang, false);
  const out: Sym[] = [];
  for (let i = 0; i < code.length; i++) {
    const s = code[i];
    if (s.length > 2000) continue;
    let at = skipSpace(s, 0);
    let e = wordEnd(s, at);
    if (s.slice(at, e).toLowerCase() !== 'create') continue;
    let kind = false;
    for (;;) {
      at = skipSpace(s, e);
      e = wordEnd(s, at);
      const w = s.slice(at, e).toLowerCase();
      if (!kind && SQL_KINDS.has(w)) kind = true;
      else if (!SQL_BEFORE.has(w)) break;
    }
    if (!kind) continue;
    let k = at;
    let col = at;
    const q = s.charCodeAt(at);
    const quoted = q === 34 || q === 96 || q === 91 ? s.indexOf(q === 91 ? ']' : s[at], at + 1) : -1;
    if (quoted > 0 && s.charCodeAt(quoted + 1) !== 46) {
      col = at + 1;   // "a name" with the quotes it needs
      k = quoted;
    } else {
      while (k < s.length && s.charCodeAt(k) !== 32 && s.charCodeAt(k) !== 9 && s.charCodeAt(k) !== 40 && s.charCodeAt(k) !== 59) k++;
    }
    const name = s.slice(col, k);
    if (name.length === 0 || name.length > 160) continue;
    out.push({ line: i, col, name, depth: 0, parent: -1 });
  }
  return out;
}

/** What a Makefile makes. */
function targets(lines: string[], lang: Language): Sym[] {
  const code = mask(lines, lang, false);
  const out: Sym[] = [];
  for (let i = 0; i < code.length; i++) {
    const s = code[i];
    if (s.length > 2000 || s.length === 0) continue;
    const c = s.charCodeAt(0);
    if (c === 9 || c === 32 || c === 46 || c === 35) continue;
    const colon = s.indexOf(':');
    if (colon <= 0 || s.charCodeAt(colon + 1) === 61) continue;
    const name = s.slice(0, colon).trim();
    if (name.length === 0 || name.length > 160 || name.indexOf('=') >= 0) continue;
    if (s.charCodeAt(colon + 1) === 58 && s.charCodeAt(colon + 2) === 61) continue;
    out.push({ line: i, col: 0, name, depth: 0, parent: -1 });
  }
  return out;
}

/**
 * A key of JSON as it reads: \\u00e9 is é, \\" is ". It stays as it is written when it holds any other escape (a line
 * break), or would read as a character that is not seen or as half of one.
 */
function jsonName(raw: string): string {
  if (raw.indexOf('\\') < 0) return raw;
  let out = '';
  for (let k = 0; k < raw.length; k++) {
    let c = raw.charCodeAt(k);
    if (c === 92) {
      const n = raw.charCodeAt(k + 1);
      if (n === 34 || n === 92 || n === 47) {
        c = n;
        k++;
      } else if (n === 117 && /^[0-9a-fA-F]{4}$/.test(raw.slice(k + 2, k + 6))) {
        c = parseInt(raw.slice(k + 2, k + 6), 16);
        k += 5;
      } else return raw;
      if (c < 32 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff) return raw;
    }
    out += String.fromCharCode(c);
  }
  // half of a character that takes two
  for (let k = 0; k < out.length; k++) {
    const c = out.charCodeAt(k);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = out.charCodeAt(k + 1);
      if (!(n >= 0xdc00 && n <= 0xdfff)) return raw;
      k++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return raw;
  }
  return out;
}

/** The keys of the first two levels of a JSON file: those of the object that is the file, and of the objects they hold. */
function jsonKeys(lines: string[], lang: Language): Sym[] {
  const code = mask(lines, lang, false);   // remarks are blanked, strings are kept
  const out: Sym[] = [];
  const held: boolean[] = [];   // for each bracket open: whether it is an object
  let top = -1;
  for (let i = 0; i < code.length; i++) {
    const s = code[i];
    if (s.length > 2000) return [];   // written by a program in one line: no place to go to
    for (let k = 0; k < s.length; k++) {
      const c = s.charCodeAt(k);
      if (c === 123 || c === 91) held.push(c === 123);
      else if (c === 125 || c === 93) held.pop();
      else if (c === 44) {
        if (held.length === 1) top = -1;   // the next key of the file begins: what follows is not held by the last
      } else if (c === 34) {
        let e = k + 1;
        while (e < s.length && s.charCodeAt(e) !== 34) e += s.charCodeAt(e) === 92 ? 2 : 1;
        if (e >= s.length) break;   // a string does not go on to the next line
        const depth = held.length;
        const q = skipSpace(s, e + 1);
        let after = q < s.length ? s.charCodeAt(q) : 0;
        if (q >= s.length) {
          // the colon may stand at the start of the next line that has anything
          let n = i + 1;
          while (n < code.length && n <= i + 3 && code[n].trim().length === 0) n++;
          if (n < code.length && n <= i + 3) after = code[n].trimStart().charCodeAt(0);
        }
        if ((depth === 1 || depth === 2) && held[0] && held[depth - 1] && after === 58) {
          const name = jsonName(s.slice(k + 1, e));
          if (depth === 1) top = -1;
          if (name.length > 0 && name.length <= 160 && (depth === 1 || top >= 0)) {
            out.push({ line: i, col: k + 1, name, depth: depth - 1, parent: depth === 1 ? -1 : top });
            if (depth === 1) top = out.length - 1;
          }
        }
        k = e;
      }
    }
  }
  return out;
}

/** The declarations of a file, in the order they stand. */
export function outline(lines: string[], lang: Language, fileName = ''): Sym[] {
  const lower = fileName.toLowerCase();
  if (lang.mode === 'markdown') return headings(lines);
  if (lang.name === 'YAML') return yamlKeys(lines, lang);
  if (lang.name === 'JSON') return jsonKeys(lines, lang);
  if (lang.name === 'TOML' || (lang.name === 'Config' && !lower.endsWith('ignore'))) return sections(lines, lang);
  if (lang.name === 'SQL') return created(lines, lang);
  if (lang.name === 'Makefile') return targets(lines, lang);
  const sp = SPECS[lang.name === 'Java / Kotlin' && !/\.kts?$/.test(lower) ? 'Java' : lang.name];
  if (!sp) return [];
  return declarations(lines, lang, sp, /\.(h|hh|hpp|hxx)$/.test(lower));
}
