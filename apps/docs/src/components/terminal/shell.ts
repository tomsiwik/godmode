// The /v2 terminal's shell: just-bash (a virtual bash with an in-memory
// filesystem), in a single user's home, with `godmode` as its one program. It
// replays the real CLI, captured by scripts/capture-cli-output.mjs into
// cli-output.json, including what each command leaves in the home (~/.godmode).
// Extensions install for real as far as the home goes: each one's captured
// install session (what it says, the files it leaves, its help, its line in
// `ext list`, its uninstall) plays back against what's installed now.
import {
  Bash,
  type CommandName,
  defineCommand,
  type IFileSystem,
} from "just-bash";
import captured from "./cli-output.json";

export const HOME = "/home/user";

interface Output {
  stdout: string;
  stderr: string;
  code: number;
}
interface Captured extends Output {
  dirs: string[];
  files: Record<string, string>;
}
interface Session {
  install: Captured;
  list: Output;
  interfaces: string[];
  help: Record<string, Output>;
  uninstall: Output;
}

const COMMANDS: Record<string, Captured> = captured.commands;
const EXTENSIONS: Record<string, Session> = captured.extensions;
const BUILT_INS = ["ext", "agent", "permissions"];
// Enough to look around the home; everything else is "command not found".
const SHELL_COMMANDS: CommandName[] = [
  "ls",
  "pwd",
  "cat",
  "tree",
  "find",
  "echo",
  "clear",
  "whoami",
];
const MANIFESTS = `${HOME}/.godmode/extensions`;

const withName = <T extends Output>(o: T, name: string): T => ({
  ...o,
  stdout: o.stdout.replaceAll("{name}", name),
  stderr: o.stderr.replaceAll("{name}", name),
});

const lookup = (args: string[]): Captured => {
  const known = COMMANDS[args.join(" ")];
  if (known) return known;
  const name = args[0];
  // A built-in's command that isn't replayable here (it would fetch or start
  // a run): its usage.
  if (BUILT_INS.includes(name)) return COMMANDS[name];
  return withName(captured.unknown as Captured, name);
};

/** Installed now: the manifests in ~/.godmode/extensions (as the CLI reads). */
const installed = async (fs: IFileSystem) =>
  (await fs.exists(MANIFESTS))
    ? (await fs.readdir(MANIFESTS))
        .filter((f) => f.endsWith(".json"))
        .map((f) => f.slice(0, -5))
        .sort()
    : [];

const leave = async (fs: IFileSystem, c: Captured) => {
  for (const d of c.dirs) await fs.mkdir(`${HOME}/${d}`, { recursive: true });
  for (const [f, content] of Object.entries(c.files))
    await fs.writeFile(`${HOME}/${f}`, content.replaceAll("{home}", HOME));
};

const fail = (stderr: string, code = 1): Output => ({
  stdout: "",
  stderr,
  code,
});

/** `godmode ext …` against what's installed. */
const ext = async (fs: IFileSystem, args: string[]): Promise<Output | null> => {
  const [sub, ...more] = args;
  // -g / --global: the home is the working directory here, so both scopes
  // are the same ~/.godmode.
  const rest = more.filter((a) => a !== "-g" && a !== "--global");
  const name = rest[0];
  const has = async () => !!name && (await installed(fs)).includes(name);
  if (sub === "install") {
    if (!name) return fail("Usage: godmode ext install [-g] <name|folder>\n");
    const session = EXTENSIONS[name];
    const c = session
      ? session.install
      : withName(captured.unknownInstall as Captured, name);
    await leave(fs, c);
    return c;
  }
  if (sub === "uninstall" || sub === "update") {
    if (!name) return fail(`Usage: godmode ext ${sub} [-g] <name>\n`);
    if (!(await has())) return fail(`Extension "${name}" not found\n`);
    const session = EXTENSIONS[name];
    if (sub === "update") {
      await leave(fs, session.install);
      return session.install;
    }
    await fs.rm(`${MANIFESTS}/${name}.json`);
    return session.uninstall;
  }
  if (sub === "list") {
    const names = await installed(fs);
    if (!names.length) return COMMANDS["ext list"];
    // Project scope first, then global (the same folder here: shadowed).
    const rows = names.flatMap((n) =>
      (EXTENSIONS[n]?.list.stdout ?? "").split("\n").filter(Boolean),
    );
    const project = rows.filter((r) => r.includes("[project]"));
    const global = rows.filter((r) => !r.includes("[project]"));
    return {
      stdout: `${[...project, ...global].join("\n")}\n`,
      stderr: "",
      code: 0,
    };
  }
  return null;
};

