import { createFileRoute } from "@tanstack/react-router";
import { docsLlms } from "@/lib/source";

export const Route = createFileRoute("/{$}.md")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const response = await docsLlms.serve(new URL(request.url).pathname);
        if (!response) return new Response("Page not found", { status: 404 });
        response.headers.set("link", '</llms.txt>; rel="describedby"');
        return response;
      },
    },
  },
});
