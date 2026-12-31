// Markdown as a page: the lines of a file are read into blocks (headings, paragraphs, lists, code, tables), and the
// blocks are set at a width into runs of text and boxes, each at its place. Nothing here draws: the app does, with
// the fonts and colours it has. Every run remembers the line and column it came from, so that find and the place
// in the file mean the same thing on the page as in the source.

export interface Span {
  text: string;
  bold: boolean;
  italic: boolean;
  code: boolean;
  strike: boolean;
  /** Where a press goes: an address or a path; '' for plain text. */
  link: string;
  /** The source line and column of the first character; col is -1 when the text is not the source's own. */
  line: number;
  col: number;
  /** For the description of a picture: where the picture is, which picture of the text it is (0: none), and how wide it was asked to be in points (0: as it is). */
  image: string;
  pic: number;
  picW: number;
}

export interface Block {
  kind: 'heading' | 'para' | 'item' | 'code' | 'rule' | 'table';
  /** First source line. */
  line: number;
  /** How many quotes it is inside, and how many lists. */
  quote: number;
  depth: number;
  spans: Span[];
  /** heading: 1 to 6. */
  level: number;
  /** item: what stands before it ('•', '1.'), and a check box: -1 none, 0 open, 1 done. */
  marker: string;
  task: number;
  /** code: the language named after the fence, the lines, the line the first is on and the column each starts at. */
  lang: string;
  code: string[];
  codeLine: number;
  codeCols: number[];
  /** table: cells by row (the first row is the head), and each column's side: 0 left, 1 centre, 2 right. */
  rows: Span[][][];
  align: number[];
}

