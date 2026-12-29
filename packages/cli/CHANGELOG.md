# godmode

## 0.1.0

### Minor Changes

- bcf91f3: Require Node.js 24 or newer and HTTPS for remote API, schema and MCP requests. Loopback HTTP remains supported for local development. Requests reject disabled certificate verification and redirects; configure canonical URLs so credentials and bodies cannot be forwarded to another endpoint.

  Update vulnerable transitive HTTP and process-spawning dependencies, including Undici TLS-verification fixes.

### Patch Changes

- 42f8c6b: Report an unknown extension name in one short message instead of npm's raw 404 output, and leave npm's update notices out of other install failures. When a schema fetch or introspection is rejected with 401 or 403 during install and the extension's auth variable is unset, name the variable to set.
- 5564ee1: Split the CLI's entry point from its dispatcher, so one process can run several invocations. Behaviour on the command line is unchanged.
- 51d42fe: More usage errors now exit with status 2. `godmode ext install`, `ext uninstall` and `ext update` without a name, and unknown flags such as `godmode <extension> api --bogus`, previously exited with 1; update scripts that check for that status.

  `-h/--help` and `-v/--version` work as the first argument even when more arguments follow, and any other leading option is reported as unknown (status 2) instead of being looked up as an extension (status 3). `godmode ext` accepts `-g/--global` before or after the subcommand.

- a0fda6f: `godmode ext create` now fails with a usage error when stdin is not an interactive terminal, instead of exiting 0 without writing anything, and rejects names that cannot be installed (built-in slugs, surrounding spaces, no leading letter or digit).

  Correct the manifest format shown by `godmode ext install --help`: interfaces are declared under `interfaces:`.

- aa872dd: Treat `~/.godmode` as the global scope only. Running in your home directory, or in a subdirectory with no nearer `.godmode/`, no longer lists every extension twice or loads `settings.yaml` twice.

## 0.0.5

### Patch Changes

- b7a916d: Update runtime dependencies to patched releases and refresh the workspace tooling.
  Correct the CLI's minimum Node.js version to 22.18, as required by its OpenAPI dependency.

## 0.0.4

### Patch Changes

- a038cdd: Fix installation from npm: the bundled workspace packages are no longer published as dependencies, which made `npm install godmode` fail with a 404 since 0.0.2.
- fae3627: Add a `command` interface: an extension can expose a local program as subcommands with typed arguments, per-command help and permissions, called as `godmode <extension> <command> [args]`.
- 78fe813: Help tables cap the name column for command extensions: a name wider than the column stands on its own line and its description starts below it, so one long command no longer narrows every description.
- d1e2995: Replace the fixed interface set with a provider registry for help, compilation, and runtime dispatch.

## 0.0.3

### Patch Changes

- ccbc542: Per-project extensions with a `.godmode/` overlay. `godmode ext install stripe` now writes to `<cwd>/.godmode/extensions/` by default; `-g` / `--global` targets `~/.godmode/` (npm-style). Extension lookup walks upward from cwd, falling back to the global install. Writes lazily create the directory and seed a `.gitignore` for runtime artifacts. `GODMODE_EXTENSIONS_DIR` and the Linux `XDG_CONFIG_HOME` branch are removed — the dual-scope resolver subsumes both.

  Extension permissions via `settings.yaml` (project overlay on top of global). IAM-inspired allow/deny rules with segment-aware resource globs:

  ```yaml
  extensions:
    stripe:
      permissions:
        allow:
          - resources: [customers.*, charges]
            methods: [GET, POST]
        deny:
          - resources: [account]
  ```

  Default-deny when a block exists, default-allow when one doesn't (opt-in). Deny always wins. Enforced before dispatch for every interface (API, GraphQL, MCP) — blocked calls exit non-zero without touching the network.

  Internal: `Interface` base class with `ApiInterface` / `GraphqlInterface` / `McpInterface` subclasses collapses ~140 lines of dispatcher branching into a 25-line factory. `AuthStrategy` base class with `BearerAuth` / `ApiKeyAuth` / `BasicAuth` replaces three duplicated switches across the interface packages. `GODMODE_VERBOSE` env var renamed to `GODMODE_DEBUG` to match its actual behavior (logs the HTTP exchange without skipping the request).

## 0.0.2

### Patch Changes

- 5e4b2fb: Require an explicit HTTP method for `api` interface calls. The method is the first positional after the interface keyword (case-insensitive): `godmode stripe api GET customers cus_123`. The short/long flag forms (`-g`, `-po`, `-pu`, `-pa`, `-d`, `--head`, and their `--get`/`--post`/etc. variants) are removed, and the implicit "body fields → POST" inference is gone. Calls that previously relied on either now error with `Missing HTTP method`. GraphQL and MCP interfaces are unaffected.

  Rename `~/.godmode/apis/` to `~/.godmode/extensions/`. Existing installs are migrated automatically on first command run. Override the location via the `GODMODE_EXTENSIONS_DIR` env var.

  Extract the `HelpPage` class and help primitives into a new `@godmode-cli/cli` workspace package. Breaks a turbo build cycle between `godmode` and `@godmode-cli/command-agent`. Back-compat `godmode/help` subpath is preserved.

  Add a harness-agnostic `godmode agent` workflow powered by native coding CLIs (Claude, Codex, Gemini) with persistent zmx sessions, structured per-turn output capture, normalized events, resume/continue support, and project/global settings for harness, model, and effort.

  Add `@godmode-cli/test` for adapter test harnesses and `@godmode-cli/coding-agents` for agent integration primitives.

## 0.0.1

### Initial Release

- Register APIs from YAML config (`godmode add`)
- Interactive wizard (`godmode create`)
- CRUD via flags: `-q` for params, `-d` for delete, `--post` for create
- Navigate with `--help` at any level
- Raw path mode (`godmode stripe /v1/customers`)
- Version-transparent routing (auto-detects `/v1`, `/v2` prefixes)
- Auth via `.env` with configurable env var names
- Adapters: Stripe, GitHub, OpenAI, Slack, Petstore
