// Runs the landing page terminal's shell without a browser: bundles its session
// as Vite does for the page (the real CLI on the browser's stand-ins for Node)
// and types commands into it. Its files are in memory: nothing here touches the
// disk's. Needs the network (petstore3.swagger.io).
//
//   node scripts/verify-terminal.mjs

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { godmodeBrowser } from "../godmode-browser.ts";

const terminal = resolve(import.meta.dirname, "../src/components/terminal");
const outDir = mkdtempSync(join(tmpdir(), "godmode-terminal-"));
await build({
  configFile: false,
  logLevel: "error",
  plugins: [godmodeBrowser()],
  build: {
    outDir,
    minify: false,
    modulePreload: false,
    // An app's build, not a library's: Vite treats process.env differently.
    rolldownOptions: {
      input: `${terminal}/session.ts`,
      preserveEntrySignatures: "strict",
      output: { entryFileNames: "session.js" },
    },
  },
});

// The bundle replaces these globals, as it does in its worker.
const { stdout, exit } = process;
const say = (text) => stdout.write(text);
const { createSession } = await import(
  pathToFileURL(join(outDir, "session.js")).href
);

const size = /const HELP = \{ rows: (\d+), columns: (\d+) \}/.exec(
  readFileSync(`${terminal}/godmode-terminal.tsx`, "utf8"),
);
let saved;
const store = {
  load: async () => saved,
  save: async (s) => {
    saved = structuredClone(s);
  },
  clear: async () => {
    saved = undefined;
  },
};
let output = "";
const session = await createSession({
  columns: 64,
  rows: 21,
  store,
  write: (data) => {
    output += data;
  },
});
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const run = async (line, expected, code = 0, keys = []) => {
  output = "";
  const running = session.run(line);
  for (const key of keys) {
    await pause(60);
    session.input(key);
  }
  const actual = await running;
  say(`$ ${line}\n${output}[exit ${actual}]\n\n`);
  assert.match(output, expected, line);
  assert.equal(actual, code, line);
  return output;
};

try {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal output
  const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
  const help = plain(await run("godmode --help", /control surface/));
  const lines = help.split("\n").slice(0, -1);
  assert.deepEqual(
    size?.slice(1).map(Number),
    [lines.length, Math.max(...lines.map((l) => l.length))],
    "HELP in godmode-terminal.tsx is the size of godmode --help",
  );
  await run("godmode --version", /^godmode \d+\.\d+\.\d+/);
  await run("godmode ext list", /No extensions installed/);
  await run(
    "godmode ext install petstore",
    /Fetching .+\nParsed \d+ routes.+\nRegistered "petstore"/,
  );
  await run("godmode ext list", /petstore\t\[project\]/);
  await run("godmode petstore api", /Petstore API[\s\S]+Resources:/);
  await run(
    "godmode petstore api GET pet findByStatus status==available",
    /"status": "available"/,
  );
  await run("godmode petstore api GET pet 1 | cat", /./, 0);
  await run("ls -a ~/.godmode/extensions", /petstore\.json/);
  await run("tree -a .godmode", /petstore\.json/);
  await run(
    "godmode ext create",
    /Required[\s\S]+Saved \/home\/user\/my-api\/manifest\.yaml/,
    0,
    [
      "\r",
      ..."my-api",
      "\r",
      "\r",
      ..."https://petstore3.swagger.io/api/v3/openapi.json",
      "\r",
      ..."https://petstore3.swagger.io/api/v3",
      "\r",
      "y",
      "\r",
      "\x1b[B",
      "\r",
      "y",
    ],
  );
  await run("cat my-api/manifest.yaml", /type: api-key/);
  await run("godmode ext install ./my-api", /Registered "my-api"/);
  await run("godmode ext create", /Aborted/, 0, ["a", "\x03"]);
  await run("godmode ext uninstall petstore", /Removed "petstore"/);
  await run("godmode ext list; godmode bogus", /my-api[\s\S]+'bogus'/, 3);
  await run("echo $?; echo '$?' && echo ok", /^3\n\$\?\nok\n/);
  await run("godmode permissions explain nope api pets", /not found/, 1);
  await run("godmode ext install claude-code-channels", /cannot start/, 1);
  await run("godmode agent start hi", /cannot start/, 1);
  await run("godmode agent list", /^\[\]/);
  await run("export GODMODE_DRY_RUN=1", /^$/);
  await run("echo MY_API_API_KEY=placeholder > .env", /^$/);
  await run(
    "godmode my-api api GET pet 1",
    /^GET https:.+\/pet\/1\n {2}X-API-Key: placeholder\n$/,
  );
  await run("bogus", /only program here is godmode/, 127);
  assert(saved?.entries.some((e) => e.path.endsWith("/my-api.json")));
  await run("reset", /cleared/);
  assert.equal(saved, undefined, "reset forgets the snapshot");
  await run("ls -a", /^(?![\s\S]*godmode)/);
  say("Terminal verified.\n");
  exit(0);
} catch (error) {
  say(`${error.stack}\n`);
  exit(1);
}
