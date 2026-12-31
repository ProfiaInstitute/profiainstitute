import { useCallback, useEffect, useState } from "react";
import { Mail, MessageSquareText, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

type CommunicationEntry = {
  id: string;
  channel: "sms" | "email";
  action: string;
  subject: string | null;
  message: string | null;
  audience: string | null;
  recipientCount: number;
  status: string;
  sentCount: number;
  failedCount: number;
  uncertainCount: number;
  recipient: string | null;
  actorName: string;
  createdAt: string;
};
type ChannelFilter = "all" | "sms" | "email";

const functionVersion = "communications-history-2026-12-v1";

export function CommunicationsHistoryPanel() {
  const [entries, setEntries] = useState<CommunicationEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [channel, setChannel] = useState<ChannelFilter>("all");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("communications-history", {
        body: { action: "list" },
      });
      if (error) throw error;
      if (
        !data ||
        typeof data !== "object" ||
        data.functionVersion !== functionVersion ||
        data.success !== true ||
        !Array.isArray(data.entries)
      ) {
        throw new Error("Communication history returned an invalid response.");
      }
      setEntries(data.entries as CommunicationEntry[]);
    } catch (error) {
      toast.error("Could not load sent communications", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const query = search.trim().toLowerCase();
  const visible = entries.filter((entry) => {
    if (channel !== "all" && entry.channel !== channel) return false;
    if (!query) return true;
    return [entry.subject, entry.message, entry.recipient, entry.actorName, entry.audience]
      .filter(Boolean)
      .some((value) => typeof value === "string" && value.toLowerCase().includes(query));
  });

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-brand">Sent communications</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Review sent SMS and email campaigns, recipients, status, and the original content.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => void loadHistory()}
        >
          <RefreshCw className={loading ? "animate-spin" : ""} />
          {loading ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex flex-wrap gap-1 rounded-lg border p-1" aria-label="Channel filter">
          {(["all", "sms", "email"] as const).map((filter) => (
            <button
              key={filter}
              type="button"
              aria-pressed={channel === filter}
              onClick={() => setChannel(filter)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                channel === filter
                  ? "bg-brand text-white"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {filter === "all" ? "All" : filter === "sms" ? "SMS" : "Email"}
            </button>
          ))}
        </div>
        <Input
          aria-label="Search sent communications"
          placeholder="Search subject, message, audience, or sender"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="sm:ml-auto sm:max-w-md"
        />
      </div>

      {loading && entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">Loading communication history…</p>
      ) : visible.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No sent communications match this view.
        </p>
      ) : (
        <div className="space-y-3">
          {visible.map((entry) => {
            const expanded = expandedId === entry.id;
            return (
              <article key={entry.id} className="rounded-lg border bg-background">
                <button
                  type="button"
                  className="flex w-full items-start gap-3 p-4 text-left"
                  aria-expanded={expanded}
                  onClick={() => setExpandedId(expanded ? null : entry.id)}
                >
                  <span className="mt-0.5 rounded-md bg-muted p-2">
                    {entry.channel === "sms" ? (
                      <MessageSquareText className="h-4 w-4" />
                    ) : (
                      <Mail className="h-4 w-4" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {entry.subject || (entry.channel === "sms" ? "SMS campaign" : "Email")}
                      </span>
                      <StatusBadge status={entry.status} />
                    </span>
                    <span className="mt-1 block text-sm text-muted-foreground">
                      {entry.audience
                        ? `${capitalize(entry.audience)} audience`
                        : entry.recipient || "Recipient"}
                      {" · "}
                      {entry.recipientCount} recipient{entry.recipientCount === 1 ? "" : "s"}
                      {" · "}
                      {formatDate(entry.createdAt)}
                    </span>
                  </span>
                </button>
                {expanded && (
                  <div className="border-t px-4 py-3">
                    {entry.message ? (
                      <pre className="whitespace-pre-wrap break-words text-sm">{entry.message}</pre>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        The original message body is not available for this older record.
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-3 text-xs text-muted-foreground">
                      <span>Sent: {entry.sentCount}</span>
                      <span>Failed: {entry.failedCount}</span>
                      {entry.uncertainCount > 0 && <span>Uncertain: {entry.uncertainCount}</span>}
                      <span>By: {entry.actorName}</span>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function StatusBadge({ status }: { status: string }) {
  const label = capitalize(status);
  const variant =
    status === "sent" || status === "delivered" || status === "queued"
      ? "default"
      : status === "failed" || status === "rejected"
        ? "destructive"
        : "secondary";
  return <Badge variant={variant}>{label}</Badge>;
}

function capitalize(value: string) {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" });
}
