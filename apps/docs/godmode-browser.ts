import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const shim = (name: string) => at(`./src/components/terminal/node/${name}.ts`);

const HERE = at("./package.json");
const CLI = at("../../packages/cli/src/");
// Where the CLI's bundle would be in the terminal's filesystem (vfs.ts).
const CLI_DIR = "/usr/lib/godmode/packages/cli/dist";
// The CLI and the workspace packages it bundles. Vite would make their
// process.env an empty object; node/process.ts has it as process.environ.
const SOURCES = [
  CLI,
  at("../../packages/cli-tools/src/"),
  at("../../interfaces/"),
  at("../../commands/"),
];

const MODULES: Record<string, string> = {
  "virtual:godmode-cli": `${CLI}run.ts`,
  // Its package points at a build, which the docs don't need otherwise.
  "@godmode-cli/command-agent": at("../../commands/agent/src/index.ts"),
  child_process: shim("child-process"),
  crypto: shim("system"),
  fs: shim("fs"),
  "fs/promises": shim("fs-promises"),
  os: shim("system"),
  url: shim("system"),
};
// What its dependencies import from Node.
const DEPENDENCIES: Record<string, string> = {
  readline: shim("readline"),
  stream: shim("stream"),
};
const POLYFILLS: Record<string, string> = {
  buffer: "buffer/",
  events: "events/",
  path: "path-browserify",
};

/** Resolves what the godmode CLI needs from Node to the terminal's stand-ins,
 *  so that the landing page runs the CLI's own source. For the dev server's
 *  dependency bundles, only what dependencies need. */
export function godmodeBrowser({ optimizer = false } = {}): Plugin {
  const modules = optimizer ? DEPENDENCIES : { ...MODULES, ...DEPENDENCIES };
  return {
    name: "godmode-browser",
    enforce: "pre",
    applyToEnvironment: (environment) =>
      environment.config.consumer === "client",
    async resolveId(source, importer) {
      const name = source.replace(/^node:/, "");
      if (Object.hasOwn(modules, name)) return modules[name];
      if (Object.hasOwn(POLYFILLS, name))
        return this.resolve(POLYFILLS[name], HERE, { skipSelf: true });
      if (source === "./server.js" && importer?.includes("/interfaces/mcp/"))
        return shim("mcp-server");
    },
    transform(code, id) {
      if (!SOURCES.some((dir) => id.startsWith(dir))) return;
      return code
        .replaceAll("process.env", "process.environ")
        .replaceAll("import.meta.dirname", JSON.stringify(CLI_DIR))
        .replaceAll(
          "import.meta.url",
          JSON.stringify(`file://${CLI_DIR}/index.js`),
        );
    },
  };
}
