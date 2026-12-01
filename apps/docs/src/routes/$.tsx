import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { staticFunctionMiddleware } from "@tanstack/start-static-server-functions";
import browserCollections from "collections/browser";
import { useFumadocsLoader } from "fumadocs-core/source/client";
import { Suspense } from "react";
import { DocsLayout } from "@/components/layout/notebook";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "@/components/layout/notebook/page";
import { getMDXComponents } from "@/components/mdx";
import { baseOptions } from "@/lib/layout.shared";
import { getPageImage, SITE_URL } from "@/lib/site";
import { documentationSchema } from "@/lib/structured-data";

export const Route = createFileRoute("/$")({
  component: Page,
  staleTime: Infinity,
  preloadStaleTime: Infinity,
  loader: async ({ params }) => {
    const slugs = params._splat?.split("/") ?? [];
    const data = await loader({ data: slugs });
    await clientLoader.preload(data.path);
    return data;
  },
  head: ({ loaderData }) => {
    if (!loaderData)
      return {
        meta: [
          { title: "Page not found | Godmode" },
          { name: "robots", content: "noindex" },
        ],
      };
    const { title, description, ogImage, ogUrl } = loaderData;
    return {
      meta: [
        { title: `${title} | Godmode Docs` },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: ogUrl },
        { property: "og:type", content: "article" },
        { property: "og:site_name", content: "Godmode" },
        { property: "og:image", content: ogImage },
        { property: "og:image:secure_url", content: ogImage },
        { property: "og:image:type", content: "image/webp" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { property: "og:image:alt", content: title },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        { name: "twitter:image", content: ogImage },
        { name: "twitter:image:alt", content: title },
      ],
      links: [
        { rel: "canonical", href: ogUrl },
        {
          rel: "alternate",
          type: "text/markdown",
          href: `${loaderData.pageUrl}.md`,
        },
        { rel: "describedby", href: "/llms.txt" },
      ],
      scripts: [documentationSchema(title, description, loaderData.trail)],
    };
  },
});

const loader = createServerFn({
  method: "GET",
})
  .middleware([staticFunctionMiddleware])
  .validator((slugs: string[]) => slugs)
  .handler(async ({ data: slugs }) => {
    const { source } = await import("@/lib/source");
    const page = source.getPage(slugs);
    if (!page) throw notFound();

    return {
      slugs: page.slugs,
      path: page.path,
      pageUrl: page.url,
      title: page.data.title,
      description: page.data.description,
      ogImage: getPageImage(page.slugs).url,
      ogUrl: SITE_URL + page.url,
      trail: [
        ...page.slugs
          .map((_, index) => source.getPage(page.slugs.slice(0, index)))
          .filter((parent) => parent !== undefined)
          .map((parent) => ({ title: parent.data.title, url: parent.url })),
        { title: page.data.title, url: page.url },
      ],
      pageTree: await source.serializePageTree(source.getPageTree()),
    };
  });

const clientLoader = browserCollections.docs.createClientLoader({
  component({ toc, frontmatter, default: MDX }) {
    return (
      <DocsPage toc={toc}>
        <DocsTitle>{frontmatter.title}</DocsTitle>
        <DocsDescription>{frontmatter.description}</DocsDescription>
        <DocsBody>
          <MDX components={getMDXComponents()} />
        </DocsBody>
      </DocsPage>
    );
  },
});

const sidebarTabs = [
  { title: "Docs", url: "/docs" },
  { title: "Extensions", url: "/extensions" },
  { title: "Developers", url: "/developers" },
];

function Page() {
  const { pageTree, slugs, path } = useFumadocsLoader(Route.useLoaderData());
  const markdownUrl = `/llms.mdx/docs/${[...slugs, "index.mdx"].join("/")}`;
  const { nav, ...base } = baseOptions();

  return (
    <DocsLayout
      {...base}
      tabMode="navbar"
      nav={{ ...nav, mode: "top" }}
      sidebar={{ tabs: sidebarTabs }}
      tree={pageTree}
    >
      <Link to={markdownUrl} hidden />
      <Suspense>{clientLoader.useContent(path)}</Suspense>
    </DocsLayout>
  );
}
