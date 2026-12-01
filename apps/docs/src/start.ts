import { redirect } from "@tanstack/react-router";
import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from "@tanstack/react-start";
import { isMarkdownPreferred } from "fumadocs-core/negotiation";

const csrf = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});
const markdown = createMiddleware().server(async ({ next, request }) => {
  const url = new URL(request.url);
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    /^\/(docs|extensions|developers)(\/|$)/.test(url.pathname) &&
    !/\.(md|txt)$/.test(url.pathname) &&
    isMarkdownPreferred(request)
  ) {
    const { source } = await import("@/lib/source");
    const page = source.getPageByUrl(url.pathname.replace(/(.)\/$/, "$1"));
    if (page)
      throw redirect({ href: `${page.url}.md`, headers: { Vary: "Accept" } });
  }
  return next();
});

export const startInstance = createStart(() => ({
  requestMiddleware: [csrf, markdown],
}));
