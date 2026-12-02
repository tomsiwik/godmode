import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { resolve } from "node:path";

const origin = process.argv[2] ?? "http://127.0.0.1:4301";
const preview = process.argv.includes("--static-preview");
const canonical = "https://godmode.so";
const paths = [
  "/",
  ...globSync("**/*.mdx", {
    cwd: resolve(import.meta.dirname, "../content"),
  }).map(
    (file) =>
      `/${file.replace(/(?:^|\/)index\.mdx$/, "").replace(/\.mdx$/, "")}`,
  ),
];
async function get(path, options) {
  const response = await fetch(new URL(path, origin), {
    signal: AbortSignal.timeout(30000),
    ...options,
  });
  assert.equal(response.status, 200, `${path}: HTTP ${response.status}`);
  return response;
}
const sitemap = await get("/sitemap.xml");
assert.match(sitemap.headers.get("content-type"), /application\/xml/);
const locations = [
  ...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g),
].map(([, url]) => url);
assert.deepEqual(
  locations.sort(),
  paths.map((path) => canonical + path).sort(),
  "Sitemap covers exactly the public pages",
);
assert.match(
  await (await get("/robots.txt")).text(),
  /Sitemap: https:\/\/godmode\.so\/sitemap\.xml/,
);
const llms = await (await get("/llms.txt")).text();
for (const path of paths) {
  const html = await (await get(path)).text();
  assert(html.includes(`href="${canonical}${path}"`), `${path}: canonical`);
  assert.match(html, /<h1\b/, `${path}: rendered heading`);
  if (path === "/") continue;
  assert(llms.includes(`${canonical}${path}.md`), `${path}: llms index entry`);
  const markdown = await get(`${path}.md`);
  assert.match(markdown.headers.get("content-type"), /text\/markdown/);
  assert.match(await markdown.text(), /^# .+\n/);
  if (!preview) {
    const negotiated = await fetch(new URL(path, origin), {
      headers: { Accept: "text/markdown" },
      redirect: "manual",
    });
    assert(
      [302, 307].includes(negotiated.status),
      `${path}: Markdown redirect, got ${negotiated.status}`,
    );
    assert.equal(
      new URL(negotiated.headers.get("location"), origin).pathname,
      `${path}.md`,
    );
    assert.match(negotiated.headers.get("vary"), /accept/i);
  }
}
assert.match(await (await get("/llms-full.txt")).text(), /# Installation/);
assert.match(
  await (await get("/llms.mdx/docs/docs/installation/index.mdx")).text(),
  /^# Installation/,
);
for (const path of [
  "/missing-seo-check",
  "/docs/missing-seo-check",
  "/docs/missing-seo-check.md",
]) {
  const response = await fetch(new URL(path, origin));
  assert.equal(response.status, 404, `${path}: real 404`);
  if (!path.endsWith(".md"))
    assert.match(await response.text(), /name="robots" content="noindex"/);
}
console.log(
  `HTTP verified: ${paths.length} HTML pages, ${paths.length - 1} Markdown pages, sitemap, robots, LLM feeds and 404s; ${preview ? "Vercel negotiation requires a deployed check" : "Markdown negotiation passed"}.`,
);
