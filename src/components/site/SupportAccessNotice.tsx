import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { useRoles, useUser } from "@/lib/auth";

type SupportAccessRequest = {
  id: string;
  ownerName: string;
  reason: string;
  status: "pending" | "active";
  requestExpiresAt: string;
  sessionExpiresAt: string | null;
};

type OwnerSupportSession = {
  id: string;
  targetName: string;
  targetEmail: string | null;
  reason: string;
  status: "pending" | "active";
  sessionExpiresAt: string | null;
  requestExpiresAt: string;
};

function parseSessions(value: Json, ownerView: boolean) {
  if (!Array.isArray(value)) throw new Error("Support access returned an invalid session list.");
  return value.map((item) => {
    if (!item || Array.isArray(item) || typeof item !== "object") {
      throw new Error("Support access returned an invalid session.");
    }
    const id = item["id"];
    const reason = item["reason"];
    const status = item["status"];
    const sessionExpiresAt = item["session_expires_at"];
    const requestExpiresAt = item["request_expires_at"];
    if (
      typeof id !== "string" ||
      typeof reason !== "string" ||
      (status !== "pending" && status !== "active") ||
      (sessionExpiresAt !== null && typeof sessionExpiresAt !== "string")
    ) {
      throw new Error("Support access returned a session with missing fields.");
    }
    if (ownerView) {
      const targetName = item["target_name"];
      const targetEmail = item["target_email"];
      if (
        typeof targetName !== "string" ||
        (targetEmail !== null && typeof targetEmail !== "string") ||
        typeof requestExpiresAt !== "string"
      ) {
        throw new Error("Support access returned a session without an account name.");
      }
      return {
        id,
        targetName,
        targetEmail,
        reason,
        status,
        sessionExpiresAt,
        requestExpiresAt,
      };
    }
    const ownerName = item["owner_name"];
    if (typeof ownerName !== "string" || typeof requestExpiresAt !== "string") {
      throw new Error("Support access returned a request with missing fields.");
    }
    return {
      id,
      ownerName,
      reason,
      status,
      requestExpiresAt,
      sessionExpiresAt,
    } as SupportAccessRequest;
  });
}

export function SupportAccessNotice() {
  const { user } = useUser();
  const queryClient = useQueryClient();
  const rolesQuery = useRoles(user?.id);
  const isOwner = rolesQuery.data?.includes("system_owner") ?? false;
  const [actionId, setActionId] = useState<string | null>(null);
  const requestsQuery = useQuery({
    queryKey: ["support-access", "requests", user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_my_support_access_requests");
      if (error) throw error;
      return parseSessions(data, false) as SupportAccessRequest[];
    },
    refetchInterval: 10_000,
  });
  const ownerSessionsQuery = useQuery({
    queryKey: ["support-access", "owner-sessions"],
    enabled: Boolean(user?.id && isOwner),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_my_support_access_sessions");
      if (error) throw error;
      return parseSessions(data, true) as OwnerSupportSession[];
    },
    refetchInterval: 10_000,
  });

  async function respond(sessionId: string, accept: boolean) {
    setActionId(sessionId);
    try {
      const { error } = await supabase.rpc("respond_to_support_access", {
        _session_id: sessionId,
        _accept: accept,
      });
      if (error) throw error;
      toast.success(accept ? "Support access approved" : "Support access declined");
      await queryClient.invalidateQueries({ queryKey: ["support-access"] });
    } catch (error) {
      toast.error("Could not update support access", {
        description: error instanceof Error ? error.message : "The request could not be completed.",
      });
    } finally {
      setActionId(null);
    }
  }

  async function endSession(sessionId: string) {
    setActionId(sessionId);
    try {
      const { error } = await supabase.rpc("end_support_access", { _session_id: sessionId });
      if (error) throw error;
      toast.success("Support access ended");
      await queryClient.invalidateQueries({ queryKey: ["support-access"] });
    } catch (error) {
      toast.error("Could not end support access", {
        description: error instanceof Error ? error.message : "The request could not be completed.",
      });
    } finally {
      setActionId(null);
    }
  }

  if (!user) return null;
  if (requestsQuery.error || (isOwner && ownerSessionsQuery.error)) {
    return (
      <div
        role="alert"
        className="border-b border-destructive/30 bg-destructive/5 px-4 py-2 text-sm text-destructive"
      >
        Support-access status could not be checked. Refresh the page or contact an administrator.
      </div>
    );
  }

  const targetRequests = requestsQuery.data ?? [];
  const ownerSessions = ownerSessionsQuery.data ?? [];
  return (
    <aside className="space-y-2 border-b bg-amber-50/80 px-4 py-3 dark:bg-amber-950/20">
      <p className="mx-auto max-w-7xl text-xs text-muted-foreground">
        Security notice: administrative changes, online-presence views, support sessions, and CAT
        monitoring events are logged. Support access is time-limited, read-only, and requires your
        approval.
      </p>
      {targetRequests.map((request) => (
        <div
          key={`target-${request.id}`}
          className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 text-sm"
        >
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
            <p>
              <strong>{request.ownerName}</strong>{" "}
              {request.status === "pending"
                ? "requests a 15-minute, read-only support session."
                : "has an approved, read-only support session open."}{" "}
              Reason: {request.reason}
              {request.sessionExpiresAt &&
                ` · Expires ${new Date(request.sessionExpiresAt).toLocaleTimeString()}`}
              . Account reads are attributed to the System Owner and recorded.
            </p>
          </div>
          {request.status === "pending" ? (
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={actionId === request.id}
                onClick={() => void respond(request.id, true)}
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={actionId === request.id}
                onClick={() => void respond(request.id, false)}
              >
                Decline
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={actionId === request.id}
              onClick={() => void endSession(request.id)}
            >
              End access
            </Button>
          )}
        </div>
      ))}
      {ownerSessions
        .filter((session) => session.status === "active")
        .map((session) => (
          <div
            key={`owner-${session.id}`}
            className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 text-sm"
          >
            <p>
              <strong>Support session active:</strong> {session.targetName} · read-only snapshot
              access · reason: {session.reason}
              {session.sessionExpiresAt &&
                ` · Expires ${new Date(session.sessionExpiresAt).toLocaleTimeString()}`}
              . Any snapshot read is audited.
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={actionId === session.id}
              onClick={() => void endSession(session.id)}
            >
              End session
            </Button>
          </div>
        ))}
    </aside>
  );
}
