import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Activity, ArrowDownToLine, Database, ShieldCheck, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useGeneral } from "@/lib/site";
import {
  createSystemHealthDocx,
  createSystemHealthPdf,
  mergeSystemHealthCapacity,
  parseSystemHealthReport,
  type ReportStatus,
  type SystemHealthBranding,
  type SystemHealthReport,
} from "@/lib/system-health-report";
import type { Json } from "@/integrations/supabase/types";
import { useAdminPanelActive } from "@/components/admin/admin-panel-visibility-context";

type OwnerSupportSession = {
  id: string;
  targetName: string;
  targetEmail: string | null;
  reason: string;
  status: "pending" | "active";
  sessionExpiresAt: string | null;
  requestExpiresAt: string;
};

function parseSupportSessions(value: Json): OwnerSupportSession[] {
  if (!Array.isArray(value)) throw new Error("Support access returned an invalid session list.");
  return value.map((item) => {
    if (!item || Array.isArray(item) || typeof item !== "object") {
      throw new Error("Support access returned an invalid session.");
    }
    const id = item["id"];
    const targetName = item["target_name"];
    const targetEmail = item["target_email"];
    const reason = item["reason"];
    const status = item["status"];
    const sessionExpiresAt = item["session_expires_at"];
    const requestExpiresAt = item["request_expires_at"];
    if (
      typeof id !== "string" ||
      typeof targetName !== "string" ||
      (targetEmail !== null && typeof targetEmail !== "string") ||
      typeof reason !== "string" ||
      (status !== "pending" && status !== "active") ||
      (sessionExpiresAt !== null && typeof sessionExpiresAt !== "string") ||
      typeof requestExpiresAt !== "string"
    ) {
      throw new Error("Support access returned a session with missing fields.");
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
  });
}

function formatBytes(bytes: number) {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

async function loadLogoDataUrl(logoUrl: string) {
  const response = await fetch(new URL(logoUrl, window.location.origin));
  if (!response.ok) throw new Error(`Could not load the institution logo (${response.status}).`);
  const bitmap = await createImageBitmap(await response.blob());
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("Could not prepare the institution logo for the report.");
  }
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.toDataURL("image/png");
}

function downloadReport(report: SystemHealthReport, format: "pdf" | "docx", contents: Uint8Array) {
  const mimeType =
    format === "pdf"
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const blobContents = new ArrayBuffer(contents.byteLength);
  new Uint8Array(blobContents).set(contents);
  const url = URL.createObjectURL(new Blob([blobContents], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `system-health-${new Date(report.generated_at).toISOString().slice(0, 10)}.${format}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CapacityCard({
  title,
  status,
  used,
  capacity,
  remaining,
  usagePercent,
}: {
  title: string;
  status: ReportStatus;
  used: number;
  capacity: number;
  remaining: number;
  usagePercent: number;
}) {
  const progressColor =
    status === "critical"
      ? "bg-red-600"
      : status === "attention"
        ? "bg-amber-500"
        : "bg-emerald-600";
  return (
    <article className="rounded-lg border bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <Badge variant="outline" className={healthStatusClass(status)}>
          {status.toUpperCase()}
        </Badge>
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium">
          {formatBytes(used)}{" "}
          <span className="text-muted-foreground">of {formatBytes(capacity)}</span>
        </p>
        <p className="text-xs tabular-nums text-muted-foreground">{usagePercent.toFixed(1)}%</p>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
        role="meter"
        aria-label={`${title} used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, Math.max(0, usagePercent))}
        aria-valuetext={`${usagePercent.toFixed(1)} percent used`}
      >
        <div
          className={`h-full rounded-full transition-[width] ${progressColor}`}
          style={{ width: `${Math.min(100, Math.max(0, usagePercent))}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {formatBytes(remaining)} remaining · Green below 80%, amber from 80%, red at capacity.
      </p>
    </article>
  );
}

function healthStatusClass(status: ReportStatus) {
  if (status === "critical")
    return "border-red-600/30 bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-300";
  if (status === "attention")
    return "border-amber-600/30 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-300";
  return "border-emerald-600/30 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300";
}

export function SystemOwnerPanel({
  isAuditor,
  onNavigate,
}: {
  isAuditor: boolean;
  onNavigate: (section: "users" | "audit" | "online-users" | "assignments") => void;
}) {
  const adminPanelActive = useAdminPanelActive();
  const queryClient = useQueryClient();
  const [snapshot, setSnapshot] = useState<Json | null>(null);
  const [exportReason, setExportReason] = useState("");
  const [exportingReport, setExportingReport] = useState(false);
  const general = useGeneral();
  const reportQuery = useQuery({
    queryKey: ["admin", "system-health-report"],
    queryFn: async () => {
      const [reportResult, capacityResult] = await Promise.all([
        supabase.rpc("get_system_health_report"),
        supabase.rpc("get_system_health_capacity_report"),
      ]);
      if (reportResult.error) throw reportResult.error;
      if (capacityResult.error) throw capacityResult.error;
      return parseSystemHealthReport(
        mergeSystemHealthCapacity(reportResult.data, capacityResult.data),
      );
    },
  });
  const supportSessionsQuery = useQuery({
    queryKey: ["support-access", "owner-sessions"],
    enabled: !isAuditor,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_my_support_access_sessions");
      if (error) throw error;
      return parseSupportSessions(data);
    },
    refetchInterval: adminPanelActive ? 10_000 : false,
  });
  const snapshotMutation = useMutation({
    mutationFn: async (sessionId: string) => {
      const { data, error } = await supabase.rpc("get_support_access_snapshot", {
        _session_id: sessionId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => setSnapshot(data),
  });
  const endSupportAccessMutation = useMutation({
    mutationFn: async (sessionId: string) => {
      const { error } = await supabase.rpc("end_support_access", { _session_id: sessionId });
      if (error) throw error;
    },
    onSuccess: async () => {
      setSnapshot(null);
      await queryClient.invalidateQueries({ queryKey: ["support-access"] });
    },
  });
  async function exportSystemReport(report: SystemHealthReport, format: "pdf" | "docx") {
    if (exportReason.trim().length < 8 || exportReason.trim().length > 500) {
      toast.error("Enter an export reason of 8 to 500 characters.");
      return;
    }
    setExportingReport(true);
    try {
      const branding: SystemHealthBranding = {
        institutionName: general.institution_name,
        tagline: general.tagline ?? "",
        address: general.address,
        email: general.email,
        phones: general.phones,
      };
      const logoDataUrl = await loadLogoDataUrl(general.logo_url);
      const contents =
        format === "pdf"
          ? createSystemHealthPdf(report, branding, logoDataUrl)
          : createSystemHealthDocx(report, branding, logoDataUrl);
      const { error } = await supabase.rpc("record_system_report_export", {
        _reason: exportReason.trim(),
      });
      if (error) throw error;
      downloadReport(report, format, contents);
      setExportReason("");
      toast.success(`System report downloaded as ${format.toUpperCase()}`, {
        description: "The export reason was recorded in the system audit log.",
      });
    } catch (error) {
      toast.error("Could not export the system report", {
        description: error instanceof Error ? error.message : "The request could not be completed.",
      });
    } finally {
      setExportingReport(false);
    }
  }

  if (reportQuery.isLoading) {
    return (
      <p className="rounded-lg border bg-card p-5 text-sm text-muted-foreground">
        Loading system report…
      </p>
    );
  }
  if (reportQuery.error) {
    return (
      <section className="rounded-xl border border-destructive/30 bg-card p-5">
        <h2 className="font-semibold text-destructive">System report unavailable</h2>
        <p className="mt-2 text-sm text-muted-foreground">{reportQuery.error.message}</p>
        <Button className="mt-4" variant="outline" onClick={() => void reportQuery.refetch()}>
          Retry report
        </Button>
      </section>
    );
  }
  const report = reportQuery.data;
  if (!report) return null;

  const metrics = [
    { label: "Database footprint", value: formatBytes(report.database_size_bytes), icon: Database },
    { label: "Database storage objects", value: report.storage_object_count, icon: Database },
    { label: "Public tables", value: report.public_table_count, icon: Database },
    { label: "User accounts", value: report.auth_user_count, icon: UsersRound },
    { label: "Active students", value: report.active_student_count, icon: UsersRound },
    { label: "Applications", value: report.application_count, icon: Activity },
    { label: "CATs open now", value: report.open_cat_count, icon: Activity },
    { label: "Users online", value: report.online_user_count, icon: UsersRound },
    { label: "Audit events · 24h", value: report.audit_event_count_24h, icon: ShieldCheck },
  ];

  return (
    <div className="space-y-5">
      <section className="rounded-xl border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-brand" aria-hidden="true" />
              <h2 className="font-semibold text-brand">
                {isAuditor ? "System oversight" : "System Owner control"}
              </h2>
              <Badge variant={isAuditor ? "outline" : "secondary"}>
                {isAuditor ? "Read-only auditor" : "God Mode · System Owner"}
              </Badge>
              <Badge variant="outline" className={healthStatusClass(report.overall_status)}>
                {report.overall_status.toUpperCase()}
              </Badge>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Generated {new Date(report.generated_at).toLocaleString()}.
              {isAuditor
                ? " Viewing this report is limited to read-only oversight."
                : " System Owner access is global, emergency-capable, and not exposed to System Auditors."}
            </p>
            <p className="mt-2 text-sm">{report.overall_summary}</p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => void reportQuery.refetch()}
              disabled={reportQuery.isFetching}
            >
              {reportQuery.isFetching ? "Refreshing…" : "Refresh"}
            </Button>
            {!isAuditor && (
              <>
                <Button
                  variant="outline"
                  onClick={() => void exportSystemReport(report, "pdf")}
                  disabled={exportingReport}
                >
                  <ArrowDownToLine className="mr-2 h-4 w-4" />
                  {exportingReport ? "Preparing export…" : "Download PDF"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void exportSystemReport(report, "docx")}
                  disabled={exportingReport}
                >
                  <ArrowDownToLine className="mr-2 h-4 w-4" />
                  {exportingReport ? "Preparing export…" : "Download Word"}
                </Button>
              </>
            )}
          </div>
        </div>
        {!isAuditor && (
          <label className="mt-4 grid max-w-xl gap-1 text-xs font-medium">
            Reason for report export (recorded in audit log)
            <Input
              minLength={8}
              maxLength={500}
              required
              value={exportReason}
              onChange={(event) => setExportReason(event.target.value)}
            />
          </label>
        )}
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          <CapacityCard
            title="Database capacity"
            status={report.database_status}
            used={report.database_size_bytes}
            capacity={report.database_capacity_bytes}
            remaining={report.database_remaining_bytes}
            usagePercent={report.database_usage_percent}
          />
          <CapacityCard
            title="Object storage capacity"
            status={report.storage_status}
            used={report.storage_size_bytes}
            capacity={report.storage_capacity_bytes}
            remaining={report.storage_remaining_bytes}
            usagePercent={report.storage_usage_percent}
          />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Quotas use the configured {report.capacity_plan_name} limits; update the database health
          capacity configuration if the Supabase plan changes. Once scheduled monitoring is enabled,
          checks run every minute and email System Owners and Super Admins when health enters a new
          warning stage.
        </p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {metrics.map(({ label, value, icon: Icon }) => (
            <article key={label} className="rounded-lg border bg-muted/20 p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </div>
              <p className="mt-2 text-2xl font-semibold text-brand">{value}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-4 rounded-xl border bg-card p-5 shadow-card">
        <div>
          <h3 className="font-semibold text-brand">System areas and recommended actions</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Database-derived indicators are summarized without exposing individual records.
          </p>
        </div>
        {report.recommendations.length > 0 && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-50/60 p-4 dark:bg-amber-950/10">
            <h4 className="font-medium">Priority actions</h4>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              {report.recommendations.map((recommendation) => (
                <li key={recommendation}>{recommendation}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="grid gap-3 lg:grid-cols-2">
          {report.areas.map((area) => (
            <article key={area.key} className="rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-medium">{area.title}</h4>
                <Badge variant="outline" className={healthStatusClass(area.status)}>
                  {area.status.toUpperCase()}
                </Badge>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">{area.summary}</p>
              <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                {area.metrics.map((metric) => (
                  <div key={metric.label} className="rounded-md bg-muted/30 p-2">
                    <dt className="text-xs text-muted-foreground">{metric.label}</dt>
                    <dd className="break-words text-sm font-medium">
                      {metric.value !== null && typeof metric.value === "object"
                        ? Object.entries(metric.value)
                            .map(([status, count]) => `${status}: ${count}`)
                            .join(", ") || "No records"
                        : metric.value === null
                          ? "Not available"
                          : String(metric.value)}
                    </dd>
                  </div>
                ))}
              </dl>
              {area.recommendations.length > 0 && (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
                  {area.recommendations.map((recommendation) => (
                    <li key={recommendation}>{recommendation}</li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h3 className="font-semibold text-brand">Provider-managed health checks</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          These checks require the Supabase or external provider dashboard and are not represented
          as healthy without verification.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {report.provider_checks.map((check) => (
            <article key={check.title} className="rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-medium">{check.title}</h4>
                <Badge variant="outline">Provider check</Badge>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">{check.detail}</p>
            </article>
          ))}
        </div>
      </section>

      <details className="rounded-xl border bg-card p-5 shadow-card">
        <summary className="cursor-pointer font-semibold text-brand">
          Public database table inventory ({report.table_inventory.length})
        </summary>
        <p className="mt-2 text-sm text-muted-foreground">
          Row counts are PostgreSQL estimates when available; unknown estimates are not reported as
          exact counts.
        </p>
        <div className="mt-4 max-h-96 overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
              <tr>
                <th className="p-2">Table</th>
                <th className="p-2">Estimated rows</th>
                <th className="p-2">Size</th>
                <th className="p-2">RLS</th>
              </tr>
            </thead>
            <tbody>
              {report.table_inventory.map((table) => (
                <tr key={`${table.schema_name}.${table.table_name}`} className="border-t">
                  <td className="p-2 font-mono text-xs">
                    {table.schema_name}.{table.table_name}
                  </td>
                  <td className="p-2">{table.row_estimate ?? "Unknown"}</td>
                  <td className="p-2">{formatBytes(table.total_size_bytes)}</td>
                  <td className="p-2">{table.rls_enabled ? "Enabled" : "Disabled"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {!isAuditor && (
        <section className="space-y-4 rounded-xl border bg-card p-5 shadow-card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-brand">User-approved support sessions</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Routine account inspection is available directly from System users and is audited;
                it does not require user approval. Approval applies only to optional, time-limited
                support sessions, which never impersonate the user.
              </p>
            </div>
            <Button
              variant="outline"
              onClick={() => void supportSessionsQuery.refetch()}
              disabled={supportSessionsQuery.isFetching}
            >
              {supportSessionsQuery.isFetching ? "Refreshing…" : "Refresh sessions"}
            </Button>
          </div>
          {supportSessionsQuery.error ? (
            <p role="alert" className="text-sm text-destructive">
              Could not load support sessions: {supportSessionsQuery.error.message}
            </p>
          ) : supportSessionsQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading support sessions…</p>
          ) : supportSessionsQuery.data?.length ? (
            <div className="space-y-3">
              {supportSessionsQuery.data.map((session) => (
                <article key={session.id} className="rounded-lg border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{session.targetName}</p>
                      <p className="text-sm text-muted-foreground">{session.targetEmail}</p>
                      <p className="mt-1 text-sm">{session.reason}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {session.status === "active"
                          ? `Approved · expires ${new Date(session.sessionExpiresAt ?? "").toLocaleTimeString()}`
                          : `Awaiting approval · request expires ${new Date(session.requestExpiresAt).toLocaleTimeString()}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {session.status === "active" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => snapshotMutation.mutate(session.id)}
                          disabled={snapshotMutation.isPending}
                        >
                          View approved snapshot
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => endSupportAccessMutation.mutate(session.id)}
                        disabled={endSupportAccessMutation.isPending}
                      >
                        End session
                      </Button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No pending or active support sessions.</p>
          )}
          {snapshotMutation.error && (
            <p role="alert" className="text-sm text-destructive">
              Could not load the approved account snapshot: {snapshotMutation.error.message}
            </p>
          )}
          {endSupportAccessMutation.error && (
            <p role="alert" className="text-sm text-destructive">
              Could not end support access: {endSupportAccessMutation.error.message}
            </p>
          )}
          {snapshot && (
            <div className="rounded-lg border border-primary/30 bg-muted/20 p-3">
              <h4 className="font-medium text-brand">Audited read-only account snapshot</h4>
              <pre className="mt-2 overflow-auto text-xs">{JSON.stringify(snapshot, null, 2)}</pre>
            </div>
          )}
        </section>
      )}

      <section className="rounded-xl border border-amber-500/30 bg-amber-50/60 p-5 dark:bg-amber-950/10">
        <h3 className="font-semibold text-brand">Backups and restore points</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          Supabase backup availability and restore operations are provider-managed and are not
          exposed through this application. Verify backup health in the Supabase Dashboard before
          authorizing a restore. This console does not claim that a restore point exists and cannot
          perform a destructive restore.
        </p>
      </section>

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h3 className="font-semibold text-brand">Audited system tools</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Access to user accounts, live presence, audit records, and CAT administration is
          separately permission-checked. Audit and presence access are recorded.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {!isAuditor && (
            <Button variant="outline" onClick={() => onNavigate("users")}>
              System users
            </Button>
          )}
          <Button variant="outline" onClick={() => onNavigate("online-users")}>
            Online users
          </Button>
          <Button variant="outline" onClick={() => onNavigate("audit")}>
            Audit log
          </Button>
          {!isAuditor && (
            <Button variant="outline" onClick={() => onNavigate("assignments")}>
              CAT management
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
