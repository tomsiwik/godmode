// Stands in for interfaces/mcp/src/server.ts: serving MCP over stdio needs a
// process that a client can start and talk to.
import { exit, INSTALL, stderr } from "./process";

export async function serveMcp() {
  stderr(
    `This serves MCP to a program that starts it, and a web page cannot be started. ${INSTALL}\n`,
  );
  exit(1);
}
