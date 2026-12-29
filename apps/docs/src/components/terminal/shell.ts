// The landing page terminal's shell, as the terminal sees it: a worker
// (./shell.worker) that runs bash and the real godmode CLI (./session).
import type { Completion } from "./session";

export type Request =
  | { type: "start"; columns: number; rows: number }
  | { type: "run"; line: string }
  | { type: "input"; data: string }
  | { type: "complete"; line: string; cursor: number };
export type Answer =
  | { output: string }
  | { value: unknown; cwd: string }
  | { error: string };

export interface Shell {
  /** Runs a line to its exit code; its output comes as it's produced. */
  run(line: string, onOutput: (data: string) => void): Promise<number>;
  /** Keys typed while a line runs. */
  input(data: string): void;
  /** The prompt's path: ~ for the home. */
  cwd(): string;
  /** What the word before the cursor could complete to. */
  complete(line: string, cursor: number): Promise<Completion>;
  dispose(): void;
}

export async function createShell(
  columns: number,
  rows: number,
): Promise<Shell> {
  const worker = new Worker(new URL("./shell.worker.ts", import.meta.url), {
    type: "module",
  });
  const send = (request: Request) => worker.postMessage(request);
  let cwd = "~";
  let onOutput = (_: string) => {};
  // One request at a time: the terminal waits for each.
  const ask = <T>(request: Request) =>
    new Promise<T>((resolve, reject) => {
      worker.onerror = (event) =>
        reject(new Error(event.message || "The shell failed to load."));
      worker.onmessage = ({ data }: MessageEvent<Answer>) => {
        if ("output" in data) return onOutput(data.output);
        if ("error" in data) return reject(new Error(data.error));
        cwd = data.cwd;
        resolve(data.value as T);
      };
      send(request);
    });

  await ask({ type: "start", columns, rows });
  return {
    run(line, output) {
      onOutput = output;
      return ask({ type: "run", line });
    },
    input: (data) => send({ type: "input", data }),
    cwd: () => cwd,
    complete: (line, cursor) => ask({ type: "complete", line, cursor }),
    dispose: () => worker.terminate(),
  };
}
