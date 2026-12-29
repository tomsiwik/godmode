import { loadEnv } from './env.js';
import {
  findInstalledManifest,
  config,
} from './config.js';
import { projectManifest, type InterfaceKey, type MultiManifest } from './spec.js';
import { showHelp, showExtensionOverview, showExtensionVersion, showVersion } from './help.js';
import { interfaceRegistry } from './interface-registry.js';
import { EXIT_CODES } from './exit-codes.js';
import { resetSettingsCache, warnSettingsErrors } from './settings.js';
import { BUILTINS } from './builtins.js';

// ── grammar ──────────────────────────────────────────────────
//
//   godmode <built-in> <command> [args]        — core extension (ext, agent, ...)
//   godmode <extension> <command> [args]       — extension declaring `command`
//   godmode <extension> <interface> [args]     — any other interface: REQUIRED
//
// The extension's manifest declares which interfaces exist. Only `command`
// is implicit, as it is for built-ins; every other interface is named.
// Nested help drills at every level: `godmode stripe --help` → extension
// overview, `godmode stripe api --help` → interface help, etc.

/** One invocation of the CLI. May be called repeatedly in one process: the
 *  environment and settings are read afresh each time. Rejects on failure;
 *  `process.exit` is still how a command reports its own exit code. */
export async function run(args: string[]): Promise<void> {
  resetSettingsCache();
  loadEnv();

  if (!args.length || args[0] === '-h' || args[0] === '--help') {
    warnSettingsErrors();
    showHelp();
    return;
  }

  if (args[0] === '--version' || args[0] === '-v') {
    await showVersion();
    return;
  }

  if (args[0].startsWith('-')) {
    process.stderr.write(`Unknown option '${args[0]}'.\n`);
    process.stderr.write(`Try 'godmode --help' for more information.\n`);
    process.exit(EXIT_CODES.usage);
  }

  const extensionSlug = args[0];
  const rest = args.slice(1);

  // Core extensions — their `command` interface is implicit.
  const builtin = BUILTINS.get(extensionSlug);
  if (builtin) {
    await builtin.run(rest);
    return;
  }

  // User extensions — interface is required.
  const multi = await findInstalledManifest(extensionSlug);
  if (!multi) {
    process.stderr.write(`'${extensionSlug}' is not an installed extension.\n`);
    process.stderr.write(`Try 'godmode ext list' to see installed extensions.\n`);
    process.stderr.write(`Try 'godmode --help' for more information.\n`);
    process.exit(EXIT_CODES.notFound);
  }

  const declared = Object.keys(multi.interfaces) as InterfaceKey[];
  const first = rest[0];

  // Bare `godmode <ext>` or `godmode <ext> --help` → extension overview
  if (!first || first === '--help' || first === '-h') {
    showExtensionOverview(multi);
    return;
  }

  // `godmode <ext> --version` → extension's spec version per interface
  if (first === '--version' || first === '-v') {
    showExtensionVersion(multi);
    return;
  }

  // A command-backed extension reads like a program: unless the first token
  // names one of its other interfaces, it is one of its commands.
  if (declared.includes('command') && !declared.includes(first as InterfaceKey)) {
    await runInterface('command', extensionSlug, rest, multi);
    return;
  }

  // Otherwise the interface is mandatory and must be one the extension declares.
  if (!interfaceRegistry.has(first)) {
    process.stderr.write(`Missing interface.\n`);
    process.stderr.write(`'${extensionSlug}' declares: ${declared.join(', ')}.\n`);
    process.stderr.write(`Try 'godmode ${extensionSlug} ${declared[0]} ${first}' or 'godmode ${extensionSlug} --help'.\n`);
    process.exit(EXIT_CODES.usage);
  }
  if (!declared.includes(first as InterfaceKey)) {
    process.stderr.write(`'${extensionSlug}' does not declare a '${first}' interface.\n`);
    process.stderr.write(`Declared: ${declared.join(', ')}.\n`);
    process.stderr.write(`Try 'godmode ${extensionSlug} --help' for more information.\n`);
    process.exit(EXIT_CODES.usage);
  }

  await runInterface(first as InterfaceKey, extensionSlug, rest.slice(1), multi);
}

// ── interface dispatch ──

async function runInterface(
  iface: string,
  extensionName: string,
  rest: string[],
  multi: MultiManifest,
) {
  if (iface === 'skill') {
    process.stderr.write(`Skill interface not yet implemented.\n`);
    process.exit(EXIT_CODES.usage);
  }

  // Intercept --version anywhere in the arg list — shows the extension's
  // spec version(s) regardless of nesting depth.
  if (rest.includes('--version') || rest.includes('-v')) {
    showExtensionVersion(multi);
    return;
  }

  const ifaceKey = iface as InterfaceKey;
  const parsed = interfaceRegistry.parse(ifaceKey, rest);
  const manifest = projectManifest(multi, ifaceKey);

  const handler = interfaceRegistry.create({
    iface: ifaceKey,
    extensionName,
    manifest,
    multi,
    parsed,
    rawRest: rest,
    config,
  });

  if (parsed.help) {
    handler.showHelp();
    return;
  }

  if (!parsed.segments.length) {
    await handler.handleEmpty();
    return;
  }

  const err = handler.validate();
  if (err) {
    process.stderr.write(err + '\n');
    process.exit(EXIT_CODES.usage);
  }

  await handler.execute();
}
