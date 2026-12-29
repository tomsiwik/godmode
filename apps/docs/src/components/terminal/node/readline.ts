// node:readline as `prompts` uses it: keypress events from the terminal.
import { exit, type Stdin, stderr } from "./process";

interface Key {
  sequence: string;
  name?: string;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

const NAMED: Record<string, string> = {
  "\r": "return",
  "\n": "enter",
  "\t": "tab",
  "\x7f": "backspace",
  "\b": "backspace",
  "\x1b": "escape",
  "\x1b[A": "up",
  "\x1b[B": "down",
  "\x1b[C": "right",
  "\x1b[D": "left",
  "\x1bOA": "up",
  "\x1bOB": "down",
  "\x1bOC": "right",
  "\x1bOD": "left",
  "\x1b[H": "home",
  "\x1bOH": "home",
  "\x1b[1~": "home",
  "\x1b[F": "end",
  "\x1bOF": "end",
  "\x1b[4~": "end",
  "\x1b[3~": "delete",
  "\x1b[5~": "pageup",
  "\x1b[6~": "pagedown",
};

const toKey = (sequence: string): Key => {
  const key: Key = { sequence, ctrl: false, meta: false, shift: false };
  key.name = NAMED[sequence];
  if (key.name) return key;
  if (sequence.length === 1 && sequence < " ") {
    key.ctrl = true;
    key.name = String.fromCharCode(sequence.charCodeAt(0) + 96);
  } else if (sequence.startsWith("\x1b")) {
    // Anything else escaped: a modified key the prompts have no use for.
    key.meta = true;
  } else {
    key.name = sequence.toLowerCase();
    key.shift = key.name !== sequence;
  }
  return key;
};

const listening = new WeakSet<Stdin>();

export function emitKeypressEvents(stream: Stdin) {
  if (listening.has(stream)) return;
  listening.add(stream);
  stream.on("data", (data: string) => {
    // An escaped key (an arrow) has no text, as in Node.
    const text = data.startsWith("\x1b") ? undefined : data;
    stream.emit("keypress", text, toKey(data));
  });
}

export function createInterface({ input }: { input: Stdin }) {
  if (!input.isTTY) {
    stderr("This asks questions: run it without a pipe or redirection.\n");
    exit(1);
  }
  input.resume();
  return { close: () => input.pause() };
}
