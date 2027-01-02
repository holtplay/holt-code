// What differs from the last commit: which files, and in one file which lines. Asked of git, a command at a time.

// A name with a part that is empty, `.` or `..`, among names that end in \0 or alone: it leads somewhere else.
const OUT = /(^|\0|\/)(\.\.?)?\/|(^|\0|\/)\.\.?(\0|$)|\/(\0|$)|(^|\0)\0/;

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

// git only looks, and runs nothing a repository names: no program that watches the files, none of its hooks, names
// taken as they are written (not as patterns), and for what it shows of a file no program of the repository's to
// turn it into text. It writes nothing either (git-lfs, where the person has it and the repository uses it, keeps
// its own copy of a changed file, as it does whenever git looks). A repository inside this one has settings of
// its own, and is not looked into.
const ONLY_LOOK = [
  '--literal-pathspecs', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
  '-c', 'diff.autoRefreshIndex=false', '-c', 'core.quotepath=false',
];
const PLAIN = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--no-relative', '--inter-hunk-context=0', '--ignore-submodules=all'];

// The repository's own settings are read before anything is asked of it, and only settings known here to start
// nothing are let by: with any other, the folder is left alone. A setting that names a program is known here only
// where what is asked never comes to it (git fetches nothing: a repository that holds only part of its files, and
// would fetch the rest, is not among these), or where it is set aside above.
const WHOLE = new Set([
  'branch', 'user', 'author', 'committer', 'pull', 'push', 'init', 'color', 'advice', 'gui', 'rebase', 'fetch', 'commit',
  'tag', 'submodule', 'status', 'format', 'apply', 'rerere', 'gc', 'maintenance', 'pack', 'index', 'feature', 'column', 'help',
  'http', 'credential', 'url', 'gpg', 'gitflow', 'checkout', 'stash', 'i18n', 'blame', 'receive', 'transfer', 'worktree',
  'sendemail', 'notes', 'ssh',
]);
const CORE = new Set([
  'repositoryformatversion', 'filemode', 'bare', 'logallrefupdates', 'ignorecase', 'precomposeunicode', 'symlinks', 'autocrlf',
  'eol', 'safecrlf', 'hookspath', 'fsmonitor', 'untrackedcache', 'quotepath', 'longpaths', 'protectntfs', 'protecthfs',
  'sparsecheckout', 'sparsecheckoutcone', 'commentchar', 'abbrev', 'compression', 'bigfilethreshold', 'preloadindex',
  'sshcommand', 'editor', 'pager', 'whitespace', 'trustctime', 'checkstat', 'commitgraph', 'sharedrepository',
]);
const REMOTE = new Set(['url', 'fetch', 'pushurl', 'push', 'tagopt', 'prune', 'prunetags', 'mirror', 'skipdefaultupdate', 'gh-resolved', 'followremotehead', 'pushdefault']);
const DIFF = new Set([
  'renames', 'algorithm', 'colormoved', 'colormovedws', 'context', 'interhunkcontext', 'relative', 'noprefix', 'mnemonicprefix',
  'submodule', 'ignoresubmodules', 'tool', 'guitool', 'renamelimit', 'wserrorhighlight', 'statgraphwidth', 'indentheuristic',
]);
const MERGE = new Set(['conflictstyle', 'ff', 'tool', 'guitool', 'renamelimit', 'renames', 'directoryrenames', 'log', 'autostash', 'stat']);
// Settings kept for one of several folders of a repository are read with the rest, so they may be there.
const EXTENSIONS = new Set(['objectformat', 'refstorage', 'worktreeconfig', 'relativeworktrees']);
// Of a filter, the program every changed file is passed through: only what git-lfs writes there. And of git-lfs's
// own settings only those that name no program and no place to keep its files.
const LFS = new Set([
  'git-lfs clean -- %f', 'git-lfs smudge -- %f', 'git-lfs filter-process', 'git-lfs smudge --skip -- %f',
  'git-lfs filter-process --skip', 'git-lfs clean %f', 'git-lfs smudge %f', 'true', 'false',
]);
const LFS_PLAIN = new Set(['repositoryformatversion', 'url', 'pushurl', 'fetchinclude', 'fetchexclude', 'locksverify']);
const LFS_OF = new Set(['access', 'locksverify']);

