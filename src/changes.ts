// What differs from the last commit: which files, and in one file which lines. Asked of git, a command at a time.

/** Run git in a folder and give what it printed, or null when it failed or there is no git. */
export type Git = (args: string[], cwd: string) => string | null;

export const CHANGED = 1, NEW = 2, GONE = 3;

export interface Changed {
  /** Where the file is (or was), and the same from the folder that is open. */
  path: string;
  rel: string;
  status: number;
  /** Lines put in and taken out; -1 when they are not counted (a file that is no text, or one that is new to git). */
  added: number;
  removed: number;
}

/** Lines that were put in (NEW) or changed (CHANGED), from `from` to `to`; or lines taken out (GONE) above line `from`. */
export interface Mark { from: number; to: number; kind: number }

const LIST_MAX = 3000;

export class Changes {
  list: Changed[] = [];
  readonly byPath = new Map<string, Changed>();
  /** The folder is in a repository, and git answers. */
  known = false;
  /** When the list was last read (Date.now()), and how long that took. */
  readAt = 0;
  took = 0;
  /** Where the folder is in its repository ('' at its top, else ending in /), once asked for; null when it is in none. */
  private prefix: string | null = null;
  private asked = false;
  private sign = '';

  /** Read the list again. True when it is not what it was. */
  read(git: Git, root: string): boolean {
    const t0 = Date.now();
    if (!this.asked) {
      const prefix = git(['rev-parse', '--show-prefix'], root);
      this.prefix = prefix === null ? null : prefix.replace(/\r?\n$/, '');
      this.asked = true;
    }
    const prefix = this.prefix;
    const status = prefix !== null ? git(['status', '--porcelain', '-z', '--untracked-files=all', '--', '.'], root) : null;
    const list: Changed[] = [];
    const byName = new Map<string, Changed>();   // by the name git has for it, from the top of the repository
    if (status !== null) {
      const parts = status.split('\0');
      for (let i = 0; i < parts.length && list.length < LIST_MAX; i++) {
        const rec = parts[i];
        if (rec.length < 4) continue;
        const x = rec.charCodeAt(0), y = rec.charCodeAt(1);
        const name = rec.slice(3);
        if (x === 82 || x === 67) i++;   // renamed or copied: the name it had follows, and is passed over
        if (!name.startsWith(prefix!) || name.endsWith('/')) continue;
        const status = x === 63 || x === 65 ? NEW : x === 68 || y === 68 ? GONE : CHANGED;
        const rel = name.slice(prefix!.length);
        const c: Changed = { path: root + '/' + rel, rel, status, added: -1, removed: -1 };
        list.push(c);
        byName.set(name, c);
      }
      // How many lines, for the files git knows from the last commit.
      const counts = list.length > 0 ? git(['diff', 'HEAD', '--numstat', '-z', '--no-renames', '--', '.'], root) : null;
      if (counts !== null) {
        for (const rec of counts.split('\0')) {
          const a = rec.indexOf('\t'), b = rec.indexOf('\t', a + 1);
          if (a < 0 || b < 0) continue;
          const c = byName.get(rec.slice(b + 1));
          const added = Number(rec.slice(0, a)), removed = Number(rec.slice(a + 1, b));
          if (c && added >= 0 && removed >= 0) { c.added = added; c.removed = removed; }
        }
      }
      list.sort((p, q) => (p.rel < q.rel ? -1 : p.rel > q.rel ? 1 : 0));
    }
    let sign = status === null ? '-' : '+';
    for (const c of list) sign += `${c.rel}\t${c.status}\t${c.added}\t${c.removed}\n`;
    this.readAt = Date.now();
    this.took = this.readAt - t0;
    const known = status !== null;
    if (sign === this.sign && known === this.known) return false;
    this.sign = sign;
    this.known = known;
    this.list = list;
    this.byPath.clear();
    for (const c of list) this.byPath.set(c.path, c);
    return true;
  }

  /** The lines of one file that differ from the last commit, top to bottom; `lines` is how many it has now. */
  marks(git: Git, root: string, path: string, lines: number): Mark[] {
    const c = this.byPath.get(path);
    if (!c || c.status === GONE) return [];
    if (c.status === NEW) return lines > 0 ? [{ from: 0, to: lines - 1, kind: NEW }] : [];
    const diff = git(['diff', 'HEAD', '-U0', '--no-color', '--no-ext-diff', '--no-renames', '--', c.rel], root);
    const out: Mark[] = [];
    if (diff === null) return out;
    for (let at = diff.indexOf('\n@@ -'); at >= 0; at = diff.indexOf('\n@@ -', at + 1)) {
      const m = /^\n@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(diff.slice(at, at + 80));
      if (!m) continue;
      const was = m[2] === undefined ? 1 : Number(m[2]);
      const start = Number(m[3]), count = m[4] === undefined ? 1 : Number(m[4]);
      if (count === 0) out.push({ from: start, to: start, kind: GONE });
      else out.push({ from: start - 1, to: start + count - 2, kind: was === 0 ? NEW : CHANGED });
    }
    return out;
  }
}
