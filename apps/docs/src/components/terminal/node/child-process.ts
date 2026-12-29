// node:child_process in the browser. A page cannot start programs, so each
// call says so and ends the command instead of pretending.
import { exit, INSTALL, stderr } from "./process";

const refuse = (program: string): never => {
  stderr(
    `This step runs '${program}', and a web page cannot start programs. ${INSTALL}\n`,
  );
  return exit(1);
};

export const execFileSync = refuse;
export const spawn = refuse;
export const spawnSync = refuse;
