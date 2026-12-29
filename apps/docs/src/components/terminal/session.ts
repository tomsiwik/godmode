// The landing page terminal's shell: just-bash in a single user's home, with
// the real godmode CLI (packages/cli, bundled by godmode-browser.ts) as its
// one program. Both work on the same virtual filesystem (./vfs), kept between
// visits by a store. Runs in a worker (./shell.worker).
import { Bash, type CommandName, defineCommand } from "just-bash";
import { feed, installGlobals, runProgram } from "./node/process";
import type { Store } from "./store";
import {
  BUNDLED_EXTENSIONS,
  bashFs,
  fingerprint,
  fs,
  HOME,
  restore,
  snapshot,
  wipeHome,
} from "./vfs";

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
const INTERRUPTED = 130;
// Stands for $? in a command split off its line.
const STATUS = "\0";

export interface Completion {
  /** Where the word being completed starts in the line. */
  start: number;
  /** What it could be (whole words; a folder ends in "/"). */
  options: string[];
}

export interface SessionOptions {
  columns: number;
  rows: number;
  store: Store;
  /** Output, as it's produced. */
  write(data: string): void;
}

/** `a && b; c` as its commands, each run on its own so that output shows as
 *  it's produced. Null: pipes, redirections and the like, for bash as a whole. */
