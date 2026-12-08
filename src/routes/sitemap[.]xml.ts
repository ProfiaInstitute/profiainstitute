import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { buildSitemapXml } from "@/lib/sitemap";

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const supabaseUrl = import.meta.env["VITE_SUPABASE_URL"] || process.env["SUPABASE_URL"];
        const supabaseKey =
          import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
          process.env["SUPABASE_PUBLISHABLE_KEY"];
        if (!supabaseUrl || !supabaseKey) {
          console.error("Sitemap generation requires SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.");
          return new Response("Sitemap is temporarily unavailable.", {
            status: 503,
            headers: { "Cache-Control": "no-store" },
          });
        }

        const supabase = createClient<Database>(supabaseUrl, supabaseKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: articles, error } = await supabase
          .from("articles")
          .select("slug,updated_at")
          .or(
            `status.eq.published,and(status.eq.scheduled,published_at.lte.${new Date().toISOString()})`,
          )
          .order("published_at", { ascending: false });

        if (error) {
          console.error("Could not load published articles for sitemap:", error);
          return new Response("Sitemap is temporarily unavailable.", {
            status: 503,
            headers: { "Cache-Control": "no-store" },
          });
        }

        const xml = buildSitemapXml(
          (articles ?? []).map((article) => ({
            slug: article.slug,
            updatedAt: article.updated_at,
          })),
        );

        return new Response(xml, {
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
          },
        });
      },
    },
  },
});
