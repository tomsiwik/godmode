import { globSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import mdx from "fumadocs-mdx/vite";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

const docsPaths = globSync("**/*.mdx", {
  cwd: new URL("./content", import.meta.url),
}).map(
  (file) => `/${file.replace(/(?:^|\/)index\.mdx$/, "").replace(/\.mdx$/, "")}`,
);
const docsPages =
  "^/(?!.*\\.(?:md|txt|webp)$)(?:docs|extensions|developers)(?:/.*)?$";
// Nitro passes this Build Output API condition through, but omits `has` in its type.
const markdownRequests = {
  src: docsPages,
  has: [
    {
      type: "header",
      key: "accept",
      value: ".*text/(?:markdown|x-markdown|plain).*",
    },
  ],
  dest: "/__server",
};

export default defineConfig({
  server: {
    port: Number(process.env.PORT) || 3000,
    host: process.env.HOST || "localhost",
  },
  plugins: [
    mdx(await import("./source.config.ts")),
    tailwindcss(),
    tanstackStart({
      server: { build: { inlineCss: true } },
      prerender: {
        enabled: true,
        autoStaticPathsDiscovery: false,
        crawlLinks: false,
        failOnError: true,
      },
      pages: ["/", ...docsPaths].map((path) => ({ path })),
    }),
    react(),
    nitro({
      preset: "vercel",
      vercel: {
        functions: {
          runtime: "nodejs22.x",
          architecture: "arm64",
          supportsResponseStreaming: true,
        },
        // Markdown negotiation must run before Vercel serves the static HTML.
        config: {
          version: 3,
          routes: [
            { src: docsPages, headers: { vary: "Accept" }, continue: true },
            markdownRequests,
          ],
        },
      },
      compressPublicAssets: {
        brotli: true,
        gzip: true,
      },
      minify: true,
      routeRules: {
        "/assets/**": {
          headers: { "cache-control": "public, max-age=31536000, immutable" },
        },
      },
    }),
  ],
  resolve: {
    tsconfigPaths: true,
  },
});
