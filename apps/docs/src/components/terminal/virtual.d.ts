// packages/cli/src/run.ts, resolved by godmode-browser.ts.
declare module "virtual:godmode-cli" {
  export function run(args: string[]): Promise<void>;
}
declare module "path-browserify" {
  export const posix: {
    dirname(path: string): string;
    join(...paths: string[]): string;
    resolve(...paths: string[]): string;
  };
}
