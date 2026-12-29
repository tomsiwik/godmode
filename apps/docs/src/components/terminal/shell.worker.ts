// The terminal's shell, off the page's thread: compiling a large spec would
// stall the page, and the CLI's `process` and `console` stay out of it.
import { createSession, type Session } from "./session";
import type { Answer, Request } from "./shell";
import { indexedDbStore } from "./store";

const post = (answer: Answer) => self.postMessage(answer);
let session: Session;

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  if (data.type === "input") return session.input(data.data);
  try {
    let value: unknown;
    if (data.type === "start")
      session = await createSession({
        columns: data.columns,
        rows: data.rows,
        store: indexedDbStore,
        write: (output) => post({ output }),
      });
    else if (data.type === "run") value = await session.run(data.line);
    else value = session.complete(data.line, data.cursor);
    post({ value, cwd: session.cwd() });
  } catch (error) {
    post({ error: String(error) });
  }
};