function block(kind: Block['kind'], line: number, quote: number, depth: number): Block {
  return { kind, line, quote, depth, spans: [], level: 0, marker: '', task: -1, lang: '', code: [], codeLine: line, codeCols: [], rows: [], align: [] };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', mdash: '—', ndash: '–', hellip: '…', rarr: '→', larr: '←' };

interface Style { bold: boolean; italic: boolean; strike: boolean; link: string; image: string; pic: number; picW: number }

/** A piece of a paragraph: its text and where each of its lines starts in the file. */
interface Source {
  text: string;
  /** For each line of text: its offset in text, its line in the file, and the column of its first character. */
  starts: number[];
  lines: number[];
  cols: number[];
}

/** Whether the character at an index is a letter or a digit of any script. */
function isWordChar(s: string, i: number): boolean {
  if (i < 0 || i >= s.length) return false;
  const c = s.charCodeAt(i);
  if (c < 128) return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  return /[\p{L}\p{N}]/u.test(String.fromCodePoint(s.codePointAt(i)!));
}
/** Whether a letter is of a script written with spaces between words (not Thai, Khmer, Chinese and the like). */
function alphabetic(c: number): boolean {
  return c < 0x0e00 || (c >= 0x1e00 && c < 0x2000);
}
function isPunct(ch: string | undefined): boolean {
  return ch !== undefined && /[!-\/:-@\[-`{-~\u3000-\u303f\uff00-\uff0f\uff1a-\uff20\u2010-\u2027]/.test(ch);
}
function isSpace(ch: string | undefined): boolean {
  return ch === undefined || ch === ' ' || ch === '\n' || ch === '\t';
}

/** How far a mark looks for the one that closes it. Marks further apart than this are text; it also bounds the work on a file that is not prose. */
const REACH = 4000;
/** The tags of HTML that are dropped from the page; anything else in angle brackets is text (Map<string, number>). */
const TAGS = new Set('a abbr b blockquote br center code dd del details div dl dt em h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p picture pre q s samp small source span strike strong sub summary sup table tbody td tfoot th thead tr tt u ul var video'.split(' '));

/** The inline marks of a stretch of text: emphasis, code, links, pictures (shown by their description). */
export function inline(src: Source, refs: Map<string, string>): Span[] {
  const out: Span[] = [];
  const s = src.text;
  let part = 0;   // which line of the source `i` is in
  const where = (i: number): [number, number] => {
    while (part + 1 < src.starts.length && src.starts[part + 1] <= i) part++;
    while (part > 0 && src.starts[part] > i) part--;
    return [src.lines[part], src.cols[part] < 0 ? -1 : src.cols[part] + i - src.starts[part]];
  };
  const push = (text: string, at: number, st: Style, code = false, own = true): void => {
    if (!text) return;
    const [line, col] = at >= 0 ? where(at) : [-1, -1];
    const last = out[out.length - 1];
    if (last && own && !code && !last.code && last.col >= 0 && last.line === line && last.col + last.text.length === col &&
        last.bold === st.bold && last.italic === st.italic && last.strike === st.strike && last.link === st.link && last.pic === st.pic) {
      last.text += text;
      return;
    }
    out.push({ text, bold: st.bold, italic: st.italic, code, strike: st.strike, link: st.link, line, col: own && col >= 0 ? col : -1, image: st.image, pic: st.pic, picW: st.picW });
  };

  let pics = 0;   // pictures met so far: each is told from the one before it by its number
  // How far long addresses may still be followed: a text of nothing but unclosed ones is read once, not once each.
  let spare = s.length * 2;

  // The code spans of the text, as [start, end) pairs in order: a run of backticks and the next run as long.
  const codeAt: number[] = [];
  {
    const runs: number[] = [];   // [position, length] of every run of backticks
    for (let i = 0; i < s.length; i++) {
      if (s.charCodeAt(i) !== 96) continue;
      let len = 1;
      while (s.charCodeAt(i + len) === 96) len++;
      runs.push(i, len);
      i += len - 1;
    }
    for (let r = 0; r < runs.length; r += 2) {
      for (let q = r + 2; q < runs.length && runs[q] < runs[r] + REACH; q += 2) {
        if (runs[q + 1] !== runs[r + 1]) continue;
        codeAt.push(runs[r], runs[q] + runs[q + 1]);
        r = q;
        break;
      }
    }
  }

  /** The end of a run of `ch` of length n that closes one opened at `from`; -1 when there is none. */
  const closer = (ch: string, n: number, from: number, end: number): number => {
    const mark = ch.repeat(n);
    end = Math.min(end, from + REACH);
    // Whether j is inside a code span that starts after `from`.
    const inCode = (j: number): boolean => {
      let lo = 0, hi = codeAt.length >> 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (codeAt[mid * 2] < j) lo = mid + 1; else hi = mid; }
      return lo > 0 && codeAt[(lo - 1) * 2] >= from && codeAt[(lo - 1) * 2 + 1] > j;
    };
    for (let j = s.indexOf(mark, from); j >= 0 && j < end; j = s.indexOf(mark, j + 1)) {
      if (inCode(j)) continue;
      if (s[j - 1] === '\\') continue;
      if (s[j - 1] === ' ' || s[j - 1] === '\n') continue;          // a closer hugs the text before it
      if (ch === '_' && isWordChar(s, j + n)) continue;             // snake_case is not emphasis
      if (n === 1 && (s[j + 1] === ch || s[j - 1] === ch)) { j += 1; continue; }
      return j;
    }
    return -1;
  };

  const walk = (from: number, end: number, st: Style): void => {
    let i = from, plain = from;
    const flush = (to: number): void => {
      // Plain text goes out a line at a time, so that every span lies within one line of the file.
      let a = plain;
      while (a < to) {
        let b = s.indexOf('\n', a);
        if (b < 0 || b >= to) b = to;
        // The end of a line is a space, or a break when the line ends in two spaces or a backslash (which is not shown).
        const slash = b < to && b > a && s[b - 1] === '\\';
        const hard = b < to && (slash || (b >= 2 && s[b - 1] === ' ' && s[b - 2] === ' '));
        let stop = slash ? b - 1 : b;
        if (hard) while (stop > a && s[stop - 1] === ' ') stop--;
        push(s.slice(a, stop), a, st);
        if (b < to) {
          push(hard ? '\n' : ' ', -1, st, false, false);
          b++;
        }
        a = b;
      }
      plain = to;
    };
    while (i < end) {
      const c = s[i];
      if (c === '\\' && i + 1 < end && /[!-\/:-@\[-`{-~]/.test(s[i + 1])) {
        flush(i);
        push(s[i + 1], i + 1, st);
        i += 2; plain = i;
        continue;
      }
      if (c === '`') {
        let n = 1;
        while (s[i + n] === '`') n++;
        const mark = '`'.repeat(n);
        let j = s.indexOf(mark, i + n);
        while (j >= 0 && s[j + n] === '`') { while (s[j + n] === '`') j++; j = s.indexOf(mark, j + n); }
        if (j >= 0 && j < end) {
          flush(i);
          let body = s.slice(i + n, j).replace(/\n/g, ' ');
          let at = i + n;
          if (body.length > 2 && body[0] === ' ' && body[body.length - 1] === ' ') { body = body.slice(1, -1); at++; }
          push(body, at, st, true, !s.slice(i + n, j).includes('\n'));
          i = j + n; plain = i;
          continue;
        }
        i += n;
        continue;
      }
      if (c === '<') {
        const close = s.indexOf('>', i);
        if (close > i && close < end) {
          const body = s.slice(i + 1, close);
          if (/^(https?:\/\/|mailto:)\S+$/.test(body)) {
            flush(i);
            push(body, i + 1, { ...st, link: body });
            i = close + 1; plain = i;
            continue;
          }
          if (body.startsWith('!--')) {
            const stop = s.indexOf('-->', i);
            flush(i);
            i = stop >= 0 && stop < end ? stop + 3 : end; plain = i;
            continue;
          }
          const tag = /^\/?([a-zA-Z][a-zA-Z0-9]*)(\s[^>]*)?\/?$/.exec(body);
          if (tag && TAGS.has(tag[1].toLowerCase())) {
            // The page has no HTML: a tag goes, a line break breaks, a picture leaves its description.
            flush(i);
            const name = tag[1].toLowerCase();
            if (name === 'br') push('\n', -1, st, false, false);
            else if (name === 'img') {
              const alt = /\balt\s*=\s*"([^"]*)"/.exec(body) || /\balt\s*=\s*'([^']*)'/.exec(body);
              const to = /\bsrc\s*=\s*"([^"]*)"/.exec(body) || /\bsrc\s*=\s*'([^']*)'/.exec(body);
              const wide = /\bwidth\s*=\s*["']?(\d{1,5})(?:px)?["']?(?:\s|\/|$)/.exec(body);
              // The description stands for the picture where it cannot be shown; with none, its name does.
              const says = alt && alt[1] ? alt[1] : to ? to[1].replace(/[?#].*$/, '').split('/').pop() || '' : '';
              if (says) push(says, -1, { ...st, link: st.link || (to ? to[1] : ''), image: to ? to[1] : '', pic: to ? ++pics : 0, picW: wide ? Number(wide[1]) : 0 }, false, false);
            }
            i = close + 1; plain = i;
            continue;
          }
        }
      }
      if (c === '&') {
        const m = /^&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/.exec(s.slice(i, i + 12));
        if (m) {
          let ch = '';
          if (m[1][0] === '#') {
            const cp = m[1][1] === 'x' || m[1][1] === 'X' ? parseInt(m[1].slice(2), 16) : parseInt(m[1].slice(1), 10);
            if (cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp < 0xe000)) ch = String.fromCodePoint(cp);
          } else ch = ENTITIES[m[1]] ?? '';
          if (ch) {
            flush(i);
            push(ch, i, st, false, false);
            i += m[0].length; plain = i;
            continue;
          }
        }
      }
      if (c === '[' || (c === '!' && s[i + 1] === '[')) {
        const open = c === '!' ? i + 1 : i;
        // The matching bracket, counting the ones inside.
        let depth = 0, close = -1;
        for (let j = open, stop = Math.min(end, open + REACH); j < stop; j++) {
          if (s[j] === '\\') { j++; continue; }
          if (s[j] === '[') depth++;
          else if (s[j] === ']' && --depth === 0) { close = j; break; }
        }
        if (close > open) {
          let to = '', after = close + 1;
          if (s[after] === '(') {
            let paren = 0, stop = -1;
            // As far as marks reach; an address longer than that (a picture written into the file) to its end.
            let j = after, far = Math.min(end, after + REACH);
            for (; j < far; j++) {
              if (s[j] === '(') paren++;
              else if (s[j] === ')' && --paren === 0) { stop = j; break; }
            }
            if (stop < 0 && far < end && spare > 0 && /^[ <]*data:/.test(s.slice(after + 1, after + 12))) {
              const shut = s.indexOf(')', far);
              const farther = shut < 0 ? end : Math.min(end, shut + 1);
              spare -= farther - far;
              for (; j < farther; j++) {
                if (s[j] === '(') paren++;
                else if (s[j] === ')' && --paren === 0) { stop = j; break; }
              }
            }
            if (stop > 0) {
              const raw = s.slice(after + 1, stop).trim();
              to = raw.startsWith('<') ? raw.replace(/^<([^>]*)>.*$/s, '$1') : raw.replace(/\s+["'(].*$/s, '');
              // An address has no spaces unless it is written in angle brackets: fn[0](a, b) is not a link.
              after = !raw.startsWith('<') && /\s/.test(to) ? -1 : stop + 1;
            } else after = -1;
          } else if (s[after] === '[') {
            const stop = s.indexOf(']', after);
            const name = stop > 0 ? s.slice(after + 1, stop) || s.slice(open + 1, close) : '';
            to = refs.get(name.toLowerCase().replace(/\s+/g, ' ')) ?? '';
            after = to && stop < end ? stop + 1 : -1;
          } else {
            to = refs.get(s.slice(open + 1, close).toLowerCase().replace(/\s+/g, ' ')) ?? '';
            if (!to) after = -1;
          }
          if (after > 0) {
            flush(i);
            const before = out.length;
            // A picture inside a link (a badge) leads where the link leads.
            // (A picture named inside the description of another is part of that description.)
            const inside: Style = c !== '!' ? { ...st, link: to || st.link } : st.pic > 0 ? st : { ...st, link: st.link || to, image: to, pic: ++pics };
            walk(open + 1, close, inside);
            // A picture with no description still shows that it is there.
            if (c === '!' && out.length === before) push(to.split('/').pop() || to, -1, inside, false, false);
            i = after; plain = i;
            continue;
          }
        }
      }
      if (c === 'h' && (s.startsWith('https://', i) || s.startsWith('http://', i)) && !st.link && !isWordChar(s, i - 1)) {
        let j = i, opened = 0;
        while (j < end && !/[\s<>]/.test(s[j])) { if (s[j] === '(') opened++; j++; }
        // Punctuation at the end belongs to the sentence; a bracket does only when the address did not open it.
        for (; j > i; j--) {
          const last = s[j - 1];
          if (last === ')' && opened > 0) { let shut = 0; for (let k = i; k < j; k++) if (s[k] === ')') shut++; if (shut <= opened) break; }
          if (!/[.,;:!?)\]'"*_]/.test(last)) break;
        }
        flush(i);
        push(s.slice(i, j), i, { ...st, link: s.slice(i, j) });
        i = j; plain = i;
        continue;
      }
      if (c === '*' || c === '_' || c === '~') {
        let n = 1;
        while (s[i + n] === c) n++;
        const next = s[i + n], before = i > 0 ? s[i - 1] : undefined;
        // A mark opens when text follows it; before punctuation, only when it does not hang on a word (find*, x).
        // (A word of an alphabet, that is: Chinese has no spaces to set a mark apart, 这是**「引号」**文字, ①**#1**.)
        const hangs = isPunct(next) && isWordChar(s, i - 1) && alphabetic(before!.charCodeAt(0));
        const opens = !isSpace(next) && !hangs && !(c === '_' && isWordChar(s, i - 1));
        if (opens && (c !== '~' || n === 2)) {
          const use = c === '~' ? 2 : n >= 3 ? 3 : n;
          const j = closer(c, use, i + n, end);
          if (j > 0) {
            flush(i);
            const inner: Style = { ...st };
            if (c === '~') inner.strike = true;
            else {
              if (use !== 1) inner.bold = true;
              if (use !== 2) inner.italic = true;
            }
            walk(i + use, j, inner);
            i = j + use; plain = i;
            continue;
          }
        }
        i += n;
        continue;
      }
      i++;
    }
    flush(end);
  };
  walk(0, s.length, { bold: false, italic: false, strike: false, link: '', image: '', pic: 0, picW: 0 });
  // No space at either end, none doubled.
  while (out.length && out[0].text.trim() === '' && !out[0].code) out.shift();
  while (out.length && out[out.length - 1].text.trim() === '' && !out[out.length - 1].code) out.pop();
  return out;
}

