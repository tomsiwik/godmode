import { addApi, type Scope } from '../config.js';

export async function runAdd(args: string[], scope: Scope = 'project') {
  if (!args[0] || args[0] === '--help' || args[0] === '-h') {
    console.log(`Add an extension from a folder, built-in name, or manifest.

Usage:
  godmode ext install <name>            Built-in extension (e.g. stripe, github)
  godmode ext install <folder>          Folder containing manifest.yaml
  godmode ext install <manifest>        Direct path to manifest.yaml/json

Manifest format (manifest.yaml):
  name:    Stripe             Display name (required)
  slug:    stripe             CLI name (defaults to name)
  description: Payments API   Short description
  interfaces:                 One or more interfaces, listed below (required)
    api:
      spec: <url>             OpenAPI spec URL
      url:  <base-url>        API base URL
  auth:
    env:   STRIPE_API_KEY     Environment variable for auth token
    type:  bearer             Auth type (bearer, api-key, basic)
  headers:
    X-Custom: value           Default headers for every request

Interfaces:
  api                         OpenAPI spec  (requires spec; url if the spec has no server)
  graphql                     GraphQL       (requires spec or url)
  mcp                         MCP endpoint  (requires url)
  command                     Local program (requires run + commands or spec)

Examples:
  $ godmode ext install stripe
  $ godmode ext install ./my-extension
  $ godmode ext install ./my-extension/manifest.yaml
  $ godmode ext install openai`);
    process.exit(args[0] ? 0 : 1);
  }
  await addApi(args[0], scope);
}
