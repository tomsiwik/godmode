// `process`, `console` and `fetch` for one run of the CLI in the browser. They
// are the worker's globals (the page's own are untouched), replaced per run.
import { Buffer } from "buffer";
import { EventEmitter } from "events";

export const INSTALL = "Install the CLI to do this: npm i -g godmode";

/** Ends the program's stack where Node would end the process. */
class Exit extends Error {}

export interface ProgramOptions {
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  columns: number;
  rows: number;
  /** What's piped in; without it, stdin is the terminal. */
  stdin?: string;
  /** Whether output goes to the terminal rather than a pipe or file. */
  tty: boolean;
  write(data: string, to: "stdout" | "stderr"): void;
  /** Ctrl-C: ends the run with 130. */
  signal: AbortSignal;
}

// One key: an escape sequence or a character.
const KEYS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal input
  /\x1b(?:\[[0-9;?]*[@-~]|O.|[^[O])?|[^\x1b]/gsu;

/** Stdin fed with keys from the terminal, or with what's piped in. */
export class Stdin extends EventEmitter {
  isRaw = false;
  private queue: string[] = [];
  private flowing = false;
  private scheduled = false;

  constructor(private readonly piped?: string) {
    super();
  }
  get isTTY() {
    return this.piped === undefined;
  }
  setRawMode(raw: boolean) {
    this.isRaw = raw;
    return this;
  }
  resume() {
    this.flowing = true;
    this.schedule();
    return this;
  }
  pause() {
    this.flowing = false;
    return this;
  }
  push(data: string) {
    this.queue.push(...(data.match(KEYS) ?? []));
    this.schedule();
  }
  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    setTimeout(() => {
      this.scheduled = false;
      while (this.flowing && this.queue.length) {
        const key = this.queue.shift() as string;
        this.emit("data", key);
        // Enter may end this prompt: what follows is for the next one.
        if (key === "\r") return this.schedule();
      }
    });
  }
  async *[Symbol.asyncIterator]() {
    if (this.piped) yield Buffer.from(this.piped);
  }
}

const createProcess = (
  o: Omit<ProgramOptions, "signal">,
  end: (code: number) => void,
) => {
  const stream = (to: "stdout" | "stderr") => ({
    isTTY: o.tty,
    columns: o.columns,
    rows: o.rows,
    write: (data: unknown) => {
      o.write(String(data), to);
      return true;
    },
  });
  const env = { ...o.env };
  return {
    argv: ["node", "godmode", ...o.argv],
    env,
    // What the CLI's process.env is bundled as (godmode-browser.ts).
    environ: env,
    platform: "linux",
    version: "v24.0.0",
    versions: { node: "24.0.0" },
    pid: 1,
    cwd: () => o.cwd,
    nextTick: (f: (...a: unknown[]) => void, ...a: unknown[]) =>
      queueMicrotask(() => f(...a)),
    stdin: new Stdin(o.stdin),
    stdout: stream("stdout"),
    stderr: stream("stderr"),
    exit(code = 0): never {
      end(code);
      throw new Exit();
    },
  };
};

const scope = globalThis as unknown as {
  process: ReturnType<typeof createProcess>;
  Buffer: typeof Buffer;
};

export const stderr = (data: string) => scope.process.stderr.write(data);
export const exit = (code: number): never => scope.process.exit(code);

/** What modules see as they load, between runs. The CLI decides on colour
 *  then: it's loaded for a terminal. */
export function installGlobals(columns: number, rows: number) {
  scope.Buffer = Buffer;
  scope.process = createProcess(
    { argv: [], env: {}, cwd: "/", columns, rows, tty: true, write() {} },
    () => {},
  );
}

/** Feeds keys to the running program. False: it doesn't read them raw, so
 *  Ctrl-C is a signal rather than a key. */
export function feed(data: string): boolean {
  const { stdin } = scope.process;
  if (data === "\x03" && !stdin.isRaw) return false;
  stdin.push(data);
  return true;
}

/** Runs a program to its exit code, however it ends. */
export async function runProgram(
  program: () => Promise<void>,
  options: ProgramOptions,
): Promise<number> {
  const network = new AbortController();
  let resolve = (_: number) => {};
  const ended = new Promise<number>((r) => {
    resolve = r;
  });
  let running = true;
  // The first ending counts. The CLI's own catch blocks may see the Exit and
  // carry on where Node would have stopped, so nothing is heard after it.
  const end = (code: number) => {
    if (!running) return;
    running = false;
    network.abort();
    resolve(code);
  };
  const proc = createProcess(
    { ...options, write: (d, to) => running && options.write(d, to) },
    end,
  );
  const { log, error } = console;
  const { fetch } = globalThis;
  scope.process = proc;
  console.log = (...a) => proc.stdout.write(`${a.join(" ")}\n`);
  console.error = (...a) => proc.stderr.write(`${a.join(" ")}\n`);
  globalThis.fetch = async (input, init) => {
    try {
      return await fetch(input, { ...init, signal: network.signal });
    } catch (cause) {
      if (network.signal.aborted) throw cause;
      const { host } = new URL(String(input));
      // The browser doesn't tell a page which of these it was.
      throw new Error(
        `The browser got no readable answer from ${host}: it does not allow web pages (CORS), it redirected, or the network is down. ${INSTALL}`,
        { cause },
      );
    }
  };
  const interrupt = () => end(130);
  options.signal.addEventListener("abort", interrupt);
  if (options.signal.aborted) interrupt();
  const settled = program().then(
    () => end(0),
    (reason) => {
      if (!(reason instanceof Exit))
        proc.stderr.write(`${reason?.message || reason}\n`);
      end(1);
    },
  );
  const code = await ended;
  // An interrupted program unwinds before the next one takes the globals.
  await Promise.race([settled, new Promise((r) => setTimeout(r, 100))]);
  options.signal.removeEventListener("abort", interrupt);
  proc.stdin.pause();
  proc.stdin.isRaw = false;
  console.log = log;
  console.error = error;
  globalThis.fetch = fetch;
  return code;
}