function split(line: string) {
  const steps: { after: string; text: string }[] = [];
  let quote = "";
  let after = ";";
  let text = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    const pair = line.slice(i, i + 2);
    if (quote !== "'" && (c === "`" || pair === "$(")) return null;
    if (quote !== "'" && pair === "$?") {
      text += STATUS;
      i++;
    } else if (c === "\\" && quote !== "'") {
      text += pair;
      i++;
    } else if (quote) {
      if (c === quote) quote = "";
      text += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      text += c;
    } else if (c === ";" || pair === "&&" || pair === "||") {
      steps.push({ after, text });
      after = c === ";" ? c : pair;
      if (c !== ";") i++;
      text = "";
    } else if (/[|&<>(){}#\n]/.test(c)) return null;
    else text += c;
  }
  if (text.trim() || after !== ";") steps.push({ after, text });
  const compound =
    /^\s*($|(if|then|else|elif|fi|for|while|until|do|done|case|esac|select|function)\b)/;
  return quote || steps.some((s) => compound.test(s.text)) ? null : steps;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal output
const COLOURS = /\x1b\[[0-9;]*m/g;

export async function createSession({
  columns,
  rows,
  store,
  write,
}: SessionOptions) {
  installGlobals(columns, rows);
  let cwd = HOME;
  // Variables set in this visit.
  let env: Record<string, string> = {};
  // The last command's exit code: $?.
  let status = 0;
  let interrupt = new AbortController();
  /** Commands write to the terminal, not to a pipe or a file. */
  let direct = false;

  const saved = await store.load();
  if (saved) {
    restore(saved.entries);
    if (fs.existsSync(saved.cwd)) cwd = saved.cwd;
  }
  const state = () => `${cwd}\n${fingerprint()}`;
  let stored = state();

  const godmode = defineCommand("godmode", async (args, ctx) => {
    const { run } = await import("virtual:godmode-cli");
    const out = { stdout: "", stderr: "" };
    const tty = direct;
    // A byte per character.
    const piped = Uint8Array.from(String(ctx.stdin), (c) => c.charCodeAt(0));
    const exitCode = await runProgram(() => run(args), {
      argv: args,
      // Every variable: which were exported is lost from line to line.
      env: Object.fromEntries(ctx.env),
      cwd: ctx.cwd,
      columns,
      rows,
      tty,
      stdin: tty ? undefined : new TextDecoder().decode(piped),
      write: (data, to) => {
        if (tty) write(data);
        else out[to] += data.replace(COLOURS, "");
      },
      signal: interrupt.signal,
    });
    return { ...out, exitCode };
  });

  // Back to the first visit: the files, the stored snapshot, the variables.
  let cleared = false;
  const reset = defineCommand("reset", async () => {
    wipeHome();
    await store.clear();
    cleared = true;
    return { stdout: "Files cleared.\n", stderr: "", exitCode: 0 };
  });

  const bash = new Bash({
    fs: bashFs,
    cwd: HOME,
    env: { HOME, USER: "user" },
    commands: SHELL_COMMANDS,
    customCommands: [godmode, reset],
    // It guards a host from JavaScript in scripts; this shell runs none.
    defenseInDepth: false,
  });

  const exec = async (text: string) => {
    const script = text.replaceAll(STATUS, String(status));
    const r = await bash.exec(script, { cwd, env, signal: interrupt.signal });
    cwd = r.env.PWD || cwd;
    env = r.env;
    if (cleared) {
      cleared = false;
      cwd = HOME;
      env = {};
      stored = state();
    }
    let { stderr } = r;
    // Not found (or left out of this shell): the one program there is.
    const missing = /^bash: ([^:]+):/.exec(stderr);
    if (r.exitCode === 127 && missing)
      stderr = `bash: ${missing[1]}: command not found\nThe only program here is godmode. Try 'godmode --help'.\n`;
    if (!interrupt.signal.aborted) write(r.stdout + stderr);
    status = interrupt.signal.aborted ? INTERRUPTED : r.exitCode;
  };

  /** Installed extensions' manifests by name: the project's (the nearest
   *  .godmode at or above cwd) before the home's, as the CLI looks them up. */
  const installed = () => {
    let project = cwd;
    while (project && !fs.existsSync(`${project}/.godmode`))
      project = project.slice(0, project.lastIndexOf("/"));
    const found = new Map<string, string>();
    for (const root of [HOME, project]) {
      const dir = `${root}/.godmode/extensions`;
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir) as string[])
        if (file.endsWith(".json"))
          found.set(file.slice(0, -5), `${dir}/${file}`);
    }
    return found;
  };
  const interfaces = (manifest = ""): string[] => {
    try {
      const { interfaces } = JSON.parse(
        fs.readFileSync(manifest, "utf8") as string,
      );
      return Object.keys(interfaces);
    } catch {
      return [];
    }
  };

  // Files and folders for a path word (relative to cwd, or ~/, or /).
  const paths = (word: string) => {
    const slash = word.lastIndexOf("/");
    const dir = slash < 0 ? "" : word.slice(0, slash + 1);
    const base = word.slice(slash + 1);
    const abs = dir.startsWith("~")
      ? HOME + dir.slice(1)
      : dir.startsWith("/")
        ? dir
        : `${cwd}/${dir}`;
    const at = abs.replace(/\/+$/, "") || "/";
    if (!fs.existsSync(at) || !fs.statSync(at).isDirectory()) return [];
    const out: string[] = [];
    for (const name of (fs.readdirSync(at) as string[]).sort()) {
      if (
        !name.startsWith(base) ||
        (name.startsWith(".") && !base.startsWith("."))
      )
        continue;
      const st = fs.statSync(`${at}/${name}`);
      out.push(dir + name + (st.isDirectory() ? "/" : ""));
    }
    return out;
  };

  return {
    /** Runs a line; the folder, variables and files persist between lines. */
    async run(line: string): Promise<number> {
      interrupt = new AbortController();
      const steps = split(line);
      direct = !!steps;
      for (const { after, text } of steps ?? [{ after: ";", text: line }]) {
        if ((after === "&&" && status) || (after === "||" && !status)) continue;
        await exec(text);
        if (interrupt.signal.aborted) break;
      }
      const now = state();
      if (now !== stored) {
        await store.save({ cwd, entries: snapshot() });
        stored = now;
      }
      return status;
    },
    /** Keys typed while a line runs. */
    input(data: string) {
      if (feed(data) || interrupt.signal.aborted) return;
      write("^C\n");
      interrupt.abort();
    },
    /** The prompt's path: ~ for the home. */
    cwd: () =>
      cwd === HOME
        ? "~"
        : cwd.startsWith(`${HOME}/`)
          ? `~${cwd.slice(HOME.length)}`
          : cwd,
    /** What the word before the cursor could complete to. */
    complete(line: string, cursor: number): Completion {
      const before = line.slice(0, cursor);
      // The command this word belongs to: after the last ; | && ||.
      const seg = before.split(/;|\|\||&&|\|/).at(-1) ?? "";
      const start = cursor - (/\S*$/.exec(seg)?.[0].length ?? 0);
      const word = before.slice(start);
      const prev = seg
        .slice(0, seg.length - word.length)
        .split(/\s+/)
        .filter(Boolean);
      const manifests = installed();
      const names = [...manifests.keys()].sort();
      const words = (() => {
        if (!prev.length) return [...SHELL_COMMANDS, "cd", "reset", "godmode"];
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
            return /^[.~/]/.test(word)
              ? null
              : [...(fs.readdirSync(BUNDLED_EXTENSIONS) as string[]), "-g"];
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
          return [...interfaces(manifests.get(p[1])), "--help"];
        return [];
      })();
      const options = words
        ? [...new Set(words)].filter((w) => w.startsWith(word))
        : paths(word);
      return { start, options };
    },
  };
}

export type Session = Awaited<ReturnType<typeof createSession>>;
