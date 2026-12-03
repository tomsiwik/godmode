---
"godmode": minor
---

Require Node.js 24 or newer and HTTPS for remote API, schema and MCP requests. Loopback HTTP remains supported for local development. Requests reject disabled certificate verification and redirects; configure canonical URLs so credentials and bodies cannot be forwarded to another endpoint.

Update vulnerable transitive HTTP and process-spawning dependencies, including Undici TLS-verification fixes.
