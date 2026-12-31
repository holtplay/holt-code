// A small line-based syntax highlighter: no grammar files, one generic scanner driven by a table per language.
// tokenizeLine() returns [end, kind, end, kind, ...] for one line plus the state to carry to the next line.

export const T_PLAIN = 0;
export const T_KEYWORD = 1;
export const T_STRING = 2;
export const T_COMMENT = 3;
export const T_NUMBER = 4;
export const T_TYPE = 5;
export const T_FUNCTION = 6;
export const T_CONSTANT = 7;
export const T_PUNCT = 8;
export const T_PROPERTY = 9;
export const T_HEADING = 10;
export const T_TAG = 11;

type Mode = 'code' | 'markup' | 'markdown' | 'data' | 'plain';

export interface Language {
  name: string;
  mode: Mode;
  line: string[];
  block: Array<[string, string]>;
  /** Quote characters that end on the same line. */
  quotes: string;
  /** Delimiters of strings that may run over several lines. */
  multi: string[];
  keywords: Set<string>;
  types: Set<string>;
  constants: Set<string>;
  /** `$name` / `@name` style sigils that colour the following word. */
  sigils: string;
  /** Words may contain `-` (CSS, shell options, Lisp). */
  dashWords: boolean;
}

function words(s: string): Set<string> {
  return new Set(s.split(' ').filter((w) => w.length > 0));
}

function lang(name: string, mode: Mode, o: Partial<Language> & { kw?: string; ty?: string; co?: string } = {}): Language {
  return {
    name,
    mode,
    line: o.line ?? [],
    block: o.block ?? [],
    quotes: o.quotes ?? '"\'',
    multi: o.multi ?? [],
    keywords: words(o.kw ?? ''),
    types: words(o.ty ?? ''),
    constants: words(o.co ?? 'true false null'),
    sigils: o.sigils ?? '',
    dashWords: o.dashWords ?? false,
  };
}

const C_BLOCK: Array<[string, string]> = [['/*', '*/']];

const JS_KW = 'as async await break case catch class const continue debugger declare default delete do else enum export extends finally for from function get if implements import in instanceof interface is keyof let namespace new of package private protected public readonly return satisfies set static super switch this throw try type typeof var void while with yield abstract override infer';
const JS = lang('TypeScript', 'code', {
  line: ['//'], block: C_BLOCK, quotes: '"\'', multi: ['`'], kw: JS_KW,
  ty: 'any bigint boolean never number object string symbol unknown undefined Array Map Set Promise Record Partial Readonly Date RegExp Error',
  co: 'true false null undefined NaN Infinity',
});

