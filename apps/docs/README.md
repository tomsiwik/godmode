# Godmode website and documentation

Run `pnpm dev` from this directory for development.

The landing page and every MDX page under `content/` are prerendered to HTML
in `.vercel/output/static`. The page list comes from the content files rather
than a link crawl, so a page does not need a navigation link to be rendered.
Documentation loader responses are cached as static JSON for client navigation.
Search and social images remain server endpoints. The Vercel and local builds
use the same rendering configuration.

Each public page has a production canonical URL, social metadata and JSON-LD.
Documentation pages include article and breadcrumb schemas. `/sitemap.xml`
lists the landing page and documentation; `/robots.txt` advertises it.
Missing pages return 404 and `noindex`.

Every document is also available at its URL plus `.md`, linked from the HTML
and `/llms.txt`. Requests preferring `text/markdown` redirect to that version.
Vercel's routing config sends these requests to middleware before serving
static HTML, and varies documentation responses on `Accept`.
The older `/llms.mdx/docs/.../index.mdx` addresses remain available.

From the repository root, run the same checks as CI:

```sh
pnpm install --frozen-lockfile
pnpm --filter @godmode-cli/ui build
pnpm --filter docs build
pnpm --filter docs types:check
pnpm --filter docs lint
```

The build fails if any public page cannot render or its output is missing
metadata, a canonical URL, structured data, content, assets or loader data.
To check HTTP responses, start `pnpm --filter docs preview --host 127.0.0.1 --port 4301`
and run `pnpm --filter docs test:site http://127.0.0.1:4301 --static-preview`.
Vite preview does not apply Vercel's header routing, so verify negotiation on
a deployed URL with `pnpm --filter docs test:site https://your-deployment`.

The implementation follows [TanStack prerendering](https://tanstack.com/start/latest/docs/framework/react/guide/static-prerendering)
and [static server functions](https://tanstack.com/start/latest/docs/framework/react/guide/static-server-functions),
using the same patterns as Dojofoo.
