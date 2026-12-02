import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const output = resolve(
  process.argv[2] ?? resolve(root, ".vercel/output/static"),
);
const origin = (process.env.SITE_URL ?? "https://godmode.so").replace(
  /\/$/,
  "",
);
const docs = globSync("**/*.mdx", { cwd: resolve(root, "content") }).map(
  (file) => ({
    path: `/${file.replace(/(?:^|\/)index\.mdx$/, "").replace(/\.mdx$/, "")}`,
    title: readFileSync(resolve(root, "content", file), "utf8").match(
      /^title:\s*(.+)$/m,
    )?.[1],
  }),
);
const pages = [{ path: "/", title: "Godmode" }, ...docs];
for (const { path, title } of pages) {
  const file = resolve(output, `.${path}`, "index.html");
  assert(existsSync(file), `${path}: missing prerendered HTML`);
  const html = readFileSync(file, "utf8");
  const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
  assert.equal(
    [...html.matchAll(/<link\b[^>]*rel="canonical"/g)].length,
    1,
    `${path}: one canonical`,
  );
  assert(
    html.includes(`rel="canonical" href="${origin}${path}"`),
    `${path}: production canonical`,
  );
  assert.match(
    html,
    /<meta\b[^>]*name="description"[^>]*content="[^"]+"/,
    `${path}: description`,
  );
  assert.match(
    html,
    /<meta\b[^>]*property="og:image"[^>]*content="https:\/\/[^"]+"/,
    `${path}: absolute social image`,
  );
  assert.doesNotMatch(
    html,
    /<meta\b[^>]*name="robots"[^>]*content="[^"]*noindex/,
    `${path}: indexable`,
  );
  assert.match(markup, /<h1\b/, `${path}: heading without JavaScript`);
  assert(html.includes(title), `${path}: page title`);
  const schemas = [
    ...html.matchAll(
      /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
    ),
  ].flatMap(([, value]) => {
    const data = JSON.parse(value);
    return data["@graph"] ?? [data];
  });
  assert(
    schemas.some(
      (schema) =>
        schema["@type"] === (path === "/" ? "WebSite" : "TechArticle"),
    ),
    `${path}: structured data`,
  );
  if (path !== "/") {
    assert(
      schemas.some((schema) => schema["@type"] === "BreadcrumbList"),
      `${path}: breadcrumbs`,
    );
    assert(
      html.includes(`href="${path}.md"`),
      `${path}: discoverable Markdown`,
    );
    assert.match(
      markup,
      /class="prose flex-1"><(?:p|h2|div|ul|ol|table|figure)\b/,
      `${path}: rendered documentation body`,
    );
  }
  for (const [, asset] of html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)/g)) {
    assert(
      existsSync(resolve(output, `.${asset}`)),
      `${path}: missing asset ${asset}`,
    );
  }
}
const cache = resolve(output, "__tsr/staticServerFnCache");
assert(existsSync(cache), "Static documentation loader cache exists");
const responses = globSync("*.json", { cwd: cache });
assert.equal(
  responses.length,
  docs.length,
  "Each doc has cached navigation data",
);
for (const file of responses)
  JSON.parse(readFileSync(resolve(cache, file), "utf8"));
console.log(
  `Static build verified: ${pages.length} public HTML pages, ${responses.length} cached docs responses; canonical URLs, metadata, structured data, Markdown links and assets valid.`,
);