const LANGS: Record<string, Language> = {
  js: JS,
  json: lang('JSON', 'data', { line: ['//'], block: C_BLOCK, quotes: '"' }),
  py: lang('Python', 'code', {
    line: ['#'], multi: ['"""', "'''"],
    kw: 'and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield self cls',
    ty: 'int float str bool bytes list dict set tuple object type None',
    co: 'True False None',
  }),
  rs: lang('Rust', 'code', {
    line: ['//'], block: C_BLOCK, quotes: '"\'',
    kw: 'as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while macro_rules',
    ty: 'bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize String Vec Option Result Box Rc Arc',
    co: 'true false None Some Ok Err',
  }),
  go: lang('Go', 'code', {
    line: ['//'], block: C_BLOCK, quotes: '"\'', multi: ['`'],
    kw: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var',
    ty: 'bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any',
    co: 'true false nil iota',
  }),
  c: lang('C / C++', 'code', {
    line: ['//'], block: C_BLOCK,
    kw: 'alignas alignof auto break case catch class const constexpr const_cast continue decltype default delete do dynamic_cast else enum explicit export extern for friend goto if inline mutable namespace new noexcept operator private protected public register reinterpret_cast return sizeof static static_assert static_cast struct switch template this throw try typedef typeid typename union using virtual volatile while override final #include #define #if #ifdef #ifndef #else #elif #endif #pragma #import @interface @implementation @end @property @selector @autoreleasepool',
    ty: 'bool char double float int long short signed unsigned void size_t ssize_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t wchar_t id BOOL NSString NSObject',
    co: 'true false NULL nullptr nil YES NO',
  }),
  java: lang('Java / Kotlin', 'code', {
    line: ['//'], block: C_BLOCK, multi: ['"""'],
    kw: 'abstract assert break case catch class companion const continue data default do else enum extends final finally for fun if implements import in instanceof interface internal is lateinit native new object open override package private protected public return sealed static super suspend switch synchronized this throw throws try val var when while',
    ty: 'boolean byte char double float int long short void String Int Long Double Float Boolean Unit Any List Map Set',
    co: 'true false null',
  }),
  cs: lang('C#', 'code', {
    line: ['//'], block: C_BLOCK,
    kw: 'abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in interface internal is lock namespace new operator out override params partial private protected public readonly record ref return sealed set sizeof static struct switch this throw try typeof unchecked unsafe using var virtual void volatile where while yield',
    ty: 'bool byte char decimal double float int long object sbyte short string uint ulong ushort',
    co: 'true false null',
  }),
  swift: lang('Swift', 'code', {
    line: ['//'], block: C_BLOCK, quotes: '"', multi: ['"""'],
    kw: 'actor as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough fileprivate final for func guard if import in indirect init inout internal is lazy let mutating nonisolated open operator override private protocol public repeat rethrows return self Self some static struct subscript super switch throw throws try typealias var weak where while',
    ty: 'Any Bool Character Double Float Int Int32 Int64 String UInt Void Array Dictionary Set Optional',
    co: 'true false nil',
  }),
  rb: lang('Ruby', 'code', {
    line: ['#'],
    kw: 'alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo require require_relative rescue retry return self super then undef unless until when while yield attr_accessor attr_reader attr_writer',
    co: 'true false nil', sigils: '@$:',
  }),
  php: lang('PHP', 'code', {
    line: ['//', '#'], block: C_BLOCK,
    kw: 'abstract and as break case catch class clone const continue declare default do echo else elseif extends final finally fn for foreach function global if implements include instanceof interface match namespace new or private protected public readonly require return static switch throw trait try use var while yield',
    ty: 'array bool callable float int iterable mixed object string void',
    co: 'true false null', sigils: '$',
  }),
  sh: lang('Shell', 'code', {
    line: ['#'],
    kw: 'case do done elif else esac exit export fi for function if in local readonly return set shift then until while echo cd source alias unset',
    co: 'true false', sigils: '$', dashWords: true,
  }),
  sql: lang('SQL', 'code', {
    line: ['--'], block: C_BLOCK, quotes: "'\"",
    kw: 'add all alter and as asc begin between by case check column commit constraint create cross database default delete desc distinct drop else end exists foreign from full group having if in index inner insert into is join key left like limit not on or order outer primary references right rollback select set table then union unique update values view when where with ADD ALL ALTER AND AS ASC BEGIN BETWEEN BY CASE CHECK COLUMN COMMIT CONSTRAINT CREATE CROSS DATABASE DEFAULT DELETE DESC DISTINCT DROP ELSE END EXISTS FOREIGN FROM FULL GROUP HAVING IF IN INDEX INNER INSERT INTO IS JOIN KEY LEFT LIKE LIMIT NOT ON OR ORDER OUTER PRIMARY REFERENCES RIGHT ROLLBACK SELECT SET TABLE THEN UNION UNIQUE UPDATE VALUES VIEW WHEN WHERE WITH',
    ty: 'bigint boolean char date decimal float int integer numeric real smallint text time timestamp varchar BIGINT BOOLEAN CHAR DATE DECIMAL FLOAT INT INTEGER NUMERIC REAL SMALLINT TEXT TIME TIMESTAMP VARCHAR',
    co: 'true false null TRUE FALSE NULL',
  }),
  lua: lang('Lua', 'code', {
    line: ['--'],
    kw: 'and break do else elseif end for function goto if in local not or repeat return then until while',
    co: 'true false nil',
  }),
  wgsl: lang('WGSL / GLSL', 'code', {
    line: ['//'], block: C_BLOCK,
    kw: 'alias break case const continue continuing default discard else enable fn for if in inout let loop out override return struct switch uniform var varying attribute while precision highp mediump lowp layout #version #define #ifdef #endif',
    ty: 'bool f16 f32 i32 u32 vec2 vec3 vec4 vec2f vec3f vec4f mat2 mat3 mat4 mat2x2 mat3x3 mat4x4 mat4x4f sampler sampler2D texture_2d float int void array',
    co: 'true false',
  }),
  css: lang('CSS', 'code', { block: C_BLOCK, line: [], kw: '@media @import @supports @keyframes @font-face !important', sigils: '#.@', dashWords: true, co: '' }),
  scss: lang('SCSS', 'code', { block: C_BLOCK, line: ['//'], kw: '@media @import @use @mixin @include @if @else @each @for @function @return @extend !important', sigils: '#.@$', dashWords: true, co: '' }),
  yaml: lang('YAML', 'data', { line: ['#'], co: 'true false null yes no on off ~' }),
  toml: lang('TOML', 'data', { line: ['#'], multi: ['"""', "'''"], co: 'true false' }),
  ini: lang('Config', 'data', { line: ['#', ';'], co: 'true false yes no on off' }),
  html: lang('HTML', 'markup', { block: [['<!--', '-->']] }),
  md: lang('Markdown', 'markdown'),
  make: lang('Makefile', 'code', { line: ['#'], kw: 'ifeq ifneq ifdef ifndef else endif include define endef export .PHONY', sigils: '$', co: '' }),
  docker: lang('Dockerfile', 'code', { line: ['#'], kw: 'FROM RUN CMD LABEL EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD STOPSIGNAL HEALTHCHECK SHELL AS', sigils: '$', co: '' }),
  plain: lang('Text', 'plain'),
};

