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

// git only looks, and runs nothing a repository names: no program that watches the files, names taken as they are
// written (not as patterns), and for what it shows of a file no program of the repository's to turn it into text.
// A repository inside this one has settings of its own, and is not looked into.
const ONLY_LOOK = ['--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false'];
const PLAIN = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--no-relative', '--inter-hunk-context=0', '--ignore-submodules=all'];
// What the repository's own settings may say of a filter, the program every changed file is passed through: only
// what git-lfs writes there. Any other, and any setting that brings in more settings, and the folder is left alone.
const LFS = new Set(['git-lfs clean -- %f', 'git-lfs smudge -- %f', 'git-lfs filter-process', 'true', 'false']);

function trusted(settings: string): boolean {
  for (const rec of settings.split('\0')) {
    const cut = rec.indexOf('\n');
    const key = (cut < 0 ? rec : rec.slice(0, cut)).toLowerCase(), value = cut < 0 ? '' : rec.slice(cut + 1);
    if (key.startsWith('include.') || key.startsWith('includeif.') || key === 'extensions.worktreeconfig') return false;
    if (key.startsWith('filter.') && !LFS.has(value.trim())) return false;
  }
  return true;
}

export class Changes {
  list: Changed[] = [];
  readonly byPath = new Map<string, Changed>();
  /** The folder is in a repository, and git answers. */
  known = false;
  /** When the list was last read (Date.now()), and how long that took. */
  readAt = 0;
  took = 0;
  /** The repository's settings name a program of its own: git is not asked about this folder again. */
  private left = false;
  private fails = 0;
  private sign = '';
  /** Files git no longer lists that are still in the folder: it has no lines to tell of them. */
  private apart = new Set<string>();

  /** Read the list again. True when it is not what it was. */
  read(git: Git, root: string): boolean {
    const t0 = Date.now();
    // Which repository the folder is in, and what its settings say, is asked each time: a folder in none may be in
    // one later, a repository may come to be inside another, and settings that were safe may not stay so.
    // Where the folder is in its repository: '' at its top, else ending in /.
    let prefix: string | null = null;
    if (!this.left) {
      const where = git([...ONLY_LOOK, 'rev-parse', '--show-prefix'], root);
      const settings = where !== null ? git([...ONLY_LOOK, 'config', '--local', '--list', '-z'], root) : null;
      if (settings !== null && trusted(settings)) prefix = where!.replace(/\r?\n$/, '');
      else if (settings !== null) this.left = true;
    }
    const status = prefix !== null ? git([...ONLY_LOOK, 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignore-submodules=all', '--', '.'], root) : null;
    this.readAt = Date.now();
    this.took = this.readAt - t0;
    if (status === null) {
      // One answer that fails is not the end of the repository: what is known stays until it fails again and again.
      if (this.took >= 1500) this.took = 30000;   // and a git too slow to answer is asked seldom
      if (this.known && !this.left && ++this.fails < 3) return false;
      if (!this.known) return false;
      this.known = false;
      this.sign = '';
      this.list = [];
      this.byPath.clear();
      return true;
    }
    this.fails = 0;
    const apart = new Set<string>();
    const list: Changed[] = [];
    const byName = new Map<string, Changed>();   // by the name git has for it, from the top of the repository
    let head = '';
    const parts = status.split('\0');
    for (let i = 0; i < parts.length && list.length < LIST_MAX; i++) {
      const rec = parts[i];
      const kind = rec.charCodeAt(0);
      if (kind === 35) {   // '#': the commit it is compared with
        if (rec.startsWith('# branch.oid ')) head = rec.slice(13);
        continue;
      }
      let name = '', x = 63, y = 63, sub = false;
      if (kind === 63) name = rec.slice(2);   // '?': a file git does not know
      else if (kind === 49 || kind === 50 || kind === 117) {
        // '1' changed, '2' renamed (the name it had follows, and is passed over), 'u' in conflict: a fixed number
        // of fields, then the name.
        let at = 0;
        for (let k = kind === 49 ? 8 : kind === 50 ? 9 : 10; k > 0 && at >= 0; k--) at = rec.indexOf(' ', at) + 1 || -1;
        if (kind === 50) i++;
        if (at < 0) continue;
        name = rec.slice(at);
        x = rec.charCodeAt(2);
        y = rec.charCodeAt(3);
        sub = rec.charCodeAt(5) === 83;   // a repository inside this one is not a file
        if (kind === 117) x = y = 85;
      } else continue;
      if (sub || name.length === 0 || !name.startsWith(prefix!) || name.endsWith('/')) continue;
      // Gone from the folder; new to git; or changed (a file in conflict is there, and is changed).
      const status = x === 85 ? CHANGED : y === 68 || (x === 68 && y === 46) ? GONE : x === 63 || x === 65 || y === 65 ? NEW : CHANGED;
      const was = byName.get(name);
      if (was) {   // taken out of git's list and still in the folder: one file, changed
        was.status = CHANGED;
        apart.add(was.path);
        continue;
      }
      const rel = name.slice(prefix!.length);
      const c: Changed = { path: root + '/' + rel, rel, status, added: -1, removed: -1 };
      list.push(c);
      byName.set(name, c);
    }
    // How many lines, for the files git knows from the last commit.
    const counts = list.length > 0 ? git([...ONLY_LOOK, 'diff', 'HEAD', '--numstat', '-z', ...PLAIN, '--', '.'], root) : null;
    if (counts !== null) {
      for (const rec of counts.split('\0')) {
        const a = rec.indexOf('\t'), b = rec.indexOf('\t', a + 1);
        if (a < 0 || b < 0) continue;
        const c = byName.get(rec.slice(b + 1));
        const added = Number(rec.slice(0, a)), removed = Number(rec.slice(a + 1, b));
        if (c && added >= 0 && removed >= 0 && !apart.has(c.path)) { c.added = added; c.removed = removed; }
      }
    }
    list.sort((p, q) => (p.rel < q.rel ? -1 : p.rel > q.rel ? 1 : 0));
    let sign = head + '\n' + prefix + '\n';
    for (const c of list) sign += `${c.rel}\t${c.status}\t${c.added}\t${c.removed}\n`;
    this.took = Date.now() - t0;
    if (sign === this.sign && this.known) return false;
    this.sign = sign;
    this.known = true;
    this.list = list;
    this.apart = apart;
    this.byPath.clear();
    for (const c of list) this.byPath.set(c.path, c);
    return true;
  }

  /** The lines of one file that differ from the last commit, top to bottom; `lines` is how many it has now. */
  marks(git: Git, root: string, path: string, lines: number): Mark[] {
    const c = this.byPath.get(path);
    if (!c || c.status === GONE || this.apart.has(path)) return [];
    if (c.status === NEW) return lines > 0 ? [{ from: 0, to: lines - 1, kind: NEW }] : [];
    const diff = git([...ONLY_LOOK, 'diff', 'HEAD', '-U0', ...PLAIN, '--', c.rel], root);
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
