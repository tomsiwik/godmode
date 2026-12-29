// node:fs for the CLI in the browser: the terminal's virtual filesystem.
import { fs } from "../vfs";

export const {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
  writeFileSync,
} = fs;