const godmode = defineCommand("godmode", async (args, ctx) => {
  const home = (s: string) => s.replaceAll("{home}", HOME);
  const done = (o: Output) => ({
    stdout: home(o.stdout),
    stderr: home(o.stderr),
    exitCode: o.code,
  });
  if (args[0] === "ext") {
    const o = await ext(ctx.fs, args.slice(1));
    if (o) return done(o);
  }
  // An installed extension: its help (and each interface's).
  const session = EXTENSIONS[args[0]];
  if (session && (await installed(ctx.fs)).includes(args[0])) {
    const iface = args[1] && !args[1].startsWith("-") ? args[1] : "";
    return done(session.help[iface] ?? session.help[""]);
  }
  const hit = lookup(args);
  await leave(ctx.fs, hit);
  return done(hit);
});

export interface Completion {
  /** Where the word being completed starts in the line. */
  start: number;
  /** What it could be (whole words; a folder ends in "/"). */
  options: string[];
}

export interface Shell {
  /** Runs a line; cwd persists between lines. */
  run(line: string): Promise<{ output: string; code: number }>;
  /** The prompt's path: ~ for the home. */
  cwd(): string;
  /** What the word before the cursor could complete to. */
  complete(line: string, cursor: number): Promise<Completion>;
}

export function createShell(): Shell {
  const bash = new Bash({
    cwd: HOME,
    env: { HOME, USER: "user" },
    commands: SHELL_COMMANDS,
    customCommands: [godmode],
  });
  let cwd = HOME;

  // Files and folders for a path word (relative to cwd, or ~/, or /).
  const paths = async (word: string) => {
    const slash = word.lastIndexOf("/");
    const dir = slash < 0 ? "" : word.slice(0, slash + 1);
    const base = word.slice(slash + 1);
    const abs = dir.startsWith("~")
      ? HOME + dir.slice(1)
      : dir.startsWith("/")
        ? dir
        : `${cwd}/${dir}`;
    const at = abs.replace(/\/+$/, "") || "/";
    if (!(await bash.fs.exists(at))) return [];
    const out: string[] = [];
    for (const name of (await bash.fs.readdir(at)).sort()) {
      if (
        !name.startsWith(base) ||
        (name.startsWith(".") && !base.startsWith("."))
      )
        continue;
      const st = await bash.fs.stat(`${at}/${name}`);
      out.push(dir + name + (st.isDirectory ? "/" : ""));
    }
    return out;
  };

  return {
    async run(line) {
      const r = await bash.exec(line, { cwd });
      if (r.env?.PWD) cwd = r.env.PWD;
      let stderr = r.stderr;
      // Not found (or left out of this shell): the one program there is.
      const missing = /^bash: ([^:]+):/.exec(stderr);
      if (r.exitCode === 127 && missing)
        stderr = `bash: ${missing[1]}: command not found\nThe only program here is godmode. Try 'godmode --help'.\n`;
      return { output: r.stdout + stderr, code: r.exitCode };
    },
    cwd: () =>
      cwd === HOME
        ? "~"
        : cwd.startsWith(`${HOME}/`)
          ? `~${cwd.slice(HOME.length)}`
          : cwd,
    async complete(line, cursor) {
      const before = line.slice(0, cursor);
      // The command this word belongs to: after the last ; | && ||.
      const seg = before.split(/;|\|\||&&|\|/).at(-1) ?? "";
      const start = cursor - (/\S*$/.exec(seg)?.[0].length ?? 0);
      const word = before.slice(start);
      const prev = seg
        .slice(0, seg.length - word.length)
        .split(/\s+/)
        .filter(Boolean);
      const names = await installed(bash.fs);
      const words = (() => {
        if (!prev.length) return [...SHELL_COMMANDS, "cd", "godmode"];
        if (prev[0] !== "godmode") return null;
        const p = prev.filter((a) => a !== "-g" && a !== "--global");
        if (p.length === 1)
          return [...BUILT_INS, ...names, "--help", "-h", "--version", "-v"];
        if (p[1] === "ext") {
          if (p.length === 2)
            return [
              "install",
              "uninstall",
              "update",
              "list",
              "create",
              "--help",
              "-g",
            ];
          if (p.length === 3 && p[2] === "install")
            return [...Object.keys(EXTENSIONS), "-g"];
          if (p.length === 3 && (p[2] === "uninstall" || p[2] === "update"))
            return names;
          return [];
        }
        if (p[1] === "agent" && p.length === 2)
          return [
            "start",
            "send",
            "attach",
            "output",
            "status",
            "list",
            "--help",
          ];
        if (p[1] === "permissions") {
          if (p.length === 2) return ["list", "explain", "--help"];
          if (p.length === 3 && p[2] === "explain") return names;
          return [];
        }
        if (names.includes(p[1]) && p.length === 2)
          return [...(EXTENSIONS[p[1]]?.interfaces ?? []), "--help"];
        return [];
      })();
      const options = words
        ? [...new Set(words)].filter((w) => w.startsWith(word))
        : await paths(word);
      return { start, options };
    },
  };
}