const BY_EXT: Record<string, string> = {
  ts: 'js', tsx: 'js', mts: 'js', cts: 'js', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js',
  json: 'json', jsonc: 'json', json5: 'json', map: 'json', lock: 'yaml',
  py: 'py', pyi: 'py', rs: 'rs', go: 'go',
  c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c', m: 'c', mm: 'c',
  java: 'java', kt: 'java', kts: 'java', scala: 'java', groovy: 'java', gradle: 'java', dart: 'java',
  cs: 'cs', swift: 'swift', rb: 'rb', php: 'php',
  sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh', env: 'sh',
  sql: 'sql', lua: 'lua', wgsl: 'wgsl', glsl: 'wgsl', vert: 'wgsl', frag: 'wgsl', metal: 'c',
  css: 'css', scss: 'scss', less: 'scss',
  yml: 'yaml', yaml: 'yaml', toml: 'toml', ini: 'ini', conf: 'ini', cfg: 'ini', properties: 'ini', editorconfig: 'ini',
  html: 'html', htm: 'html', xml: 'html', svg: 'html', vue: 'html', svelte: 'html', astro: 'html', plist: 'html',
  md: 'md', markdown: 'md', mdx: 'md', dl: 'yaml',
  mk: 'make',
};

const BY_NAME: Record<string, string> = {
  makefile: 'make', dockerfile: 'docker', gemfile: 'rb', rakefile: 'rb',
  '.gitignore': 'ini', '.npmrc': 'ini', '.zshrc': 'sh', '.bashrc': 'sh', '.profile': 'sh',
  'package-lock.json': 'json', 'bun.lock': 'json', 'cargo.lock': 'toml',
};

export function languageFor(fileName: string): Language {
  const lower = fileName.toLowerCase();
  const named = BY_NAME[lower];
  if (named) return LANGS[named];
  const dot = lower.lastIndexOf('.');
  if (dot >= 0) {
    const id = BY_EXT[lower.slice(dot + 1)];
    if (id) return LANGS[id];
  }
  return LANGS.plain;
}

function isWordStart(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
}
function isWord(c: number): boolean {
  return isWordStart(c) || (c >= 48 && c <= 57);
}
function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

/**
 * Past the backtick that ends the template whose text is at `from`; 0 when the line ends first.
 * A template inside `${ }` is part of it.
 */
