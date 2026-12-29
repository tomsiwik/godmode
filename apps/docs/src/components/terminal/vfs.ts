// The terminal's filesystem: one in-memory `fs` (memfs) that the CLI uses
// through node:fs and just-bash through its own interface. The home is kept in
// IndexedDB between visits (./store).
import type { IFileSystem } from "just-bash";
import { createFsFromVolume, Volume } from "memfs";
import { posix } from "path-browserify";
import cliLicense from "../../../../../packages/cli/LICENSE?raw";
import cliPackage from "../../../../../packages/cli/package.json?raw";

export const HOME = "/home/user";
/** Where the CLI believes it is installed, laid out like this repository
 *  (CLI_DIR in godmode-browser.ts): it finds its extensions from there. */
const INSTALL_DIR = "/usr/lib/godmode";
export const BUNDLED_EXTENSIONS = `${INSTALL_DIR}/extensions`;

export const fs = createFsFromVolume(new Volume());

const manifests = import.meta.glob<string>(
  "../../../../../extensions/*/manifest.yaml",
  { query: "?raw", import: "default", eager: true },
);

const put = (path: string, content: string) => {
  fs.mkdirSync(posix.dirname(path), { recursive: true });
  fs.writeFileSync(path, content);
  fs.chmodSync(path, 0o444);
};
for (const [path, content] of Object.entries(manifests))
  put(`${BUNDLED_EXTENSIONS}/${path.split("/").slice(-2).join("/")}`, content);
put(`${INSTALL_DIR}/packages/cli/package.json`, cliPackage);
put(`${INSTALL_DIR}/packages/cli/LICENSE`, cliLicense);
for (const dir of [HOME, "/tmp"]) fs.mkdirSync(dir, { recursive: true });

// ── snapshots of the home ───────────────────────────────────

export interface Entry {
  path: string;
  /** Without content: a folder. */
  content?: Uint8Array<ArrayBuffer>;
  mtime: number;
}

const list = (dir: string) => (fs.readdirSync(dir) as string[]).sort();

function* walk(dir: string): Generator<string> {
  for (const name of list(dir)) {
    const path = posix.join(dir, name);
    yield path;
    if (fs.lstatSync(path).isDirectory()) yield* walk(path);
  }
}

/** Changes whenever something in the home does. */
export const fingerprint = () =>
  [...walk(HOME)]
    .map((path) => {
      const s = fs.lstatSync(path);
      return `${path}\0${s.ino}\0${s.size}\0${s.mtimeMs}`;
    })
    .join("\n");

const bytes = (path: string) =>
  new Uint8Array(fs.readFileSync(path) as Uint8Array);

export const snapshot = (): Entry[] =>
  [...walk(HOME)].map((path) => {
    const s = fs.statSync(path);
    const mtime = Number(s.mtimeMs);
    return s.isFile() ? { path, mtime, content: bytes(path) } : { path, mtime };
  });

export function wipeHome() {
  for (const name of list(HOME))
    fs.rmSync(posix.join(HOME, name), { recursive: true, force: true });
}

export function restore(entries: Entry[]) {
  for (const { path, content } of entries)
    if (content) fs.writeFileSync(path, content);
    else fs.mkdirSync(path, { recursive: true });
  // Once everything's in place: writing into a folder touches it.
  for (const { path, mtime } of entries)
    fs.utimesSync(path, mtime / 1000, mtime / 1000);
}

// ── just-bash's view ────────────────────────────────────────

interface Stats {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  mode: number;
  size: number;
  mtimeMs: number;
}
const toStat = (s: Stats) => ({
  isFile: s.isFile(),
  isDirectory: s.isDirectory(),
  isSymbolicLink: s.isSymbolicLink(),
  mode: s.mode & 0o7777,
  size: s.size,
  mtime: new Date(s.mtimeMs),
});
// just-bash's encodings are all names Buffer knows.
const encodingOf = (o?: { encoding?: string | null } | string) =>
  ((typeof o === "string" ? o : o?.encoding) ?? "utf8") as "utf8";
const data = (
  content: string | Uint8Array,
  o?: Parameters<typeof encodingOf>[0],
) =>
  typeof content === "string" ? Buffer.from(content, encodingOf(o)) : content;

export const bashFs: IFileSystem = {
  readFile: async (path, o) => fs.readFileSync(path, encodingOf(o)) as string,
  readFileBuffer: async (path) => bytes(path),
  writeFile: async (path, content, o) =>
    fs.writeFileSync(path, data(content, o)),
  appendFile: async (path, content, o) =>
    fs.appendFileSync(path, data(content, o)),
  exists: async (path) => fs.existsSync(path),
  stat: async (path) => toStat(fs.statSync(path)),
  lstat: async (path) => toStat(fs.lstatSync(path)),
  mkdir: async (path, o) => {
    fs.mkdirSync(path, { recursive: o?.recursive });
  },
  createExclusive: async (path, { mode, directory }) => {
    if (directory) fs.mkdirSync(path, { mode });
    else fs.writeFileSync(path, "", { flag: "wx", mode });
  },
  readdir: async (path) => list(path),
  rm: async (path, o) => {
    // rmSync wants `recursive` even for an empty folder.
    if (!o?.recursive && fs.existsSync(path) && fs.statSync(path).isDirectory())
      fs.rmdirSync(path);
    else fs.rmSync(path, o);
  },
  cp: async (from, to, o) => fs.cpSync(from, to, { recursive: o?.recursive }),
  mv: async (from, to) => fs.renameSync(from, to),
  resolvePath: (base, path) => posix.resolve(base, path),
  getAllPaths: () => [...walk("/")],
  chmod: async (path, mode) => fs.chmodSync(path, mode),
  symlink: async (target, path) => fs.symlinkSync(target, path),
  link: async (from, to) => fs.linkSync(from, to),
  readlink: async (path) => fs.readlinkSync(path) as string,
  realpath: async (path) => fs.realpathSync(path) as string,
  utimes: async (path, atime, mtime) => fs.utimesSync(path, atime, mtime),
};
