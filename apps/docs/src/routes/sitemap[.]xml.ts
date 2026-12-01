import { createFileRoute } from "@tanstack/react-router";
import { SITE_URL } from "@/lib/site";
import { source } from "@/lib/source";

const escapeXml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET() {
        const paths = new Set([
          "/",
          ...source.getPages().map((page) => page.url),
        ]);
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...paths].map((path) => `  <url><loc>${escapeXml(SITE_URL + path)}</loc></url>`).join("\n")}\n</urlset>\n`,
          {
            headers: {
              "content-type": "application/xml; charset=utf-8",
              "cache-control": "public, max-age=0, s-maxage=3600",
            },
          },
        );
      },
    },
  },
});