function templateEnd(s: string, from: number): number {
  for (let k = from; k < s.length; k++) {
    const c = s.charCodeAt(k);
    if (c === 92) k++;
    else if (c === 96) return k + 1;
    else if (c === 36 && s.charCodeAt(k + 1) === 123) {
      let depth = 1;
      k += 2;
      for (; k < s.length && depth > 0; k++) {
        const d = s.charCodeAt(k);
        if (d === 123) depth++;
        else if (d === 125) depth--;
        else if (d === 34 || d === 39) k = scanQuoted(s, k + 1, d) - 1;
        else if (d === 47 && s.charCodeAt(k + 1) === 42) {
          const e = s.indexOf('*/', k + 2);
          if (e < 0) return 0;
          k = e + 1;
        } else if (d === 47 && s.charCodeAt(k + 1) === 47) return 0;
        else if (d === 47 && regexEnd(s, k) > 0) k = regexEnd(s, k) - 1;
        else if (d === 96) {
          const e = templateEnd(s, k + 1);
          if (e === 0) return 0;
          k = e - 1;
        }
      }
      if (depth > 0) return 0;
      k--;
    }
  }
  return 0;
}

const BEFORE_REGEX = words('return typeof case in of delete void throw new yield await else do');

/**
 * Where the regular expression that starts with the slash at `i` ends; 0 when the slash divides.
 * It starts one where a value may start: after an operator, an opening bracket or a word like `return`.
 */
function regexEnd(s: string, i: number): number {
  let p = i - 1;
  while (p >= 0 && (s.charCodeAt(p) === 32 || s.charCodeAt(p) === 9)) p--;
  if (p < 0) return 0;
  const before = s.charCodeAt(p);
  if (isWord(before)) {
    let b = p;
    while (b > 0 && isWord(s.charCodeAt(b - 1))) b--;
    if (!BEFORE_REGEX.has(s.slice(b, p + 1))) return 0;
  } else if (before === 33) {
    // `!/a/.test(s)` negates; in `a! / b` and `a[0]!! / b` the marks belong to what stands before them.
    let k = p - 1;
    while (k >= 0 && s.charCodeAt(k) === 33) k--;
    const c = k >= 0 ? s.charCodeAt(k) : 0;
    if (isWord(c) || c === 41 || c === 93) return 0;
  } else if ((before === 43 || before === 45) && s.charCodeAt(p - 1) === before) {
    return 0;   // i++ / n
  } else if ('(,=:[&|?{;+-*%~^'.indexOf(s[p]) < 0 && !(before === 62 && s.charCodeAt(p - 1) === 61)) return 0;
  let inClass = false;
  // A line of slashes that close nothing is not read to its end for each of them: the looking has an allowance,
  // a few times the length of the line, and when it is spent the slashes that remain divide.
  if (allowance <= 0) return 0;
  for (let k = i + 1; k < s.length; k++) {
    const c = s.charCodeAt(k);
    if (c === 92) k++;
    else if (c === 91) inClass = true;
    else if (c === 93) inClass = false;
    else if (c === 47 && !inClass) {
      if (k === i + 1) return 0;
      k++;
      while (k < s.length && isWord(s.charCodeAt(k))) k++;
      return k;
    }
  }
  allowance -= s.length - i;
  return 0;
}
/** How many more characters regexEnd may look through in vain on the line being read. */
let allowance = 0;

// State carried between lines: 0 normal, 1..n inside block comment n-1, 100+k inside multi-line string k,
// 200 inside a Markdown code fence, 300 inside an HTML tag.
const ST_MULTI = 100;
const ST_FENCE = 200;
const ST_TAG = 300;

/** Whether a line that ends in this state leaves a string or a comment open (a tag that is open is neither). */
export function leavesTextOpen(state: number): boolean {
  return state !== 0 && state !== ST_TAG;
}

export interface LineTokens {
  tokens: number[];
  state: number;
}

function scanQuoted(s: string, from: number, quote: number): number {
  let i = from;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (c === 92) { i += 2; continue; }
    i++;
    if (c === quote) break;
  }
  return Math.min(i, s.length);
}

