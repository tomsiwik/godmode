// node:fs/promises for the CLI in the browser.
import { fs } from "../vfs";

export const {
  access,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} = fs.promises;