function trusted(settings: string): boolean {
  if (settings.length > 0 && !settings.endsWith('\0')) return false;   // not the list that was asked for
  for (const rec of settings.split('\0')) {
    if (rec.length === 0) continue;
    const cut = rec.indexOf('\n');
    const key = (cut < 0 ? rec : rec.slice(0, cut)).toLowerCase(), value = cut < 0 ? '' : rec.slice(cut + 1);
    const a = key.indexOf('.'), b = key.lastIndexOf('.');
    if (a <= 0) return false;
    const section = key.slice(0, a), name = key.slice(b + 1), plain = a === b;
    if (WHOLE.has(section)) continue;
    if (section === 'core' && plain && CORE.has(name)) continue;
    if (section === 'remote' && REMOTE.has(name)) continue;
    if (section === 'lfs' && (plain ? LFS_PLAIN.has(name) : LFS_OF.has(name) && /^https?:\/\//.test(key.slice(4)))) continue;
    if (section === 'diff' && plain && DIFF.has(name)) continue;
    if (section === 'merge' && plain && MERGE.has(name)) continue;
    if (section === 'extensions' && plain && EXTENSIONS.has(name)) continue;
    if (key.startsWith('filter.lfs.') && LFS.has(value.trim())) continue;
    return false;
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
  private fails = 0;
  private sign = '';
  /** Files git no longer lists that are still in the folder: it has no lines to tell of them. */
  private apart = new Set<string>();

  /** The repository's settings start nothing; null when they could not be read. Asked before each thing asked of it. */
  private safe(git: Git, root: string): boolean | null {
    // The repository's own, and where it keeps settings for one of several folders, those too. The person's own
    // settings, and the machine's, are theirs to make.
    const settings = git([...ONLY_LOOK, 'config', '--local', '--list', '-z'], root);
    if (settings === null || !trusted(settings)) return settings === null ? null : false;
    if (!/(^|\0)extensions\.worktreeconfig(\n|\0|$)/i.test(settings)) return true;   // also where it has no value, which is yes
    // Asked for by themselves they are an error where there are none; so all settings are asked for, each with
    // where it is from, and those from there are picked out.
    const all = git([...ONLY_LOOK, 'config', '--list', '-z', '--show-scope'], root);
    if (all === null) return null;
    const parts = all.split('\0');
    let more = '';
    for (let i = 0; i + 1 < parts.length; i += 2) if (parts[i] === 'worktree') more += parts[i + 1] + '\0';
    return trusted(more);
  }

  /** No file in git's own list has a name that leads out of the repository (git would read the file there, and
   *  git-lfs keep a copy of it here). The list is read as it is: no file is opened for it. */
  private inside(git: Git, root: string, up: string): boolean | null {
    const names = git([...ONLY_LOOK, 'ls-files', '-z', '--full-name', '--', up === '' ? '.' : up], root);
    return names === null ? null : !OUT.test(names);
  }

  /** Read the list again. True when it is not what it was. */
  read(git: Git, root: string): boolean {
    const t0 = Date.now();
    // Which repository the folder is in, and what its settings say, is asked each time: a folder in none may be in
    // one later, a repository may come to be inside another, and settings that were safe may not stay so.
    // Where the folder is in its repository: '' at its top, else ending in /.
    // And the way up from it to the top: '' there, else ../ for each folder between.
    const where = git([...ONLY_LOOK, 'rev-parse', '--show-prefix', '--show-cdup'], root);
    const lines = where !== null ? where.split(/\r?\n/) : [];
    const told = lines.length === 3 && lines[2] === '' && /^(\.\.\/)*$/.test(lines[1]);   // a folder with a line break in its name is not read, nor one whose top is not above it
    let safe = told ? this.safe(git, root) : null;
    if (safe) safe = this.inside(git, root, lines[1]);
    const prefix = safe ? lines[0] : null;
    const status = prefix !== null ? git([...ONLY_LOOK, 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignore-submodules=all', '--no-renames', '--', '.'], root) : null;
    this.readAt = Date.now();
    this.took = this.readAt - t0;
    if (status === null) {
      // One answer that fails is not the end of the repository: what is known stays until it fails again and again.
      if (this.took >= 1500) this.took = 30000;   // and a git too slow to answer is asked seldom
      if (this.known && safe !== false && ++this.fails < 3) return false;   // but settings not known here end it at once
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
        if (kind === 117 && !(x === 68 && y === 68)) x = y = 85;   // in conflict; taken out on both sides, it is gone
      } else continue;
      if (sub || name.length === 0 || !name.startsWith(prefix!) || name.endsWith('/')) continue;
      if (OUT.test(name)) continue;   // a name that leads out of the folder is no file of it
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
    const counts = list.length > 0 && this.safe(git, root) ? git([...ONLY_LOOK, 'diff', 'HEAD', '--numstat', '-z', ...PLAIN, '--', '.'], root) : null;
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
    this.apart = apart;
    if (sign === this.sign && this.known) return false;
    this.sign = sign;
    this.known = true;
    this.list = list;
    this.byPath.clear();
    for (const c of list) this.byPath.set(c.path, c);
    return true;
  }

  /** The lines of one file that differ from the last commit, top to bottom; `lines` is how many it has now. */
  marks(git: Git, root: string, path: string, lines: number): Mark[] {
    const c = this.byPath.get(path);
    if (!c || c.status === GONE || this.apart.has(path)) return [];
    if (c.status === NEW) return lines > 0 ? [{ from: 0, to: lines - 1, kind: NEW }] : [];
    const out: Mark[] = [];
    if (!this.safe(git, root)) return out;
    const diff = git([...ONLY_LOOK, 'diff', 'HEAD', '-U0', ...PLAIN, '--', c.rel], root);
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
