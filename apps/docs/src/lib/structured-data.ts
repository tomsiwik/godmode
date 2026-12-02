import { SITE_URL } from "./site";

export function jsonLd(...schemas: Record<string, unknown>[]) {
  return {
    type: "application/ld+json",
    children: JSON.stringify({
      "@context": "https://schema.org",
      "@graph": schemas,
    }).replace(/</g, "\\u003c"),
  };
}

export function documentationSchema(
  title: string,
  description: string | undefined,
  trail: { title: string; url: string }[],
) {
  const url = SITE_URL + trail[trail.length - 1].url;
  return jsonLd(
    {
      "@type": "TechArticle",
      headline: title,
      description,
      url,
      inLanguage: "en",
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [{ title: "Godmode", url: "/" }, ...trail].map(
        (item, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: item.title,
          item: SITE_URL + item.url,
        }),
      ),
    },
  );
}
