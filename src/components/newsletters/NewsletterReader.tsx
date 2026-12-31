import { useEffect, useState } from "react";
import { FileText, MailOpen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

type Newsletter = {
  id: string;
  title: string;
  body: string;
  audience: string;
  file_path: string | null;
  file_name: string | null;
  published_at: string | null;
  created_at: string;
};

export function NewsletterReader({ role }: { role: "student" | "facilitator" }) {
  const [loading, setLoading] = useState(true);
  const [newsletters, setNewsletters] = useState<Newsletter[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let mounted = true;
    async function load() {
      setLoading(true);
      const [newsletterResult, readResult] = await Promise.all([
        supabase
          .from("newsletters")
          .select("id,title,body,audience,file_path,file_name,published_at,created_at")
          .not("published_at", "is", null)
          .order("published_at", { ascending: false }),
        supabase.from("newsletter_reads").select("newsletter_id"),
      ]);
      if (!mounted) return;
      if (newsletterResult.error) {
        toast.error("Could not load newsletters", { description: newsletterResult.error.message });
      } else {
        setNewsletters((newsletterResult.data ?? []) as Newsletter[]);
      }
      if (readResult.error) {
        toast.error("Could not load newsletter read status", {
          description: readResult.error.message,
        });
      } else {
        setReadIds(new Set((readResult.data ?? []).map((item) => item.newsletter_id)));
      }
      setLoading(false);
    }
    void load();
    return () => {
      mounted = false;
    };
  }, [role]);

  async function openNewsletter(newsletter: Newsletter) {
    const documentWindow = newsletter.file_path ? window.open("about:blank", "_blank") : null;
    if (newsletter.file_path && !documentWindow) {
      toast.error("Could not open newsletter", {
        description: "Allow pop-ups for this site and try again.",
      });
      return;
    }
    if (documentWindow) documentWindow.opener = null;
    if (!readIds.has(newsletter.id)) {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) {
        documentWindow?.close();
        toast.error("Could not mark newsletter as read", {
          description: authError?.message ?? "Sign in again and retry.",
        });
        return;
      }
      const { error } = await supabase.from("newsletter_reads").upsert({
        newsletter_id: newsletter.id,
        user_id: auth.user.id,
        read_at: new Date().toISOString(),
      });
      if (error) {
        documentWindow?.close();
        toast.error("Could not mark newsletter as read", { description: error.message });
        return;
      }
      setReadIds((current) => new Set([...current, newsletter.id]));
    }
    if (newsletter.file_path) {
      const { data, error } = await supabase.functions.invoke("newsletters", {
        body: { action: "signed-url", newsletterId: newsletter.id },
      });
      if (error || !data?.success || typeof data.fileUrl !== "string") {
        documentWindow?.close();
        toast.error("Could not open newsletter", {
          description: error?.message ?? data?.error ?? "The file link could not be created.",
        });
        return;
      }
      if (documentWindow) documentWindow.location.href = data.fileUrl;
    }
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5 shadow-card">
      <div className="flex items-start gap-3">
        <span className="rounded-lg bg-primary/10 p-2 text-primary">
          <FileText className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-semibold text-brand">Newsletters</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Read Institute notices and opening newsletters sent to{" "}
            {role === "student" ? "students" : "facilitators"}.
          </p>
        </div>
      </div>
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading newsletters…</p>
      ) : newsletters.length ? (
        <ul className="divide-y rounded-lg border">
          {newsletters.map((newsletter) => {
            const unread = !readIds.has(newsletter.id);
            return (
              <li key={newsletter.id} className="p-3">
                <div className="flex items-start gap-3">
                  <MailOpen
                    className={`mt-0.5 h-4 w-4 shrink-0 ${unread ? "text-primary" : "text-muted-foreground"}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="font-medium">{newsletter.title}</span>
                      {unread && (
                        <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
                          New
                        </span>
                      )}
                    </span>
                    {newsletter.body && (
                      <span className="mt-1 block line-clamp-2 text-sm text-muted-foreground">
                        {newsletter.body}
                      </span>
                    )}
                    <time className="mt-1 block text-xs text-muted-foreground">
                      {new Date(newsletter.published_at ?? newsletter.created_at).toLocaleString(
                        "en-KE",
                      )}
                    </time>
                  </span>
                  {newsletter.file_name && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!newsletter.file_path}
                      onClick={() => void openNewsletter(newsletter)}
                    >
                      Open document
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">
          No newsletters have been published for you.
        </p>
      )}
    </section>
  );
}