function tokenizeMarkdown(s: string, state: number): LineTokens {
  const n = s.length;
  const trimmed = s.trimStart();
  if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
    return { tokens: [n, T_PUNCT], state: state === ST_FENCE ? 0 : ST_FENCE };
  }
  if (state === ST_FENCE) return { tokens: [n, T_STRING], state };
  if (trimmed.startsWith('#')) return { tokens: [n, T_HEADING], state: 0 };
  if (trimmed.startsWith('>')) return { tokens: [n, T_COMMENT], state: 0 };
  const out: number[] = [];
  let i = 0;
  let plainFrom = 0;
  const lead = n - trimmed.length;
  const bullet = /^([-*+]|\d+[.)])\s/.exec(trimmed);
  if (bullet) {
    i = lead + bullet[1].length;
    out.push(i, T_KEYWORD);
    plainFrom = i;
  }
  const flush = (to: number) => { if (to > plainFrom) out.push(to, T_PLAIN); };
  while (i < n) {
    const c = s.charCodeAt(i);
    if (c === 96) {
      const end = s.indexOf('`', i + 1);
      if (end > i) { flush(i); out.push(end + 1, T_STRING); i = plainFrom = end + 1; continue; }
    } else if (c === 42 && s.charCodeAt(i + 1) === 42) {
      const end = s.indexOf('**', i + 2);
      if (end > i) { flush(i); out.push(end + 2, T_CONSTANT); i = plainFrom = end + 2; continue; }
    } else if (c === 91) {
      const mid = s.indexOf('](', i + 1);
      const end = mid > i ? s.indexOf(')', mid + 2) : -1;
      if (end > mid) { flush(i); out.push(mid + 1, T_FUNCTION); out.push(end + 1, T_COMMENT); i = plainFrom = end + 1; continue; }
    }
    i++;
  }
  flush(n);
  return { tokens: out, state: 0 };
}

function tokenizeMarkup(s: string, state: number, lang: Language): LineTokens {
  const n = s.length;
  const out: number[] = [];
  let i = 0;
  if (state >= 1 && state < ST_MULTI) {
    const close = lang.block[state - 1][1];
    const end = s.indexOf(close);
    if (end < 0) return { tokens: [n, T_COMMENT], state };
    i = end + close.length;
    out.push(i, T_COMMENT);
    state = 0;
  }
  let inTag = state === ST_TAG;
  while (i < n) {
    if (!inTag) {
      const lt = s.indexOf('<', i);
      if (lt < 0) { out.push(n, T_PLAIN); i = n; break; }
      if (lt > i) out.push(lt, T_PLAIN);
      i = lt;
      if (s.startsWith('<!--', i)) {
        const end = s.indexOf('-->', i + 4);
        if (end < 0) { out.push(n, T_COMMENT); return { tokens: out, state: 1 }; }
        i = end + 3;
        out.push(i, T_COMMENT);
        continue;
      }
      let j = i + 1;
      if (s.charCodeAt(j) === 47 || s.charCodeAt(j) === 33 || s.charCodeAt(j) === 63) j++;
      out.push(j, T_PUNCT);
      const nameFrom = j;
      while (j < n && (isWord(s.charCodeAt(j)) || s.charCodeAt(j) === 45 || s.charCodeAt(j) === 58 || s.charCodeAt(j) === 46)) j++;
      if (j > nameFrom) out.push(j, T_TAG);
      i = j;
      inTag = true;
      continue;
    }
    const c = s.charCodeAt(i);
    if (c === 62) { out.push(i + 1, T_PUNCT); i++; inTag = false; continue; }
    if (c === 34 || c === 39) { const e = scanQuoted(s, i + 1, c); out.push(e, T_STRING); i = e; continue; }
    if (isWordStart(c) || c === 64 || c === 58) {
      let j = i + 1;
      while (j < n && (isWord(s.charCodeAt(j)) || s.charCodeAt(j) === 45 || s.charCodeAt(j) === 58 || s.charCodeAt(j) === 46)) j++;
      out.push(j, T_PROPERTY);
      i = j;
      continue;
    }
    out.push(i + 1, T_PUNCT);
    i++;
  }
  return { tokens: out, state: inTag ? ST_TAG : 0 };
}

