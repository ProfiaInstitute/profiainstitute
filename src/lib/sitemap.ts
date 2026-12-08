import { SITE_URL } from "@/lib/site";

const publicRoutes = [
  "/",
  "/about",
  "/academics",
  "/admission",
  "/announcements",
  "/articles",
  "/business",
  "/contact",
  "/cosmetology",
  "/engineering",
  "/hospitality",
  "/ict",
  "/holiday-program",
  "/online-courses",
  "/tech-hub",
] as const;

export type SitemapArticle = {
  slug: string;
  updatedAt: string;
};

function sitemapUrl(path: string) {
  return `${SITE_URL}${path}`
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildSitemapXml(articles: SitemapArticle[]) {
  const staticEntries = publicRoutes
    .map((path) => `  <url><loc>${sitemapUrl(path)}</loc></url>`)
    .join("\n");
  const articleEntries = articles
    .map(
      (article) =>
        `  <url><loc>${sitemapUrl(
          `/articles/${encodeURIComponent(article.slug)}`,
        )}</loc><lastmod>${new Date(article.updatedAt).toISOString()}</lastmod></url>`,
    )
    .join("\n");
  const entries = [staticEntries, articleEntries].filter(Boolean).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>`;
}
