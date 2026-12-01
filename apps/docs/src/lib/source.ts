import { docs } from "collections/server";
import { type InferPageType, llms, loader } from "fumadocs-core/source";
import { lucideIconsPlugin } from "fumadocs-core/source/lucide-icons";
import { SITE_URL } from "./site";

export const source = loader({
  source: docs.toFumadocsSource(),
  baseUrl: "/",
  plugins: [lucideIconsPlugin()],
});

export const docsLlms = llms(source, {
  renderPage: getLLMText,
  renderUrl: (node) => SITE_URL + node.url,
  section: () => false,
});

export async function getLLMText(page: InferPageType<typeof source>) {
  const processed = await page.data.getText("processed");

  return `# ${page.data.title}

${processed}`;
}

export { getPageImage, SITE_URL } from "./site";
