// Captures the real godmode CLI for the /v2 terminal demo, which replays it in
// a virtual shell (just-bash). Each command runs in its own empty home (also
// its working directory), so nothing local leaks into the page; besides its
// output, what it leaves in that home (e.g. ~/.godmode) is recorded, so the
// demo's home shows the same after running it.
//
//   pnpm --filter docs capture-cli   (after building packages/cli)

import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, "../../../packages/cli/dist/index.js");
const out = join(here, "../src/components/terminal/cli-output.json");

// Read-only commands, each in a fresh home. (Installs are captured below, in
// throwaway homes too; nothing here starts an agent run.)
const COMMANDS = [
  "",
  "--help",
  "-h",
  "-v",
  "--version",
  "ext",
  "ext --help",
  "ext -h",
  "ext list",
  "agent",
  "agent --help",
  "agent list",
  "permissions",
  "permissions --help",
  "permissions list",
];
// An unknown extension: its message with the name as {name}.
const UNKNOWN = "__extension__";
const HOME = "{home}";

const walk = (root, dir = root, acc = { dirs: [], files: {} }) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    const rel = relative(root, p);
    if (e.isDirectory()) {
      acc.dirs.push(rel);
      walk(root, p, acc);
    } else if (e.isFile()) {
      acc.files[rel] = readFileSync(p, "utf8").replaceAll(root, HOME);
    }
  }
  return acc;
};

// Runs the CLI in a home (also its working directory).
const exec = (home, args, timeout = 10_000) => {
  const r = spawnSync(process.execPath, [cli, ...args], {
    cwd: home,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      NO_COLOR: "1",
    },
    encoding: "utf8",
    timeout,
  });
  if (r.error) throw r.error;
  return {
    stdout: r.stdout.replaceAll(home, HOME),
    stderr: r.stderr.replaceAll(home, HOME),
    code: r.status ?? 1,
  };
};

const run = (args) => {
  const home = mkdtempSync(join(tmpdir(), "godmode-capture-"));
  try {
    return { ...exec(home, args), ...walk(home) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
};

// The extensions `godmode ext install <name>` knows by name (the CLI's own
// lookup, next to its build), each captured as a session in one throwaway
// home: install (what it prints and leaves in ~/.godmode), list, its help and
// each of its interfaces' help, then uninstall. A manifest past MAX_FILE is
// kept as a summary (its compiled routes would make the page megabytes).
const extensionsDir = join(dirname(cli), "../../../extensions");
const MAX_FILE = 16_000;
const summarize = (text) => {
  try {
    const m = JSON.parse(text);
    const interfaces = Object.fromEntries(
      Object.entries(m.interfaces ?? {}).map(([k, v]) => [
        k,
        { routes: `(${v?.routes?.length ?? 0} compiled routes)` },
      ]),
    );
    return `${JSON.stringify({ ...m, interfaces }, null, 2)}\n`;
  } catch {
    return `${text.slice(0, MAX_FILE)}\n…\n`;
  }
};
const session = (name) => {
  const home = mkdtempSync(join(tmpdir(), "godmode-capture-"));
  try {
    const install = { ...exec(home, ["ext", "install", name], 120_000) };
    const { dirs: allDirs, files: allFiles } = walk(home);
    // An npm-installed one: its package's folders, not their contents.
    const pkgDepth = (p) => {
      const i = p.split("/").indexOf("node_modules");
      return i < 0 ? 0 : p.split("/").length - i;
    };
    // Only what godmode leaves (~/.godmode), not npm's cache.
    const ours = (p) => p === ".godmode" || p.startsWith(".godmode/");
    // node_modules/<package> or node_modules/@scope/<package>, no deeper.
    const pkgDir = (d) => {
      const parts = d.split("/");
      const i = parts.indexOf("node_modules");
      if (i < 0) return true;
      const rest = parts.slice(i + 1);
      return rest.length <= 1 || (rest.length === 2 && rest[0].startsWith("@"));
    };
    const dirs = allDirs.filter((d) => ours(d) && pkgDir(d));
    const files = Object.fromEntries(
      Object.entries(allFiles)
        .filter(
          ([f]) =>
            ours(f) && pkgDepth(f) === 0 && !f.endsWith("package-lock.json"),
        )
        .map(([f, text]) => [
          f,
          text.length > MAX_FILE ? summarize(text) : text,
        ]),
    );
    const manifest = files[`.godmode/extensions/${name}.json`];
    const interfaces = manifest
      ? Object.keys(JSON.parse(manifest).interfaces ?? {})
      : [];
    const help = { "": exec(home, [name, "--help"]) };
    for (const i of interfaces) help[i] = exec(home, [name, i, "--help"]);
    return {
      install: { ...install, dirs, files },
      list: exec(home, ["ext", "list"]),
      interfaces,
      help,
      uninstall: exec(home, ["ext", "uninstall", name]),
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
};

const commands = {};
for (const c of COMMANDS) commands[c] = run(c ? c.split(" ") : []);
const unknown = run([UNKNOWN]);
for (const k of ["stdout", "stderr"])
  unknown[k] = unknown[k].replaceAll(UNKNOWN, "{name}");
const extensions = {};
for (const e of readdirSync(extensionsDir, { withFileTypes: true }))
  if (e.isDirectory()) {
    extensions[e.name] = session(e.name);
    console.log(
      `captured ${e.name}: ${extensions[e.name].install.stderr.trim().split("\n").at(-1)}`,
    );
  }
// Installing a name it doesn't know: its message with the name as {name}.
const UNKNOWN_EXT = "notarealextension";
const unknownInstall = run(["ext", "install", UNKNOWN_EXT]);
for (const k of ["stdout", "stderr"])
  unknownInstall[k] = unknownInstall[k].replaceAll(UNKNOWN_EXT, "{name}");
writeFileSync(
  out,
  `${JSON.stringify({ commands, unknown, extensions, unknownInstall }, null, 2)}\n`,
);
console.log(
  `wrote ${COMMANDS.length} commands, ${Object.keys(extensions).length} extensions to ${out}`,
);
