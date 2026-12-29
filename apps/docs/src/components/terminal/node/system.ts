// node:os, node:url and node:crypto for the CLI in the browser: the few
// functions it uses.
import { HOME } from "../vfs";

export const homedir = () => HOME;
export const fileURLToPath = (url: string | URL) =>
  decodeURIComponent(new URL(url).pathname);
export const pathToFileURL = (path: string) =>
  new URL(`file://${encodeURI(path)}`);
export const randomUUID = () => crypto.randomUUID();
