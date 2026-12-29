import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, resolve } from 'node:path';
import { gmResult } from './adapter';

const originalPath = process.env.PATH;
let server: ChildProcess | undefined;

afterEach(() => {
  process.env.PATH = originalPath;
  delete process.env.GODMODE_TEST_TOKEN;
  server?.kill();
  server = undefined;
});

/** Puts an `npm` on PATH that fails with the given stderr. */
async function failingNpm(stderr: string): Promise<string> {
  const root = await mkdtemp(resolve(tmpdir(), 'godmode-install-errors-'));
  const bin = resolve(root, 'bin');
  await mkdir(bin);
  await writeFile(resolve(bin, 'stderr.txt'), stderr);
  await writeFile(resolve(bin, 'npm'), '#!/bin/sh\ncat "$(dirname "$0")/stderr.txt" >&2\nexit 1\n');
  await chmod(resolve(bin, 'npm'), 0o755);
  process.env.PATH = `${bin}${delimiter}${originalPath}`;
  return root;
}

describe('ext install errors', () => {
  it('reports an unknown extension without npm output', async () => {
    const root = await failingNpm([
      'npm error code E404',
      "npm error 404  The requested resource '@godmode-cli/notarealextension@*' could not be found or you do not have permission to access it.",
      'npm notice New major version of npm available!',
      '',
    ].join('\n'));

    const result = gmResult(root, 'ext', 'install', 'notarealextension');
    expect(result.status).toBe(1);
    expect(result.output).toContain("No extension named 'notarealextension' found");
    expect(result.output).toContain("'@godmode-cli/notarealextension' is not on npm");
    expect(result.output).toContain("Try 'godmode ext --help' for more information.");
    expect(result.output).not.toMatch(/npm (error|notice)/);
  });

  it.each([
    ['a network failure', 'npm error code ENOTFOUND'],
    ['a missing dependency', "npm error code E404\nnpm error 404  '@example/dependency@*' is not in this registry."],
  ])('keeps the npm reason but not its notices for %s', async (_name, reason) => {
    const root = await failingNpm(`${reason}\nnpm notice New major version of npm available!\n`);

    const result = gmResult(root, 'ext', 'install', 'widget');
    expect(result.status).toBe(1);
    expect(result.output).toContain(`Failed to install widget: ${reason}`);
    expect(result.output).not.toContain('npm notice');
  });

  it.each([401, 403])('names the unset auth variable when introspection returns %i', async (status) => {
    const root = await mkdtemp(resolve(tmpdir(), 'godmode-install-errors-'));
    // A separate process, because gmResult blocks this one while the CLI runs.
    server = spawn(process.execPath, ['-e', `
      const server = require('node:http').createServer((_req, res) => { res.statusCode = ${status}; res.end(); });
      server.listen(0, '127.0.0.1', () => process.stdout.write(String(server.address().port)));
    `], { stdio: ['ignore', 'pipe', 'inherit'] });
    const [port] = await once(server.stdout!, 'data');
    await writeFile(resolve(root, 'manifest.yaml'), [
      'name: guarded',
      'interfaces:',
      '  graphql:',
      `    url: http://127.0.0.1:${port}/graphql`,
      'auth:',
      '  env: GODMODE_TEST_TOKEN',
      '',
    ].join('\n'));

    const missing = gmResult(root, 'ext', 'install', './manifest.yaml');
    expect(missing.status).toBe(1);
    expect(missing.output).toContain(`Introspection failed: ${status}`);
    expect(missing.output).toContain('Missing GODMODE_TEST_TOKEN. Set it in .env or export it in your shell.');

    process.env.GODMODE_TEST_TOKEN = 'rejected';
    const rejected = gmResult(root, 'ext', 'install', './manifest.yaml');
    expect(rejected.status).toBe(1);
    expect(rejected.output).toContain(`Introspection failed: ${status}`);
    expect(rejected.output).not.toContain('Missing GODMODE_TEST_TOKEN');
  });
});
