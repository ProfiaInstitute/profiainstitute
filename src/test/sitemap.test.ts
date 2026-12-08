import { describe, expect, it } from "vitest";
import { buildSitemapXml } from "@/lib/sitemap";

describe("generated sitemap", () => {
  it("includes public routes and only the articles supplied to the sitemap", () => {
    const sitemap = buildSitemapXml([
      { slug: "student-success", updatedAt: "2026-12-01T10:00:00.000Z" },
    ]);

    expect(sitemap).toContain("<loc>https://www.profiainstitute.com/</loc>");
    expect(sitemap).toContain("<loc>https://www.profiainstitute.com/articles</loc>");
    expect(sitemap).toContain(
      "<loc>https://www.profiainstitute.com/articles/student-success</loc><lastmod>2026-12-01T10:00:00.000Z</lastmod>",
    );
    expect(sitemap).not.toContain("/student</loc>");
    expect(sitemap).toContain("</urlset>");
  });

  it("encodes article slugs for valid sitemap URLs", () => {
    const sitemap = buildSitemapXml([
      { slug: "news & updates", updatedAt: "2026-12-01T10:00:00.000Z" },
    ]);

    expect(sitemap).toContain("/articles/news%20%26%20updates</loc>");
  });
});