const RULE = /^ {0,3}([-*_])( *\1){2,} *$/;
const FENCE = /^( *)(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const FRONT = /^([^\s#>|*`-][^\n]*?:(\s|$)|#)/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const TABLE_RULE = /^ *\|?( *:?-+:? *\|)* *:?-+:? *\|? *$/;
const REF = /^ {0,3}\[([^\]]+)\]:\s*<?(\S+?)>?(\s+["'(].*)?\s*$/;

function cells(line: string): { text: string; col: number }[] {
  const out: { text: string; col: number }[] = [];
  let i = 0;
  while (line[i] === ' ') i++;
  if (line[i] === '|') i++;
  let from = i, tick = false;
  for (; i <= line.length; i++) {
    const c = line[i];
    if (c === '\\') { i++; continue; }
    if (c === '`') tick = !tick;
    if (i === line.length || (c === '|' && !tick)) {
      const raw = line.slice(from, i);
      if (i < line.length || raw.trim() !== '') {
        const lead = raw.length - raw.trimStart().length;
        out.push({ text: raw.trim().replace(/\\\|/g, '|'), col: raw.includes('\\|') ? -1 : from + lead });
      }
      from = i + 1;
    }
  }
  return out;
}

/** The blocks of a Markdown file. */
export function parse(lines: string[]): Block[] {
  const out: Block[] = [];
  const refs = new Map<string, string>();
  let inFence = '', fenceIn = 0;
  for (const l of lines) {
    const f = FENCE.exec(l.replace(/\t/g, '    ').replace(/^( {0,3}> ?)+/, ''));
    if (f && (inFence ? f[1].length <= fenceIn + 3 : f[1].length < 12)) {
      if (!inFence) { inFence = f[2][0]; fenceIn = f[1].length; }
      else if (f[2][0] === inFence && !f[3]) inFence = '';
      continue;
    }
    if (inFence) continue;
    const m = REF.exec(l);
    if (m) refs.set(m[1].toLowerCase().replace(/\s+/g, ' '), m[2]);
  }

  // What is being gathered: the lines of a paragraph (or of an item, a heading), with where each starts.
  let open: Block | null = null;
  let src: Source = { text: '', starts: [], lines: [], cols: [] };
  const close = (): void => {
    if (open) {
      open.spans = inline(src, refs);
      if (open.spans.length > 0 || open.kind === 'item') out.push(open);
    }
    open = null;
    src = { text: '', starts: [], lines: [], cols: [] };
  };
  const add = (text: string, line: number, col: number): void => {
    if (src.text) src.text += '\n';
    src.starts.push(src.text.length);
    src.lines.push(line);
    src.cols.push(col);
    src.text += text;
  };

  /** The lists that are open: the column their text starts at, innermost last. */
  let lists: number[] = [];
  let comment = false;

  for (let n = 0; n < lines.length; n++) {
    let line = lines[n];
    let col = 0;
    // A line with tabs is read with each as four spaces; its columns are then not the file's, and are not kept.
    const tabbed = line.includes('\t');
    if (tabbed) line = line.replace(/\t/g, '    ');
    // What stands after the last tab is the same text, further left in the file by what the tabs were widened.
    const widened = tabbed ? line.length - lines[n].length : 0;
    const lastTab = tabbed ? lines[n].lastIndexOf('\t') : -1;
    const colOf = (c: number): number => (!tabbed ? c : c - widened > lastTab ? c - widened : -1);
    // Quote marks come off the front; what is left is read as if it stood alone.
    let quote = 0, quoteIndent = 0;
    // The first mark may be indented as far as the text of the list it is in.
    const firstMark = lists.length ? lists[lists.length - 1] + 3 : 3;
    /** A later line of the same quote with its marks off: the text, where it starts, and how many marks it had. */
    const unquote = (text: string): [string, number, number] => {
      let base = 0, quoted = 0;
      for (let q = 0; q < quote; q++) {
        const m = /^( *)> ?/.exec(text);
        if (!m || m[1].length > (q === 0 ? firstMark : 3)) break;
        text = text.slice(m[0].length); base += m[0].length; quoted++;
      }
      return [text, base, quoted];
    };
    for (;;) {
      const m = /^( *)> ?/.exec(line.slice(col));
      if (!m || m[1].length > (quote === 0 ? firstMark : 3)) break;
      if (quote === 0) quoteIndent = m[1].length;
      col += m[0].length;
      quote++;
    }
    let rest = line.slice(col);

    if (comment) {
      const stop = rest.indexOf('-->');
      if (stop < 0) continue;
      comment = false;
      col += stop + 3;
      rest = line.slice(col);
    }
    if (/^ *<!--/.test(rest) && !rest.includes('-->')) {
      close();
      comment = true;
      continue;
    }

    if (rest.trim() === '') {
      close();
      continue;
    }
    if (open && quote < open.quote && open.kind !== 'para') close();
    if (open && quote > open.quote) close();   // a quote starts under a paragraph

    // Front matter: the first lines, between two rules, are data. Shown as they are.
    if (n === 0 && rest === '---' && quote === 0 && lines.length > 1 && FRONT.test(lines[1])) {
      let stop = -1, keys = 0;
      for (let k = 1; k < lines.length && k < 400; k++) {
        if (/^(---|\.\.\.)\s*$/.test(lines[k])) { if (keys > 0) stop = k; break; }
        if (lines[k][0] !== '#' && FRONT.test(lines[k])) keys++;
        // What starts it, and what stands after an empty line, is data: a key, a comment, a list entry, an indented value.
        if ((k === 1 || lines[k - 1].trim() === '') && lines[k].trim() !== '' && !FRONT.test(lines[k]) && !/^(\s|- |[\]}])/.test(lines[k])) break;
      }
      if (stop > 1) {
        const b = block('code', 0, 0, 0);
        b.lang = 'yaml';
        b.codeLine = 1;
        for (let k = 1; k < stop; k++) { b.code.push(lines[k]); b.codeCols.push(0); }
        out.push(b);
        n = stop;
        continue;
      }
    }

    const fence = FENCE.exec(rest);
    // A fence may be indented as far as the text of the list it is in.
    if (fence && fence[1].length <= (lists.length ? lists[lists.length - 1] + 3 : 3)) {
      close();
      let depth = 0;
      for (const at of lists) if (fence[1].length + quoteIndent >= at - 1) depth++;
      const b = block('code', n, quote, depth);
      if (!b.depth) lists = [];
      b.lang = fence[3].toLowerCase();
      const indent = fence[1].length;
      const mark = fence[2];
      b.codeLine = n + 1;
      for (n++; n < lines.length; n++) {
        let [body, base, quoted] = unquote(lines[n]);
        if (quoted < quote) { n--; break; }   // the quote ended, and the code with it
        // Tabs that indent the line count as four spaces each, as they did for the line that opened the code.
        let lead = 0;
        while (body[lead] === ' ' || body[lead] === '\t') lead++;
        const wide = body.slice(0, lead).replace(/\t/g, '    ') + body.slice(lead);
        const end = /^( *)(`{3,}|~{3,}) *$/.exec(wide);
        if (end && end[1].length <= indent + 3 && end[2][0] === mark[0] && end[2].length >= mark.length) break;
        // Code that is not indented keeps its tabs and its columns; only an indent to take off needs them widened.
        const tabs = indent > 0 && wide !== body;
        if (tabs) body = wide;
        let cut = 0;
        while (cut < indent && body[cut] === ' ') cut++;
        b.code.push(body.slice(cut));
        b.codeCols.push(tabs ? -1 : base + cut);
      }
      out.push(b);
      continue;
    }

    const head = HEADING.exec(rest);
    if (head) {
      close();
      lists = [];
      open = block('heading', n, quote, 0);
      open.level = head[1].length;
      const text = head[2] ?? '';
      add(text, n, colOf(col + rest.indexOf(text, head[1].length)));
      close();
      continue;
    }
    // A line of = or - under a paragraph makes it a heading.
    if (open && open.kind === 'para' && /^ {0,3}(=+|-{2,}) *$/.test(rest) && quote === open.quote) {
      open.kind = 'heading';
      open.level = rest.trim()[0] === '=' ? 1 : 2;
      close();
      continue;
    }
    if (RULE.test(rest)) {
      close();
      lists = [];
      out.push(block('rule', n, quote, 0));
      continue;
    }

    const item = ITEM.exec(rest);
    // In the middle of a paragraph only a bullet with text, or the number 1, starts a list: "in\n2011. It" does not.
    // A marker with nothing after it starts a list only where nothing is open. Where a paragraph outside any list is
    // open, or the line would start a list inside the item that is open, a number other than 1 is a number.
    const itemIndent = item ? item[1].length + quoteIndent : 0;
    const inner = !!open && ((open.kind === 'para' && open.depth === 0) || (lists.length > 0 && itemIndent >= lists[lists.length - 1] - 1));
    const numbered = item ? /\d/.test(item[2]) : false;
    // Out at the markers of the list, any marker is its next item; an empty one only after an item of the same kind.
    const starts = !open ? true
      : inner ? item !== null && item[4] !== '' && (!numbered || /^1[.)]$/.test(item[2]))
      : item !== null && (item[4] !== '' || (open.kind === 'item' && numbered === (open.marker !== '•')));
    if (item && starts) {
      const indent = itemIndent;
      // Deeper than the innermost list's text: a list inside it. Otherwise back out to the list it lines up with.
      while (lists.length > 0 && indent < lists[lists.length - 1] - 1 && !(lists.length === 1 && indent < 4)) lists.pop();
      if (lists.length > 0 && indent < lists[lists.length - 1]) lists.pop();
      const at = indent + item[2].length + Math.min(item[3].length, 4);
      if (lists.length > 0 || indent < 4 || open) {
        close();
        lists.push(at);
        open = block('item', n, quote, lists.length);
        open.marker = /\d/.test(item[2]) ? item[2].replace(')', '.') : '•';
        let text = item[4];
        let textCol = col + item[0].length - item[4].length;
        const task = /^\[([ xX])\]\s+/.exec(text);
        if (task) {
          open.task = task[1] === ' ' ? 0 : 1;
          text = text.slice(task[0].length);
          textCol += task[0].length;
        }
        add(text, n, colOf(textCol));
        continue;
      }
    }

    // A table: a row, then a row of dashes with as many columns.
    if (rest.includes('|') && n + 1 < lines.length) {
      const rule = unquote(lines[n + 1])[0];
      if (TABLE_RULE.test(rule) && rule.includes('-') && rule.includes('|') && cells(rule).length === cells(rest).length) {
        close();   // a table may follow a line of text directly
        const tableLead = rest.length - rest.trimStart().length + quoteIndent;
        while (lists.length > 0 && tableLead < lists[lists.length - 1] - 1) lists.pop();
        const b = block('table', n, quote, lists.length);
        b.align = cells(rule).map((c) => (c.text.startsWith(':') && c.text.endsWith(':') ? 1 : c.text.endsWith(':') ? 2 : 0));
        const row = (text: string, at: number, base: number): Span[][] => {
          const r = cells(text).map((c) => inline({ text: c.text, starts: [0], lines: [at], cols: [c.col < 0 || base < 0 || lines[at].includes('\t') ? -1 : base + c.col] }, refs));
          while (r.length < b.align.length) r.push([]);
          return r.slice(0, b.align.length);
        };
        b.rows.push(row(rest, n, col));
        for (n += 2; n < lines.length; n++) {
          const [body, base] = unquote(lines[n]);
          if (body.trim() === '' || !body.includes('|')) break;
          b.rows.push(row(body, n, base));
        }
        n--;
        out.push(b);
        continue;
      }
    }

    if (REF.test(rest) && !open) continue;

    const lead = rest.length - rest.trimStart().length;
    const depthLead = lead + quoteIndent;   // a quote inside an item stands as deep as its mark
    if (open) {
      // More of the paragraph or item that is open.
      add(rest.trimStart(), n, colOf(col + lead));
      continue;
    }
    // Text that lines up under an item belongs to its list; anything else ends the lists.
    while (lists.length > 0 && depthLead < lists[lists.length - 1] - 1) lists.pop();
    if (lists.length === 0 && lead >= 4) {
      // Indented code.
      const b = block('code', n, quote, 0);
      for (; n < lines.length; n++) {
        let [body, base] = unquote(lines[n]);
        const tabbed = body.includes('\t');
        if (tabbed) body = body.replace(/\t/g, '    ');
        if (body.trim() !== '' && !body.startsWith('    ')) break;
        b.code.push(body.slice(4));
        b.codeCols.push(tabbed ? -1 : base + 4);
      }
      n--;
      while (b.code.length && b.code[b.code.length - 1].trim() === '') b.code.pop();
      out.push(b);
      continue;
    }
    open = block('para', n, quote, lists.length);
    add(rest.trimStart(), n, colOf(col + lead));
  }
  close();
  return out;
}

// ---- setting the page ----------------------------------------------------------------------------------------------

/** The faces text is set in; the app gives each a font. */
export const F_BODY = 0, F_BOLD = 1, F_ITALIC = 2, F_CODE = 3, F_H1 = 4, F_H2 = 5, F_H3 = 6;
/** What a run or a box is, for its colour. Runs of code may also carry a token kind (K_TOKEN + kind). */
export const K_TEXT = 0, K_DIM = 1, K_LINK = 2, K_HEAD = 3, K_CODE = 4, K_TOKEN = 16;
export const B_CODE = 0, B_INLINE = 1, B_QUOTE = 2, B_RULE = 3, B_LINE = 4, B_HEAD = 5, B_BOX = 6, B_BOX_DONE = 7, B_STRIKE = 8, B_UNDER = 9;

export interface Run {
  x: number; y: number; w: number; h: number;
  face: number;
  kind: number;
  text: string;
  link: string;
  /** Where the text is in the file (col -1: not the file's own characters). */
  line: number;
  col: number;
  /** Its number in the order the page is read (page.reading); `runs` is in order of place. */
  seq: number;
  /** The block it is of, and the cell of a table (row * columns + column, else -1; MARK for the mark of an item). */
  block: number;
  cell: number;
  /** What was left out before it where its line starts: 0 nothing, 1 a space, more: that many breaks less one. */
  brk: number;
}
export const MARK = -2;
/** A place in the text of a page: a run by its number, and a character of it. */
export interface Spot { seq: number; off: number }
export interface Box { x: number; y: number; w: number; h: number; kind: number }
/** A picture on the page: where it is, and where a press on it goes. */
export interface Pic { x: number; y: number; w: number; h: number; src: string; link: string }
/**
 * A part of the page where a press belongs to particular text: the cell of a table (to the runs of `cell` in
 * `block`), or a line a picture made tall (line >= 0: to the text that stands at that y).
 */
export interface Area { x: number; y: number; w: number; h: number; block: number; cell: number; line: number }
/** The size of a picture in points, or null when it cannot be shown (then its description stands for it). */
export type Sizer = (src: string) => { w: number; h: number } | null;

export interface Faces {
  /** The height of a line set in a face. */
  lineH(face: number): number;
  /** The width of a character in a face. */
  advance(face: number, cp: number): number;
  /** One unit of spacing: what a point is on this screen at this size of text. */
  unit: number;
}

export interface Page {
  /** In order down the page. */
  runs: Run[];
  /** The same runs in the order they are read: a table cell by cell. */
  reading: Run[];
  boxes: Box[];
  pictures: Pic[];
  areas: Area[];
  height: number;
  /** How far to the right anything reaches: more than the width asked for when a table could not be made to fit. */
  width: number;
  /** Where source lines are on the page: lines[i] is at ys[i]; both ascend. */
  lines: number[];
  ys: number[];
}

export type Tokens = (text: string[], lang: string) => number[][];

function widthOf(F: Faces, face: number, text: string): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp < 0xdc00 && i + 1 < text.length) { cp = text.codePointAt(i)!; i++; }
    if (cp >= 32) w += F.advance(face, cp);
  }
  return w;
}

/** Characters a line may break before or after without a space: CJK and the like. */
function breaksAnywhere(cp: number): boolean {
  return (cp >= 0x2e80 && cp < 0xa4d0) || (cp >= 0xac00 && cp < 0xd7a4) || (cp >= 0xf900 && cp < 0xfb00) || (cp >= 0xff00 && cp < 0xffef) || cp >= 0x1f000;
}

let sizer: Sizer | null = null;   // of the page being set
let firstDrop = 0;                // how far below its top the text of the first line of what was set last stands

/** How large a picture is set: as large as it is or was asked to be, and no wider than there is room. */
function pictureSize(sp: Span, F: Faces, room: number): { w: number; h: number } | null {
  const size = sizer && sp.image ? sizer(sp.image) : null;
  if (!size || !(size.w > 0) || !(size.h > 0)) return null;
  let w = (sp.picW > 0 ? sp.picW : size.w) * F.unit;
  if (w > room) w = room;
  w = Math.max(1, Math.round(w));
  return { w, h: Math.max(1, Math.round((w * size.h) / size.w)) };
}

/**
 * Set spans as lines no wider than `width`, starting at (x, y). Returns the y below the last line. `align`: 0 left,
 * 1 centre, 2 right.
 */
function flow(page: Page, F: Faces, spans: Span[], x: number, y: number, width: number, base: number, kind: number, block: number, align = 0, cell = -1): number {
  interface Piece { text: string; w: number; face: number; span: Span; off: number; space: boolean; tall: number }
  let line: Piece[] = [];
  let used = 0;
  let broke = 0, before = 0;
  firstDrop = -1;
  const lineH = F.lineH(base);
  const faceOf = (sp: Span): number => (sp.code ? F_CODE : base >= F_H1 ? base : sp.bold || base === F_BOLD ? F_BOLD : sp.italic ? F_ITALIC : F_BODY);
  const pad = Math.round(F.unit * 4);   // room at each side of inline code

  const end = (): void => {
    while (line.length && line[line.length - 1].space) { used -= line.pop()!.w; if (broke === 0) broke = 1; }
    let px = x + (align === 1 ? Math.max(0, (width - used) / 2) : align === 2 ? Math.max(0, width - used) : 0);
    px = Math.round(px);
    // A picture taller than the text makes the line as tall as it is; the text stands at the foot of the line.
    let high = lineH;
    for (const p of line) if (p.tall > high) high = p.tall;
    const top = y;
    y += high - lineH;
    if (high > lineH) page.areas.push({ x, y: top, w: width, h: high - lineH, block, cell, line: y });
    let last: Run | null = null;
    let lastSpan: Span | null = null;
    // What this line's first run is told of was left out before the line; what was just taken off its end is for the next.
    const carried = before;
    before = broke;
    broke = 0;
    let first = true;
    for (const p of line) {
      const sp = p.span;
      if (p.tall > 0) {
        page.pictures.push({ x: px, y: top + high - p.tall, w: p.w, h: p.tall, src: sp.image, link: sp.link });
        px += p.w;
        lastSpan = null;
        last = null;
        continue;
      }
      const h = F.lineH(p.face);
      if (last && lastSpan === sp && last.face === p.face && (sp.col < 0 || last.col + last.text.length === sp.col + p.off)) {
        last.text += p.text;
        last.w += p.w;
      } else {
        if (lastSpan !== sp) px += (lastSpan && lastSpan.code ? pad : 0) + (sp.code ? pad : 0);   // room at each side of inline code
        last = { x: px, y, w: p.w, h: lineH, face: p.face, kind: sp.link ? K_LINK : sp.code ? K_CODE : kind, text: p.text, link: sp.link, line: sp.line, col: sp.col < 0 ? -1 : sp.col + p.off, seq: page.runs.length, block, cell, brk: first ? carried : 0 };
        first = false;
        page.runs.push(last);
        if (sp.code) page.boxes.push({ x: px - pad, y: y + Math.round((lineH - h) / 2) - Math.round(F.unit), w: 0, h: h + Math.round(F.unit * 2), kind: B_INLINE });
        lastSpan = sp;
      }
      px += p.w;
      if (sp.code) {
        const b = page.boxes[page.boxes.length - 1];
        b.w = px + pad - b.x;
      }
      if (sp.strike) page.boxes.push({ x: px - p.w, y: y + Math.round(lineH / 2), w: p.w, h: Math.max(1, Math.round(F.unit)), kind: B_STRIKE });
      if (sp.link) page.boxes.push({ x: px - p.w, y: y + Math.round(lineH / 2 + F.lineH(p.face) * 0.36), w: p.w, h: Math.max(1, Math.round(F.unit)), kind: B_UNDER });
    }
    if (first && carried > before) before = carried;   // a line of pictures has no text to tell it to
    if (firstDrop < 0) firstDrop = high - lineH;
    y += lineH;
    line = [];
    used = 0;
    codeOpen = null;
  };

  let codeOpen: Span | null = null;
  let shown = 0;   // the picture whose description is being passed over
  for (const sp of spans) {
    const face = faceOf(sp);
    if (sp.pic > 0) {
      if (sp.pic === shown) continue;
      const size = pictureSize(sp, F, width);
      if (size) {
        shown = sp.pic;
        if (used + size.w > width && line.length > 0) end();
        line.push({ text: '', w: size.w, face, span: sp, off: 0, space: false, tall: size.h });
        used += size.w;
        codeOpen = null;
        continue;
      }
    }
    if (sp.text === '\n' && sp.col < 0 && !sp.code) {
      // One break more for each line that the file left empty.
      const empty = line.length === 0, had = before;
      end();
      before = empty && had >= 2 ? had + 1 : 2;
      continue;
    }
    const t = sp.text;
    let i = 0;
    while (i < t.length) {
      // One piece: a run of spaces, one character that breaks anywhere, or a word.
      let j = i;
      let cp = t.codePointAt(i)!;
      const space = cp === 32 || cp === 9;
      if (space) { while (j < t.length && (t.charCodeAt(j) === 32 || t.charCodeAt(j) === 9)) j++; }
      else if (breaksAnywhere(cp)) j += cp > 0xffff ? 2 : 1;
      else {
        while (j < t.length) {
          cp = t.codePointAt(j)!;
          if (cp === 32 || cp === 9 || breaksAnywhere(cp)) break;
          j += cp > 0xffff ? 2 : 1;
        }
      }
      let text = t.slice(i, j);
      let w = widthOf(F, face, text);
      const extra = sp.code && codeOpen !== sp ? pad * 2 : 0;
      if (space && line.length === 0 && !sp.code) { if (before === 0) before = 1; i = j; continue; }   // a line does not start with a space
      if (!space && used + w + extra > width && line.length > 0) end();
      // A word wider than the line is cut where the line ends.
      while (!space && w + extra > width && text.length > 1) {
        let k = 0, part = 0;
        while (k < text.length) {
          const c = text.codePointAt(k)!;
          const a = F.advance(face, c);
          if (part + a + extra > width - used && k > 0) break;
          part += a;
          k += c > 0xffff ? 2 : 1;
        }
        if (k >= text.length) break;
        line.push({ text: text.slice(0, k), w: part, face, span: sp, off: i, space: false, tall: 0 });
        used += part + extra;
        codeOpen = sp.code ? sp : null;
        end();
        i += k;
        text = text.slice(k);
        w = widthOf(F, face, text);
      }
      line.push({ text, w, face, span: sp, off: i, space, tall: 0 });
      used += w + (sp.code && codeOpen !== sp ? pad * 2 : 0);
      codeOpen = sp.code ? sp : null;
      i = j;
    }
    if (!sp.code) codeOpen = null;
  }
  if (line.length > 0) end();
  if (firstDrop < 0) firstDrop = 0;
  return y;
}

/** Set the blocks of a file as a page `width` wide. `tokens` colours the lines of a code block. */
export function setPage(blocks: Block[], width: number, F: Faces, tokens: Tokens, lineCount: number, sizeOf?: Sizer): Page {
  const page: Page = { runs: [], reading: [], boxes: [], pictures: [], areas: [], height: 0, width: 0, lines: [], ys: [] };
  sizer = sizeOf ?? null;
  const u = F.unit;
  const bodyH = F.lineH(F_BODY);
  const codeH = F.lineH(F_CODE);
  const codeW = F.advance(F_CODE, 77);
  let y = Math.round(u * 28);
  let prev: Block | null = null;
  const mark = (line: number, at: number): void => {
    const n = page.lines.length;
    if (n > 0 && (line <= page.lines[n - 1] || at <= page.ys[n - 1])) return;
    page.lines.push(line);
    page.ys.push(at);
  };

  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi];
    // The room above a block: more before a heading, none between the items of one list.
    let gap = Math.round(bodyH * 0.6);
    if (b.kind === 'heading') gap = prev ? Math.round(bodyH * (b.level <= 2 ? 1.1 : 0.9)) : 0;
    else if (b.kind === 'item' && prev && (prev.kind === 'item' || prev.depth >= b.depth) && prev.kind !== 'heading') gap = Math.round(bodyH * 0.2);
    else if (prev && prev.kind === 'item' && b.depth >= prev.depth && b.depth > 0) gap = Math.round(bodyH * 0.3);
    if (!prev) gap = 0;
    const quoteGapFrom = y;
    y += gap;

    const quoteW = Math.round(u * 20);
    const left = b.quote * quoteW + b.depth * Math.round(u * 26);
    const w = Math.max(Math.round(u * 80), width - left);
    const top = y;
    mark(b.line, prev ? top : 0);   // the room above the first block belongs to it

    if (b.kind === 'heading') {
      const face = b.level === 1 ? F_H1 : b.level === 2 ? F_H2 : b.level === 3 ? F_H3 : F_BOLD;
      y = flow(page, F, b.spans, left, y, w, face, b.level >= 6 ? K_DIM : K_HEAD, bi);
      if (b.level <= 2) {
        y += Math.round(bodyH * 0.3);
        page.boxes.push({ x: left, y, w, h: Math.max(1, Math.round(u)), kind: B_HEAD });
        y += Math.max(1, Math.round(u));
      }
    } else if (b.kind === 'para') {
      y = flow(page, F, b.spans, left, y, w, F_BODY, K_TEXT, bi);
    } else if (b.kind === 'item') {
      const mx = left - Math.round(u * 26);
      if (b.task >= 0) {
        const side = Math.round(u * 13);
        page.boxes.push({ x: mx + Math.round(u * 4), y: y + Math.round((bodyH - side) / 2), w: side, h: side, kind: b.task ? B_BOX_DONE : B_BOX });
      } else {
        const mw = widthOf(F, F_BODY, b.marker);
        page.runs.push({ x: b.marker === '•' ? mx + Math.round(u * 8) : left - mw - Math.round(u * 6), y, w: mw, h: bodyH, face: F_BODY, kind: K_DIM, text: b.marker, link: '', line: -1, col: -1, seq: page.runs.length, block: bi, cell: MARK, brk: 0 });
      }
      const marks = page.runs.length - 1, boxes = page.boxes.length - 1;
      y = b.spans.length ? flow(page, F, b.spans, left, y, w, F_BODY, b.task === 1 ? K_DIM : K_TEXT, bi) : y + bodyH;
      // Its mark stands beside the text of its first line, which a picture may have put lower.
      if (b.spans.length && firstDrop > 0) {
        if (b.task >= 0) page.boxes[boxes].y += firstDrop;
        else page.runs[marks].y += firstDrop;
      }
    } else if (b.kind === 'rule') {
      y += Math.round(bodyH * 0.4);
      page.boxes.push({ x: left, y, w, h: Math.max(2, Math.round(u * 2)), kind: B_RULE });
      y += Math.max(2, Math.round(u * 2)) + Math.round(bodyH * 0.4);
    } else if (b.kind === 'code') {
      const pad = Math.round(u * 14);
      const cols = Math.max(8, Math.floor((w - pad * 2) / codeW));
      const kinds = tokens(b.code, b.lang);
      const box: Box = { x: left, y, w, h: 0, kind: B_CODE };
      page.boxes.push(box);
      y += pad;
      for (let i = 0; i < b.code.length; i++) {
        const text = b.code[i];
        const tk = kinds[i] ?? [];
        const at = b.codeLine + i, col0 = b.codeCols[i] ?? -1;
        mark(at, y);
        // A line longer than the block goes on below, cut where the block ends.
        let used = 0, px = left + pad, t = 0;
        let run: Run | null = null;
        if (text.length === 0) { y += codeH; continue; }
        for (let k = 0; k < text.length; ) {
          const cp = text.codePointAt(k)!;
          const n = cp > 0xffff ? 2 : 1;
          if (cp === 9) {
            // A tab goes to the next stop, four cells apart. It is a run of its own, so that it can be picked up.
            const to = 4 - (used % 4);
            page.runs.push({ x: px, y, w: to * codeW, h: codeH, face: F_CODE, kind: K_TOKEN, text: '\t', link: '', line: at, col: col0 < 0 ? -1 : col0 + k, seq: page.runs.length, block: bi, cell: -1, brk: 0 });
            px += to * codeW; used += to; k++; run = null;
            continue;
          }
          const a = F.advance(F_CODE, cp);
          const cellsOf = Math.max(1, Math.round(a / codeW));
          if (used + cellsOf > cols && used > 0) {
            y += codeH; px = left + pad; used = 0; run = null;
          }
          while (t < tk.length && tk[t] <= k) t += 2;
          const kind = K_TOKEN + (t < tk.length ? tk[t + 1] : 0);
          // A space goes with what is before it, whatever kind it is: nothing of it is drawn.
          if (run && (run.kind === kind || cp === 32)) { run.text += text.slice(k, k + n); run.w += a; }
          else {
            run = { x: px, y, w: a, h: codeH, face: F_CODE, kind: cp === 32 ? K_TOKEN : kind, text: text.slice(k, k + n), link: '', line: at, col: col0 < 0 ? -1 : col0 + k, seq: page.runs.length, block: bi, cell: -1, brk: 0 };
            page.runs.push(run);
          }
          px += a; used += cellsOf; k += n;
        }
        y += codeH;
      }
      y += pad;
      box.h = y - box.y;
    } else if (b.kind === 'table') {
      const pad = Math.round(u * 12);
      const n = b.align.length;
      // Each column as wide as its widest cell; when that is too much, the wide ones give way in proportion.
      const want: number[] = new Array(n).fill(0);
      for (let r = 0; r < b.rows.length; r++) {
        for (let c = 0; c < n; c++) {
          let cw = 0, seen = 0;
          for (const sp of b.rows[r][c]) {
            const size = sp.pic > 0 ? pictureSize(sp, F, Math.round(u * 240)) : null;
            if (size) { if (sp.pic !== seen) cw += size.w; seen = sp.pic; continue; }
            cw += widthOf(F, sp.code ? F_CODE : r === 0 || sp.bold ? F_BOLD : F_BODY, sp.text) + (sp.code ? Math.round(u * 8) : 0);
          }
          want[c] = Math.max(want[c], Math.ceil(cw) + 1);
        }
      }
      const line = Math.max(1, Math.round(u));
      const room = w - pad * 2 * n - (n + 1) * line;
      let total = 0;
      for (const v of want) total += v;
      const widths = want.slice();
      if (total > room) {
        // The narrow columns keep their width; the others share what is left equally, down to a least width.
        const least = Math.round(u * 70);
        const order = want.map((_, c) => c).sort((p, q) => want[p] - want[q]);
        let left = room;
        for (let k = 0; k < n; k++) {
          const c = order[k];
          const share = Math.floor(left / (n - k));
          widths[c] = Math.max(Math.min(want[c], least), Math.min(want[c], share));
          left -= widths[c];
        }
      }
      let tw = (n + 1) * line;
      for (const v of widths) tw += v + pad * 2;
      if (left + tw > page.width && tw > w + 2) page.width = left + tw;   // it could not be made to fit
      const x0 = left;
      page.boxes.push({ x: x0, y, w: tw, h: line, kind: B_LINE });
      const tableTop = y;
      y += line;
      for (let r = 0; r < b.rows.length; r++) {
        mark(b.line + (r === 0 ? 0 : r + 1), y);
        const rowTop = y;
        let bottom = y;
        let cx = x0 + line;
        if (r === 0) page.boxes.push({ x: x0, y, w: tw, h: 0, kind: B_INLINE });
        const headBox = r === 0 ? page.boxes[page.boxes.length - 1] : null;
        for (let c = 0; c < n; c++) {
          const endY = flow(page, F, b.rows[r][c], cx + pad, rowTop + Math.round(u * 7), widths[c], r === 0 ? F_BOLD : F_BODY, K_TEXT, bi, b.align[c], r * n + c);
          bottom = Math.max(bottom, endY, rowTop + Math.round(u * 7) + bodyH);
          cx += widths[c] + pad * 2 + line;
        }
        y = bottom + Math.round(u * 7);
        for (let c = 0, ax = x0 + line; c < n; c++) {
          page.areas.push({ x: ax, y: rowTop, w: widths[c] + pad * 2, h: y - rowTop, block: bi, cell: r * n + c, line: -1 });
          ax += widths[c] + pad * 2 + line;
        }
        if (headBox) headBox.h = y - rowTop;
        page.boxes.push({ x: x0, y, w: tw, h: line, kind: B_LINE });
        y += line;
      }
      let cx = x0;
      for (let c = 0; c <= n; c++) {
        page.boxes.push({ x: cx, y: tableTop, w: line, h: y - tableTop, kind: B_LINE });
        cx += (widths[c] ?? 0) + pad * 2 + line;
      }
    }

    for (let q = 0; q < b.quote; q++) {
      // The bar of a quote runs through the room between its blocks.
      const from = prev && prev.quote > q ? quoteGapFrom : top;
      page.boxes.push({ x: q * quoteW, y: from, w: Math.max(2, Math.round(u * 3)), h: y - from, kind: B_QUOTE });
    }
    prev = b;
  }
  page.height = y + Math.round(u * 40);
  mark(Math.max(lineCount, page.lines.length ? page.lines[page.lines.length - 1] + 1 : 1), page.height);
  // Flowing a table's cells puts later runs above earlier ones: order by place, so that a range of y is a range of runs.
  sizer = null;
  page.reading = page.runs.slice();
  page.runs.sort((a, b) => a.y - b.y || a.x - b.x);
  return page;
}

/**
 * The place in the text nearest a point of the page: on the line the point is in or nearest to, the nearest edge of
 * a character; with `under`, the start of the character the point is on.
 */
export function spotAt(page: Page, F: Faces, px: number, py: number, under = false): Spot | null {
  let runs = page.runs;
  if (runs.length === 0) return null;
  // On a line a picture made tall, the text is at its foot. In the cell of a table, only what the cell holds.
  for (const a of page.areas) {
    // (Outside a table such a line is as wide as the page, margins and all.)
    if (a.line >= 0 && py >= a.y && py < a.y + a.h && (a.cell < 0 || (px >= a.x && px < a.x + a.w))) { py = a.line; break; }
  }
  for (const a of page.areas) {
    if (a.line >= 0 || px < a.x || px >= a.x + a.w || py < a.y || py >= a.y + a.h) continue;
    let from = 0, to = runs.length;
    while (from < to) { const mid = (from + to) >> 1; if (runs[mid].y < a.y) from = mid + 1; else to = mid; }
    const own: Run[] = [];
    for (let i = from; i < runs.length && runs[i].y < a.y + a.h; i++) if (runs[i].block === a.block && runs[i].cell === a.cell) own.push(runs[i]);
    if (own.length > 0) runs = own;
    break;
  }
  // The last line that starts at or above the point; the one after it when that is nearer.
  let lo = 0, hi = runs.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (runs[mid].y <= py) lo = mid + 1; else hi = mid; }
  let at = Math.max(0, lo - 1);
  if (lo > 0 && lo < runs.length && py >= runs[at].y + runs[at].h && runs[lo].y - py < py - (runs[at].y + runs[at].h)) at = lo;
  const y = runs[at].y;
  let first = at, last = at;
  while (first > 0 && runs[first - 1].y === y) first--;
  while (last + 1 < runs.length && runs[last + 1].y === y) last++;
  let best = runs[first], far = Infinity;
  for (let i = first; i <= last; i++) {
    const r = runs[i];
    const d = px < r.x ? r.x - px : px >= r.x + r.w ? px - (r.x + r.w) + 1 : 0;
    if (d < far) { far = d; best = r; }
  }
  if (px <= best.x) return { seq: best.seq, off: 0 };
  if (px >= best.x + best.w) return { seq: best.seq, off: best.text.length };
  if (best.text === '\t') return { seq: best.seq, off: under || px - best.x < best.w / 2 ? 0 : 1 };
  let x = best.x;
  const t = best.text;
  for (let i = 0; i < t.length; ) {
    const cp = t.codePointAt(i)!;
    const n = cp > 0xffff ? 2 : 1;
    const a = cp >= 32 ? F.advance(best.face, cp) : 0;
    if (px < x + (under ? a : a / 2)) return { seq: best.seq, off: i };
    x += a;
    i += n;
  }
  return { seq: best.seq, off: t.length };
}

/**
 * A place in the text of a page that does not depend on how the page is folded: in which block and cell, and how
 * many characters that are not spaces come before it there. (A fold moves and drops only spaces.)
 */
export interface Anchor { block: number; cell: number; count: number }

function inked(text: string, to: number): number {
  let n = 0;
  for (let i = 0; i < to; i++) { const c = text.charCodeAt(i); if (c !== 32 && c !== 9) n++; }
  return n;
}

export function anchorOf(page: Page, at: Spot): Anchor | null {
  const R = page.reading;
  const r = R[at.seq];
  if (!r) return null;
  let count = inked(r.text, Math.min(at.off, r.text.length));
  for (let i = at.seq - 1; i >= 0 && R[i].block === r.block; i--) if (R[i].cell === r.cell) count += inked(R[i].text, R[i].text.length);
  return { block: r.block, cell: r.cell, count };
}

/**
 * The place an anchor is at on a page of the same blocks. Among spaces it is the far end of them for the start of
 * a selection (`after` false: just before the next character) and the near end for its end (just after the last).
 */
export function spotOfAnchor(page: Page, a: Anchor, after: boolean): Spot | null {
  const R = page.reading;
  let lo = 0, hi = R.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (R[mid].block < a.block) lo = mid + 1; else hi = mid; }
  let seen = 0;
  let last: Spot | null = null;
  for (let i = lo; i < R.length && R[i].block === a.block; i++) {
    const r = R[i];
    if (r.cell !== a.cell) continue;
    if (!last && after && a.count === 0) return { seq: i, off: 0 };
    const t = r.text;
    for (let k = 0; k < t.length; k++) {
      const c = t.charCodeAt(k);
      if (c === 32 || c === 9) continue;
      if (!after && seen === a.count) return { seq: i, off: k };
      seen++;
      if (after && seen === a.count) return { seq: i, off: k + 1 };
    }
    last = { seq: i, off: t.length };
  }
  return last;
}

/** Which of two places comes first in reading: negative, zero or positive. */
export function compareSpots(a: Spot, b: Spot): number {
  return a.seq - b.seq || a.off - b.off;
}

/** The word around a place, as two places in its run; a character that is no part of a word stands alone. */
export function wordAround(page: Page, at: Spot): [Spot, Spot] {
  const r = page.reading[at.seq];
  const t = r.text;
  let a = Math.min(at.off, Math.max(0, t.length - 1));
  if (a > 0 && a < t.length && t.charCodeAt(a) >= 0xdc00 && t.charCodeAt(a) < 0xe000) a--;
  let b = a;
  if (t.length > 0 && isWordChar(t, a) && !breaksAnywhere(t.codePointAt(a)!)) {
    while (a > 0 && isWordChar(t, a - 1) && !breaksAnywhere(t.charCodeAt(a - 1))) a--;
    while (b < t.length && isWordChar(t, b) && !breaksAnywhere(t.charCodeAt(b))) b++;
  } else if (t.length > 0) b = a + (t.codePointAt(a)! > 0xffff ? 2 : 1);
  return [{ seq: r.seq, off: a }, { seq: r.seq, off: b }];
}

/** The block a place is in, from its first character to its last. */
export function blockAround(page: Page, at: Spot): [Spot, Spot] {
  const R = page.reading;
  let a = at.seq, b = at.seq;
  while (a > 0 && R[a - 1].block === R[at.seq].block) a--;
  while (b + 1 < R.length && R[b + 1].block === R[at.seq].block) b++;
  return [{ seq: a, off: 0 }, { seq: b, off: R[b].text.length }];
}

/** The text of a page between two places, as it reads: lines the page folded are joined again. */
export function textBetween(page: Page, blocks: Block[], from: Spot, to: Spot): string {
  const R = page.reading;
  let out = '';
  let p: Run | null = null;
  for (let i = from.seq; i <= to.seq && i < R.length; i++) {
    const r = R[i];
    let piece = r.text.slice(i === from.seq ? from.off : 0, i === to.seq ? to.off : r.text.length);
    // An item taken from its start stands in as deep as its list is, and says whether it is done.
    const b = blocks[r.block];
    const starts = i > from.seq ? !p || p.block !== r.block : from.off === 0 && (i === 0 || R[i - 1].block !== r.block);
    if (starts && b && b.kind === 'item' && !(i === to.seq && to.off === 0)) {
      piece = '  '.repeat(Math.max(0, b.depth - 1)) + (b.task === 1 ? '[x] ' : b.task === 0 ? '[ ] ' : '') + piece;
    }
    if (p) {
      const kind = blocks[r.block] ? blocks[r.block].kind : 'para';
      if (p.block !== r.block) {
        out += kind === 'item' && blocks[p.block] && blocks[p.block].kind === 'item' ? '\n' : '\n\n';
        if (r.cell > 0 && kind === 'table') {
          const columns = Math.max(1, blocks[r.block].align.length);
          out += '\n'.repeat(Math.floor(r.cell / columns)) + '\t'.repeat(r.cell % columns);
        }
      }
      else if (kind === 'code') out += r.line === p.line ? '' : '\n'.repeat(Math.max(1, r.line - p.line));
      else {
        const columns = kind === 'table' ? Math.max(1, blocks[r.block].align.length) : 1;
        if (p.cell === MARK) out += ' ';
        else if (p.cell !== r.cell) {
          // A cell with nothing in it has no run: each one passed over is still a column.
          const rows = Math.floor(r.cell / columns) - Math.floor(p.cell / columns);
          out += rows > 0 ? '\n'.repeat(rows) + '\t'.repeat(r.cell % columns) : '\t'.repeat(Math.max(1, r.cell - p.cell));
        }
        // A folded line: what the fold left out is put back, a space or the breaks the file has.
        else if (p.y !== r.y) out += r.brk >= 2 ? '\n'.repeat(r.brk - 1) : r.brk === 1 ? ' ' : '';
      }
    }
    out += piece;
    p = r;
  }
  return out;
}

/** The place on the page of a source line (with a fraction: how far towards the next marked line). */
export function yOfLine(page: Page, top: number): number {
  const L = page.lines, Y = page.ys;
  if (L.length === 0) return 0;
  if (top <= L[0]) return top <= 0 ? 0 : Y[0] * (top / Math.max(1, L[0]));
  let lo = 0, hi = L.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (L[mid] <= top) lo = mid; else hi = mid - 1; }
  if (lo >= L.length - 1) return Y[L.length - 1];
  return Y[lo] + ((top - L[lo]) / (L[lo + 1] - L[lo])) * (Y[lo + 1] - Y[lo]);
}

/** The source line at a place on the page; the inverse of yOfLine. */
export function lineOfY(page: Page, y: number): number {
  const L = page.lines, Y = page.ys;
  if (L.length === 0) return 0;
  if (y <= Y[0]) return Y[0] > 0 ? L[0] * (Math.max(0, y) / Y[0]) : L[0];
  let lo = 0, hi = L.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (Y[mid] <= y) lo = mid; else hi = mid - 1; }
  if (lo >= L.length - 1) return L[L.length - 1];
  return L[lo] + ((y - Y[lo]) / (Y[lo + 1] - Y[lo])) * (L[lo + 1] - L[lo]);
}