/**
 * Lua's long bracket: `[[`, or with equals signs between, `[==[`. Its level (the number of signs) when one
 * opens at `i`, else -1. It ends at the closing bracket of the same level, on whatever line that is.
 */
function luaLong(s: string, i: number): number {
  if (s.charCodeAt(i) !== 91) return -1;
  let j = i + 1;
  while (s.charCodeAt(j) === 61) j++;
  return s.charCodeAt(j) === 91 && j - i - 1 < 90 ? j - i - 1 : -1;
}

export function tokenizeLine(s: string, state: number, lang: Language): LineTokens {
  const n = s.length;
  if (lang.mode === 'plain' || n > 20000) return { tokens: n > 0 ? [n, T_PLAIN] : [], state: 0 };
  if (lang.mode === 'markdown') return tokenizeMarkdown(s, state);
  if (lang.mode === 'markup') return tokenizeMarkup(s, state, lang);
  allowance = 4 * n + 4000;

  const out: number[] = [];
  let i = 0;

  // Finish what the previous line left open.
  const lua = lang.name === 'Lua';
  if (lua && state >= 1) {
    // A long string (ST_MULTI and its level) or a long comment (1 and its level).
    const text = state >= ST_MULTI;
    const close = ']' + '='.repeat(state - (text ? ST_MULTI : 1)) + ']';
    const end = s.indexOf(close);
    if (end < 0) return { tokens: n > 0 ? [n, text ? T_STRING : T_COMMENT] : [], state };
    i = end + close.length;
    out.push(i, text ? T_STRING : T_COMMENT);
    state = 0;
  } else if (state >= ST_MULTI && state < ST_FENCE) {
    const delim = lang.multi[state - ST_MULTI];
    const end = lang === JS ? templateEnd(s, 0) - 1 : s.indexOf(delim);
    if (end < 0) return { tokens: n > 0 ? [n, T_STRING] : [], state };
    i = end + delim.length;
    out.push(i, T_STRING);
    state = 0;
  } else if (state >= 1) {
    const close = lang.block[state - 1][1];
    const end = s.indexOf(close);
    if (end < 0) return { tokens: n > 0 ? [n, T_COMMENT] : [], state };
    i = end + close.length;
    out.push(i, T_COMMENT);
    state = 0;
  }

  const data = lang.mode === 'data';
  let sawKey = false;

  outer: while (i < n) {
    const c = s.charCodeAt(i);

    if (c === 32 || c === 9) {
      let j = i + 1;
      while (j < n && (s.charCodeAt(j) === 32 || s.charCodeAt(j) === 9)) j++;
      out.push(j, T_PLAIN);
      i = j;
      continue;
    }

    if (lua && (c === 91 || (c === 45 && s.charCodeAt(i + 1) === 45))) {
      const from = c === 91 ? i : i + 2;
      const level = luaLong(s, from);
      if (level >= 0) {
        const close = ']' + '='.repeat(level) + ']';
        const end = s.indexOf(close, from + level + 2);
        if (end < 0) { out.push(n, c === 91 ? T_STRING : T_COMMENT); return { tokens: out, state: (c === 91 ? ST_MULTI : 1) + level }; }
        i = end + close.length;
        out.push(i, c === 91 ? T_STRING : T_COMMENT);
        continue;
      }
    }

    for (const lc of lang.line) {
      if (s.startsWith(lc, i)) {
        // "#" and ";" only start a comment at the start of a word, "--" and "//" anywhere.
        if (lc.length === 1 && i > 0 && isWord(s.charCodeAt(i - 1))) continue;
        out.push(n, T_COMMENT);
        i = n;
        break outer;
      }
    }
    for (let b = 0; b < lang.block.length; b++) {
      const open = lang.block[b][0];
      if (s.startsWith(open, i)) {
        const close = lang.block[b][1];
        const end = s.indexOf(close, i + open.length);
        if (end < 0) { out.push(n, T_COMMENT); return { tokens: out, state: b + 1 }; }
        i = end + close.length;
        out.push(i, T_COMMENT);
        continue outer;
      }
    }
    for (let m = 0; m < lang.multi.length; m++) {
      const delim = lang.multi[m];
      if (s.startsWith(delim, i)) {
        let end = i + delim.length;
        if (lang === JS) end = templateEnd(s, end) - 1;
        else for (;;) {
          end = s.indexOf(delim, end);
          if (end < 0 || delim.length > 1 || s.charCodeAt(end - 1) !== 92) break;
          end++;
        }
        if (end < 0) { out.push(n, T_STRING); return { tokens: out, state: ST_MULTI + m }; }
        i = end + delim.length;
        out.push(i, T_STRING);
        continue outer;
      }
    }

    if ((c === 34 || c === 39) && lang.quotes.indexOf(String.fromCharCode(c)) >= 0) {
      // A lone apostrophe in Rust lifetimes ('a) or prose is not a string.
      const wide = s.charCodeAt(i + 1) >= 0xd800 && s.charCodeAt(i + 1) < 0xdc00 ? 1 : 0;   // a character of two units
      if (c === 39 && lang.name === 'Rust' && s.charCodeAt(i + 2 + wide) !== 39 && s.charCodeAt(i + 1) !== 92) {
        out.push(i + 1, T_PUNCT);
        i++;
        continue;
      }
      const e = scanQuoted(s, i + 1, c);
      let kind = T_STRING;
      if (data && !sawKey) {
        let j = e;
        while (j < n && s.charCodeAt(j) === 32) j++;
        if (s.charCodeAt(j) === 58 || s.charCodeAt(j) === 61) kind = T_PROPERTY;
      }
      out.push(e, kind);
      i = e;
      continue;
    }

    if (c === 47 && lang === JS) {
      const e = regexEnd(s, i);
      if (e > 0) {
        out.push(e, T_STRING);
        i = e;
        continue;
      }
    }

    if (isDigit(c) || (c === 46 && isDigit(s.charCodeAt(i + 1)))) {
      let j = i + 1;
      while (j < n) {
        const d = s.charCodeAt(j);
        if (isWord(d) || d === 46) { j++; continue; }
        if ((d === 43 || d === 45) && (s.charCodeAt(j - 1) | 32) === 101 && s.charCodeAt(i + 1) !== 120) { j++; continue; }
        break;
      }
      out.push(j, T_NUMBER);
      i = j;
      continue;
    }

    const sigil = lang.sigils.indexOf(String.fromCharCode(c)) >= 0;
    if (isWordStart(c) || sigil || ((c === 35 || c === 64 || c === 33) && isWordStart(s.charCodeAt(i + 1)))) {
      let j = i + 1;
      while (j < n) {
        const d = s.charCodeAt(j);
        if (isWord(d) || (lang.dashWords && d === 45) || (d === 63 && lang.name === 'Ruby')) j++;
        else break;
      }
      const w = s.slice(i, j);
      let kind = T_PLAIN;
      if (lang.keywords.has(w)) kind = T_KEYWORD;
      else if (lang.constants.has(w)) kind = T_CONSTANT;
      else if (lang.types.has(w)) kind = T_TYPE;
      else if (sigil) kind = T_PROPERTY;
      else if (data) {
        let k = j;
        while (k < n && s.charCodeAt(k) === 32) k++;
        const next = s.charCodeAt(k);
        if (!sawKey && (next === 58 || next === 61)) { kind = T_PROPERTY; }
        else kind = T_STRING;
      } else {
        let k = j;
        while (k < n && s.charCodeAt(k) === 32) k++;
        const next = s.charCodeAt(k);
        if (next === 40) kind = T_FUNCTION;
        else if (c >= 65 && c <= 90 && j - i > 1) kind = T_TYPE;
        else if (next === 58 && lang.dashWords) kind = T_PROPERTY;
        else if (i > 0 && s.charCodeAt(i - 1) === 46) kind = T_PROPERTY;
      }
      out.push(j, kind);
      i = j;
      continue;
    }

    if (data && (c === 58 || c === 61)) sawKey = true;
    if (data && c === 91 && i === 0) {
      // [section] in TOML / INI
      const e = s.indexOf(']');
      if (e > 0) { out.push(e + 1, T_HEADING); i = e + 1; continue; }
    }
    out.push(i + 1, T_PUNCT);
    i++;
  }
  return { tokens: out, state: 0 };
}
