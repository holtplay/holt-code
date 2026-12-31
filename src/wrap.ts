// Lines folded to the width of the pane: where each line breaks, and which row of the pane each line starts on.

export const TAB = 4;

/**
 * One line as rows: the character index each row starts at, the cells (counted from the start of the line, so
 * that tab stops stay where they are) before that character, and the cells the rows after the first are set in by.
 */
export interface Rows { starts: number[]; cells: number[]; indent: number }

const ONE: Rows = { starts: [0], cells: [0], indent: 0 };

/** Width in cells of a code point that is neither a tab nor a control character. */
export type CellsOf = (cp: number) => number;

/**
 * Fold a line to `cols` cells. It breaks after spaces and around wide (CJK) characters, and inside a word only
 * when the word alone is longer than a row. The rows after the first keep the line's own indentation.
 */
export function wrapLine(line: string, cols: number, cellsOf: CellsOf): Rows {
  const n = line.length;
  let lead = 0, indent = 0;
  for (; lead < n; lead++) {
    const c = line.charCodeAt(lead);
    if (c === 32) indent++;
    else if (c === 9) indent += TAB - (indent % TAB);
    else break;
  }
  if (indent > cols >> 1) indent = 0;   // deeply indented: the rows that follow get the whole width
  const starts = [0], at = [0];
  let cells = 0, rowStart = 0, rowCells = 0, avail = cols;
  let breakAt = -1, breakCells = 0;
  for (let k = 0; k < n; k++) {
    let cp = line.charCodeAt(k);
    let extra = 0, width: number;
    if (cp === 9) width = TAB - (cells % TAB);
    else {
      if (cp >= 0xd800 && cp < 0xdc00 && k + 1 < n) { cp = line.codePointAt(k)!; extra = 1; }
      width = cp < 32 ? 0 : cellsOf(cp);
    }
    const wide = cp >= 0x2e80;
    if (wide && k > lead) { breakAt = k; breakCells = cells; }
    // A space that does not fit stays on its row, past the edge: no row starts with the space between two words.
    if (width > 0 && cp !== 32 && cells + width - rowCells > avail && k > rowStart) {
      if (breakAt > rowStart) { rowStart = breakAt; rowCells = breakCells; }
      else { rowStart = k; rowCells = cells; }
      starts.push(rowStart); at.push(rowCells);
      avail = cols - indent;
      breakAt = -1;
      if (cells + width - rowCells > avail && k > rowStart) {
        // What followed the break does not fit a row either: break right here.
        rowStart = k; rowCells = cells;
        starts.push(rowStart); at.push(rowCells);
      }
    }
    cells += width;
    if ((cp === 32 || cp === 9 || wide) && k >= lead) { breakAt = k + 1 + extra; breakCells = cells; }
    k += extra;
  }
  return starts.length === 1 ? ONE : { starts, cells: at, indent };
}

/** The rows of a whole document. With `cols` 0 nothing is folded and every line is one row. */
export class WrapMap {
  /** What the map was built for; the owner compares these to know when to build again. */
  doc: unknown = null;
  cols = 0;
  cell = 0;
  lineH = 0;

  private lines: string[] = [];
  private cellsOf: CellsOf = () => 1;
  /** first[i] is the row line i starts on; first[lines.length] is the number of rows. Null when nothing is folded. */
  private first: Uint32Array | null = null;
  private cache = new Map<number, Rows>();

  build(doc: unknown, lines: string[], cols: number, cell: number, lineH: number, cellsOf: CellsOf): void {
    this.doc = doc;
    this.lines = lines;
    this.cols = cols;
    this.cell = cell;
    this.lineH = lineH;
    this.cellsOf = cellsOf;
    this.cache.clear();
    this.first = null;
    if (cols <= 0) return;
    const n = lines.length;
    const first = new Uint32Array(n + 1);
    let row = 0;
    for (let i = 0; i < n; i++) {
      first[i] = row;
      row += this.count(lines[i]);
    }
    first[n] = row;
    this.first = first;
  }

  /** How many rows a line takes. Most lines are short and plain, and are not folded at all. */
  private count(line: string): number {
    const n = line.length;
    if (n <= this.cols) {
      let k = 0;
      for (; k < n; k++) {
        const c = line.charCodeAt(k);
        if (c < 32 || c > 126) break;
      }
      if (k === n) return 1;
    }
    return wrapLine(line, this.cols, this.cellsOf).starts.length;
  }

  get rows(): number {
    return this.first ? this.first[this.lines.length] : this.lines.length;
  }

  /** The row a line starts on; `line` may be the number of lines (one past the last row). */
  firstRow(line: number): number {
    return this.first ? this.first[line] : line;
  }

  rowsOf(line: number): number {
    return this.first ? this.first[line + 1] - this.first[line] : 1;
  }

  /** The line a row belongs to. */
  lineAt(row: number): number {
    const n = this.lines.length;
    if (n === 0) return 0;
    const first = this.first;
    if (!first) return Math.max(0, Math.min(n - 1, row));
    if (row <= 0) return 0;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (first[mid] <= row) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  rowsIn(line: number): Rows {
    if (!this.first || this.first[line + 1] - this.first[line] === 1) return ONE;
    let r = this.cache.get(line);
    if (!r) {
      if (this.cache.size > 4000) this.cache.clear();
      r = wrapLine(this.lines[line], this.cols, this.cellsOf);
      this.cache.set(line, r);
    }
    return r;
  }
}

/** The row of `rows` a character index is on. */
export function rowOfCol(rows: Rows, col: number): number {
  const s = rows.starts;
  let lo = 0, hi = s.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s[mid] <= col) lo = mid; else hi = mid - 1;
  }
  return lo;
}
